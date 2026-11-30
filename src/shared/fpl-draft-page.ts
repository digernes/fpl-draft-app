// A move as this site hands it to FPL Draft's own page, and what's run there to make it: the FPL
// Draft link bookmark (src/app/fpl-link.ts) and the Draft League companion (extension/) both run
// planMove and sendMove on FPL Draft's page, signed in there, where the page adds your sign-in to
// its own /api/ calls, so neither ever touches it.
//
// planMove doesn't take this site's word for anything: anyone can make such a move. It reads your
// squad, claims, trades and the players' names from FPL Draft itself, checks the move against them
// (only your own team, only players you have, only trades you're in), says it in FPL Draft's names,
// and builds the request FPL Draft's own screens send for it. sendMove sends that once you've
// confirmed it. readTeam reads what the companion shows of your team: its waiver claims, its
// watchlist and its open trades.
//
// Both go to FPL Draft's page as their source, so each must stand alone: no imports, nothing from
// around it, only the page's own globals, and only what the build's targets run natively.

/** A move: FPL's ids for the players, and for a trade the other team's entry. */
export type Handoff =
  | { kind: 'free-agent'; in: number; out: number }
  | { kind: 'waiver'; in: number; out: number }
  | { kind: 'trade'; to: number; give: number[]; get: number[] }
  | { kind: 'lineup'; picks: number[] }
  /** Your waiver claims put in another order, or some taken out: only those FPL Draft already has. */
  | { kind: 'claims'; claims: Claim[] }
  /** Your watchlist, whole and in order. */
  | { kind: 'watchlist'; players: number[] }
  /** A trade offered to you accepted or rejected, or one you offered withdrawn. */
  | { kind: 'respond'; trade: number; answer: TradeAnswer };

export type TradeAnswer = 'accept' | 'reject' | 'withdraw';

/** A trade still open: `from` offered `give` for `get` from `to`; `accepted`, it waits on FPL Draft's processing. */
export interface OpenTrade {
  id: number;
  from: number;
  to: number;
  give: number[];
  get: number[];
  accepted: boolean;
}

/** What the companion shows of your team, as FPL Draft has it: its lineup (the XI, then the bench in order; empty when FPL Draft wouldn't say), its waiver claims in order, its watchlist in order, and its open trades. */
export interface TeamRead {
  lineup: number[];
  claims: Claim[];
  watchlist: number[];
  trades: OpenTrade[];
}

/** A waiver claim: the player claimed, and yours who'd make way for him. */
export interface Claim {
  in: number;
  out: number;
}

/** Your team as FPL Draft has it, or why it couldn't be read. */
export type TeamReading = ({ ok: true } & TeamRead) | { ok: false; problem: string };

/** A move checked and ready to send, said in FPL Draft's names, or why not. `after` is the team's tab to show it on. */
export type MovePlan =
  | {
      ok: true;
      entry: { id: number; name: string };
      words: string;
      method: 'POST' | 'DELETE';
      path: string;
      body: unknown;
      after: 'transfers' | 'squad';
    }
  | { ok: false; problem: string };

/** What FPL Draft said to a move: whether it made it, and in a few words why not. */
export interface MoveSent {
  ok: boolean;
  status: number;
  said: string;
}

/** The requests a move may be: those FPL Draft's own screens send for them, for your own entry. Only rejecting and withdrawing a trade are DELETEs. */
export const MOVE_PATH =
  /^\/api\/(draft\/entry\/\d+\/(free-agency|waivers|trades\/|trade\/\d+\/(accept|reject|withdraw))|entry\/\d+\/my-team|watchlist\/\d+)$/;
export const isMoveRequest = (method: string, path: string) =>
  MOVE_PATH.test(path) && (method === 'DELETE') === /\/(reject|withdraw)$/.test(path) && (method === 'POST' || method === 'DELETE');

/** A watchlist can hold every player in the game (FPL Draft's own fills up to hundreds), so only a bound well above that. */
const WATCHLIST_MAX = 1000;

const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
const isIds = (x: unknown, most: number): x is number[] => Array.isArray(x) && x.length > 0 && x.length <= most && x.every(isId);

/** A move in its shape, or null: only the shape, as planMove checks the rest against FPL Draft. */
export function parseHandoff(x: unknown): Handoff | null {
  if (typeof x !== 'object' || x === null) return null;
  const m = x as Record<string, unknown>;
  if ((m.kind === 'free-agent' || m.kind === 'waiver') && isId(m.in) && isId(m.out)) return { kind: m.kind, in: m.in, out: m.out };
  if (m.kind === 'trade' && isId(m.to) && isIds(m.give, 5) && isIds(m.get, 5)) return { kind: 'trade', to: m.to, give: m.give, get: m.get };
  if (m.kind === 'lineup' && isIds(m.picks, 15)) return { kind: 'lineup', picks: m.picks };
  const claims = parseClaims(m.claims);
  if (m.kind === 'claims' && claims) return { kind: 'claims', claims };
  if (m.kind === 'watchlist' && Array.isArray(m.players) && m.players.length <= WATCHLIST_MAX && m.players.every(isId))
    return { kind: 'watchlist', players: m.players };
  if (m.kind === 'respond' && isId(m.trade) && (m.answer === 'accept' || m.answer === 'reject' || m.answer === 'withdraw'))
    return { kind: 'respond', trade: m.trade, answer: m.answer };
  return null;
}

/** Waiver claims in their shape (as many as a squad could make), or null. */
export function parseClaims(x: unknown): Claim[] | null {
  if (!Array.isArray(x) || x.length > 30) return null;
  const claims = x.map((c) => (typeof c === 'object' && c !== null ? (c as Record<string, unknown>) : {}));
  return claims.every((c) => isId(c.in) && isId(c.out)) ? claims.map((c) => ({ in: c.in as number, out: c.out as number })) : null;
}

/** Your team read from FPL Draft's page, in its shape, or null. */
export function parseTeamReading(x: unknown): TeamReading | null {
  if (typeof x !== 'object' || x === null) return null;
  const r = x as Record<string, unknown>;
  if (r.ok === false) return typeof r.problem === 'string' ? { ok: false, problem: r.problem.slice(0, 300) } : null;
  const team = parseTeam(r);
  return r.ok === true && team ? { ok: true, ...team } : null;
}

/** Claims, watchlist and trades in their shape, or null. */
export function parseTeam(x: unknown): TeamRead | null {
  if (typeof x !== 'object' || x === null) return null;
  const r = x as Record<string, unknown>;
  const claims = parseClaims(r.claims);
  const watchlist = Array.isArray(r.watchlist) && r.watchlist.length <= WATCHLIST_MAX && r.watchlist.every(isId) ? r.watchlist : null;
  const trades = Array.isArray(r.trades) && r.trades.length <= 50 ? r.trades.map(parseTrade) : null;
  const lineup = Array.isArray(r.lineup) && (r.lineup.length === 0 || r.lineup.length === 15) && r.lineup.every(isId) ? r.lineup : null;
  if (!lineup || !claims || !watchlist || !trades || trades.some((t) => !t)) return null;
  return { lineup, claims, watchlist, trades: trades as OpenTrade[] };
}

function parseTrade(x: unknown): OpenTrade | null {
  if (typeof x !== 'object' || x === null) return null;
  const t = x as Record<string, unknown>;
  if (!isId(t.id) || !isId(t.from) || !isId(t.to) || !isIds(t.give, 5) || !isIds(t.get, 5) || typeof t.accepted !== 'boolean') return null;
  return { id: t.id, from: t.from, to: t.to, give: t.give, get: t.get, accepted: t.accepted };
}

/** A plan as FPL Draft's page gave it back, in its shape and only for a request a move may be, or null. */
export function parsePlan(x: unknown): MovePlan | null {
  if (typeof x !== 'object' || x === null) return null;
  const p = x as Record<string, unknown>;
  if (p.ok === false) return typeof p.problem === 'string' ? { ok: false, problem: p.problem.slice(0, 300) } : null;
  const e = p.entry as Record<string, unknown> | null;
  if (p.ok !== true || typeof e !== 'object' || e === null || !isId(e.id) || typeof e.name !== 'string') return null;
  if (typeof p.words !== 'string' || typeof p.path !== 'string' || typeof p.method !== 'string' || !isMoveRequest(p.method, p.path))
    return null;
  if (p.after !== 'transfers' && p.after !== 'squad') return null;
  return {
    ok: true,
    entry: { id: e.id, name: e.name.slice(0, 100) },
    words: p.words.slice(0, 500),
    method: p.method as 'POST' | 'DELETE',
    path: p.path,
    body: p.body,
    after: p.after,
  };
}

/** Checks `move` against your team in `league` as FPL Draft has it, and plans the request for it. Run on FPL Draft's page. */
export async function planMove(league: number, move: unknown): Promise<MovePlan> {
  type Squad = {
    picks?: { element: number }[];
    waivers?: { element_in: number; element_out: number; priority: number; result?: string }[];
    trades?: {
      id: number;
      offered_entry: number;
      received_entry: number;
      state: string;
      tradeitem_set: { element_in: number; element_out: number }[];
    }[];
  };
  const get = async (path: string) => {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`FPL Draft answered ${res.status}`);
    return res.json();
  };
  const no = (problem: string) => ({ ok: false as const, problem });
  const d = (await get('/api/bootstrap-dynamic')) as { player?: unknown; entries?: { id: number; name: string; league_set?: number[] }[] };
  if (!d.player) return no('Sign in to FPL Draft first, then try again.');
  const entry = (d.entries ?? []).find((e) => (e.league_set ?? []).includes(league));
  if (!entry) return no('This FPL Draft account has no team in the league.');
  const m = (typeof move === 'object' && move !== null ? move : {}) as Record<string, unknown>;
  const id = (x: unknown) => Number.isInteger(x) && (x as number) > 0;
  const ids = (x: unknown, most: number): x is number[] => Array.isArray(x) && x.length > 0 && x.length <= most && x.every(id);
  const statics = (await get('/api/bootstrap-static')) as { elements: { id: number; web_name: string; element_type?: number }[] };
  const name = (pid: number) => statics.elements.find((e) => e.id === pid)?.web_name ?? `player ${pid}`;
  const names = (pids: number[]) => pids.map(name).join(', ');
  const mine = (await get(`/api/draft/entry/${entry.id}/transactions`)) as Squad;
  const squad = (mine.picks ?? []).map((p) => p.element);
  // FPL Draft keeps the claims it has processed beside those still to be (result p): only those count.
  const pending = (mine.waivers ?? []).filter((w) => w.result === undefined || w.result === 'p');
  const has = (pid: number) => squad.includes(pid);
  const ready = (
    words: string,
    path: string,
    body: unknown,
    after: 'transfers' | 'squad' = 'transfers',
    method: 'POST' | 'DELETE' = 'POST',
  ) => ({
    ok: true as const,
    entry: { id: entry.id, name: entry.name },
    words,
    method,
    path,
    body,
    after,
  });
  const swap = m.kind === 'free-agent' || m.kind === 'waiver';
  if (swap && (!id(m.in) || !id(m.out) || !has(m.out as number) || has(m.in as number)))
    return no('That move doesn’t fit your squad as FPL Draft has it now. Pick it again on the site.');
  if (m.kind === 'free-agent')
    return ready(`Sign ${name(m.in as number)}, dropping ${name(m.out as number)}`, `/api/draft/entry/${entry.id}/free-agency`, [
      { element_in: m.in, element_out: m.out },
    ]);
  if (m.kind === 'waiver') {
    // FPL Draft takes the whole list each time: the new claim goes after those already made.
    const claims = [...pending].sort((a, b) => a.priority - b.priority).map((w) => [w.element_in, w.element_out]);
    if (claims.some(([pin]) => pin === m.in)) return no(`You already have a waiver claim for ${name(m.in as number)}.`);
    claims.push([m.in as number, m.out as number]);
    const others =
      claims.length === 2
        ? ', after your other claim, which stays as it is'
        : claims.length > 2
          ? `, after your ${claims.length - 1} other claims, which stay as they are`
          : '';
    return ready(
      `Waiver claim ${claims.length}: ${name(m.in as number)} for ${name(m.out as number)}${others}`,
      `/api/draft/entry/${entry.id}/waivers`,
      claims.map(([pin, pout], i) => ({ element_in: pin, element_out: pout, priority: i + 1 })),
    );
  }
  if (m.kind === 'trade') {
    const { to, give, get: want } = m;
    const details = (await get(`/api/league/${league}/details`)) as { league_entries: { entry_id: number; entry_name: string }[] };
    const them = details.league_entries.find((e) => e.entry_id === to);
    if (!them || to === entry.id || !ids(give, 5) || !ids(want, 5) || give.length !== want.length || !give.every(has) || want.some(has))
      return no('That trade doesn’t fit the squads as FPL Draft has them now. Pick it again on the site.');
    return ready(`Offer ${them.entry_name} ${names(give)} for ${names(want)}`, `/api/draft/entry/${entry.id}/trades/`, {
      receiver: to,
      trades: want.map((pin, i) => ({ element_in: pin, element_out: give[i] })),
    });
  }
  if (m.kind === 'lineup') {
    if (!ids(m.picks, 15) || m.picks.length !== 15 || new Set(m.picks).size !== 15 || !m.picks.every(has))
      return no('That lineup isn’t your squad as FPL Draft has it now. Pick it again on the site.');
    // FPL Draft takes the XI by position (goalkeeper, defenders, midfielders, forwards) and the
    // bench's goalkeeper first: put in that order as FPL Draft has the players, the bench otherwise as picked.
    const type = (pid: number) => statics.elements.find((e) => e.id === pid)?.element_type ?? 0;
    const xi = [...m.picks.slice(0, 11)].sort((a, b) => type(a) - type(b));
    const bench = m.picks.slice(11);
    const picks = [...xi, ...bench.filter((pid) => type(pid) === 1), ...bench.filter((pid) => type(pid) !== 1)];
    return ready(
      `Starting ${names(picks.slice(0, 11))}; bench, in order: ${names(picks.slice(11))}`,
      `/api/entry/${entry.id}/my-team`,
      { picks: picks.map((element, i) => ({ element, position: i + 1, is_captain: false, is_vice_captain: false })) },
      'squad',
    );
  }
  if (m.kind === 'claims') {
    // Only claims FPL Draft already has, each once: put in another order, or some taken out.
    const have = pending.map((w) => `${w.element_in}:${w.element_out}`);
    const want = Array.isArray(m.claims) ? (m.claims as { in?: unknown; out?: unknown }[]) : [];
    const keys = want.map((c) => `${c.in}:${c.out}`);
    if (!Array.isArray(m.claims) || !keys.every((k) => have.includes(k)) || new Set(keys).size !== keys.length)
      return no('Those waiver claims aren’t yours as FPL Draft has them now. Look at them again on the site.');
    const listed = want.map((c, i) => `${i + 1} ${name(c.in as number)} for ${name(c.out as number)}`).join(', ');
    return ready(
      want.length ? `Waiver claims in this order: ${listed}` : 'No waiver claims: every one taken out',
      `/api/draft/entry/${entry.id}/waivers`,
      want.map((c, i) => ({ element_in: c.in, element_out: c.out, priority: i + 1 })),
    );
  }
  if (m.kind === 'watchlist') {
    const players = Array.isArray(m.players) ? m.players : [];
    const known = (pid: unknown) => statics.elements.some((e) => e.id === pid);
    if (players.length > 1000 || !players.every(known) || new Set(players).size !== players.length)
      return no('That watchlist has players FPL Draft doesn’t know. Look at it again on the site.');
    return ready(
      players.length ? `Watchlist in this order: ${names(players as number[])}` : 'An empty watchlist',
      `/api/watchlist/${entry.id}`,
      (players as number[]).map((element, i) => ({ element, priority: i + 1 })),
    );
  }
  if (m.kind === 'respond') {
    // Only an offer still open: to you to accept or reject, from you to withdraw.
    const t = (mine.trades ?? []).find((x) => x.id === m.trade && x.state === 'o');
    const yours = m.answer === 'withdraw' ? t?.offered_entry === entry.id : t?.received_entry === entry.id;
    if (!t || !yours || !['accept', 'reject', 'withdraw'].includes(m.answer as string))
      return no('That trade isn’t open to you on FPL Draft now. Look at your trades again on the site.');
    const details = (await get(`/api/league/${league}/details`)) as { league_entries: { entry_id: number; entry_name: string }[] };
    const other = m.answer === 'withdraw' ? t.received_entry : t.offered_entry;
    const them = details.league_entries.find((e) => e.entry_id === other)?.entry_name ?? 'the other team';
    // The offer's items are the offering team's: element_out it gives, element_in it gets.
    const items = t.tradeitem_set;
    const offered = names(items.map((x) => x.element_out));
    const asked = names(items.map((x) => x.element_in));
    const words = {
      accept: `Accept ${them}’s offer: you get ${offered} for ${asked}`,
      reject: `Reject ${them}’s offer of ${offered} for ${asked}`,
      withdraw: `Withdraw your offer to ${them} of ${offered} for ${asked}`,
    }[m.answer as TradeAnswer];
    const path = `/api/draft/entry/${entry.id}/trade/${t.id}/${m.answer}`;
    return m.answer === 'accept' ? ready(words, path, {}, 'squad') : ready(words, path, null, 'transfers', 'DELETE');
  }
  return no('That isn’t a move FPL Draft takes from here. Pick it again on the site.');
}

/** Your team's waiver claims, watchlist and open trades in `league`, as FPL Draft has them. Run on FPL Draft's page. */
export async function readTeam(league: number): Promise<TeamReading> {
  const get = async (path: string) => {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`FPL Draft answered ${res.status}`);
    return res.json();
  };
  const d = (await get('/api/bootstrap-dynamic')) as { player?: unknown; entries?: { id: number; league_set?: number[] }[] };
  if (!d.player) return { ok: false, problem: 'Sign in to FPL Draft first, then try again.' };
  const entry = (d.entries ?? []).find((e) => (e.league_set ?? []).includes(league));
  if (!entry) return { ok: false, problem: 'This FPL Draft account has no team in the league.' };
  const mine = (await get(`/api/draft/entry/${entry.id}/transactions`)) as {
    waivers?: { element_in: number; element_out: number; priority: number; result?: string }[];
    watchlist?: (number | { element: number })[];
    trades?: {
      id: number;
      offered_entry: number;
      received_entry: number;
      state: string;
      tradeitem_set: { element_in: number; element_out: number }[];
    }[];
  };
  // FPL Draft keeps the claims it has processed beside those still to be (result p): only those count.
  const pending = (mine.waivers ?? []).filter((w) => w.result === undefined || w.result === 'p');
  const claims = [...pending].sort((a, b) => a.priority - b.priority);
  // The lineup as FPL Draft's My team screen reads it; not to be had while FPL Draft is processing.
  const team = (await fetch(`/api/entry/${entry.id}/my-team`).then(
    (r) => (r.ok ? r.json() : null),
    () => null,
  )) as {
    picks?: { element: number; position: number }[];
  } | null;
  const lineup = [...(team?.picks ?? [])].sort((a, b) => a.position - b.position).map((p) => p.element);
  // Offered (o) or accepted and waiting to be processed (a); the rest are history.
  const open = (mine.trades ?? []).filter((t) => t.state === 'o' || t.state === 'a');
  return {
    ok: true,
    lineup: lineup.length === 15 ? lineup : [],
    claims: claims.map((w) => ({ in: w.element_in, out: w.element_out })),
    watchlist: (mine.watchlist ?? []).map((w) => (typeof w === 'number' ? w : w.element)),
    trades: open.map((t) => ({
      id: t.id,
      from: t.offered_entry,
      to: t.received_entry,
      give: t.tradeitem_set.map((x) => x.element_out),
      get: t.tradeitem_set.map((x) => x.element_in),
      accepted: t.state === 'a',
    })),
  };
}

/** Sends a move planMove planned, as FPL Draft's own screens send it. Run on FPL Draft's page. */
export async function sendMove(path: string, body: unknown, method: 'POST' | 'DELETE' = 'POST'): Promise<MoveSent> {
  // Only the requests a move may be (isMoveRequest, written out again, as this stands alone).
  const move =
    /^\/api\/(draft\/entry\/\d+\/(free-agency|waivers|trades\/|trade\/\d+\/(accept|reject|withdraw))|entry\/\d+\/my-team|watchlist\/\d+)$/;
  if (!move.test(path) || (method === 'DELETE') !== /\/(reject|withdraw)$/.test(path)) return { ok: false, status: 0, said: 'not a move' };
  const res =
    method === 'DELETE'
      ? await fetch(path, { method })
      : await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const said = (await res.text())
    .replace(/[{}"[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return { ok: res.ok, status: res.status, said };
}

/** What FPL Draft said, in its shape, or null. */
export function parseSent(x: unknown): MoveSent | null {
  if (typeof x !== 'object' || x === null) return null;
  const s = x as Record<string, unknown>;
  if (typeof s.ok !== 'boolean' || typeof s.status !== 'number' || typeof s.said !== 'string') return null;
  return { ok: s.ok, status: s.status, said: s.said.slice(0, 200) };
}
