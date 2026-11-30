// The moves a connected FPL Draft account can make from the page, as the page asks for them and
// the relay's FPL Draft service (worker/fpl-draft.ts) checks them: signing a free agent, the
// waiver claims in priority order, proposing and answering trades, and the lineup. Checked the
// same way on both sides, with a summary of each to confirm it by.

import { z } from 'zod';

const id = z.number().int().positive().max(1e9);
/** A trade's players on each side, at most. */
export const TRADE_MAX = 5;
/** Waiver claims at once, at most. */
export const CLAIMS_MAX = 20;

export const FplAction = z.discriminatedUnion('kind', [
  /** A free agent signed now, dropping one of the squad. */
  z.object({ kind: z.literal('free-agent'), in: id, out: id }),
  /** The waiver claims for the next waiver run, in priority order, in place of those made before. */
  z.object({ kind: z.literal('waivers'), claims: z.array(z.object({ in: id, out: id })).max(CLAIMS_MAX) }),
  /** A trade offered to another team: our players for theirs, as many each way. */
  z.object({ kind: z.literal('trade-propose'), to: id, give: z.array(id).min(1).max(TRADE_MAX), get: z.array(id).min(1).max(TRADE_MAX) }),
  /** A trade offered to us (accept or reject), or by us (withdraw). */
  z.object({ kind: z.literal('trade-respond'), trade: id, answer: z.enum(['accept', 'reject', 'withdraw']) }),
  /** The squad in order: the XI, then the bench in the order it comes on. */
  z.object({ kind: z.literal('lineup'), picks: z.array(id).length(15) }),
]);
export type FplAction = z.infer<typeof FplAction>;

/** Whether a move holds together on its own: no player twice, and a trade's sides the same size. */
export function actionProblem(a: FplAction): string | null {
  const twice = (ids: number[]) => new Set(ids).size !== ids.length;
  if (a.kind === 'free-agent' && a.in === a.out) return 'A player can’t replace himself';
  if (a.kind === 'waivers' && a.claims.some((c) => c.in === c.out)) return 'A player can’t replace himself';
  if (a.kind === 'waivers' && twice(a.claims.map((c) => c.in))) return 'Each player can be claimed once';
  if (a.kind === 'trade-propose' && (twice([...a.give, ...a.get]) || a.give.length !== a.get.length))
    return 'A trade swaps as many players each way, each once';
  if (a.kind === 'lineup' && twice(a.picks)) return 'Each player once in the lineup';
  return null;
}

/** The move in words, to confirm it by and to say it's done: `name` gives a player's name, `team` a team's. */
export function actionSummary(a: FplAction, name: (pid: number) => string, team: (id: number) => string): string {
  const list = (ids: number[]) => ids.map(name).join(', ');
  switch (a.kind) {
    case 'free-agent':
      return `Sign ${name(a.in)}, dropping ${name(a.out)}`;
    case 'waivers':
      return a.claims.length
        ? `Waiver claims: ${a.claims.map((c, i) => `${i + 1}. ${name(c.in)} for ${name(c.out)}`).join('; ')}`
        : 'No waiver claims';
    case 'trade-propose':
      return `Offer ${team(a.to)} ${list(a.give)} for ${list(a.get)}`;
    case 'trade-respond':
      return `${a.answer[0].toUpperCase()}${a.answer.slice(1)} trade ${a.trade}`;
    case 'lineup':
      return `Starting ${list(a.picks.slice(0, 11))}; bench ${list(a.picks.slice(11))}`;
  }
}

/** What the relay says of connecting an FPL Draft account here. */
export interface FplStatus {
  /** Whether connecting is possible at all: it needs the Premier League's say-so (and its credentials) first. */
  available: boolean;
  /** Connected to a test identity provider and a mock of FPL Draft, for development: nothing reaches the real game. */
  mock: boolean;
}

/** A connected account, as the page sees it: never any of its tokens. */
export interface FplAccount {
  /** The draft team (entry id) it manages, and the name FPL has for its manager. */
  entry: number;
  name: string;
  connectedAt: number;
  /** `reconnect` once FPL no longer takes its sign-in (expired or revoked): connecting again mends it. */
  status: 'connected' | 'reconnect';
  mock: boolean;
}

/** The account's moves still to go through: its waiver claims in priority order, and its open trades. */
export interface FplPending {
  claims: { in: number; out: number }[];
  /** `from` gives `give` for `to`'s `get`; `accepted`, it waits on FPL Draft's processing (only the companion says). */
  trades: { id: number; from: number; to: number; give: number[]; get: number[]; accepted?: boolean }[];
}

/** What came of a move. */
export interface FplResult {
  ok: boolean;
  /** In words, for the page to say. */
  message: string;
  pending?: FplPending;
}
