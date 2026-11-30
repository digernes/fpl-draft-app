import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import vm from 'node:vm';

import { runAction } from '../src/app/actions.ts';
import { fpl, handoffOf } from '../src/app/fpl-account.ts';
import { COMPANION_STORES, companionStore } from '../src/app/fpl-extension.ts';
import { bookmarkletUrl, bookmarkScript, handoffUrl, linkedEntry, linking, takeFplLink } from '../src/app/fpl-link.ts';
import { planMove, sendMove, type Handoff } from '../src/shared/fpl-draft-page.ts';
import { fplAccountCard, fplLinkCard, fplPanel, fplPlayerCard } from '../src/app/fpl-panel.ts';
import { claimsCard, tradesCard } from '../src/app/pages/manage.ts';
import { setData } from '../src/app/state.ts';
import { text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

drawIntoNothing();

// A localStorage that keeps what's set, for the team linked on this device.
const kept = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
});

const LEAGUE = 23793;
const BACK = 'https://draft.jostein.net/';
const ann = { id: 1, name: 'Ann’s & Co', league_set: [LEAGUE] };
const elsewhere = { id: 99, name: 'Office XI', league_set: [5] };
const NAMES: Record<number, string> = { 11: 'Raya', 12: 'Saka', 13: 'Palmer', 16: 'Isak', 18: 'Gabriel', 19: 'White', 15: 'Haaland' };

interface PageOptions {
  /** bootstrap-dynamic, or an error for FPL Draft not answering. */
  dynamic?: unknown;
  host?: string;
  /** Whether you say yes when asked. */
  yes?: boolean;
  /** The move in the address, if any. */
  move?: Handoff | string;
  /** Your squad and waiver claims as FPL Draft has them. */
  squad?: number[];
  waivers?: { element_in: number; element_out: number; priority: number }[];
  /** FPL Draft's answer to the move. */
  answer?: [number, string];
}

// FPL Draft's page as the bookmark finds it: its address, and its /api/ as the page's own fetch answers it.
function fplPage(o: PageOptions = {}) {
  const { dynamic = { player: {}, entries: [ann] }, host = 'draft.premierleague.com', yes = true, squad = [11, 12, 18] } = o;
  const hash = o.move === undefined ? '' : `#fpld=${typeof o.move === 'string' ? o.move : handoffUrl(o.move).split('#fpld=')[1]}`;
  const seen = {
    alerts: [] as string[],
    asked: [] as string[],
    fetched: [] as string[],
    sent: [] as { path: string; method: string; body: unknown; headers: unknown }[],
    went: '',
    hash,
  };
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const page = {
    location: {
      hostname: host,
      pathname: '/en/team/transactions',
      search: '',
      get hash() {
        return seen.hash;
      },
      set href(to: string) {
        seen.went = to;
      },
    },
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, to: string) => (seen.hash = to.includes('#') ? to.slice(to.indexOf('#')) : ''),
    },
    fetch: async (url: string, init?: { method?: string; body?: string; headers?: unknown }) => {
      if (init?.method) {
        seen.sent.push({ path: url, method: init.method, body: init.body && JSON.parse(init.body), headers: init.headers });
        const [status, body] = o.answer ?? [200, '{}'];
        return { ok: status < 400, status, text: async () => body };
      }
      seen.fetched.push(url);
      if (dynamic instanceof Error) throw dynamic;
      if (url === '/api/bootstrap-dynamic') return json(dynamic);
      if (url === '/api/bootstrap-static')
        return json({ elements: Object.entries(NAMES).map(([id, web_name]) => ({ id: Number(id), web_name })) });
      if (url === '/api/draft/entry/1/transactions')
        return json({ picks: squad.map((element) => ({ element })), waivers: o.waivers ?? [], trades: [] });
      if (url === `/api/league/${LEAGUE}/details`)
        return json({
          league_entries: [
            { entry_id: 1, entry_name: 'Ann’s & Co' },
            { entry_id: 2, entry_name: 'Bob FC' },
          ],
        });
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    },
    alert: (m: string) => seen.alerts.push(m),
    confirm: (m: string) => (seen.asked.push(m), yes),
    URL,
    atob,
  };
  return { page, seen };
}

// Runs bookmarkScript with the page's globals in place of Node's.
async function run(page: ReturnType<typeof fplPage>['page']) {
  const saved = Object.fromEntries(Object.keys(page).map((k) => [k, (globalThis as Record<string, unknown>)[k]]));
  Object.assign(globalThis, page);
  try {
    await bookmarkScript(LEAGUE, BACK, planMove, sendMove);
  } finally {
    Object.assign(globalThis, saved);
  }
}

beforeEach(() => {
  kept.clear();
  const d = season();
  d.meta.leagueId = LEAGUE;
  d.meta.nextWaivers = new Date(Date.now() + 3600_000).toISOString();
  setData(d);
  Object.assign(globalThis.location, { origin: 'https://draft.jostein.net', pathname: '/', search: '', hash: '' });
  Object.assign(linking, { note: null, copied: false });
  Object.assign(fpl, {
    status: null,
    account: null,
    token: '',
    flow: null,
    confirm: null,
    result: null,
    pending: null,
    lineup: null,
    swap: null,
  });
});

describe('the FPL Draft link bookmark, linking', () => {
  it('asks FPL Draft’s own page which team is yours, adding nothing of its own, and comes back with only its id', async () => {
    const { page, seen } = fplPage({ dynamic: { player: { entry_set: [99, 1] }, entries: [elsewhere, ann], leagues: [] } });
    await run(page);
    // Read-only: FPL Draft's page adds the sign-in to its own /api/ calls.
    assert.deepEqual(seen.fetched, ['/api/bootstrap-dynamic']);
    assert.deepEqual(seen.sent, []);
    assert.deepEqual(seen.asked, ['Link Ann’s & Co to draft.jostein.net? Only your team’s id is shared, nothing that signs you in.']);
    assert.equal(seen.went, 'https://draft.jostein.net/#/account/fpl-link/1');
  });

  it('goes nowhere unless you say yes', async () => {
    const { page, seen } = fplPage({ yes: false });
    await run(page);
    assert.equal(seen.went, '');
  });

  it('says what to do off FPL Draft, signed out, without a team in the league, or when FPL Draft doesn’t answer', async () => {
    const cases: [PageOptions, RegExp][] = [
      [{ host: 'draft.jostein.net' }, /^Open FPL Draft/],
      [{ dynamic: { player: null, entries: [] } }, /^Sign in to FPL Draft first/],
      [{ dynamic: { player: {}, entries: [elsewhere] } }, /no team in the league/],
      [{ dynamic: new Error('offline') }, /didn’t answer/],
    ];
    for (const [options, said] of cases) {
      const { page, seen } = fplPage(options);
      await run(page);
      assert.match(seen.alerts[0] ?? '', said);
      assert.equal(seen.went, '');
    }
    // Off FPL Draft it asks nothing of anyone.
    const { page, seen } = fplPage({ host: 'example.com' });
    await run(page);
    assert.equal(seen.fetched.length, 0);
  });

  it('is a javascript: address that runs on its own, with this league and this site to come back to', async () => {
    const url = bookmarkletUrl();
    assert.match(url, /^javascript:/);
    const code = decodeURIComponent(url.slice('javascript:'.length));
    // Run in a context with only the page's globals: nothing from this site's bundle is needed.
    const { page, seen } = fplPage();
    await vm.runInNewContext(code, { ...page, Promise, JSON });
    assert.equal(seen.went, 'https://draft.jostein.net/#/account/fpl-link/1');
  });
});

describe('the FPL Draft link bookmark, making a move', () => {
  it('signs a free agent with the request FPL Draft’s own screen sends, once you confirm in FPL Draft’s names', async () => {
    const { page, seen } = fplPage({ move: { kind: 'free-agent', in: 16, out: 12 } });
    await run(page);
    assert.deepEqual(seen.asked, ['Sign Isak, dropping Saka\n\nMake this move on FPL Draft for Ann’s & Co?']);
    assert.deepEqual(seen.sent, [
      {
        path: '/api/draft/entry/1/free-agency',
        method: 'POST',
        body: [{ element_in: 16, element_out: 12 }],
        headers: { 'Content-Type': 'application/json' },
      },
    ]);
    assert.deepEqual(seen.alerts, ['Done: Sign Isak, dropping Saka']);
    assert.equal(seen.went, 'https://draft.jostein.net/#/team/1/transfers');
    // The move is out of the address before anything is sent, so a reload can't make it again.
    assert.equal(seen.hash, '');
  });

  it('adds a waiver claim after those already made, which stay as they are', async () => {
    const waivers = [
      { element_in: 19, element_out: 18, priority: 2 },
      { element_in: 13, element_out: 12, priority: 1 },
    ];
    const { page, seen } = fplPage({ move: { kind: 'waiver', in: 16, out: 11 }, waivers });
    await run(page);
    assert.deepEqual(seen.sent[0].body, [
      { element_in: 13, element_out: 12, priority: 1 },
      { element_in: 19, element_out: 18, priority: 2 },
      { element_in: 16, element_out: 11, priority: 3 },
    ]);
    assert.equal(seen.sent[0].path, '/api/draft/entry/1/waivers');
    assert.match(seen.asked[0], /^Waiver claim 3: Isak for Raya, after your 2 other claims, which stay as they are/);
    const one = fplPage({ move: { kind: 'waiver', in: 16, out: 11 }, waivers: [{ element_in: 13, element_out: 12, priority: 1 }] });
    await run(one.page);
    assert.match(one.seen.asked[0], /^Waiver claim 2: Isak for Raya, after your other claim, which stays as it is/);
  });

  it('offers a trade, its players paired as FPL Draft pairs them, to a team named as FPL Draft names it', async () => {
    const { page, seen } = fplPage({ move: { kind: 'trade', to: 2, give: [12], get: [13] } });
    await run(page);
    assert.deepEqual(seen.sent, [
      {
        path: '/api/draft/entry/1/trades/',
        method: 'POST',
        body: { receiver: 2, trades: [{ element_in: 13, element_out: 12 }] },
        headers: { 'Content-Type': 'application/json' },
      },
    ]);
    assert.match(seen.asked[0], /^Offer Bob FC Saka for Palmer/);
  });

  it('saves a lineup of the whole squad in its order, back to the team’s Squad tab', async () => {
    const squad = [11, 12, 18, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112];
    const picks = [...squad].reverse();
    const { page, seen } = fplPage({ move: { kind: 'lineup', picks }, squad });
    await run(page);
    assert.equal(seen.sent[0].path, '/api/entry/1/my-team');
    assert.deepEqual((seen.sent[0].body as { picks: unknown[] }).picks.slice(0, 2), [
      { element: 112, position: 1, is_captain: false, is_vice_captain: false },
      { element: 111, position: 2, is_captain: false, is_vice_captain: false },
    ]);
    assert.equal(seen.went, 'https://draft.jostein.net/#/team/1/squad');
  });

  it('makes nothing that doesn’t fit your squad as FPL Draft has it, or that it doesn’t know', async () => {
    const cases: [PageOptions['move'], RegExp][] = [
      [{ kind: 'free-agent', in: 16, out: 13 }, /doesn’t fit your squad/], // Palmer isn't yours
      [{ kind: 'waiver', in: 12, out: 11 }, /doesn’t fit your squad/], // Saka is already yours
      [{ kind: 'trade', to: 1, give: [12], get: [13] }, /doesn’t fit the squads/], // with yourself
      [{ kind: 'trade', to: 2, give: [13], get: [15] }, /doesn’t fit the squads/], // giving someone else's
      [{ kind: 'trade', to: 9, give: [12], get: [13] }, /doesn’t fit the squads/], // a team not in the league
      [{ kind: 'lineup', picks: [11, 12, 18] }, /isn’t your squad/],
      [{ kind: 'sell-everyone' } as unknown as Handoff, /isn’t a move FPL Draft takes from here/],
      ['not-a-move', /isn’t a move FPL Draft takes from here/],
    ];
    for (const [move, said] of cases) {
      const { page, seen } = fplPage({ move });
      await run(page);
      assert.match(seen.alerts[0] ?? '', said, JSON.stringify(move));
      assert.deepEqual(seen.sent, []);
    }
    // A claim already made isn't made twice.
    const { page, seen } = fplPage({
      move: { kind: 'waiver', in: 16, out: 11 },
      waivers: [{ element_in: 16, element_out: 12, priority: 1 }],
    });
    await run(page);
    assert.match(seen.alerts[0], /already have a waiver claim for Isak/);
    assert.deepEqual(seen.sent, []);
  });

  it('makes nothing unless you say yes, and says what FPL Draft said when it won’t', async () => {
    const no = fplPage({ move: { kind: 'free-agent', in: 16, out: 12 }, yes: false });
    await run(no.page);
    assert.deepEqual(no.seen.sent, []);
    assert.equal(no.seen.went, '');
    const refused = fplPage({ move: { kind: 'free-agent', in: 16, out: 12 }, answer: [400, '{"detail":"Free agency is not open"}'] });
    await run(refused.page);
    assert.deepEqual(refused.seen.alerts, ['FPL Draft didn’t make it: detail : Free agency is not open']);
    assert.equal(refused.seen.went, '');
  });
});

describe('a move from the site with the bookmark', () => {
  beforeEach(() => kept.set('draft.fplLink', '1'));

  it('hands each move to the bookmark as it takes it, a waiver claim as the one just added', () => {
    assert.deepEqual(handoffOf({ kind: 'free-agent', in: 16, out: 12 }), { kind: 'free-agent', in: 16, out: 12 });
    assert.deepEqual(handoffOf({ kind: 'waivers', claims: [{ in: 16, out: 12 }] }), { kind: 'waiver', in: 16, out: 12 });
    assert.deepEqual(handoffOf({ kind: 'trade-propose', to: 2, give: [12], get: [13] }), { kind: 'trade', to: 2, give: [12], get: [13] });
    assert.deepEqual(handoffOf({ kind: 'trade-respond', trade: 7, answer: 'accept' }), { kind: 'respond', trade: 7, answer: 'accept' });
    assert.match(handoffUrl({ kind: 'lineup', picks: [1] }), /^https:\/\/draft\.premierleague\.com\/team\/my#fpld=[A-Za-z0-9_-]+$/);
  });

  it('offers your moves on a player’s page once your team is linked', () => {
    assert.match(fplPlayerCard(16), /data-value="claim:16">Claim on waivers</);
    assert.match(fplPlayerCard(13), /data-value="trade:13">Offer a trade</);
    kept.clear();
    assert.match(fplPlayerCard(16), /href="#\/account">Link your FPL Draft team</);
  });

  it('confirms here, then opens FPL Draft with the move for the bookmark', () => {
    runAction({ dataset: { action: 'fpl-start', value: 'claim:16' } } as unknown as HTMLElement);
    runAction({ dataset: { action: 'fpl-other', value: '12' } } as unknown as HTMLElement);
    const html = fplPanel();
    assert.match(text(html), /Waiver claim: Isak for Saka, after any you’ve already made/);
    assert.match(
      text(html),
      /Open FPL Draft below: the move goes with it, but isn’t made yet.*click your FPL Draft link bookmark.*only then is the move made/s,
    );
    const to = html.match(/<a class="bet-button primary" href="([^"]+)">Open FPL Draft<\/a>/)?.[1];
    assert.ok(to?.startsWith('https://draft.premierleague.com/team/transactions#fpld='));
    assert.deepEqual(JSON.parse(atob(to!.split('#fpld=')[1].replace(/-/g, '+').replace(/_/g, '/'))), { kind: 'waiver', in: 16, out: 12 });
    assert.doesNotMatch(html, /data-action="fpl-confirm"/); // nothing goes through the relay
  });

  it('leaves the moves still to go through to FPL Draft, which only the relay could read', () => {
    assert.equal(claimsCard(), '');
    assert.equal(tradesCard(1), '');
  });
});

describe('back from the bookmark', () => {
  it('keeps a team of this league on this device, and the address goes back to the Account page', () => {
    Object.assign(globalThis.location, { hash: '#/account/fpl-link/1' });
    takeFplLink();
    assert.equal(linkedEntry(), 1);
    assert.deepEqual(linking.note, { text: 'Linked to Ann’s & Co.', ok: true });
  });

  it('turns away a team from elsewhere', () => {
    Object.assign(globalThis.location, { hash: '#/account/fpl-link/99' });
    takeFplLink();
    assert.equal(linkedEntry(), null);
    assert.equal(linking.note?.ok, false);
  });
});

describe('getting the Draft League companion', () => {
  const as = (ua: string) => Object.defineProperty(globalThis.navigator, 'userAgent', { value: ua, configurable: true });
  const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';
  const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
  const saved = navigator.userAgent;
  afterEach(() => {
    as(saved);
    Object.assign(COMPANION_STORES, { chrome: '', firefox: '' });
  });

  it('offers nothing until it’s published', () => {
    as(CHROME);
    assert.equal(companionStore(), null);
    assert.doesNotMatch(fplLinkCard(), /Get the Draft League companion/);
  });

  it('offers the store each browser installs from, and none where extensions don’t run', () => {
    Object.assign(COMPANION_STORES, { chrome: 'https://chromewebstore.google.com/detail/x', firefox: 'companion/draft-companion.xpi' });
    as(CHROME);
    assert.deepEqual(companionStore(), { url: 'https://chromewebstore.google.com/detail/x', name: 'the Chrome Web Store' });
    as(FIREFOX);
    assert.equal(companionStore()?.url, 'companion/draft-companion.xpi');
    as(ANDROID_FIREFOX);
    assert.equal(companionStore()?.name, 'Firefox');
    for (const ua of [SAFARI, IPHONE, ANDROID_CHROME]) {
      as(ua);
      assert.equal(companionStore(), null, ua);
    }
    as(CHROME);
    const html = fplLinkCard();
    assert.match(
      html,
      /Get the Draft League companion.*href="https:\/\/chromewebstore\.google\.com\/detail\/x"[^>]*>Get it from the Chrome Web Store<.*Link your FPL Draft team/s,
    );
    assert.match(html, /href="privacy\.html"/);
  });
});

describe('the Account page’s FPL Draft card', () => {
  it('offers the bookmark to drag or copy, with how to add it on a phone, while the relay can’t connect accounts', () => {
    const html = fplAccountCard();
    assert.equal(html, fplLinkCard());
    assert.match(html, /<a class="bet-button primary fpl-bookmark" href="javascript:[^"]+" draggable="true"[^>]*>FPL Draft link<\/a>/);
    assert.match(
      html,
      /data-tip="Drag this green button onto your bookmarks bar, then open draft\.premierleague\.com, sign in, and click the bookmark there"/,
    );
    assert.match(html, /data-action="fpl-link-copy"/);
    assert.match(text(html), /your FPL sign-in never leaves FPL Draft/);
    assert.match(text(html), /On a phone: copy the bookmark/);
  });

  it('shows the team linked on this device, how to make moves, the bookmark to replace an old one with, and unlinking', () => {
    kept.set('draft.fplLink', '2');
    const html = fplLinkCard();
    assert.match(text(html), /FPL Draft team Linked on this device.*Bob FC/s);
    assert.match(text(html), /Make moves on the Manage page or a player’s page/);
    assert.match(html, /class="bet-button primary fpl-bookmark"/);
    assert.match(html, /data-action="fpl-unlink"/);
  });
});
