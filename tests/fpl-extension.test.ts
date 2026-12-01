import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { answer, fromSite, matches, onMessage, type Browser } from '../extension/src/background.ts';
import { confirmer, type Asking, type WindowApi, type WindowPort } from '../extension/src/confirming.ts';
import { whoAmI } from '../extension/src/fpl-page.ts';
import { bridge } from '../extension/src/site.ts';
import { runAction } from '../src/app/actions.ts';
import { dropIndex, moved, movedWithin } from '../src/app/drag-list.ts';
import { askExtension, extensionOutdated, hasExtension, linkFrom, moveResult } from '../src/app/fpl-extension.ts';
import { linkedEntry, linking } from '../src/app/fpl-link.ts';
import { fplAccountCard, fplPanel } from '../src/app/fpl-panel.ts';
import { claimsCard, freeAgentsCard, manage, pageManage, watchlistCard } from '../src/app/pages/manage.ts';
import { fpl, loadTeam } from '../src/app/fpl-account.ts';
import { setData } from '../src/app/state.ts';
import { isMoveRequest, type Handoff } from '../src/shared/fpl-draft-page.ts';
import { answerOf, PRESENT_ATTR, PROTOCOL, requestOf, TO_EXTENSION, type ExtensionRequest } from '../src/shared/fpl-extension.ts';
import { text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

const LEAGUE = 23793;
const SITE = 'https://draft.jostein.net';
const SITES = ['https://draft.jostein.net/*', 'http://localhost/*'];
const OWN = 'companion-id';
const ann = { id: 1, name: 'Ann’s & Co', league_set: [LEAGUE] };
const elsewhere = { id: 99, name: 'Office XI', league_set: [5] };
const account: ExtensionRequest = { kind: 'account', league: LEAGUE, open: true };

// A localStorage that keeps what's set, for the team linked on this device.
const kept = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
});

// Anything else drawing a page touches on the window: every call and property gives itself back.
const anything: unknown = new Proxy(function () {}, {
  get: (_t, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything),
  apply: () => anything,
});

// A tab's window as the page and the companion's script share it: its <html>'s attributes, and
// messages posted to itself, delivered a moment later as the browser does.
function siteWindow(origin = SITE) {
  const target = new EventTarget();
  const attrs = new Map<string, string>();
  const documentElement = { setAttribute: (k: string, v: string) => attrs.set(k, v), getAttribute: (k: string) => attrs.get(k) ?? null };
  const posted: unknown[] = [];
  const own = {
    location: { origin },
    document: { documentElement },
    posted,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    postMessage(data: unknown, to: string) {
      assert.equal(to, origin, 'posted only to the page’s own origin');
      posted.push(data);
      setTimeout(() => target.dispatchEvent(Object.assign(new Event('message'), { data, origin, source: win })));
    },
    // A message from elsewhere: another window, or another origin.
    receive(data: unknown, from: { origin?: string; source?: unknown } = {}) {
      target.dispatchEvent(Object.assign(new Event('message'), { data, origin: from.origin ?? origin, source: from.source ?? win }));
    },
  };
  const win: typeof own = new Proxy(own, { get: (t, key) => (key in t ? t[key as keyof typeof own] : anything) });
  return win;
}

interface BrowserOptions {
  tabs?: Partial<chrome.tabs.Tab>[];
  permitted?: boolean;
  /** Where a tab is once loaded: FPL Draft, or the sign-in it sent you on to. */
  at?: string;
  /** Whether a tab opened for a request finishes loading. */
  loads?: boolean;
  /** What FPL Draft's page answers bootstrap-dynamic with. */
  dynamic?: unknown;
  /** Your squad and waiver claims as FPL Draft has them, and its answer to a move. */
  squad?: number[];
  waivers?: { element_in: number; element_out: number; priority: number; result?: string }[];
  watchlist?: number[];
  trades?: {
    id: number;
    offered_entry: number;
    received_entry: number;
    state: string;
    tradeitem_set: { element_in: number; element_out: number }[];
  }[];
  answer?: [number, string];
  /** The lineup FPL Draft's My team screen reads: player and position. */
  myTeam?: { element: number; position: number }[];
  /** What a function run on the page returns outright, by its name, in place of running it. */
  results?: Record<string, unknown>;
}

const NAMES: Record<number, string> = { 11: 'Raya', 12: 'Saka', 13: 'Palmer', 16: 'Isak', 18: 'Gabriel', 19: 'White' };

// The browser as the background sees it, every tab opened and closed, script run and move sent kept.
function browser(o: BrowserOptions = {}) {
  const seen = {
    created: [] as unknown[],
    removed: [] as number[],
    ran: [] as { tabId: number; world?: string; func: string; args?: unknown[] }[],
    sent: [] as { path: string; body: unknown; method?: string }[],
  };
  const listeners = new Set<(id: number, change: { status?: string }) => void>();
  // FPL Draft's page, where its own fetch answers /api/ signed in.
  const page = async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'DELETE') {
      seen.sent.push({ path: url, body: init.body, method: 'DELETE' });
      return new Response(null, { status: 204 });
    }
    if (init?.method === 'POST') {
      seen.sent.push({ path: url, body: JSON.parse(init.body!) });
      const [status, body] = o.answer ?? [200, '{}'];
      return new Response(body, { status });
    }
    if (url === '/api/bootstrap-dynamic') return Response.json(o.dynamic ?? { player: {}, entries: [elsewhere, ann] });
    if (url === '/api/bootstrap-static')
      return Response.json({
        elements: [
          ...Object.entries(NAMES).map(([id, web_name]) => ({ id: Number(id), web_name, element_type: id === '11' ? 1 : 3 })),
          ...Array.from({ length: 400 }, (_, i) => ({ id: 1000 + i, web_name: `P${1000 + i}`, element_type: i === 0 || i === 11 ? 1 : 2 })),
        ],
      });
    if (url === '/api/draft/entry/1/transactions')
      return Response.json({
        picks: (o.squad ?? [11, 12, 18]).map((element) => ({ element })),
        waivers: o.waivers ?? [],
        watchlist: o.watchlist ?? [],
        trades: o.trades ?? [],
      });
    if (url === '/api/entry/1/my-team' && o.myTeam) return Response.json({ picks: o.myTeam });
    if (url === `/api/league/${LEAGUE}/details`)
      return Response.json({
        league_entries: [
          { entry_id: 1, entry_name: 'Ann’s & Co' },
          { entry_id: 2, entry_name: 'Bob FC' },
        ],
      });
    return new Response('', { status: 404 });
  };
  const api = {
    permissions: { contains: async () => o.permitted ?? true },
    tabs: {
      query: async () => o.tabs ?? [],
      create: async (props: { url: string; active: boolean }) => {
        seen.created.push(props);
        if (o.loads !== false) setTimeout(() => listeners.forEach((l) => l(77, { status: 'complete' })));
        return { id: 77, status: 'loading' };
      },
      get: async (id: number) => ({ id, url: o.at ?? 'https://draft.premierleague.com/en/team/my' }),
      remove: async (id: number) => void seen.removed.push(id),
      onUpdated: { addListener: (l: never) => listeners.add(l), removeListener: (l: never) => listeners.delete(l) },
    },
    scripting: {
      executeScript: async (inj: { target: { tabId: number }; world?: string; func: (...a: never[]) => unknown; args?: never[] }) => {
        seen.ran.push({ tabId: inj.target.tabId, world: inj.world, func: inj.func.name, args: inj.args });
        if (o.results && inj.func.name in o.results) return [{ result: o.results[inj.func.name] }];
        mock.method(globalThis, 'fetch', page);
        return [{ result: await inj.func(...(inj.args ?? [])) }];
      },
    },
  };
  return { api: api as unknown as Browser, seen };
}

// You, in the companion's window: what you were asked, and what you say.
function you(yes = true) {
  const asked: Asking[] = [];
  return { asked, confirm: async (a: Asking) => (asked.push(a), yes) };
}

const fromOurSite = (over: Partial<chrome.runtime.MessageSender> = {}): chrome.runtime.MessageSender => ({
  id: OWN,
  origin: SITE,
  frameId: 0,
  ...over,
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

describe('the messages between the site and the companion', () => {
  it('takes only requests it knows, in their shape', () => {
    assert.deepEqual(requestOf(account), account);
    assert.deepEqual(requestOf({ ...account, extra: 1 }), account);
    for (const bad of [
      null,
      [],
      'account',
      { kind: 'move' },
      { ...account, league: -1 },
      { ...account, league: '1' },
      { ...account, open: 1 },
    ])
      assert.equal(requestOf(bad), null);
  });

  it('takes only answers in their shape, a team’s name cut to length', () => {
    assert.deepEqual(answerOf({ ok: true, signedIn: false }), { ok: true, signedIn: false });
    assert.deepEqual(answerOf({ ok: true, signedIn: true, account: null }), { ok: true, signedIn: true, account: null });
    assert.equal(answerOf({ ok: true, signedIn: true, account: { entry: 1, name: 'x'.repeat(500) } })?.ok, true);
    assert.equal(
      (answerOf({ ok: true, signedIn: true, account: { entry: 1, name: 'x'.repeat(500) } }) as { account: { name: string } }).account.name
        .length,
      100,
    );
    assert.deepEqual(answerOf({ ok: false, error: 'no-tab' }), { ok: false, error: 'no-tab' });
    for (const bad of [
      null,
      { ok: false, error: 'anything' },
      { ok: true },
      { ok: true, signedIn: true, account: { entry: 0, name: 'A' } },
      { ok: 'yes' },
    ])
      assert.equal(answerOf(bad), null);
  });
});

describe('the companion’s background', () => {
  it('listens only to its own script, in the top frame, on the sites its manifest names', () => {
    assert.ok(fromSite(fromOurSite(), OWN, SITES));
    assert.ok(fromSite(fromOurSite({ origin: 'http://localhost:8766' }), OWN, SITES));
    assert.ok(fromSite(fromOurSite({ origin: undefined, url: 'https://draft.jostein.net/#/account' }), OWN, SITES));
    assert.ok(!fromSite(fromOurSite({ id: 'another-extension' }), OWN, SITES));
    assert.ok(!fromSite(fromOurSite({ frameId: 3 }), OWN, SITES));
    assert.ok(!fromSite(fromOurSite({ origin: 'https://draft.jostein.net.evil.example' }), OWN, SITES));
    assert.ok(!fromSite(fromOurSite({ origin: 'http://draft.jostein.net' }), OWN, SITES));
    assert.ok(!fromSite(fromOurSite({ origin: undefined, url: undefined }), OWN, SITES));
    assert.equal(onMessage(account, fromOurSite({ id: 'another-extension' }), browser().api, you().confirm, OWN, SITES), null);
  });

  it('matches a pattern’s port only when it names one', () => {
    assert.ok(matches('http://localhost/*', 'http://localhost:8765/'));
    assert.ok(matches('http://localhost:8766/*', 'http://localhost:8766/x'));
    assert.ok(!matches('http://localhost:8766/*', 'http://localhost:8765/'));
    assert.ok(!matches('https://draft.premierleague.com/', 'https://account.premierleague.com/as/authorize'));
    assert.ok(!matches('*://*/*', 'https://draft.jostein.net/'));
  });

  it('turns down a request it doesn’t know', async () => {
    assert.deepEqual(await onMessage({ kind: 'move', league: LEAGUE }, fromOurSite(), browser().api, you().confirm, OWN, SITES), {
      ok: false,
      error: 'bad-request',
    });
  });

  it('asks FPL Draft’s page already open, in the page’s own world, and leaves the tab be', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    assert.deepEqual(await answer(account, api, you().confirm), { ok: true, signedIn: true, account: { entry: 1, name: 'Ann’s & Co' } });
    assert.deepEqual(seen.ran, [{ tabId: 5, world: 'MAIN', func: 'whoAmI', args: [LEAGUE, false] }]);
    assert.deepEqual(seen.created, []);
    assert.deepEqual(seen.removed, []);
  });

  it('opens FPL Draft in a background tab when none is, if the request lets it, and closes it after', async () => {
    const { api, seen } = browser();
    assert.deepEqual(await answer({ ...account, open: false }, api, you().confirm), { ok: false, error: 'no-tab' });
    assert.deepEqual(seen.created, []);
    assert.deepEqual(await answer(account, api, you().confirm), { ok: true, signedIn: true, account: { entry: 1, name: 'Ann’s & Co' } });
    assert.deepEqual(seen.created, [{ url: 'https://draft.premierleague.com/', active: false }]);
    assert.deepEqual(seen.ran, [{ tabId: 77, world: 'MAIN', func: 'whoAmI', args: [LEAGUE, true] }]);
    assert.deepEqual(seen.removed, [77]);
  });

  it('says you’re not signed in when FPL Draft sent the tab on to the sign-in, without running anything there', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], at: 'https://account.premierleague.com/as/authorize?x=1' });
    assert.deepEqual(await answer(account, api, you().confirm), { ok: true, signedIn: false });
    assert.deepEqual(seen.ran, []);
  });

  it('says when the browser hasn’t let it use FPL Draft', async () => {
    const { api, seen } = browser({ permitted: false, tabs: [{ id: 5, status: 'complete' }] });
    assert.deepEqual(await answer(account, api, you().confirm), { ok: false, error: 'no-permission' });
    assert.deepEqual(seen.ran, []);
  });

  it('gives up on a tab that doesn’t load in time, and closes it', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const { api, seen } = browser({ loads: false });
    const answering = answer(account, api, you().confirm);
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(20_000);
    assert.deepEqual(await answering, { ok: false, error: 'unreachable' });
    assert.deepEqual(seen.removed, [77]);
  });

  it('passes on only an answer in its shape, whatever the page’s script returns', async () => {
    const { api } = browser({
      tabs: [{ id: 5, status: 'complete' }],
      results: { whoAmI: { ok: true, signedIn: true, account: { entry: 'x' }, token: 'secret' } },
    });
    assert.deepEqual(await answer(account, api, you().confirm), { ok: false, error: 'unreachable' });
  });
});

describe('the companion on FPL Draft’s page', () => {
  it('finds the team in the league, says when there’s none, and when no one’s signed in', async () => {
    mock.method(globalThis, 'fetch', async () => Response.json({ player: {}, entries: [elsewhere] }));
    assert.deepEqual(await whoAmI(LEAGUE, false), { ok: true, signedIn: true, account: null });
    mock.method(globalThis, 'fetch', async () => Response.json({ player: null, entries: [] }));
    assert.deepEqual(await whoAmI(LEAGUE, false), { ok: true, signedIn: false });
    mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
    assert.deepEqual(await whoAmI(LEAGUE, false), { ok: false, error: 'unreachable' });
  });

  it('on a page just opened, asks again until its app has set up the sign-in', async () => {
    let calls = 0;
    mock.method(globalThis, 'fetch', async (url: string) => {
      assert.equal(url, '/api/bootstrap-dynamic');
      return Response.json(++calls < 3 ? { player: null } : { player: {}, entries: [ann] });
    });
    mock.timers.enable({ apis: ['setTimeout'] });
    const asking = whoAmI(LEAGUE, true);
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setImmediate(r));
      mock.timers.tick(1000);
    }
    assert.deepEqual(await asking, { ok: true, signedIn: true, account: { entry: 1, name: 'Ann’s & Co' } });
    assert.equal(calls, 3);
  });
});

describe('the companion’s script on this site', () => {
  it('marks the page, and passes the page’s requests on and the answers back', async () => {
    const win = siteWindow();
    const sent: unknown[] = [];
    bridge(win as unknown as Window, async (r) => (sent.push(r), { ok: true, signedIn: false }));
    assert.equal(win.document.documentElement.getAttribute(PRESENT_ATTR), String(PROTOCOL));
    win.postMessage({ type: TO_EXTENSION, id: 'q1', request: account }, SITE);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(sent, [account]);
    assert.deepEqual(win.posted.at(-1), { type: 'draft-companion:answer', id: 'q1', answer: { ok: true, signedIn: false } });
  });

  it('ignores messages from other windows and origins, and anything not a request', async () => {
    const win = siteWindow();
    const sent: unknown[] = [];
    bridge(win as unknown as Window, async (r) => (sent.push(r), {}));
    const request = { type: TO_EXTENSION, id: 'q1', request: account };
    win.receive(request, { source: {} });
    win.receive(request, { origin: 'https://evil.example' });
    win.receive({ type: TO_EXTENSION, id: '<script>', request: account });
    win.receive({ type: 'other', id: 'q1', request: account });
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(sent, []);
    assert.deepEqual(win.posted, []);
    win.receive({ type: TO_EXTENSION, id: 'q2', request: { kind: 'move' } });
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(sent, []);
    assert.deepEqual(win.posted, [{ type: 'draft-companion:answer', id: 'q2', answer: { ok: false, error: 'bad-request' } }]);
  });
});

describe('the site’s side of the companion', () => {
  let win: ReturnType<typeof siteWindow>;
  beforeEach(() => {
    win = siteWindow();
    drawIntoNothing({ documentElement: win.document.documentElement });
    Object.assign(globalThis, { window: win });
    Object.assign(globalThis.location, { origin: SITE });
    setData(season());
    fpl.status = { available: false, mock: false };
    kept.clear();
    linking.note = null;
  });

  it('knows the companion is there from the mark its script puts on the page, and whether it speaks this page’s protocol', () => {
    assert.equal(hasExtension(), false);
    assert.match(text(fplAccountCard()), /With the Draft League companion, a browser extension/);
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    assert.equal(hasExtension(), true);
    assert.equal(extensionOutdated(), false);
    assert.match(fplAccountCard(), /data-action="fpl-ext-link"[^>]*>Link my team</);
    // The steps, the first ticked.
    assert.match(fplAccountCard(), /<li class="done"><b>Add the extension\.<\/b> Done\.<\/li><li><b>Sign in to FPL Draft<\/b>/);
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL + 1));
    assert.equal(extensionOutdated(), true);
    assert.match(text(fplAccountCard()), /doesn’t match the site: update it/);
  });

  it('asks the companion through its script, all the way to FPL Draft’s page, and links the team it says is yours', async () => {
    const { api } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    const a = await askExtension(account);
    assert.deepEqual(a, { ok: true, signedIn: true, account: { entry: 1, name: 'Ann’s & Co' } });
    linkFrom(a);
    assert.equal(linkedEntry(), 1);
    assert.deepEqual(linking.note, { text: 'Linked to Ann’s & Co.', ok: true });
    const card = text(fplAccountCard());
    assert.match(card, /Linked with the Draft League companion/);
    assert.match(card, /Check again.*Unlink/s);
  });

  it('gives up when no answer comes, as when the companion’s gone', async () => {
    assert.deepEqual(await askExtension(account, 10), { ok: false, error: 'unreachable' });
    assert.equal(win.posted.length, 1);
  });

  it('says why linking didn’t, and keeps no team', () => {
    linkFrom({ ok: true, signedIn: false });
    assert.match(linking.note!.text, /not signed in to FPL Draft/);
    linkFrom({ ok: true, signedIn: true, account: null });
    assert.match(linking.note!.text, /no team in this league/);
    linkFrom({ ok: true, signedIn: true, account: { entry: 99, name: 'Office XI' } });
    assert.match(linking.note!.text, /no team in this league/);
    linkFrom({ ok: false, error: 'no-permission' });
    assert.match(linking.note!.text, /allow it on draft\.premierleague\.com/);
    assert.equal(linkedEntry(), null);
  });
});

describe('a move through the companion', () => {
  const sign: ExtensionRequest = { kind: 'move', league: LEAGUE, move: { kind: 'free-agent', in: 16, out: 12 }, open: true };

  it('takes a move only in a shape FPL Draft could take', () => {
    assert.deepEqual(requestOf(sign), sign);
    assert.deepEqual(requestOf({ ...sign, move: { kind: 'lineup', picks: [1, 2, 3] } })?.kind, 'move');
    for (const move of [
      null,
      { kind: 'free-agent', in: 16 },
      { kind: 'waiver', in: 16, out: '12' },
      { kind: 'trade', to: 2, give: [], get: [13] },
      { kind: 'trade', to: 2, give: [1, 2, 3, 4, 5, 6], get: [13] },
      { kind: 'lineup', picks: Array.from({ length: 16 }, (_, i) => i + 1) },
      { kind: 'sell-everyone' },
    ])
      assert.equal(requestOf({ ...sign, move }), null, JSON.stringify(move));
    assert.deepEqual(answerOf({ ok: true, outcome: 'made', words: 'Sign Isak', entry: 1, after: 'transfers' }), {
      ok: true,
      outcome: 'made',
      words: 'Sign Isak',
      entry: 1,
      after: 'transfers',
    });
    assert.equal(answerOf({ ok: true, outcome: 'made', words: 'Sign Isak', entry: 1, after: 'anywhere' }), null);
    assert.deepEqual(answerOf({ ok: true, outcome: 'cancelled' }), { ok: true, outcome: 'cancelled' });
  });

  it('checks a signing on FPL Draft’s page, asks you about it in FPL Draft’s names, as it can’t be undone, and sends what FPL Draft’s own screen sends once you say yes', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    const me = you(true);
    assert.deepEqual(await answer(sign, api, me.confirm), {
      ok: true,
      outcome: 'made',
      words: 'Sign Isak, dropping Saka',
      entry: 1,
      after: 'transfers',
    });
    assert.deepEqual(me.asked, [{ words: 'Sign Isak, dropping Saka', team: 'Ann’s & Co' }]);
    assert.deepEqual(
      seen.ran.map((r) => [r.func, r.world]),
      [
        ['whoAmI', 'MAIN'],
        ['planMove', 'MAIN'],
        ['sendMove', 'MAIN'],
      ],
    );
    assert.deepEqual(seen.sent, [{ path: '/api/draft/entry/1/free-agency', body: [{ element_in: 16, element_out: 12 }] }]);
  });

  it('adds a waiver claim after those already made, without asking again, as a claim can be taken out', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], waivers: [{ element_in: 13, element_out: 18, priority: 1 }] });
    const me = you(true);
    const claim: ExtensionRequest = { ...sign, move: { kind: 'waiver', in: 16, out: 12 } };
    const a = await answer(claim, api, me.confirm);
    assert.match((a as { words: string }).words, /^Waiver claim 2: Isak for Saka, after your other claim/);
    assert.deepEqual(me.asked, []);
    assert.deepEqual(seen.sent[0].body, [
      { element_in: 13, element_out: 18, priority: 1 },
      { element_in: 16, element_out: 12, priority: 2 },
    ]);
  });

  it('reads your waiver claims in order, and puts them in another order or takes some out, but only those FPL Draft has', async () => {
    const waivers = [
      { element_in: 13, element_out: 18, priority: 2 },
      { element_in: 16, element_out: 12, priority: 1 },
    ];
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], waivers });
    const read: ExtensionRequest = { kind: 'team', league: LEAGUE, open: true };
    assert.deepEqual(await answer(read, api, you().confirm), {
      ok: true,
      team: {
        lineup: [],
        claims: [
          { in: 16, out: 12 },
          { in: 13, out: 18 },
        ],
        watchlist: [],
        trades: [],
      },
    });
    assert.equal(seen.sent.length, 0);
    const reorder: ExtensionRequest = {
      ...sign,
      move: {
        kind: 'claims',
        claims: [
          { in: 13, out: 18 },
          { in: 16, out: 12 },
        ],
      },
    };
    const me = you(true);
    assert.equal((await answer(reorder, api, me.confirm)).ok, true);
    assert.deepEqual(me.asked, []);
    assert.deepEqual(seen.sent.at(-1), {
      path: '/api/draft/entry/1/waivers',
      body: [
        { element_in: 13, element_out: 18, priority: 1 },
        { element_in: 16, element_out: 12, priority: 2 },
      ],
    });
    const out = await answer({ ...sign, move: { kind: 'claims', claims: [] } }, api, me.confirm);
    assert.equal((out as { words: string }).words, 'No waiver claims: every one taken out');
    assert.deepEqual(seen.sent.at(-1)!.body, []);
    for (const claims of [
      [{ in: 19, out: 18 }], // not a claim FPL Draft has
      [{ in: 13, out: 12 }], // its player for another
      [
        { in: 16, out: 12 },
        { in: 16, out: 12 },
      ],
    ]) {
      const before: number = seen.sent.length;
      const a = await answer({ ...sign, move: { kind: 'claims', claims } }, api, me.confirm);
      assert.match((a as { message: string }).message, /aren’t yours as FPL Draft has them/, JSON.stringify(claims));
      assert.equal(seen.sent.length, before);
    }
  });

  it('sends nothing when you say no, or close the window', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    assert.deepEqual(await answer(sign, api, you(false).confirm), { ok: true, outcome: 'cancelled' });
    assert.deepEqual(seen.sent, []);
  });

  it('asks nothing of you for a move that doesn’t fit your squad as FPL Draft has it', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], squad: [11, 18] });
    const me = you(true);
    const a = await answer(sign, api, me.confirm);
    assert.equal(a.ok && 'outcome' in a && a.outcome, 'refused');
    assert.match((a as { message: string }).message, /doesn’t fit your squad/);
    assert.deepEqual(me.asked, []);
    assert.deepEqual(seen.sent, []);
  });

  it('says you’re not signed in, without planning anything', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], dynamic: { player: null } });
    const a = await answer(sign, api, you().confirm);
    assert.match((a as { message: string }).message, /not signed in to FPL Draft/);
    assert.deepEqual(
      seen.ran.map((r) => r.func),
      ['whoAmI'],
    );
  });

  it('says what FPL Draft said when it won’t make it', async () => {
    const { api } = browser({ tabs: [{ id: 5, status: 'complete' }], answer: [400, '{"detail":"Free agency is not open"}'] });
    assert.deepEqual(await answer(sign, api, you().confirm), {
      ok: true,
      outcome: 'refused',
      message: 'FPL Draft didn’t make it: detail : Free agency is not open',
    });
  });

  it('sends nothing but the requests a move may be, whatever the page planned', async () => {
    const plan = { ok: true, entry: { id: 1, name: 'Ann’s & Co' }, words: 'Sign Isak', body: {}, after: 'transfers' };
    for (const path of ['/api/draft/entry/1/delete-account', 'https://evil.example/api/entry/1/my-team', '/api/entry/1/my-team?x']) {
      const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], results: { planMove: { ...plan, path } } });
      const me = you(true);
      assert.deepEqual(await answer(sign, api, me.confirm), { ok: false, error: 'unreachable' });
      assert.deepEqual(me.asked, []);
      assert.deepEqual(seen.sent, []);
    }
  });

  it('keeps a tab it opened until you’ve answered, then closes it', async () => {
    const { api, seen } = browser();
    let removedWhenAsked: number[] = [];
    await answer(sign, api, async () => ((removedWhenAsked = [...seen.removed]), true));
    assert.deepEqual(removedWhenAsked, []);
    assert.deepEqual(seen.removed, [77]);
    assert.equal(seen.sent.length, 1);
  });
});

describe('the companion’s window that asks about a move', () => {
  const PAGE = 'chrome-extension://companion-id/confirm.html';

  // The browser's windows, and ports from the window as the background gets them.
  function windows() {
    const seen = { created: [] as { url?: string; type?: string }[], removed: [] as number[] };
    const api = {
      windows: {
        create: async (o: { url?: string; type?: string }) => (seen.created.push(o), { id: 40 }),
        remove: async (id: number) => void seen.removed.push(id),
      },
      runtime: { id: OWN, getURL: (p: string) => `chrome-extension://${OWN}/${p}`, getPlatformInfo: async () => ({}) },
    } as unknown as WindowApi;
    const port = (url: string, over: Partial<{ name: string; id: string }> = {}) => {
      const got: unknown[] = [];
      const on = { message: [] as ((m: unknown) => void)[], disconnect: [] as (() => void)[] };
      const p = {
        name: over.name ?? 'confirm',
        sender: { id: over.id ?? OWN, url },
        got,
        disconnected: false,
        postMessage: (m: unknown) => got.push(m),
        disconnect: () => (p.disconnected = true),
        onMessage: { addListener: (l: (m: unknown) => void) => on.message.push(l) },
        onDisconnect: { addListener: (l: () => void) => on.disconnect.push(l) },
        say: (m: unknown) => on.message.forEach((l) => l(m)),
        close: () => on.disconnect.forEach((l) => l()),
      };
      return p;
    };
    return { api, seen, port };
  }

  const asking = { words: 'Sign Isak, dropping Saka', team: 'Ann’s & Co' };
  const opened = async (w: ReturnType<typeof windows>) => {
    await new Promise((r) => setImmediate(r));
    return w.seen.created[0].url!;
  };

  it('opens a window of its own for the move, shows it there, and takes your yes from there only', async () => {
    const w = windows();
    const { ask, connect } = confirmer(w.api);
    const answering = ask(asking);
    const url = await opened(w);
    assert.match(url, new RegExp(`^${PAGE}#[\\w-]+$`));
    assert.equal(w.seen.created[0].type, 'popup');
    // Another extension, another page, or a port of another name gets nothing.
    for (const p of [w.port(url, { id: 'another' }), w.port('https://draft.jostein.net/#x'), w.port(url, { name: 'other' })]) {
      connect(p as unknown as WindowPort);
      assert.ok(p.disconnected);
      assert.deepEqual(p.got, []);
    }
    const p = w.port(url);
    connect(p as unknown as WindowPort);
    assert.deepEqual(p.got, [asking]);
    p.say({ yes: true });
    assert.equal(await answering, true);
    assert.deepEqual(w.seen.removed, [40]);
  });

  it('takes closing the window, or anything but a yes, as a no', async () => {
    for (const end of [(p: { close: () => void }) => p.close(), (p: { say: (m: unknown) => void }) => p.say({ yes: 'yes' })]) {
      const w = windows();
      const { ask, connect } = confirmer(w.api);
      const answering = ask(asking);
      const p = w.port(await opened(w));
      connect(p as unknown as WindowPort);
      end(p);
      assert.equal(await answering, false);
    }
  });

  it('gives up after a while, and tells a window opened later that the move’s gone', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const w = windows();
    const { ask, connect } = confirmer(w.api, 1000);
    const answering = ask(asking);
    const url = await opened(w);
    mock.timers.tick(1000);
    assert.equal(await answering, false);
    const p = w.port(url);
    connect(p as unknown as WindowPort);
    assert.deepEqual(p.got, [{ gone: true }]);
  });
});

describe('the site’s moves through the companion', () => {
  let win: ReturnType<typeof siteWindow>;
  beforeEach(() => {
    win = siteWindow();
    drawIntoNothing({ documentElement: win.document.documentElement });
    Object.assign(globalThis, { window: win });
    Object.assign(globalThis.location, { origin: SITE });
    const d = season();
    d.meta.leagueId = LEAGUE;
    setData(d);
    Object.assign(fpl, {
      status: { available: false, mock: false },
      flow: null,
      confirm: null,
      result: null,
      busy: false,
      pending: null,
      order: null,
      readingTeam: false,
      teamProblem: null,
      watchlist: null,
      watchOrder: null,
      watchAvailable: false,
    });
    kept.clear();
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
  });

  const act = (action: string, value = '') => runAction({ dataset: { action, value } } as unknown as HTMLElement);

  it('confirms here, then has the companion make it, and says what came of it', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    const me = you(true);
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, me.confirm, OWN, SITES)!);
    act('fpl-start', 'sign:16');
    act('fpl-other', '12');
    const confirming = text(fplPanel());
    assert.match(confirming, /Sign Isak, dropping Saka.*asks you once more in a window of its own/s);
    assert.doesNotMatch(fplPanel(), /Open FPL Draft/);
    act('fpl-confirm');
    assert.match(fplPanel(), /Waiting for the companion…/);
    while (fpl.busy || fpl.readingTeam) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(seen.sent, [{ path: '/api/draft/entry/1/free-agency', body: [{ element_in: 16, element_out: 12 }] }]);
    assert.match(text(fplPanel()), /Done.*Sign Isak, dropping Saka/s);
  });

  it('says a waiver claim goes after those already made, until the companion has read them', () => {
    fpl.readingTeam = true; // not read yet
    act('fpl-start', 'claim:16');
    act('fpl-other', '12');
    assert.match(text(fplPanel()), /Waiver claim: Isak for Saka, after any you’ve already made.*then makes it on FPL Draft/s);
    assert.match(text(claimsCard()), /Your waiver claims Reading it from FPL Draft…/);
  });

  it('reads your waiver claims from FPL Draft, lets you put them in order, and saves the order as one move, with no more to confirm', async () => {
    const waivers = [
      { element_in: 16, element_out: 12, priority: 1 },
      { element_in: 13, element_out: 18, priority: 2 },
    ];
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], waivers });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    await loadTeam();
    assert.deepEqual(fpl.pending, {
      claims: [
        { in: 16, out: 12 },
        { in: 13, out: 18 },
      ],
      trades: [],
    });
    assert.deepEqual(fpl.watchlist, []);
    assert.match(text(claimsCard()), /1 Isak for Saka.*2 Palmer for Gabriel/s);
    assert.doesNotMatch(claimsCard(), /fpl-list-save/);
    act('fpl-claim', 'down:0');
    assert.match(text(claimsCard()), /1 Palmer for Gabriel.*2 Isak for Saka.*Save this order/s);
    assert.equal(fpl.confirm, null); // nothing until it's saved
    act('fpl-claims-undo');
    assert.doesNotMatch(claimsCard(), /fpl-list-save/);
    act('fpl-claim', 'down:0');
    act('fpl-claims-save');
    assert.equal(fpl.confirm, null); // saving is the confirmation
    while (fpl.busy || fpl.readingTeam) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(
      seen.sent.map((x) => x.body),
      [
        [
          { element_in: 13, element_out: 18, priority: 1 },
          { element_in: 16, element_out: 12, priority: 2 },
        ],
      ],
    );
    assert.match(text(fplPanel()), /Done.*Waiver claims in this order: 1 Palmer for Gabriel, 2 Isak for Saka/s);
  });

  it('says why it couldn’t read your claims, with a way to try again', async () => {
    const { api } = browser({ tabs: [{ id: 5, status: 'complete' }], dynamic: { player: null } });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    await loadTeam();
    assert.match(text(claimsCard()), /Couldn’t read it from FPL Draft/);
    assert.match(fpl.teamProblem!, /not signed in to FPL Draft/);
  });

  it('says why a move wasn’t made', () => {
    assert.deepEqual(moveResult({ ok: true, outcome: 'cancelled' }), {
      ok: false,
      message: 'You cancelled it in the companion’s window, so nothing changed.',
    });
    assert.deepEqual(moveResult({ ok: true, outcome: 'refused', message: 'No' }), { ok: false, message: 'No' });
    assert.match(moveResult({ ok: false, error: 'unreachable' }).message, /didn’t answer in time/);
    assert.match(moveResult({ ok: true, signedIn: false }).message, /didn’t answer in time/);
  });
});

describe('trades and the watchlist through the companion', () => {
  const move = (m: unknown): ExtensionRequest => ({ kind: 'move', league: LEAGUE, move: m as Handoff, open: true });
  // Bob (2) offers Palmer for Ann's Saka; Ann offered Cy (3) Raya for Watkins; an old one was rejected.
  const trades = [
    { id: 7, offered_entry: 2, received_entry: 1, state: 'o', tradeitem_set: [{ element_in: 12, element_out: 13 }] },
    { id: 8, offered_entry: 1, received_entry: 3, state: 'o', tradeitem_set: [{ element_in: 17, element_out: 11 }] },
    { id: 9, offered_entry: 3, received_entry: 1, state: 'a', tradeitem_set: [{ element_in: 18, element_out: 15 }] },
    { id: 5, offered_entry: 2, received_entry: 1, state: 'r', tradeitem_set: [{ element_in: 12, element_out: 16 }] },
  ];

  it('reads your open trades from your side, and your watchlist in order', async () => {
    const { api } = browser({ tabs: [{ id: 5, status: 'complete' }], trades, watchlist: [16, 13] });
    const a = await answer({ kind: 'team', league: LEAGUE, open: true }, api, you().confirm);
    assert.deepEqual((a as { team: unknown }).team, {
      lineup: [],
      claims: [],
      watchlist: [16, 13],
      trades: [
        { id: 7, from: 2, to: 1, give: [13], get: [12], accepted: false },
        { id: 8, from: 1, to: 3, give: [11], get: [17], accepted: false },
        { id: 9, from: 3, to: 1, give: [15], get: [18], accepted: true },
      ],
    });
  });

  it('accepts an offer to you as FPL Draft’s own screen does, once you say yes in its window, as it can’t be undone', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], trades });
    const me = you(true);
    const a = await answer(move({ kind: 'respond', trade: 7, answer: 'accept' }), api, me.confirm);
    assert.deepEqual(me.asked, [{ words: 'Accept Bob FC’s offer: you get Palmer for Saka', team: 'Ann’s & Co' }]);
    assert.equal((a as { outcome: string }).outcome, 'made');
    assert.deepEqual(seen.sent, [{ path: '/api/draft/entry/1/trade/7/accept', body: {} }]);
    const no = browser({ tabs: [{ id: 5, status: 'complete' }], trades });
    assert.deepEqual(await answer(move({ kind: 'respond', trade: 7, answer: 'accept' }), no.api, you(false).confirm), {
      ok: true,
      outcome: 'cancelled',
    });
    assert.deepEqual(no.seen.sent, []);
  });

  it('rejects an offer to you, and withdraws one of yours, with FPL Draft’s DELETEs and nothing more to ask', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], trades });
    const me = you(true);
    const rejected = await answer(move({ kind: 'respond', trade: 7, answer: 'reject' }), api, me.confirm);
    assert.equal((rejected as { words: string }).words, 'Reject Bob FC’s offer of Palmer for Saka');
    const withdrawn = await answer(move({ kind: 'respond', trade: 8, answer: 'withdraw' }), api, me.confirm);
    assert.match((withdrawn as { words: string }).words, /^Withdraw your offer to/);
    assert.deepEqual(me.asked, []);
    assert.deepEqual(seen.sent, [
      { path: '/api/draft/entry/1/trade/7/reject', body: undefined, method: 'DELETE' },
      { path: '/api/draft/entry/1/trade/8/withdraw', body: undefined, method: 'DELETE' },
    ]);
  });

  it('answers only an offer still open, on your side of it', async () => {
    for (const [trade, ans] of [
      [8, 'accept'], // your own offer
      [7, 'withdraw'], // Bob's
      [9, 'reject'], // accepted already
      [5, 'accept'], // rejected long since
      [99, 'accept'], // none such
    ] as const) {
      const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], trades });
      const a = await answer(move({ kind: 'respond', trade, answer: ans }), api, you().confirm);
      assert.match((a as { message: string }).message, /isn’t open to you/, `${trade} ${ans}`);
      assert.deepEqual(seen.sent, []);
    }
  });

  it('saves your watchlist whole, in order, as FPL Draft’s own screen does, but only with players FPL Draft knows', async () => {
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    const a = await answer(move({ kind: 'watchlist', players: [16, 13] }), api, you().confirm);
    assert.equal((a as { words: string }).words, 'Watchlist in this order: Isak, Palmer');
    assert.deepEqual(seen.sent, [
      {
        path: '/api/watchlist/1',
        body: [
          { element: 16, priority: 1 },
          { element: 13, priority: 2 },
        ],
      },
    ]);
    const unknown = await answer(move({ kind: 'watchlist', players: [16, 999] }), api, you().confirm);
    assert.match((unknown as { message: string }).message, /doesn’t know/);
    assert.equal(seen.sent.length, 1);
  });

  it('counts only the claims FPL Draft has still to process, not those it already has', async () => {
    const waivers = [
      { element_in: 13, element_out: 18, priority: 1, result: 'a' }, // went through last week
      { element_in: 15, element_out: 11, priority: 2, result: 'di' }, // turned down
      { element_in: 16, element_out: 12, priority: 1, result: 'p' },
    ];
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], waivers });
    const read = await answer({ kind: 'team', league: LEAGUE, open: true }, api, you().confirm);
    assert.deepEqual((read as { team: { claims: unknown } }).team.claims, [{ in: 16, out: 12 }]);
    const added = await answer(move({ kind: 'waiver', in: 19, out: 18 }), api, you().confirm);
    assert.match((added as { words: string }).words, /^Waiver claim 2: White for Gabriel, after your other claim/);
    assert.deepEqual(seen.sent[0].body, [
      { element_in: 16, element_out: 12, priority: 1 },
      { element_in: 19, element_out: 18, priority: 2 },
    ]);
  });

  it('reads your lineup as FPL Draft’s My team screen has it, in its positions’ order', async () => {
    const squad = Array.from({ length: 15 }, (_, i) => 1000 + i);
    const myTeam = squad.map((element, i) => ({ element, position: 15 - i }));
    const { api } = browser({ tabs: [{ id: 5, status: 'complete' }], myTeam });
    const read = await answer({ kind: 'team', league: LEAGUE, open: true }, api, you().confirm);
    assert.deepEqual((read as { team: { lineup: number[] } }).team.lineup, [...squad].reverse());
  });

  it('reads and saves a watchlist of hundreds, as FPL Draft’s own can be', async () => {
    const many = Array.from({ length: 300 }, (_, i) => 1000 + i);
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], watchlist: many });
    const read = await answer({ kind: 'team', league: LEAGUE, open: true }, api, you().confirm);
    assert.equal((read as { team: { watchlist: number[] } }).team.watchlist.length, 300);
    assert.deepEqual(answerOf(read), read);
    await answer(move({ kind: 'watchlist', players: [...many, 16] }), api, you().confirm);
    assert.equal((seen.sent[0].body as unknown[]).length, 301);
  });

  it('puts a lineup in the order FPL Draft takes it, as FPL Draft has the players’ positions', async () => {
    // 1000 and 1011 goalkeepers, the rest defenders: the XI's keeper given last, the bench's first.
    const squad = Array.from({ length: 15 }, (_, i) => 1000 + i);
    const picks = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1000, 1012, 1013, 1014, 1011];
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }], squad });
    await answer(move({ kind: 'lineup', picks }), api, you().confirm);
    const sent = (seen.sent[0].body as { picks: { element: number; position: number }[] }).picks;
    assert.deepEqual(
      sent.map((p) => p.element),
      [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014],
    );
    assert.deepEqual(
      sent.map((p) => p.position),
      Array.from({ length: 15 }, (_, i) => i + 1),
    );
  });

  it('sends a DELETE only to reject or withdraw a trade, and only the requests a move may be', () => {
    assert.ok(isMoveRequest('DELETE', '/api/draft/entry/1/trade/7/reject'));
    assert.ok(isMoveRequest('POST', '/api/draft/entry/1/trade/7/accept'));
    assert.ok(isMoveRequest('POST', '/api/watchlist/1'));
    assert.ok(!isMoveRequest('DELETE', '/api/draft/entry/1/trade/7/accept'));
    assert.ok(!isMoveRequest('POST', '/api/draft/entry/1/trade/7/reject'));
    assert.ok(!isMoveRequest('DELETE', '/api/draft/entry/1/waivers'));
    assert.ok(!isMoveRequest('PUT', '/api/watchlist/1'));
    assert.ok(!isMoveRequest('POST', '/api/watchlist/1/../../entry/1'));
  });
});

describe('the Manage page', () => {
  let win: ReturnType<typeof siteWindow>;
  beforeEach(() => {
    win = siteWindow();
    drawIntoNothing({ documentElement: win.document.documentElement });
    Object.assign(globalThis, { window: win });
    Object.assign(globalThis.location, { origin: SITE });
    const d = season();
    d.meta.leagueId = LEAGUE;
    d.meta.nextWaivers = new Date(Date.now() + 3600_000).toISOString();
    setData(d);
    Object.assign(fpl, {
      status: { available: false, mock: false },
      flow: null,
      confirm: null,
      result: null,
      busy: false,
      pending: null,
      order: null,
      readingTeam: true, // nothing read unless a test says so
      teamProblem: null,
      watchlist: null,
      watchOrder: null,
      watchAvailable: false,
    });
    kept.clear();
    manage.pos = '';
  });

  const act = (action: string, value = '') => runAction({ dataset: { action, value } } as unknown as HTMLElement);
  const page = (tab: string) => {
    const v = pageManage({ page: 'manage', tab });
    return { ...v, all: `${v.body}` };
  };

  it('asks you to link your team first', () => {
    assert.match(text(page('lineup').body), /Link your FPL Draft team first.*Account page/s);
  });

  it('has your team’s lineup, next weeks, free agents, waivers, trades and watchlist, with how many offers wait for you', () => {
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    fpl.pending = { claims: [], trades: [{ id: 7, from: 2, to: 1, give: [13], get: [12], accepted: false }] };
    const v = page('trades');
    assert.deepEqual(
      v.header!.tabs!.map((t) => t.href),
      ['#/manage', '#/manage/next', '#/manage/players', '#/manage/waivers', '#/manage/trades', '#/manage/watchlist'],
    );
    assert.match(v.header!.tabs![4].label, /Trades <span class="tab-count">1</);
    assert.match(text(v.body), /Offered to you .*From Bob/s);
  });

  it('lists the free agents by expected points, by position, to claim before waivers are processed, and on the watchlist with a tap', async () => {
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    const d = season();
    d.meta.leagueId = LEAGUE;
    d.meta.nextWaivers = new Date(Date.now() + 3600_000).toISOString();
    d.players[16].ep = 2;
    d.players[19].ep = 5;
    setData(d);
    fpl.pending = { claims: [{ in: 16, out: 12 }], trades: [] };
    fpl.watchlist = [];
    const html = freeAgentsCard();
    assert.match(text(html), /White.*Isak/s); // White expects more
    assert.match(html, /data-value="claim:19">Claim</);
    assert.match(text(html), /Isak.*Claimed/s);
    d.players[19].locked = true;
    setData(d);
    assert.match(text(freeAgentsCard()), /White.*Locked/s);
    assert.doesNotMatch(freeAgentsCard(), /data-value="claim:19"/);
    act('manage-pos', 'FWD');
    assert.doesNotMatch(text(freeAgentsCard()), /White/);
    // On the watchlist at once, through the companion: nothing more to confirm.
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    act('fpl-watch', '16');
    while (fpl.busy) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(seen.sent, [{ path: '/api/watchlist/1', body: [{ element: 16, priority: 1 }] }]);
    assert.deepEqual(fpl.watchlist, [16]);
    assert.match(freeAgentsCard(), /aria-pressed="true"[^>]*>★/);
    assert.equal(fpl.result, null);
  });

  it('sorts the free agents by what you pick, showing it in each row', () => {
    kept.set('draft.fplLink', '1');
    const d = season();
    d.meta.leagueId = LEAGUE;
    d.players[16].xs = [4.2, 0.3, 30];
    d.players[19].xs = [0.5, 2.1, 25];
    setData(d);
    act('manage-sort', 'xg');
    const html = text(freeAgentsCard());
    assert.match(html, /Isak.*4\.20 xG.*White.*0\.50 xG/s);
    act('manage-sort', 'xa');
    assert.match(text(freeAgentsCard()), /White.*2\.10 xA.*Isak/s);
    act('manage-sort', 'nonsense');
    assert.equal(manage.sort, 'xa');
    // In a dropdown, in groups, the sort picked selected.
    const picker = freeAgentsCard();
    assert.match(picker, /<select data-action="manage-sort" aria-label="Sort by">/);
    assert.match(
      picker,
      /<optgroup label="Projected">.*<optgroup label="Season so far">.*<optgroup label="Per 90 minutes">.*<optgroup label="Other">/s,
    );
    assert.match(picker, /<option value="xa" selected>xA</);
    manage.sort = 'xp';
  });

  it('shows claims past the waiver deadline as waiting to be processed, with nothing to change', () => {
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    fpl.pending = { claims: [{ in: 16, out: 12 }], trades: [] };
    assert.match(claimsCard(), /data-action="fpl-claim"/);
    const d = season();
    d.meta.leagueId = LEAGUE;
    d.meta.nextWaivers = new Date(Date.now() - 60_000).toISOString();
    setData(d);
    assert.match(text(claimsCard()), /Waivers have closed: FPL Draft processes these next.*Isak for Saka/s);
    assert.doesNotMatch(claimsCard(), /data-action="fpl-claim"/);
  });

  it('puts the watchlist in another order by dragging or with its buttons, each saved at once, one after another', async () => {
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    fpl.watchlist = [16, 13, 18];
    const html = watchlistCard();
    assert.match(html, /data-drag-list="fpl-watch-drag"/);
    assert.match(html, /data-drag-handle/);
    assert.doesNotMatch(html, /Save watchlist/);
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    act('fpl-watch-drag', '0:2'); // Isak to the end
    assert.match(text(watchlistCard()), /Saving….*1 ⠿ Palmer.*2 ⠿ Gabriel.*3 ⠿ Isak/s); // shown at once
    act('fpl-watch-move', 'remove:0'); // Palmer out, while the first is saving
    while (fpl.busy) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(
      seen.sent.map((x) => (x.body as { element: number }[]).map((w) => w.element)),
      [
        [13, 18, 16],
        [18, 16],
      ],
    );
    assert.deepEqual(fpl.watchlist, [18, 16]);
    assert.equal(fpl.watchOrder, null);
  });

  it('shows only those available now, as FPL Draft’s Show available, and moves them among the rest', async () => {
    kept.set('draft.fplLink', '1');
    win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
    const d = season();
    d.meta.leagueId = LEAGUE;
    setData(d);
    fpl.watchlist = [16, 13, 19, 18]; // Palmer is Bob's and Gabriel Ann's
    assert.match(text(watchlistCard()), /4 · drag.*Isak.*Palmer.*White.*Gabriel/s);
    act('fpl-watch-available');
    const shown = text(watchlistCard());
    assert.match(shown, /2 of 4 · drag.*1 ⠿ Isak.*2 ⠿ White/s);
    assert.doesNotMatch(shown, /Palmer|Gabriel/);
    const { api, seen } = browser({ tabs: [{ id: 5, status: 'complete' }] });
    bridge(win as unknown as Window, (r) => onMessage(r, fromOurSite(), api, you().confirm, OWN, SITES)!);
    act('fpl-watch-drag', '1:0'); // White above Isak
    while (fpl.busy) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(
      (seen.sent[0].body as { element: number }[]).map((w) => w.element),
      [19, 16, 13, 18],
    );
    act('fpl-watch-available');
    assert.equal(fpl.watchAvailable, false);
  });

  it('asks for the companion, even with a team linked before, as nothing’s made without it', () => {
    kept.set('draft.fplLink', '1');
    assert.match(
      text(page('trades').body),
      /With the Draft League companion, a browser extension, link your FPL Draft team on the Account page/,
    );
  });
});

describe('dragging a list into order', () => {
  it('drops a row where its middle passes the others’ middles', () => {
    const middles = [10, 30, 50, 70]; // rows 20 high
    assert.equal(dropIndex(middles, 0, 10), 0); // not moved
    assert.equal(dropIndex(middles, 0, 35), 1); // past the next one's middle
    assert.equal(dropIndex(middles, 0, 90), 3); // past them all
    assert.equal(dropIndex(middles, 3, 45), 2);
    assert.equal(dropIndex(middles, 3, 5), 0);
    assert.equal(dropIndex(middles, 1, 29), 1);
  });

  it('moves the row, keeping the rest in order', () => {
    assert.deepEqual(moved([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
    assert.deepEqual(moved([1, 2, 3, 4], 3, 0), [4, 1, 2, 3]);
  });

  it('moves a row among those shown, those hidden staying put among the rest', () => {
    const all = [1, 2, 3, 4, 5]; // 2 and 4 hidden
    const shown = [1, 3, 5];
    assert.deepEqual(movedWithin(all, shown, 0, 2), [2, 3, 4, 5, 1]); // 1 down past 5
    assert.deepEqual(movedWithin(all, shown, 2, 0), [5, 1, 2, 3, 4]); // 5 up before 1
    assert.deepEqual(movedWithin(all, shown, 0, 1), [2, 3, 1, 4, 5]); // 1 just after 3
    assert.deepEqual(movedWithin(all, shown, 1, 1), all);
  });
});
