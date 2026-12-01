#!/usr/bin/env node
// Builds public/data.json for the FotMob Draft League page.
//
// Everything comes from the public FPL Draft API (no login needed), plus the main
// FPL game's bootstrap, whose expected points stand in for the site's own (src/model)
// until a gameweek has been played. Node 24+ (it runs the TypeScript directly). The
// pieces live in src/build/.
//
//   node scripts/build-data.ts                         league 23793 -> public/data.json
//   node scripts/build-data.ts --league 12345 --out public/data.json
//   node scripts/build-data.ts --cache .cache          reuse raw API responses (local dev)
//   node scripts/build-data.ts --archive               freeze the season into seasons/ now
//
// Beside data.json go public/stats/<gw>.json, everyone's stats in each of a gameweek's
// matches, and public/stats/history.json, everyone's earlier seasons from FPL's main game. A finished season is frozen into public/seasons/<2026-27>.json automatically,
// its stats into public/seasons/<2026-27>/stats/, with a summary for the next season's
// model to start from in public/seasons/model/, and public/seasons/index.json lists every
// season the page can show.

import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Data, PlPastSeasons } from '../src/shared/data.ts';
import * as api from '../src/shared/fpl-api.ts';
import { FPL_API, fetchLeague, fetchOptional } from '../src/build/api.ts';
import { buildPastSeasons } from '../src/build/past-seasons.ts';
import { buildDraft } from '../src/build/draft.ts';
import { buildGameweekList, buildGameweeks, buildRecords } from '../src/build/gameweeks.ts';
import {
  buildEvents,
  buildLineups,
  buildLiveData,
  buildUnderlying,
  buildManagers,
  buildMatches,
  lineupOf,
  patchLiveScores,
} from '../src/build/lineups.ts';
import { deadlineFlags } from '../src/build/expected.ts';
import { RELAY_URL } from '../src/build/config.ts';
import { fetchRelayed, recordInPlay } from '../src/build/in-play.ts';
import { oddsModel, priceMatches } from '../src/build/odds.ts';
import { readSummary, summariseSeason, writeSummary } from '../src/build/last-season.ts';
import {
  buildClubs,
  buildMeta,
  buildPlayers,
  readPrevious,
  seasonName,
  seasonSlug,
  writeIfChanged,
  writeSeasonIndex,
} from '../src/build/output.ts';
import {
  buildPlMatches,
  buildPlSeasonStats,
  buildPlStats,
  fetchFormations,
  fetchMoments,
  readMoments,
} from '../src/build/premier-league.ts';
import { readSeason } from '../src/build/season.ts';
import { simulate } from '../src/build/simulation.ts';
import { buildProjected, buildSquadStats } from '../src/build/squad-stats.ts';
import {
  buildPointsTable,
  buildResults,
  buildSeasonStats,
  buildTables,
  premierLeagueTable,
  premierLeagueTwins,
} from '../src/build/tables.ts';
import { buildTransfers } from '../src/build/transfers.ts';
import { parseArgs } from '../src/build/util.ts';

const args = parseArgs(process.argv.slice(2));
const arg = (name: string) => (typeof args[name] === 'string' ? args[name] : undefined);
const LEAGUE_ID = Number(arg('league') ?? process.env.LEAGUE_ID ?? 23793);
const OUT_FILE = arg('out') ?? 'public/data.json';
const CACHE_DIR = arg('cache') ?? null;
const SEASONS_DIR = path.join(path.dirname(OUT_FILE), 'seasons');

// The last build's output: started matches keep the odds it priced them at and the live
// odds it recorded, and the gameweek being played FPL's expected points as they were at
// the deadline, while it is FPL's that are in use.
const previous = await readPrevious(OUT_FILE);
const fetched = await fetchLeague(LEAGUE_ID, CACHE_DIR);
// Last season's summary, which the model's shares and club ratings start from.
const season = readSeason(fetched, await readSummary(SEASONS_DIR, seasonName(fetched.boot.events.data, 1)));
// The real matches' formations, from the Premier League's match centre (once per match).
const formations = await fetchFormations(season, previous, CACHE_DIR);

const { managers, managerIds, entryByLeagueEntry } = buildManagers(season);
const matches = buildMatches(season, entryByLeagueEntry);
const lineups = buildLineups(season, matches, formations);
const lineup = lineupOf(lineups);
patchLiveScores(matches, lineup);

const results = buildResults(managerIds, matches);
const { overall, form, luck, xg, scoresByGw } = buildTables(season, managerIds, entryByLeagueEntry, matches, results, lineup);
const seasonStats = buildSeasonStats(season, managerIds, results, lineup);
const plTable = premierLeagueTable(
  season.gws.flatMap((gw) => season.live[gw].fixtures),
  season.boot.teams,
);
const { candidates, topGameweeks, worstGameweeks } = buildGameweeks(season, managerIds, matches, lineup);
const records = buildRecords(season, managerIds, matches, candidates, seasonStats, lineup);
const waiverOrder = [...managers].sort((a, b) => a.waiverPick - b.waiverPick).map((m) => m.id);
const transfers = buildTransfers(season, managerIds, waiverOrder, lineup);
const draft = buildDraft(season, managerIds, lineup);
const model = oddsModel(season, managerIds, scoresByGw);
priceMatches(matches, model, season.nextGw, previous);
const simulation = simulate(season, managerIds, matches, overall, model);

const live = buildLiveData(
  season,
  lineups,
  { now: model.expectedNow, fromFpl: model.fromFpl, fplNow: model.fplNow, parts: model.partsNow },
  previous,
);
const projected = buildProjected(season, lineups, live?.ep, previous);

const data: Data = {
  meta: buildMeta(season, LEAGUE_ID, model.hasProjections),
  managers,
  clubs: buildClubs(season),
  gameweeks: buildGameweekList(season, fetched.fplBoot),
  matches,
  tables: { overall, form, xg, luck, points: buildPointsTable(seasonStats), premierLeague: plTable },
  simulation,
  plTwins: premierLeagueTwins(overall, plTable),
  lineups,
  events: buildEvents(season, lineups),
  ...buildUnderlying(season, lineups),
  projected,
  squadStats: buildSquadStats(season, lineups, projected),
  plMatches: buildPlMatches(season, formations),
  clubStrength: model.clubStrength,
  flags: deadlineFlags(season, previous),
  live,
  topGameweeks,
  worstGameweeks,
  seasonStats,
  records,
  transfers,
  draft,
  players: buildPlayers(
    season,
    draft.picks.map((p) => p.player),
    lineups,
    model.expected,
    model.fromFpl ? undefined : model.fplExpected,
    model.parts,
    model.ahead,
  ),
};

// Everyone's stats in each match and what happened in it when, a file per gameweek, which
// the Premier League's player stats and a match's commentary load when they're opened, and
// the season's so far, for its Players tab.
// Moments asked for after full time stay as the last build's files had them (on the live
// site, the deploy downloads them first).
const STATS_DIR = path.join(path.dirname(OUT_FILE), 'stats');
const moments = await fetchMoments(season, await readMoments(STATS_DIR), CACHE_DIR);
const plStats = buildPlStats(season, data.plMatches ?? [], moments);
const plSeason = buildPlSeasonStats(season, model.upcoming);

// What the live odds say now in each head-to-head being played, after what earlier builds
// recorded, with the gameweek's stats for the defensive contributions made so far, and what
// the relay's Worker recorded every minute in between (none when it can't be reached).
recordInPlay(
  data,
  previous,
  plStats.find((s) => s.gw === data.live?.gw),
  Date.parse(data.meta.generatedAt!),
  await fetchRelayed(RELAY_URL, data, previous),
);

const { currentGw, game } = season;
if (await writeIfChanged(OUT_FILE, data)) {
  console.log(
    `Wrote ${OUT_FILE}: ${managers.length} managers, GW${currentGw}${game.current_event_finished ? ' (finished)' : ' (live)'}, ` +
      `${transfers.moves.length} moves, ${Object.keys(data.players).length} players${model.hasProjections ? '' : ', no projections'}.`,
  );
} else {
  console.log(`No changes for GW${currentGw}; ${OUT_FILE} left as is.`);
}

// Everyone's earlier seasons, for a player's page: kept from the last build's file, and asked of
// FPL's main game only for those it hasn't got (the first time, every player, a few at a time).
const HISTORY_FILE = path.join(STATS_DIR, 'history.json');
const keptHistory = (await readFile(HISTORY_FILE, 'utf8').then(JSON.parse, () => null)) as PlPastSeasons | null;
const mainIds = new Map((fetched.fplBoot?.elements ?? []).map((el) => [el.code, el.id]));
const history = fetched.fplBoot
  ? await buildPastSeasons(
      data.meta.season,
      [...season.elements.values()].map((el) => ({ code: el.code, mainId: mainIds.get(el.code) })),
      keptHistory,
      (mainId) => fetchOptional(`${FPL_API}/element-summary/${mainId}/`, api.FplElementSummary, CACHE_DIR),
    )
  : keptHistory;

const writeStats = async (dir: string) => {
  await mkdir(dir, { recursive: true });
  for (const s of plStats) await writeIfChanged(path.join(dir, `${s.gw}.json`), s);
  await writeIfChanged(path.join(dir, 'season.json'), plSeason);
};
await writeStats(STATS_DIR);
if (history) await writeIfChanged(HISTORY_FILE, history);

await mkdir(SEASONS_DIR, { recursive: true });
const seasonOver = season.events.length > 0 && season.events.every((e) => e.finished);
if (seasonOver || args.archive) {
  const archive = path.join(SEASONS_DIR, `${seasonSlug(data.meta.season)}.json`);
  if (await writeIfChanged(archive, data)) console.log(`Archived ${data.meta.season} to ${archive}.`);
  await writeStats(path.join(SEASONS_DIR, seasonSlug(data.meta.season), 'stats'));
  if (await writeSummary(SEASONS_DIR, summariseSeason(season, data.meta.season)))
    console.log(`Summed up ${data.meta.season} for next season's model.`);
}
await writeSeasonIndex(SEASONS_DIR, OUT_FILE, data.meta);
