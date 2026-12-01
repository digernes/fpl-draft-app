import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { runAction } from '../src/app/actions.ts';
import { fpl, loadFpl, takeFplReturn } from '../src/app/fpl-account.ts';
import { fplAccountCard, fplLineupCard, fplManageCard, fplPanel, fplPlayerCard, inFplOrder, lineupProblem } from '../src/app/fpl-panel.ts';
import { player } from '../src/app/lookups.ts';
import { claimsCard, tradesCard } from '../src/app/pages/manage.ts';
import { D, setData } from '../src/app/state.ts';
import type { Data } from '../src/shared/data.ts';
import type { FplAccount } from '../src/shared/fpl-actions.ts';
import { text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

drawIntoNothing();

// After GW 2 (see squads()): Ann (1) has Raya, Saka and Gabriel, Bob (2) Palmer and Haaland, Cy
// (3) Salah and Watkins; Isak and White are free agents. Waivers are an hour and a half off.
const act = (action: string, value = '') => runAction({ dataset: { action, value } } as unknown as HTMLElement);
const ann: FplAccount = { entry: 1, name: 'Ann', connectedAt: Date.parse('2026-09-01T12:00:00Z'), status: 'connected', mock: false };

function data(): Data {
  const d = season();
  d.meta.nextWaivers = new Date(Date.now() + 90 * 60 * 1000).toISOString();
  return d;
}

function connect(account: FplAccount | null = ann, mockMode = false) {
  Object.assign(fpl, {
    status: { available: true, mock: mockMode },
    token: account ? 'T'.repeat(43) : '',
    account,
    pending: { claims: [], trades: [] },
    flow: null,
    confirm: null,
    result: null,
    note: null,
    busy: false,
    lineup: null,
    swap: null,
    order: null,
    lineupRead: null,
    lineupGw: null,
  });
}

beforeEach(() => {
  setData(data());
  connect();
});
afterEach(() => mock.restoreAll());

// The relay as fetch answers it, every call kept: its path, body and session.
function relay(answers: Record<string, [number, unknown]>) {
  const calls: { path: string; body: unknown; auth: string | null }[] = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init.headers).get('Authorization') });
    const [status, body] = answers[path] ?? [404, { error: 'Not found' }];
    return Response.json(body, { status });
  });
  return calls;
}

describe('the Account page’s FPL Draft card', () => {
  it('offers the Draft League companion instead while the relay can’t connect accounts, or can’t be reached', () => {
    fpl.status = { available: false, mock: false };
    assert.match(text(fplAccountCard()), /With the Draft League companion, a browser extension/);
    assert.doesNotMatch(fplAccountCard(), /fpl-connect/);
    fpl.status = null;
    assert.match(text(fplAccountCard()), /With the Draft League companion, a browser extension/);
  });

  it('offers to connect, signing in on the Premier League’s own page', () => {
    connect(null);
    const html = fplAccountCard();
    assert.match(html, /data-action="fpl-connect"[^>]*>Connect FPL Draft account</);
    assert.match(text(html), /this app never sees your password/);
    assert.doesNotMatch(html, /Test mode/);
  });

  it('shows the team connected, says when it’s the stand-ins, and asks to connect again once FPL wants it', () => {
    connect(ann, true);
    const html = fplAccountCard();
    assert.match(text(html), /Ann’s &#38; Co/);
    assert.match(html, /Test mode: a stand-in for FPL Draft/);
    assert.match(html, /data-action="fpl-disconnect"/);
    connect({ ...ann, status: 'reconnect' });
    assert.match(fplAccountCard(), /FPL Draft wants you to sign in again.*data-action="fpl-connect"[^>]*>Connect again/s);
  });
});

describe('a player page’s moves', () => {
  it('claims a free agent on waivers before they’re processed, and signs him after', () => {
    assert.match(fplPlayerCard(16), /data-action="fpl-start" data-value="claim:16">Claim on waivers</);
    const d = data();
    d.meta.nextWaivers = new Date(Date.now() - 60_000).toISOString();
    setData(d);
    assert.match(fplPlayerCard(16), /data-value="sign:16">Sign</);
  });

  it('offers a trade for another team’s player, and nothing for one of your own', () => {
    assert.match(fplPlayerCard(13), /in Bob’s squad.*data-value="trade:13">Offer a trade</s);
    assert.match(text(fplPlayerCard(12)), /in your squad/);
  });

  it('points to the Account page until connected, or to getting the companion while the relay can’t connect accounts', () => {
    connect(null);
    assert.match(fplPlayerCard(16), /href="#\/account">Connect your FPL Draft account/);
    fpl.status = { available: false, mock: false };
    assert.match(fplPlayerCard(16), /href="#\/account">Get the Draft League companion/);
  });
});

describe('a move in the panel', () => {
  it('offers your players of his position to go the other way, then the move to confirm', () => {
    act('fpl-start', 'trade:13');
    const picking = fplPanel();
    assert.match(picking, /Offer a trade for Palmer/);
    assert.match(picking, /data-action="fpl-other" data-value="12"/); // Saka, a midfielder
    assert.doesNotMatch(picking, /data-value="11"|data-value="18"/); // not Raya or Gabriel
    act('fpl-other', '12');
    assert.deepEqual(fpl.confirm, { kind: 'trade-propose', to: 2, give: [12], get: [13] });
    assert.match(text(fplPanel()), /Confirm your move.*Offer Bob FC Saka for Palmer/s);
  });

  it('adds a waiver claim after those already made', () => {
    fpl.pending = { claims: [{ in: 19, out: 18 }], trades: [] };
    act('fpl-start', 'claim:16');
    act('fpl-other', '12'); // Isak's a forward, but say Saka goes
    assert.deepEqual(fpl.confirm, {
      kind: 'waivers',
      claims: [
        { in: 19, out: 18 },
        { in: 16, out: 12 },
      ],
    });
  });

  it('makes it only once confirmed, with this device’s session, and says what came of it', async () => {
    const calls = relay({ '/fpl/action': [200, { ok: true, message: 'Sign Isak, dropping Saka', pending: { claims: [], trades: [] } }] });
    act('fpl-start', 'sign:16');
    act('fpl-other', '12');
    assert.equal(calls.length, 0);
    act('fpl-confirm');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(calls, [{ path: '/fpl/action', body: { kind: 'free-agent', in: 16, out: 12 }, auth: `Bearer ${'T'.repeat(43)}` }]);
    assert.match(text(fplPanel()), /Done.*Sign Isak, dropping Saka/s);
  });

  it('says why a move wasn’t made, and checks the account again when FPL wants a new sign-in', async () => {
    const calls = relay({
      '/fpl/action': [409, { error: 'FPL Draft wants you to sign in again: connect your account once more' }],
      '/fpl/status': [200, { available: true, mock: false }],
      '/fpl/me': [200, { account: { ...ann, status: 'reconnect' } }],
    });
    fpl.confirm = { kind: 'free-agent', in: 16, out: 12 };
    act('fpl-confirm');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    assert.match(text(fplPanel()), /Not made.*sign in again/s);
    assert.ok(calls.some((c) => c.path === '/fpl/me'));
    assert.equal(fpl.account?.status, 'reconnect');
  });

  it('turns down a move that doesn’t hold together before it reaches the relay', () => {
    act('fpl-start', 'sign:12');
    act('fpl-other', '12');
    assert.equal(fpl.confirm, null);
    assert.match(text(fplPanel()), /Not made.*can’t replace himself/s);
  });
});

describe('your own team’s moves to come', () => {
  it('lists the waiver claims in order, to move up or down or take out, then saves them as one move', async () => {
    const calls = relay({
      '/fpl/action': [200, { ok: true, message: 'Waiver claims in order', pending: { claims: [{ in: 19, out: 18 }], trades: [] } }],
    });
    fpl.pending = {
      claims: [
        { in: 16, out: 12 },
        { in: 19, out: 18 },
      ],
      trades: [],
    };
    assert.match(text(claimsCard()), /Your waiver claims.*1 Isak for Saka.*2 White for Gabriel/s);
    act('fpl-claim', 'down:0');
    act('fpl-claim', 'remove:1');
    assert.equal(calls.length, 0);
    assert.match(text(claimsCard()), /1 White for Gabriel.*Save this order/s);
    act('fpl-claims-save');
    assert.equal(fpl.confirm, null); // saving is the confirmation
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(calls[0].body, { kind: 'waivers', claims: [{ in: 19, out: 18 }] });
    assert.deepEqual(fpl.pending.claims, [{ in: 19, out: 18 }]);
    assert.doesNotMatch(claimsCard(), /Save this order/);
  });

  it('answers a trade offered to you, and withdraws one you offered', () => {
    fpl.pending = {
      claims: [],
      trades: [
        { id: 7, from: 2, to: 1, give: [13], get: [12] },
        { id: 8, from: 1, to: 3, give: [11], get: [17] },
      ],
    };
    const html = tradesCard(1);
    assert.match(text(html), /Offered to you .*From Bob You give Saka · you get Palmer.*Offered by you .*To Cy/s);
    assert.match(html, /data-value="accept:7">Accept<.*data-value="reject:7">Reject</s);
    assert.match(html, /data-value="withdraw:8">Withdraw</);
    act('fpl-trade', 'accept:7');
    assert.deepEqual(fpl.confirm, { kind: 'trade-respond', trade: 7, answer: 'accept' });
    assert.match(text(fplPanel()), /Accept Bob FC’s offer: you get Palmer for Saka/);
  });

  it('points your own team’s page, and only yours, to the Manage page', () => {
    assert.match(fplManageCard(1, 'lineup'), /href="#\/manage">Manage</);
    assert.match(fplManageCard(1, 'waivers'), /href="#\/manage\/waivers">Manage</);
    assert.equal(fplManageCard(2, 'lineup'), '');
    // Squads here are short of 15, so no lineup to pick.
    assert.equal(fplLineupCard(1), '');
  });

  it('keeps the XI within the game’s limits for each position', () => {
    const d = data();
    const ids = Array.from({ length: 15 }, (_, i) => 100 + i);
    const pos = ['GKP', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD', 'GKP', 'DEF', 'DEF', 'MID'] as const;
    ids.forEach((pid, i) => (d.players[pid] = { ...d.players[12], pos: pos[i], owner: 1 }));
    setData(d);
    assert.equal(lineupProblem(ids), null);
    const twoKeepers = [...ids];
    [twoKeepers[1], twoKeepers[11]] = [twoKeepers[11], twoKeepers[1]];
    assert.equal(lineupProblem(twoKeepers), 'The XI needs 1 goalkeeper');
  });

  // A squad of 15 of Ann's alone: 100 is a goalkeeper, 111 the other; 101–103, 112 and 113 defenders, 104–107 and 114 midfielders, 108–110 forwards.
  function fifteen() {
    const d = data();
    for (const pid of Object.keys(d.players)) if (d.players[Number(pid)].owner === 1) d.players[Number(pid)].owner = null;
    const pos = ['GKP', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD', 'GKP', 'DEF', 'DEF', 'MID'] as const;
    const ids = Array.from({ length: 15 }, (_, i) => 100 + i);
    ids.forEach((pid, i) => (d.players[pid] = { ...d.players[12], name: `P${pid}`, pos: pos[i], owner: 1, ep: i }));
    setData(d);
    return ids;
  }

  it('puts a lineup in the order FPL Draft takes it: the XI by position, then the bench’s goalkeeper first', () => {
    const ids = fifteen();
    // A forward first in the XI, and the bench's goalkeeper last.
    const picks = [108, 100, 101, 102, 103, 104, 105, 106, 107, 109, 110, 112, 113, 114, 111];
    assert.deepEqual(inFplOrder(picks), [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114]);
    assert.equal(new Set(inFplOrder(ids)).size, 15);
  });

  it('shows the lineup on a pitch in its formation, each player a tap to swap, and saves it in FPL Draft’s order at once', async () => {
    fpl.lineupRead = fifteen(); // as FPL Draft has it
    const html = fplLineupCard(1);
    assert.match(text(html), /Your lineup · 3-4-3/);
    assert.match(html, /<button type="button" class="pp pp-pick" data-action="fpl-swap" data-value="100" aria-pressed="false"/);
    assert.match(html, /data-action="fpl-lineup-auto"[^>]*>Auto pick</);
    assert.match(html, /data-action="fpl-lineup-save" disabled/); // nothing changed yet
    // A bench defender for a forward: 4-4-2.
    act('fpl-swap', '110');
    assert.match(fplLineupCard(1), /data-value="110" aria-pressed="true"/);
    act('fpl-swap', '112');
    assert.match(text(fplLineupCard(1)), /Your lineup · 4-4-2/);
    const calls = relay({ '/fpl/action': [200, { ok: true, message: 'Saved' }] });
    act('fpl-lineup-save');
    assert.equal(fpl.confirm, null); // saving is the confirmation
    await new Promise((r) => setTimeout(r, 0));
    const saved = [100, 101, 102, 103, 112, 104, 105, 106, 107, 108, 109, 111, 110, 113, 114];
    assert.deepEqual(calls[0].body, { kind: 'lineup', picks: saved });
    // The card shows the lineup saved, as FPL Draft now has it.
    assert.deepEqual(fpl.lineupRead, saved);
    assert.match(text(fplLineupCard(1)), /Your lineup · 4-4-2/);
  });

  it('starts from a legal lineup when the last one read can’t be, as newcomers can leave it', () => {
    fifteen(); // nothing read from FPL Draft, and none of these in the gameweek's lineup
    const html = text(fplLineupCard(1));
    assert.doesNotMatch(html, /The XI needs/);
    assert.match(html, /Your lineup · \d-\d-\d/);
  });

  it('pages the lineup through the next gameweeks, each with its opponents, saving it for the next deadline', () => {
    fpl.lineupRead = fifteen();
    D.meta.lastGw = 6; // gameweeks 5 and 6 still to come
    const html = fplLineupCard(1);
    assert.match(html, /aria-label="Earlier gameweek" disabled.*GW 4.*data-value="5" aria-label="Later gameweek"/s);
    assert.match(html, /data-action="fpl-lineup-auto"/);
    act('fpl-lineup-gw', '5');
    const later = fplLineupCard(1);
    assert.match(text(later), /Projections loading in gameweek 5, as it stands for gameweek 4’s deadline (Auto pick )?GW 5 /);
    assert.doesNotMatch(later, /data-action="fpl-lineup-auto"/); // picked for the next gameweek alone
    assert.match(later, /class="bet-button fpl-keep-place" aria-hidden="true"[^>]*>Auto pick</); // its place kept, so the arrows don't move
    assert.doesNotMatch(later, /data-action="fpl-lineup-save"/); // saved from gameweek 4's page alone
    assert.match(text(later), /A lineup is saved for the next gameweek: back to gameweek 4 to save it\./);
    act('fpl-lineup-save');
    assert.equal(fpl.busy, false);
    act('fpl-lineup-gw', '9'); // past the season: stays put
    assert.equal(fpl.lineupGw, 5);
  });

  it('picks the lineup with the most expected points within the game’s limits, the bench by them after its goalkeeper', () => {
    fifteen(); // expected points rise with the id: 114 most
    act('fpl-lineup-auto');
    // The best goalkeeper, the five defenders who'd need… the limits keep it legal: 1 GKP, 3–5 DEF, 2–5 MID, 1–3 FWD.
    const picks = fpl.lineup!;
    assert.equal(lineupProblem(picks), null);
    assert.equal(picks[0], 111);
    assert.ok(picks.slice(0, 11).includes(114) && picks.slice(0, 11).includes(113));
    assert.equal(picks[11], 100); // the other goalkeeper first on the bench
    const benchEp = picks.slice(12).map((pid) => player(pid).ep);
    assert.deepEqual(
      benchEp,
      [...benchEp].sort((a, b) => b - a),
    );
  });

  it('says a free agent dropped this round is locked, with nothing to do for him', () => {
    const d = data();
    d.players[16].locked = true;
    setData(d);
    assert.match(text(fplPlayerCard(16)), /dropped this round: FPL Draft locks him until the next waivers/);
    assert.doesNotMatch(fplPlayerCard(16), /fpl-start/);
  });
});

describe('back from the Premier League’s sign-in', () => {
  it('takes this device’s session with the one-time code, and checks the account', async () => {
    connect(null);
    fpl.status = null;
    const calls = relay({
      '/fpl/session': [200, { token: 'S'.repeat(43), account: ann }],
      '/fpl/status': [200, { available: true, mock: false }],
      '/fpl/me': [200, { account: ann }],
      '/fpl/pending': [200, { claims: [], trades: [] }],
    });
    Object.assign(globalThis.location, { hash: '#/account/fpl/abc123' });
    takeFplReturn();
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(calls[0], { path: '/fpl/session', body: { code: 'abc123' }, auth: null });
    assert.equal(fpl.token, 'S'.repeat(43));
    assert.deepEqual(fpl.account, ann);
    assert.deepEqual(fpl.note, { text: 'Your FPL Draft account is connected.', ok: true });
  });

  it('says why connecting didn’t work', () => {
    Object.assign(globalThis.location, { hash: '#/account/fpl-error/not-in-league' });
    takeFplReturn();
    assert.deepEqual(fpl.note, { text: 'That FPL Draft account doesn’t manage a team in this league.', ok: false });
    Object.assign(globalThis.location, { hash: '' });
  });

  it('forgets a session the relay no longer knows', async () => {
    relay({ '/fpl/status': [200, { available: true, mock: false }], '/fpl/me': [401, { error: 'Connect your FPL Draft account first' }] });
    await loadFpl(true);
    assert.equal(fpl.token, '');
    assert.equal(fpl.account, null);
  });
});
