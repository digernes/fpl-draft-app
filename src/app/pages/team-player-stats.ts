// A draft team's Player stats tab, as fotmob.com's: a card for each stat with the team's top
// three in it, by section, each a link to the whole list for that stat. What a player did
// counts for the team in the gameweeks he was in its XI (Data.squadStats); its squad value is
// the squad's now, at FPL's prices.

import { SQUAD_STATS, type SquadStat } from '../../shared/data.ts';
import { card, crest, empty, photo } from '../components.ts';
import { esc, plural } from '../format.ts';
import { player, slotOf } from '../lookups.ts';
import { href } from '../router.ts';
import { D } from '../state.ts';
import { fullListCard, money, one, ranksOf, signed, topThreeCard, topThreeSections, two, type Entry } from '../top-three.ts';

type Stats = Record<SquadStat, number>;
interface Row {
  pid: number;
  s: Stats;
}

interface Stat {
  key: string;
  label: string;
  /** What it counts, for the full list. */
  about: string;
  /** His figure, or undefined to leave him out of it. */
  value: (r: Row) => number | undefined;
  shown?: (x: number) => string;
  /** Under his name in the full list. */
  meta?: (r: Row) => string;
  /** Fewer is better. */
  fewer?: true;
  /** The squad now rather than those who have played for the team. */
  squad?: true;
}

// More than nothing, or left out: a card lists only those who have some.
const some = (x: number) => (x > 0 ? x : undefined);
const started = (r: Row) => r.s.starts > 0;
const defender = (r: Row) => ['GKP', 'DEF'].includes(player(r.pid)?.pos ?? '');
const starts = (r: Row) => plural(r.s.starts, 'start');
/** Enough minutes for a rate per 90 to mean something: three full matches. */
const PER_90_MINUTES = 270;

const SECTIONS: [title: string, stats: Stat[]][] = [
  [
    'Top stats',
    [
      {
        key: 'points',
        label: 'Points',
        about: 'Points in the XI',
        value: (r) => (started(r) ? r.s.points : undefined),
        meta: (r) => `${starts(r)} · ${plural(r.s.hauls, 'haul')}`,
      },
      {
        key: 'goals',
        label: 'Goals',
        about: 'Goals in the XI',
        value: (r) => some(r.s.goals),
        meta: (r) => `${one(r.s.xg)} xG · ${starts(r)}`,
      },
      {
        key: 'assists',
        label: 'Assists',
        about: 'Assists in the XI',
        value: (r) => some(r.s.assists),
        meta: (r) => `${one(r.s.xa)} xA · ${starts(r)}`,
      },
      {
        key: 'goals-assists',
        label: 'Goals + assists',
        about: 'Goals and assists in the XI',
        value: (r) => some(r.s.goals + r.s.assists),
        meta: (r) => `${plural(r.s.goals, 'goal')} · ${plural(r.s.assists, 'assist')}`,
      },
      { key: 'minutes', label: 'Minutes played', about: 'Minutes in the XI', value: (r) => some(r.s.minutes), meta: starts },
      {
        key: 'squad-value',
        label: 'Squad value',
        about: 'The squad now, at FPL’s prices in its main game',
        value: (r) => player(r.pid)?.price,
        shown: money,
        meta: (r) => `${player(r.pid)?.pos ?? ''} · ${esc(D.clubs[player(r.pid)?.club ?? 0]?.short ?? '')}`,
        squad: true,
      },
    ],
  ],
  [
    'Attack',
    [
      {
        key: 'xg',
        label: 'Expected goals (xG)',
        about: 'xG in the XI',
        value: (r) => some(r.s.xg),
        shown: one,
        meta: (r) => plural(r.s.goals, 'goal'),
      },
      {
        key: 'xa',
        label: 'Expected assists (xA)',
        about: 'xA in the XI',
        value: (r) => some(r.s.xa),
        shown: one,
        meta: (r) => plural(r.s.assists, 'assist'),
      },
      {
        key: 'xg-xa',
        label: 'xG + xA',
        about: 'xG and xA in the XI',
        value: (r) => some(r.s.xg + r.s.xa),
        shown: one,
        meta: (r) => `${one(r.s.xg)} xG · ${one(r.s.xa)} xA`,
      },
      {
        key: 'finishing',
        label: 'Goals above xG',
        about: 'Goals in the XI less his xG: who has finished his chances best',
        value: (r) => (r.s.goals || r.s.xg >= 0.5 ? r.s.goals - r.s.xg : undefined),
        shown: signed,
        meta: (r) => `${plural(r.s.goals, 'goal')} from ${one(r.s.xg)} xG`,
      },
      {
        key: 'bonus',
        label: 'Bonus points',
        about: 'Bonus in the XI',
        value: (r) => some(r.s.bonus),
        meta: (r) => `${r.s.bps} BPS · ${starts(r)}`,
      },
    ],
  ],
  [
    'Defence',
    [
      {
        key: 'clean-sheets',
        label: 'Clean sheets',
        about: 'Goalkeepers’ and defenders’ clean sheets in the XI',
        value: (r) => (defender(r) ? some(r.s.cleanSheets) : undefined),
        meta: starts,
      },
      {
        key: 'xgc',
        label: 'xGC per 90',
        about: `Goalkeepers’ and defenders’ expected goals conceded per 90 minutes in the XI, with ${PER_90_MINUTES} minutes or more`,
        value: (r) => (defender(r) && r.s.minutes >= PER_90_MINUTES ? (r.s.xgc / r.s.minutes) * 90 : undefined),
        shown: two,
        meta: (r) => `${one(r.s.xgc)} xGC in ${r.s.minutes} minutes`,
        fewer: true,
      },
      {
        key: 'defcons',
        label: 'Defensive contributions',
        about: 'The times he reached FPL’s threshold for them in the XI',
        value: (r) => some(r.s.defcons),
        meta: (r) => `${plural(r.s.tackles, 'tackle')} · ${plural(r.s.recoveries, 'recovery', 'recoveries')}`,
      },
      { key: 'tackles', label: 'Tackles', about: 'Tackles in the XI', value: (r) => some(r.s.tackles), meta: starts },
      { key: 'recoveries', label: 'Recoveries', about: 'Recoveries in the XI', value: (r) => some(r.s.recoveries), meta: starts },
      {
        key: 'saves',
        label: 'Saves',
        about: 'Saves in the XI',
        value: (r) => some(r.s.saves),
        meta: (r) => `${plural(r.s.pensSaved, 'penalty', 'penalties')} saved`,
      },
    ],
  ],
  [
    'Projections',
    [
      {
        key: 'projected',
        label: 'Projected points',
        about:
          'His projected points at each deadline, the site’s, added up over the finished gameweeks he was picked to start, from the second (the first has none)',
        value: (r) => some(r.s.projected),
        shown: one,
        meta: (r) => `${plural(r.s.points, 'point')} scored · ${starts(r)}`,
      },
      {
        key: 'above-projection',
        label: 'Points above projection',
        about:
          'Points in the XI less his projected points at each deadline, over the finished gameweeks from the second (the first has none)',
        value: (r) => (r.s.projected ? r.s.projectedGwPts - r.s.projected : undefined),
        shown: signed,
        meta: (r) => `${r.s.projectedGwPts} scored · ${one(r.s.projected)} projected`,
      },
      {
        key: 'xp',
        label: 'Expected points (xP)',
        about: 'What his chances were worth in the XI: his goals, assists and clean sheets swapped for xG, xA and xCS',
        value: (r) => some(r.s.xp),
        shown: one,
        meta: (r) => `${plural(r.s.points, 'point')} scored`,
      },
    ],
  ],
  [
    'Discipline',
    [
      { key: 'yellow', label: 'Yellow cards', about: 'Yellow cards in the XI', value: (r) => some(r.s.yellow), meta: starts },
      { key: 'red', label: 'Red cards', about: 'Red cards in the XI', value: (r) => some(r.s.red), meta: starts },
      { key: 'own-goals', label: 'Own goals', about: 'Own goals in the XI', value: (r) => some(r.s.ownGoals), meta: starts },
      {
        key: 'penalties-missed',
        label: 'Penalties missed',
        about: 'Penalties missed in the XI',
        value: (r) => some(r.s.pensMissed),
        meta: starts,
      },
    ],
  ],
  [
    'Squad',
    [
      {
        key: 'starts',
        label: 'Starts',
        about: 'Gameweeks in the XI',
        value: (r) => some(r.s.starts),
        meta: (r) => `${r.s.minutes} minutes`,
      },
      {
        key: 'hauls',
        label: 'Hauls',
        about: 'Gameweeks of 10 points or more in the XI',
        value: (r) => some(r.s.hauls),
        meta: (r) => `${plural(r.s.points, 'point')} in ${starts(r)}`,
      },
      {
        key: 'points-per-start',
        label: 'Points per start',
        about: 'Points in the XI per gameweek in it, with three or more',
        value: (r) => (r.s.starts >= 3 ? r.s.points / r.s.starts : undefined),
        shown: one,
        meta: (r) => `${plural(r.s.points, 'point')} in ${starts(r)}`,
      },
      {
        key: 'bench',
        label: 'Points on the bench',
        about: 'Points scored while on the bench',
        value: (r) => some(r.s.benchPts),
        meta: (r) => `${plural(r.s.benchWeeks, 'week')} on the bench`,
      },
      {
        key: 'auto-subs',
        label: 'Automatic substitutions',
        about: 'The times he came on from the bench for a starter who didn’t play',
        value: (r) => some(r.s.autoSubs),
        meta: (r) => plural(r.s.points, 'point') + ' in the XI',
      },
    ],
  ],
];

const STATS = SECTIONS.flatMap(([, stats]) => stats);

// Everyone who has played for the team or sat on its bench, and the squad now.
function rowsOf(id: number): Row[] {
  const team = D.squadStats?.[id] ?? {};
  const blank = SQUAD_STATS.map(() => 0);
  const ids = new Set([
    ...Object.keys(team).map(Number),
    ...Object.keys(D.players)
      .map(Number)
      .filter((pid) => player(pid).owner === id),
  ]);
  return [...ids]
    .filter((pid) => player(pid))
    .map((pid) => ({ pid, s: Object.fromEntries(SQUAD_STATS.map((key, i) => [key, (team[pid] ?? blank)[i]])) as Stats }));
}

// A stat's list, best first: on a tie the one with more points in the XI, then by name.
function ranked(id: number, stat: Stat) {
  const owned = (pid: number) => player(pid).owner === id;
  return rowsOf(id)
    .filter((r) => !stat.squad || owned(r.pid))
    .flatMap((r) => {
      const v = stat.value(r);
      return v === undefined || !Number.isFinite(v) ? [] : [{ ...r, v }];
    })
    .sort(
      (a, b) => (stat.fewer ? a.v - b.v : b.v - a.v) || b.s.points - a.s.points || player(a.pid).name.localeCompare(player(b.pid).name),
    );
}

const shown = (stat: Stat, v: number) => (stat.shown ?? String)(v);

// Each in the list as the cards show him, ranked on his figure as shown.
function entries(id: number, stat: Stat, size = 28): Entry[] {
  const rows = ranked(id, stat);
  const figures = rows.map((r) => shown(stat, r.v));
  return ranksOf(figures).map((rank, i) => {
    const { pid } = rows[i];
    return {
      rank,
      lead: `<a href="${href.player(pid)}">${photo(pid, size)}</a>`,
      name: `<a href="${href.player(pid)}">${esc(player(pid).name)}</a> ${crest(player(pid).club, 14)}`,
      meta: stat.meta?.(rows[i]) ?? '',
      value: figures[i],
      slot: slotOf(id),
    };
  });
}

// The squad's value adds up its players' prices.
const titleOf = (id: number, stat: Stat) =>
  stat.key === 'squad-value'
    ? `${stat.label} <span class="top3-total">${money(ranked(id, stat).reduce((t, r) => t + r.v, 0))}</span>`
    : stat.label;

/** The tab: a section of cards for each part of the game, or one stat's whole list. */
export function playerStatsTab(id: number, key?: string) {
  if (!D.squadStats) return card({ body: empty('Not in this season’s data') });
  const stat = STATS.find((s) => s.key === key);
  if (stat) return fullListCard(titleOf(id, stat), stat.about, href.team(id, 'player-stats'), entries(id, stat, 36));
  return topThreeSections(
    SECTIONS.map(([title, stats]) => [
      title,
      stats.map((s) => topThreeCard(titleOf(id, s), href.team(id, 'player-stats', s.key), entries(id, s).slice(0, 3))),
    ]),
    'Nobody has played for the team yet',
  );
}
