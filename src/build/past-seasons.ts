// Everyone's earlier seasons in the Premier League, from FPL's main game (its element-summary, a
// request a player), for a player's page: stats/history.json. They don't change, so each player is
// asked about once a season and kept from the last build's file after that (on the live site the
// deploy downloads it first); only players new to the game, or a new season, are asked about.

import { PAST_STATS, type PlPastSeasons } from '../shared/data.ts';
import type { FplElementSummary } from '../shared/fpl-api.ts';
import { mapPool } from './util.ts';

type Past = FplElementSummary['history_past'][number];

const row = (s: Past): [string, ...number[]] => {
  const of: Record<(typeof PAST_STATS)[number], number> = {
    points: s.total_points,
    minutes: s.minutes,
    starts: s.starts,
    goals: s.goals_scored,
    assists: s.assists,
    xg: s.expected_goals,
    xa: s.expected_assists,
    cleanSheets: s.clean_sheets,
    goalsConceded: s.goals_conceded,
    defcons: s.defensive_contribution,
    saves: s.saves,
    bonus: s.bonus,
    bps: s.bps,
    yellow: s.yellow_cards,
    red: s.red_cards,
    price: s.end_cost / 10,
  };
  return [s.season_name, ...PAST_STATS.map((k) => Math.round(of[k] * 100) / 100)];
};

/**
 * The file for `season`: kept players from `kept` (when it's the same season's), the rest asked of
 * `summary` by the main game's id, a few at a time. A player it couldn't ask about is left out, to
 * be asked again next time; one with no earlier seasons is kept with none.
 */
export async function buildPastSeasons(
  season: string,
  players: { code: number; mainId: number | undefined }[],
  kept: PlPastSeasons | null,
  summary: (mainId: number) => Promise<FplElementSummary | null>,
): Promise<PlPastSeasons> {
  const same = kept?.season === season ? kept.players : {};
  const out: PlPastSeasons = { season, players: {} };
  const ask = players.filter((p) => !(p.code in same) && p.mainId !== undefined);
  for (const p of players) if (p.code in same) out.players[p.code] = same[p.code];
  await mapPool(ask, 4, async (p) => {
    const got = await summary(p.mainId!);
    if (got) out.players[p.code] = [...got.history_past].reverse().map(row);
  });
  return out;
}
