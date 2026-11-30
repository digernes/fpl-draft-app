// The FPL Draft API as a connected account uses it, behind one interface: who the account is,
// its moves still to go through, and making a move (shared/fpl-actions.ts). Two of them:
//
// - live, against draft.premierleague.com with the account's access token. FPL Draft's own site
//   names the endpoints (waivers, free-agency, trades, my-team), but how they're called isn't
//   published, so until the Premier League says, the live one makes no move and says so, rather
//   than guess at an account's team.
// - mock, against the relay's own stand-in for FPL Draft (fpl-mock.ts), so the rest can be built
//   and tested without touching the real game.

import { actionProblem, actionSummary, type FplAction, type FplPending, type FplResult } from '../src/shared/fpl-actions.ts';

/** FPL Draft turned the call down: 401 means its token is no longer good. */
export class DraftError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What this relay can't do yet, until the Premier League documents the API (or grants access). */
export class NotYetAvailable extends Error {}

export interface DraftApi {
  identity(): Promise<{ entry: number; name: string }>;
  pending(entry: number): Promise<FplPending>;
  perform(entry: number, action: FplAction, describe: (a: FplAction) => string): Promise<FplResult>;
}

async function call<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new DraftError(res.status, body.error ?? `FPL Draft answered ${res.status}`);
  return body;
}

/**
 * FPL Draft itself. What the account is comes from bootstrap-dynamic, which FPL Draft's site
 * reads once signed in; its shape for a signed-in manager isn't published, so anything else is
 * turned down as unknown. The moves wait on the Premier League.
 */
export function liveDraftApi(base: string, token: string): DraftApi {
  return {
    async identity() {
      const body = await call<{ player?: { entry?: unknown; first_name?: unknown } | null }>(`${base}/bootstrap-dynamic`, token);
      const entry = Number(body.player?.entry);
      if (!Number.isInteger(entry) || entry <= 0) throw new NotYetAvailable('FPL Draft didn’t say which team this account manages');
      return { entry, name: typeof body.player?.first_name === 'string' ? body.player.first_name : '' };
    },
    async pending() {
      throw new NotYetAvailable('Moves still to go through wait on the Premier League documenting FPL Draft’s API');
    },
    async perform() {
      throw new NotYetAvailable('Moves wait on the Premier League documenting FPL Draft’s API');
    },
  };
}

/** The relay's stand-in for FPL Draft (fpl-mock.ts), shaped after the endpoints FPL Draft's site names. */
export function mockDraftApi(base: string, token: string): DraftApi {
  const entryUrl = (entry: number) => `${base}/draft/entry/${entry}`;
  const pending = async (entry: number): Promise<FplPending> => {
    const [w, t] = await Promise.all([
      call<{ claims: FplPending['claims'] }>(`${entryUrl(entry)}/waivers`, token),
      call<{ trades: FplPending['trades'] }>(`${entryUrl(entry)}/trades/current`, token),
    ]);
    return { claims: w.claims, trades: t.trades };
  };
  return {
    async identity() {
      const body = await call<{ player: { entry: number; first_name: string } }>(`${base}/bootstrap-dynamic`, token);
      return { entry: body.player.entry, name: body.player.first_name };
    },
    pending,
    async perform(entry, a, describe) {
      const post = (path: string, body: unknown) => call(`${path}`, token, { method: 'POST', body: JSON.stringify(body) });
      if (a.kind === 'free-agent') await post(`${entryUrl(entry)}/free-agency`, { element_in: a.in, element_out: a.out });
      if (a.kind === 'waivers') await post(`${entryUrl(entry)}/waivers`, { claims: a.claims });
      if (a.kind === 'trade-propose') await post(`${entryUrl(entry)}/trades/`, { to: a.to, give: a.give, get: a.get });
      if (a.kind === 'trade-respond') await post(`${entryUrl(entry)}/trade/${a.trade}/${a.answer}`, {});
      if (a.kind === 'lineup')
        await post(`${base}/entry/${entry}/my-team`, { picks: a.picks.map((element, i) => ({ element, position: i + 1 })) });
      return { ok: true, message: describe(a), pending: await pending(entry) };
    },
  };
}

/** A move checked before it's sent: on its own, and against the account's own team. */
export function problemWith(a: FplAction, entry: number): string | null {
  if (a.kind === 'trade-propose' && a.to === entry) return 'A trade is with another team';
  return actionProblem(a);
}

export { actionSummary };
