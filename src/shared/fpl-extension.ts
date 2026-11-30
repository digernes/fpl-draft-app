// What this site and the Draft League companion, a browser extension (extension/) say to each other. The page posts a
// request to the extension's script on this site's tab, which passes it to the extension's
// background; that answers from FPL Draft's own page, signed in there, so nothing that signs you in
// to FPL Draft ever reaches this site or the relay. Each side checks every message against these
// shapes before acting on it: neither takes the other's word for anything it can check itself.

import { parseHandoff, parseTeam, type Handoff, type TeamRead } from './fpl-draft-page.ts';

/** Bumped when a request or an answer changes shape, so the site can say the extension needs updating. */
export const PROTOCOL = 4;

/** The marks on window messages, so each side knows its own from anything else the page posts. */
export const TO_EXTENSION = 'draft-companion:request';
export const FROM_EXTENSION = 'draft-companion:answer';

/** The attribute the extension's script puts on this site's <html>, with the protocol it speaks, before the page loads. */
export const PRESENT_ATTR = 'data-draft-companion';

/**
 * - `account`: which of the FPL Draft account's teams, signed in there, is in this league.
 * - `team`: your team's waiver claims, watchlist and open trades, as FPL Draft has them.
 * - `move`: checks a move against FPL Draft (planMove in fpl-draft-page.ts) and makes it. You've
 *   confirmed it on the site; a free-agent signing, which can't be undone, is asked about once more
 *   in the extension's own window, in FPL Draft's names, and made only if you say yes there.
 *
 * `open` lets the extension open FPL Draft in a background tab for it when none is open.
 */
export type ExtensionRequest =
  | { kind: 'account'; league: number; open: boolean }
  | { kind: 'team'; league: number; open: boolean }
  | { kind: 'move'; league: number; move: Handoff; open: boolean };

/** Your team on FPL Draft, as its own page says. */
export interface ExtensionAccount {
  entry: number;
  name: string;
}

export type ExtensionFailure = { ok: false; error: ExtensionError };

export type AccountAnswer =
  { ok: true; signedIn: false } | { ok: true; signedIn: true; account: ExtensionAccount | null } | ExtensionFailure;

/**
 * - `made`: FPL Draft made it, as `words` say; `after` is the team's tab it shows on.
 * - `cancelled`: you said no in the extension's window, or closed it.
 * - `refused`: it didn't fit your squad as FPL Draft has it, or FPL Draft turned it down: `message` says which.
 */
export type MoveAnswer =
  | { ok: true; outcome: 'made'; words: string; entry: number; after: 'transfers' | 'squad' }
  | { ok: true; outcome: 'cancelled' }
  | { ok: true; outcome: 'refused'; message: string }
  | ExtensionFailure;

/** Your team's claims, watchlist and trades, or why they couldn't be read (as a move would say it). */
export type TeamAnswer = { ok: true; team: TeamRead } | { ok: true; outcome: 'refused'; message: string } | ExtensionFailure;

export type ExtensionAnswer = AccountAnswer | MoveAnswer | TeamAnswer;

/**
 * - `no-tab`: no FPL Draft tab open, and the request didn't let the extension open one.
 * - `no-permission`: the browser hasn't let the extension use FPL Draft (Firefox asks for it apart from installing).
 * - `unreachable`: FPL Draft didn't answer, or its page wasn't ready in time.
 * - `bad-request`: the request wasn't one the extension knows.
 */
export type ExtensionError = 'no-tab' | 'no-permission' | 'unreachable' | 'bad-request';

const ERRORS: ExtensionError[] = ['no-tab', 'no-permission', 'unreachable', 'bad-request'];

const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** A request as the extension takes it, or null for anything else. */
export function requestOf(x: unknown): ExtensionRequest | null {
  if (!isObject(x)) return null;
  if (!isId(x.league) || typeof x.open !== 'boolean') return null;
  if (x.kind === 'account') return { kind: 'account', league: x.league, open: x.open };
  if (x.kind === 'team') return { kind: 'team', league: x.league, open: x.open };
  const move = parseHandoff(x.move);
  if (x.kind === 'move' && move) return { kind: 'move', league: x.league, move, open: x.open };
  return null;
}

/** An answer as the site takes it, or null for anything else. */
export function answerOf(x: unknown): ExtensionAnswer | null {
  if (!isObject(x)) return null;
  if (x.ok === false) return ERRORS.includes(x.error as ExtensionError) ? { ok: false, error: x.error as ExtensionError } : null;
  if (x.ok !== true) return null;
  const words = (y: unknown) => (typeof y === 'string' ? y.slice(0, 500) : null);
  const team = parseTeam(x.team);
  if (team) return { ok: true, team };
  if (x.outcome === 'cancelled') return { ok: true, outcome: 'cancelled' };
  if (x.outcome === 'refused' && words(x.message)) return { ok: true, outcome: 'refused', message: words(x.message)! };
  if (x.outcome === 'made' && words(x.words) && isId(x.entry) && (x.after === 'transfers' || x.after === 'squad'))
    return { ok: true, outcome: 'made', words: words(x.words)!, entry: x.entry, after: x.after };
  if (x.signedIn === false) return { ok: true, signedIn: false };
  if (x.signedIn !== true) return null;
  if (x.account === null) return { ok: true, signedIn: true, account: null };
  const a = x.account;
  if (!isObject(a) || !isId(a.entry) || typeof a.name !== 'string') return null;
  return { ok: true, signedIn: true, account: { entry: a.entry, name: a.name.slice(0, 100) } };
}
