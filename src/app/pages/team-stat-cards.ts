// A draft team's Team stats, as fotmob.com's: a card for each stat ranking the league's teams,
// with the top three in it, or the top two and this team where it's lower down, each a link to
// the whole table for that stat. What its players did counts in the gameweeks they were in its
// XI (Data.squadStats); its squad value and age are the squad's now.

import { SQUAD_STATS, type SquadStat } from '../../shared/data.ts';
import { avatar } from '../components.ts';
import { esc, plural } from '../format.ts';
import { mgr, player, slotOf } from '../lookups.ts';
import { href } from '../router.ts';
import { D } from '../state.ts';
import { fullListCard, money, one, ranksOf, signed, topThreeCard, topThreeSections, two, type Entry } from '../top-three.ts';

/** A team's season: its players' SQUAD_STATS added up, and what's worked out from its squad and results. */
type Totals = Record<SquadStat, number> & {
  /** Goalkeepers' and defenders' clean sheets, expected goals conceded and minutes in the XI. */
  defCleanSheets: number;
  defXgc: number;
  defMinutes: number;
  /** Players who have been in the XI. */
  used: number;
  /** The squad now: its value, average age (where FPL knows their birthdays) and countries. */
  value: number;
  size: number;
  age: number | undefined;
  countries: number;
  /** Points scored and conceded in its head-to-heads, and matches played. */
  pf: number;
  pa: number;
  played: number;
  moves: number;
  net: number;
};

interface Stat {
  key: string;
  label: string;
  /** What it counts, for the whole table. */
  about: string;
  value: (t: Totals) => number | undefined;
  shown?: (x: number) => string;
  /** Under the team in the whole table. */
  meta?: (t: Totals) => string;
  /** Lower is better. */
  fewer?: true;
}

const DEFENDERS = new Set(['GKP', 'DEF']);
const YEAR = 365.25 * 864e5;

function totalsOf(id: number): Totals {
  const team = D.squadStats?.[id] ?? {};
  const sums = Object.fromEntries(SQUAD_STATS.map((key) => [key, 0])) as Record<SquadStat, number>;
  let [defCleanSheets, defXgc, defMinutes, used] = [0, 0, 0, 0];
  for (const [pid, row] of Object.entries(team)) {
    SQUAD_STATS.forEach((key, i) => (sums[key] += row[i]));
    const s = (key: SquadStat) => row[SQUAD_STATS.indexOf(key)];
    if (s('starts')) used++;
    if (DEFENDERS.has(player(Number(pid))?.pos ?? ''))
      [defCleanSheets, defXgc, defMinutes] = [defCleanSheets + s('cleanSheets'), defXgc + s('xgc'), defMinutes + s('minutes')];
  }
  const squad = Object.values(D.players).filter((p) => p.owner === id);
  const born = squad.flatMap((p) => (p.born ? [Date.parse(p.born)] : []));
  const now = Date.parse(D.meta.generatedAt ?? '') || Date.now();
  const row = D.tables.overall.find((r) => r.id === id);
  const moves = D.transfers.summary.find((t) => t.id === id);
  return {
    ...sums,
    defCleanSheets,
    defXgc,
    defMinutes,
    used,
    value: squad.reduce((t, p) => t + (p.price ?? 0), 0),
    size: squad.length,
    age: born.length ? born.reduce((t, b) => t + (now - b) / YEAR, 0) / born.length : undefined,
    countries: new Set(squad.flatMap((p) => (p.nation ? [p.nation[0]] : []))).size,
    pf: row?.pf ?? 0,
    pa: row?.pa ?? 0,
    played: row?.played ?? 0,
    moves: moves?.moves ?? 0,
    net: moves?.net ?? 0,
  };
}

const starts = (t: Totals) => `${plural(t.used, 'player')} used`;

const SECTIONS: [title: string, stats: Stat[]][] = [
  [
    'Top stats',
    [
      {
        key: 'points',
        label: 'Points scored',
        about: 'Points scored in its head-to-heads',
        value: (t) => t.pf,
        meta: (t) => `${t.pa} conceded in ${plural(t.played, 'match', 'matches')}`,
      },
      { key: 'goals', label: 'Goals', about: 'Goals by its XI', value: (t) => t.goals, meta: (t) => `${one(t.xg)} xG` },
      {
        key: 'xg',
        label: 'Expected goals (xG)',
        about: 'xG of its XI',
        value: (t) => t.xg,
        shown: one,
        meta: (t) => plural(t.goals, 'goal'),
      },
      {
        key: 'clean-sheets',
        label: 'Clean sheets',
        about: 'Clean sheets kept by the goalkeepers and defenders in its XI',
        value: (t) => t.defCleanSheets,
        meta: (t) => `${t.defMinutes} minutes by goalkeepers and defenders`,
      },
      {
        key: 'xgc',
        label: 'xGC per 90',
        about: 'Expected goals conceded by the goalkeepers and defenders in its XI, per 90 minutes each played',
        value: (t) => (t.defMinutes ? (t.defXgc / t.defMinutes) * 90 : undefined),
        shown: two,
        meta: (t) => `${one(t.defXgc)} xGC in ${t.defMinutes} minutes`,
        fewer: true,
      },
      { key: 'minutes', label: 'Minutes played', about: 'Minutes played by its XI', value: (t) => t.minutes, meta: starts },
      {
        key: 'squad-value',
        label: 'Squad value',
        about: 'The squad now, at FPL’s prices in its main game',
        value: (t) => t.value || undefined,
        shown: money,
        meta: (t) => plural(t.size, 'player'),
      },
    ],
  ],
  [
    'Attack',
    [
      { key: 'assists', label: 'Assists', about: 'Assists by its XI', value: (t) => t.assists, meta: (t) => `${one(t.xa)} xA` },
      {
        key: 'xa',
        label: 'Expected assists (xA)',
        about: 'xA of its XI',
        value: (t) => t.xa,
        shown: one,
        meta: (t) => plural(t.assists, 'assist'),
      },
      {
        key: 'finishing',
        label: 'Goals above xG',
        about: 'Goals by its XI less their xG: whose players have finished their chances best',
        value: (t) => t.goals - t.xg,
        shown: signed,
        meta: (t) => `${plural(t.goals, 'goal')} from ${one(t.xg)} xG`,
      },
      { key: 'bonus', label: 'Bonus points', about: 'Bonus points won by its XI', value: (t) => t.bonus, meta: (t) => `${t.bps} BPS` },
      { key: 'hauls', label: 'Hauls', about: 'Players’ gameweeks of 10 points or more in its XI', value: (t) => t.hauls, meta: starts },
    ],
  ],
  [
    'Defence',
    [
      {
        key: 'defcons',
        label: 'Defensive contributions',
        about: 'The times its XI’s players reached FPL’s threshold for them',
        value: (t) => t.defcons,
        meta: (t) => `${plural(t.tackles, 'tackle')} · ${plural(t.recoveries, 'recovery', 'recoveries')}`,
      },
      {
        key: 'saves',
        label: 'Saves',
        about: 'Saves by the goalkeepers in its XI',
        value: (t) => t.saves,
        meta: (t) => `${plural(t.pensSaved, 'penalty', 'penalties')} saved`,
      },
      { key: 'tackles', label: 'Tackles', about: 'Tackles by its XI', value: (t) => t.tackles, meta: starts },
      {
        key: 'points-conceded',
        label: 'Points conceded',
        about: 'Points scored against it in its head-to-heads',
        value: (t) => (t.played ? t.pa : undefined),
        meta: (t) => `${plural(t.played, 'match', 'matches')}`,
        fewer: true,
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
          'Its XI’s projected points at each deadline, the site’s, as picked, added up over the finished gameweeks from the second (the first has none)',
        value: (t) => t.projected || undefined,
        shown: one,
        meta: (t) => `${t.projectedGwPts} scored`,
      },
      {
        key: 'above-projection',
        label: 'Points above projection',
        about:
          'Points scored by its XI less its projected points at each deadline, over the finished gameweeks from the second (the first has none)',
        value: (t) => (t.projected ? t.projectedGwPts - t.projected : undefined),
        shown: signed,
        meta: (t) => `${t.projectedGwPts} scored · ${one(t.projected)} projected`,
      },
      {
        key: 'xp',
        label: 'Expected points (xP)',
        about: 'What its XI’s chances were worth: their goals, assists and clean sheets swapped for xG, xA and xCS',
        value: (t) => t.xp || undefined,
        shown: one,
        meta: (t) => `${t.points} scored`,
      },
      {
        key: 'above-xp',
        label: 'Points above xP',
        about: 'Points scored by its XI less their xP: the luck of the finishing',
        value: (t) => (t.xp ? t.points - t.xp : undefined),
        shown: signed,
        meta: (t) => `${t.points} scored · ${one(t.xp)} xP`,
      },
    ],
  ],
  [
    'Discipline',
    [
      { key: 'yellow', label: 'Yellow cards', about: 'Yellow cards in its XI', value: (t) => t.yellow, meta: starts },
      { key: 'red', label: 'Red cards', about: 'Red cards in its XI', value: (t) => t.red, meta: starts },
      { key: 'own-goals', label: 'Own goals', about: 'Own goals in its XI', value: (t) => t.ownGoals, meta: starts },
      { key: 'penalties-missed', label: 'Penalties missed', about: 'Penalties missed in its XI', value: (t) => t.pensMissed, meta: starts },
    ],
  ],
  [
    'Squad',
    [
      {
        key: 'bench',
        label: 'Points on the bench',
        about: 'Points scored on its bench',
        value: (t) => t.benchPts,
        meta: (t) => plural(t.autoSubs, 'automatic substitution'),
      },
      {
        key: 'auto-subs',
        label: 'Automatic substitutions',
        about: 'Players who came on from its bench for a starter who didn’t play',
        value: (t) => t.autoSubs,
        meta: (t) => `${t.benchPts} points on the bench`,
      },
      {
        key: 'players-used',
        label: 'Players used',
        about: 'Players who have been in its XI',
        value: (t) => t.used,
        meta: (t) => `${t.minutes} minutes`,
      },
      {
        key: 'transfers',
        label: 'Transfers',
        about: 'Waivers, free agents and trades',
        value: (t) => t.moves,
        meta: (t) => `${signed(t.net).replace('.0', '')} net points`,
      },
      {
        key: 'transfer-points',
        label: 'Net transfer points',
        about: 'What came in less what went out, while each player in stayed in the squad',
        value: (t) => (t.moves ? t.net : undefined),
        shown: (x) => signed(x).replace('.0', ''),
        meta: (t) => plural(t.moves, 'transfer'),
      },
      {
        key: 'age',
        label: 'Average age',
        about: 'The squad now, in years',
        value: (t) => t.age,
        shown: one,
        meta: (t) => plural(t.size, 'player'),
        fewer: true,
      },
      {
        key: 'countries',
        label: 'Countries',
        about: 'Countries the squad now comes from',
        value: (t) => t.countries || undefined,
        meta: (t) => plural(t.size, 'player'),
      },
    ],
  ],
];

const STATS = SECTIONS.flatMap(([, stats]) => stats);

// A stat's table of the league's teams, best first: level ones share a place, in the table's order.
function table(stat: Stat, totals: Map<number, Totals>, mine: number): Entry[] {
  const order = D.tables.overall.map((r) => r.id);
  const rows = D.managers
    .flatMap((m) => {
      const t = totals.get(m.id)!;
      const v = stat.value(t);
      return v === undefined || !Number.isFinite(v) ? [] : [{ id: m.id, t, v }];
    })
    .sort((a, b) => (stat.fewer ? a.v - b.v : b.v - a.v) || order.indexOf(a.id) - order.indexOf(b.id));
  // Ranked on the figures as shown, so that two shown alike share a place.
  const shown = rows.map((r) => (stat.shown ?? String)(r.v));
  return ranksOf(shown).map((rank, i) => {
    const { id, t } = rows[i];
    return {
      rank,
      lead: avatar(id, 24),
      name: `<a href="${href.team(id, 'stats')}">${esc(mgr(id)!.team)}</a>`,
      meta: [esc(mgr(id)!.first), stat.meta?.(t)].filter(Boolean).join(' · '),
      value: shown[i],
      slot: slotOf(id),
      mine: id === mine,
    };
  });
}

// The top three, or the top two and this team where it's lower down, as fotmob.com's.
function topOf(entries: Entry[]) {
  const at = entries.findIndex((e) => e.mine);
  return at < 3 ? entries.slice(0, 3) : [...entries.slice(0, 2), entries[at]];
}

/** The cards, a section for each part of the game, or one stat's whole table. */
export function teamStatCards(id: number, key?: string) {
  if (!D.squadStats) return '';
  const totals = new Map(D.managers.map((m) => [m.id, totalsOf(m.id)]));
  const stat = STATS.find((s) => s.key === key);
  if (stat) return fullListCard(stat.label, stat.about, href.team(id, 'stats'), table(stat, totals, id));
  return topThreeSections(
    SECTIONS.map(([title, stats]) => [
      title,
      stats.map((s) => topThreeCard(s.label, href.team(id, 'stats', s.key), topOf(table(s, totals, id)))),
    ]),
    'Nothing yet',
  );
}

/** Whether the tab shows one stat's whole table rather than the cards and the season. */
export const isStatTable = (key?: string) => Boolean(D.squadStats && STATS.some((s) => s.key === key));
