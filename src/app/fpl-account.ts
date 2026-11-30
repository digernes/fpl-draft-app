// The page's side of a connected FPL Draft account (worker/fpl.ts): whether connecting is possible
// yet, the account on this device (a session token of the relay's in localStorage, never anything of
// FPL's), the way back from the Premier League's sign-in, disconnecting, the moves still to go
// through, and a move: picked, confirmed in the panel over the page (fpl-panel.ts), then made.

import {
  actionProblem,
  actionSummary,
  type FplAccount,
  type FplAction,
  type FplPending,
  type FplResult,
  type FplStatus,
} from '../shared/fpl-actions.ts';
import { onAction } from './actions.ts';
import type { Claim, Handoff } from '../shared/fpl-draft-page.ts';
import { movedWithin } from './drag-list.ts';
import { askExtension, hasExtension, moveResult, MOVE_WAIT_MS } from './fpl-extension.ts';
import { linkedEntry } from './fpl-link.ts';
import { isArchive, mgr, player } from './lookups.ts';
import { renderView } from './render.ts';
import { D, LIVE_URL, store } from './state.ts';

const TOKEN = 'draft.fplToken';
const AGAIN_MS = 60_000; // the account and its pending moves, asked again at most this often

/** What a move being picked needs next: the player signed, claimed or wanted, and who goes the other way. */
export interface FplFlow {
  kind: 'sign' | 'claim' | 'trade';
  player: number;
}

export const fpl = {
  status: null as FplStatus | null,
  token: store.get(TOKEN, ''),
  account: null as FplAccount | null,
  pending: null as FplPending | null,
  askedAt: 0,
  busy: false,
  /** A move being picked, or confirmed, and what came of the last one. */
  flow: null as FplFlow | null,
  confirm: null as FplAction | null,
  result: null as FplResult | null,
  /** How connecting or disconnecting went, or why it didn't, for the Account page to say. */
  note: null as { text: string; ok: boolean } | null,
  /** The lineup being picked on the team's Squad tab, and the player picked to swap. */
  lineup: null as number[] | null,
  swap: null as number | null,
  /** Your waiver claims in the order being picked on the Manage page, before it's saved. */
  order: null as Claim[] | null,
  /** Your lineup as FPL Draft has it, read by the companion or just saved: the XI, then the bench in order. */
  lineupRead: null as number[] | null,
  /** Your FPL Draft watchlist as the companion read it, and the order being picked before it's saved. */
  watchlist: null as number[] | null,
  watchOrder: null as number[] | null,
  /** Whether the watchlist shows only the players you could sign or claim now, as FPL Draft's Show available. */
  watchAvailable: false,
  /** Why the companion couldn't read your team, whether it's reading it now, and when it last did. */
  teamProblem: null as string | null,
  readingTeam: false,
  readAt: 0,
};

type Answer = { status: number; body: Record<string, unknown> };

async function ask(path: string, body?: object): Promise<Answer> {
  const headers: Record<string, string> = fpl.token ? { Authorization: `Bearer ${fpl.token}` } : {};
  try {
    const res = await fetch(`${LIVE_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers,
      cache: 'no-store',
    });
    return { status: res.status, body: ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
  } catch {
    return { status: 0, body: { error: 'The relay couldn’t be reached' } };
  }
}

const errorOf = (a: Answer) => String(a.body.error ?? 'Something went wrong');

/** Whether connecting is possible, and the account on this device, asked for at most every minute. */
export async function loadFpl(force = false) {
  if (!LIVE_URL || isArchive() || (!force && Date.now() - fpl.askedAt < AGAIN_MS)) return;
  fpl.askedAt = Date.now();
  const status = await ask('/fpl/status');
  fpl.status = status.status === 200 ? (status.body as unknown as FplStatus) : { available: false, mock: false };
  if (fpl.status.available && fpl.token) {
    const me = await ask('/fpl/me');
    if (me.status === 401) forget();
    else if (me.status === 200) fpl.account = me.body.account as FplAccount;
    if (fpl.account?.status === 'connected') {
      const pending = await ask('/fpl/pending');
      fpl.pending = pending.status === 200 ? (pending.body as unknown as FplPending) : null;
    }
  }
  renderView();
}

function forget() {
  fpl.token = '';
  fpl.account = null;
  fpl.pending = null;
  store.set(TOKEN, '');
}

const RETURN_NOTES: Record<string, string> = {
  cancelled: 'Connecting was cancelled.',
  refused: 'The Premier League’s sign-in didn’t let this app in. Try again.',
  expired: 'That sign-in took too long. Try again.',
  'no-team': 'FPL Draft didn’t say which team the account manages.',
  'not-in-league': 'That FPL Draft account doesn’t manage a team in this league.',
};

/**
 * Back from the Premier League's sign-in (worker/fpl.ts's callback): `#/account/fpl/<code>` takes
 * this device's session with the one-time code, `#/account/fpl-error/<why>` says why not. Either
 * way the address goes back to plain #/account, so the code isn't kept in the history.
 */
export function takeFplReturn() {
  const m = location.hash.match(/^#\/account\/(fpl|fpl-error)\/([A-Za-z0-9_-]+)$/);
  if (!m) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}#/account`);
  if (m[1] === 'fpl-error') {
    fpl.note = { text: RETURN_NOTES[m[2]] ?? 'Connecting didn’t work. Try again.', ok: false };
    return;
  }
  void (async () => {
    const a = await ask('/fpl/session', { code: m[2] });
    if (a.status === 200) {
      fpl.token = String(a.body.token);
      store.set(TOKEN, fpl.token);
      fpl.account = a.body.account as FplAccount;
      fpl.note = { text: 'Your FPL Draft account is connected.', ok: true };
      await loadFpl(true);
    } else fpl.note = { text: errorOf(a), ok: false };
    renderView();
  })();
}

// The draft team connected through the relay's sign-in (only its stand-ins, for now), while it is and it's in this league.
const relayEntry = () =>
  fpl.status?.available && fpl.account?.status === 'connected' && mgr(fpl.account.entry) ? fpl.account.entry : null;

/** The draft team this device makes moves for: connected through the relay, else linked with the FPL Draft link bookmark. */
export const myEntry = () => relayEntry() ?? linkedEntry();

/** Whether a move is made through the Draft League companion extension (fpl-extension.ts), rather than by the relay. */
export const viaExtension = () => !relayEntry() && Boolean(linkedEntry()) && hasExtension();

/** Whether a move is made on FPL Draft's own page with the bookmark (fpl-link.ts), where there's neither the relay nor the companion. */
export const viaBookmark = () => !relayEntry() && Boolean(linkedEntry()) && !hasExtension();

/** Whether moves can be made from the page now: a team to make them for, and not looking back at another season. */
export const canMove = () => Boolean(myEntry() && !isArchive());

/**
 * A move as the bookmark and the companion take it (fpl-draft-page.ts): waiver claims that are all
 * among those FPL Draft has (as the companion read them) are those put in another order, or some
 * taken out; otherwise it's the one just added, which goes after those already made.
 */
export function handoffOf(a: FplAction): Handoff | null {
  if (a.kind === 'free-agent') return { kind: 'free-agent', in: a.in, out: a.out };
  if (a.kind === 'waivers') {
    const have = fpl.pending?.claims;
    if (have && a.claims.every((c) => have.some((h) => h.in === c.in && h.out === c.out))) return { kind: 'claims', claims: a.claims };
    return a.claims.length ? { kind: 'waiver', ...a.claims.at(-1)! } : null;
  }
  if (a.kind === 'trade-propose') return { kind: 'trade', to: a.to, give: a.give, get: a.get };
  if (a.kind === 'lineup') return { kind: 'lineup', picks: a.picks };
  if (a.kind === 'trade-respond') return { kind: 'respond', trade: a.trade, answer: a.answer };
  return null;
}

/** Whether an unowned player is claimed on waivers now or signed outright, as FPL Draft has it before and after the waiver deadline. */
export const onWaivers = () => Boolean(D.meta.nextWaivers && Date.now() < Date.parse(D.meta.nextWaivers));

export const describe = (a: FplAction) => (a.kind === 'trade-respond' && tradeWords(a)) || summary(a);

// A trade answered, in words, when it's one of the open trades read.
function tradeWords(a: Extract<FplAction, { kind: 'trade-respond' }>) {
  const t = fpl.pending?.trades.find((x) => x.id === a.trade);
  if (!t) return null;
  const name = (pid: number) => player(pid)?.name ?? `player ${pid}`;
  const [offered, asked] = [t.give.map(name).join(', '), t.get.map(name).join(', ')];
  const them = mgr(a.answer === 'withdraw' ? t.to : t.from)?.team ?? 'the other team';
  if (a.answer === 'accept') return `Accept ${them}’s offer: you get ${offered} for ${asked}`;
  if (a.answer === 'reject') return `Reject ${them}’s offer of ${offered} for ${asked}`;
  return `Withdraw your offer to ${them} of ${offered} for ${asked}`;
}

const summary = (a: FplAction) =>
  actionSummary(
    a,
    (pid) => player(pid)?.name ?? `player ${pid}`,
    (id) => mgr(id)?.team ?? `team ${id}`,
  );

/**
 * A move made as it's saved, for one laid out in full on its card that can be changed back (a
 * lineup, the claims' order): what the panel says is how it went. With the bookmark it still goes
 * through the panel, which hands it to FPL Draft.
 */
export function makeNow(a: FplAction) {
  if (actionProblem(a) || viaBookmark()) return propose(a);
  fpl.result = null;
  void make(a);
}

/** A move to confirm: shown in the panel over the page, made only once confirmed. */
export function propose(a: FplAction) {
  const problem = actionProblem(a);
  fpl.flow = null;
  fpl.result = problem ? { ok: false, message: problem } : null;
  fpl.confirm = problem ? null : a;
  renderView();
}

// A move through the companion: it checks it against FPL Draft and asks you in its own window first.
async function makeWithExtension(a: FplAction) {
  const move = handoffOf(a);
  if (!move) return;
  fpl.busy = true;
  renderView();
  const r = await askExtension({ kind: 'move', league: D.meta.leagueId, move, open: true }, MOVE_WAIT_MS);
  fpl.busy = false;
  fpl.confirm = null;
  fpl.result = moveResult(r);
  if (fpl.result.ok && a.kind === 'lineup') [fpl.lineup, fpl.swap, fpl.lineupRead] = [null, null, a.picks];
  renderView();
  // The team as FPL Draft now has it, whatever the move was.
  if (fpl.result.ok) void loadTeam(true);
}

/** Your waiver claims, watchlist and open trades, read by the companion from FPL Draft for the Manage page: once, or again with `force`. */
export async function loadTeam(force = false) {
  if (!viaExtension() || fpl.readingTeam || (fpl.pending && !force)) return;
  fpl.readingTeam = true;
  fpl.teamProblem = null;
  renderView();
  const r = await askExtension({ kind: 'team', league: D.meta.leagueId, open: true });
  fpl.readingTeam = false;
  if (r.ok && 'team' in r) {
    fpl.pending = { claims: r.team.claims, trades: r.team.trades };
    fpl.watchlist = r.team.watchlist;
    fpl.lineupRead = r.team.lineup.length === 15 ? r.team.lineup : fpl.lineupRead;
    [fpl.order, fpl.watchOrder, fpl.readAt] = [null, null, Date.now()];
  } else fpl.teamProblem = moveResult(r).message;
  renderView();
}

let watchQueued: number[] | null = null;

/**
 * Saves your watchlist through the companion as soon as it changes: it's only a list to keep an
 * eye on, so there's nothing to confirm. It shows in its new order at once; a change made while
 * one is being saved is saved after it, and one FPL Draft turns down puts it back as it was.
 */
export async function saveWatchlist(players: number[]) {
  if (!viaExtension()) return;
  fpl.watchOrder = players;
  if (fpl.busy) {
    watchQueued = players;
    return renderView();
  }
  fpl.busy = true;
  renderView();
  const r = await askExtension({ kind: 'move', league: D.meta.leagueId, move: { kind: 'watchlist', players }, open: true }, MOVE_WAIT_MS);
  fpl.busy = false;
  const next = watchQueued;
  watchQueued = null;
  if (r.ok && 'outcome' in r && r.outcome === 'made') fpl.watchlist = players;
  else fpl.result = moveResult(r);
  fpl.watchOrder = null;
  if (next) return saveWatchlist(next);
  renderView();
}

async function make(a: FplAction) {
  if (viaExtension()) return makeWithExtension(a);
  fpl.busy = true;
  renderView();
  const r = await ask('/fpl/action', a);
  fpl.busy = false;
  fpl.confirm = null;
  if (r.status === 200) {
    fpl.result = r.body as unknown as FplResult;
    if (a.kind === 'lineup') [fpl.lineup, fpl.swap, fpl.lineupRead] = [null, null, a.picks];
    if (fpl.result.pending) [fpl.pending, fpl.order] = [fpl.result.pending, null];
  } else {
    fpl.result = { ok: false, message: errorOf(r) };
    if (r.status === 409) void loadFpl(true); // to sign in again: the account now says so
    if (r.status === 401) forget();
  }
  renderView();
}

onAction('fpl-connect', async () => {
  fpl.busy = true;
  renderView();
  const a = await ask('/fpl/connect', {});
  fpl.busy = false;
  // To the Premier League's own sign-in page, in this tab: it comes back to the Account page.
  if (a.status === 200 && typeof a.body.url === 'string') location.assign(a.body.url);
  else {
    fpl.note = { text: errorOf(a), ok: false };
    renderView();
  }
});

onAction('fpl-disconnect', async () => {
  fpl.busy = true;
  renderView();
  await ask('/fpl/disconnect', {});
  fpl.busy = false;
  forget();
  fpl.note = { text: 'Disconnected. This app no longer has any access to your FPL Draft account.', ok: true };
  renderView();
});

onAction('fpl-start', (value) => {
  const [kind, pid] = value.split(':');
  fpl.result = null;
  fpl.confirm = null;
  fpl.flow = { kind: kind as FplFlow['kind'], player: Number(pid) };
  renderView();
});

// The player going the other way, picked in the panel: the move is then confirmed there.
onAction('fpl-other', (value) => {
  const flow = fpl.flow;
  const other = Number(value);
  const entry = myEntry();
  if (!flow || !entry) return;
  if (flow.kind === 'sign') propose({ kind: 'free-agent', in: flow.player, out: other });
  if (flow.kind === 'claim') propose({ kind: 'waivers', claims: [...(fpl.pending?.claims ?? []), { in: flow.player, out: other }] });
  if (flow.kind === 'trade') propose({ kind: 'trade-propose', to: player(flow.player).owner!, give: [other], get: [flow.player] });
});

onAction('fpl-confirm', () => {
  if (fpl.confirm && !fpl.busy) void make(fpl.confirm);
});

onAction('fpl-close', () => {
  fpl.flow = null;
  fpl.confirm = null;
  fpl.result = null;
  renderView();
});

// The waiver claims still to go through, put in another order or some taken out: picked here, then saved as one move.
onAction('fpl-claim', (value) => {
  const [how, at] = value.split(':');
  const claims = [...(fpl.order ?? fpl.pending?.claims ?? [])];
  const i = Number(at);
  if (how === 'up' && i > 0) [claims[i - 1], claims[i]] = [claims[i], claims[i - 1]];
  else if (how === 'down' && i < claims.length - 1) [claims[i], claims[i + 1]] = [claims[i + 1], claims[i]];
  else if (how === 'remove') claims.splice(i, 1);
  else return;
  fpl.order = claims;
  renderView();
});

// Saving is itself the confirmation: the order is laid out on the card, and claims can be put back as they were.
onAction('fpl-claims-save', () => {
  if (fpl.order && !fpl.busy) makeNow({ kind: 'waivers', claims: fpl.order });
});

onAction('fpl-claims-undo', () => {
  fpl.order = null;
  renderView();
});

onAction('fpl-team-load', () => void loadTeam(true));

// A player on the watchlist or off it, or the watchlist put in another order (by dragging, or with its buttons): saved at once.
onAction('fpl-watch', (value) => {
  const pid = Number(value);
  const list = fpl.watchOrder ?? fpl.watchlist ?? [];
  void saveWatchlist(list.includes(pid) ? list.filter((x) => x !== pid) : [...list, pid]);
});

/** A player you could sign or claim now: nobody's, not locked, and still in the game. */
export const available = (pid: number) => {
  const p = player(pid);
  return Boolean(p) && p.owner === null && !p.locked && p.status !== 'u';
};

/** The watchlist in its order as it's being saved, and the part of it shown: all of it, or with Show available only those available. */
export function watchShown() {
  const list = fpl.watchOrder ?? fpl.watchlist ?? [];
  return { list, shown: fpl.watchAvailable ? list.filter(available) : list };
}

// Moved by a row of those shown (up, down or dragged) or taken out: the whole list saved at once.
onAction('fpl-watch-move', (value) => {
  const [how, at] = value.split(':');
  const { list, shown } = watchShown();
  const i = Number(at);
  if (how === 'up' && i > 0) void saveWatchlist(movedWithin(list, shown, i, i - 1));
  else if (how === 'down' && i < shown.length - 1) void saveWatchlist(movedWithin(list, shown, i, i + 1));
  else if (how === 'remove' && shown[i] !== undefined) void saveWatchlist(list.filter((pid) => pid !== shown[i]));
});

onAction('fpl-watch-drag', (value) => {
  const [from, to] = value.split(':').map(Number);
  const { list, shown } = watchShown();
  if (shown[from] !== undefined && shown[to] !== undefined) void saveWatchlist(movedWithin(list, shown, from, to));
});

onAction('fpl-watch-available', () => {
  fpl.watchAvailable = !fpl.watchAvailable;
  renderView();
});

onAction('fpl-trade', (value) => {
  const [answer, trade] = value.split(':');
  propose({ kind: 'trade-respond', trade: Number(trade), answer: answer as 'accept' | 'reject' | 'withdraw' });
});
