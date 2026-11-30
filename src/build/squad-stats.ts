// What each player has done for each draft team over the season, for a team's Player stats
// (Data.squadStats, in SQUAD_STATS order), and every lineup player's projected points at each
// deadline (Data.projected), which those count up.

import { SQUAD_STATS, type ById, type Data, type SquadStat } from '../shared/data.ts';
import { modelBefore } from './expected.ts';
import { underlyingIn, type Lineups } from './lineups.ts';
import type { Season } from './season.ts';
import { round } from './util.ts';

/**
 * Each lineup player's projected points at each deadline from the second gameweek on. Those
 * of a gameweek already started stay as the last build had them. One being played takes the
 * site's own at its deadline (live.ep); one the last build hadn't got, as the model would have
 * forecast it from the gameweeks before, without the flags of the time (FPL doesn't keep them).
 */
export function buildProjected(season: Season, lineups: Lineups, liveEp: ById<number> | undefined, previous: Partial<Data> | null) {
  const projected: ById<ById<number>> = {};
  for (const gw of season.gws) {
    const ids = [...new Set(Object.values(lineups).flatMap((byGw) => [...(byGw[gw]?.xi ?? []), ...(byGw[gw]?.bench ?? [])]))];
    if (!ids.length) continue;
    const kept = previous?.projected?.[gw] ?? {};
    const live = gw === season.currentGw && !season.finishedGws.includes(gw) ? liveEp : undefined;
    let before: ((pid: number) => number) | null | undefined;
    const fresh = (pid: number) => {
      if (live) return live[pid];
      before ??= modelBefore(season, gw);
      return before ? round(before(pid), 1) : undefined;
    };
    const week: ById<number> = {};
    for (const pid of ids.sort((a, b) => a - b)) {
      const ep = kept[pid] ?? fresh(pid);
      if (ep !== undefined) week[pid] = ep;
    }
    if (Object.keys(week).length) projected[gw] = week;
  }
  return projected;
}

/** What each player has done for each team (SQUAD_STATS), from its lineups and FPL's live feeds, a gameweek being played's so far. */
export function buildSquadStats(season: Season, lineups: Lineups, projected: ById<ById<number>>): ById<ById<number[]>> {
  const at = Object.fromEntries(SQUAD_STATS.map((key, i) => [key, i])) as Record<SquadStat, number>;
  const out: ById<ById<number[]>> = {};
  for (const [entry, byGw] of Object.entries(lineups)) {
    const team: ById<number[]> = {};
    const row = (pid: number) => (team[pid] ??= SQUAD_STATS.map(() => 0));
    for (const [gwKey, l] of Object.entries(byGw)) {
      const gw = Number(gwKey);
      const feed = season.live[gw];
      if (!feed) continue;
      for (const pid of l.bench) {
        const r = row(pid);
        r[at.benchPts] += season.pointsIn(pid, gw);
        r[at.benchWeeks]++;
      }
      // Projected points go with the XI as picked at the deadline, a starter who didn't play among
      // them, so they add up to what it was projected to score; over finished gameweeks only, to
      // set against all their points.
      const projections = season.finishedGws.includes(gw) ? projected[gw] : undefined;
      for (const pid of [...l.xi.filter((x) => !l.subs.includes(x)), ...(l.off ?? [])]) row(pid)[at.projected] += projections?.[pid] ?? 0;
      for (const pid of l.xi) {
        const r = row(pid);
        const add = (key: SquadStat, x: number | string | null | undefined) => (r[at[key]] += Number(x ?? 0) || 0);
        const el = feed.elements[pid];
        const s = el?.stats;
        const points = season.pointsIn(pid, gw);
        add('starts', 1);
        add('points', points);
        if (projections) add('projectedGwPts', points);
        add('hauls', points >= 10 ? 1 : 0);
        add('autoSubs', l.subs.includes(pid) ? 1 : 0);
        if (!s) continue;
        add('minutes', s.minutes);
        add('goals', s.goals_scored);
        add('assists', s.assists);
        add('xg', s.expected_goals);
        add('xa', s.expected_assists);
        add('xgc', s.minutes ? s.expected_goals_conceded : 0);
        add('cleanSheets', s.clean_sheets);
        add('saves', s.saves);
        add('bonus', s.bonus);
        add('bps', s.bps);
        add('tackles', s.tackles);
        add('recoveries', s.recoveries);
        add('yellow', s.yellow_cards);
        add('red', s.red_cards);
        add('ownGoals', s.own_goals);
        add('pensSaved', s.penalties_saved);
        add('pensMissed', s.penalties_missed);
        // The times he reached the defensive contribution's threshold: a match each, two in a double gameweek.
        add(
          'defcons',
          (el.explain ?? []).filter(([stats]) => stats.some((x) => x.stat === 'defensive_contribution' && (x.points ?? 0) > 0)).length,
        );
        if (s.minutes) add('xp', underlyingIn(season, pid, gw)?.xp);
      }
    }
    for (const r of Object.values(team)) r.forEach((x, i) => (r[i] = round(x, 2)));
    out[entry] = team;
  }
  return out;
}
