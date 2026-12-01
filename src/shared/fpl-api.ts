// Zod schemas for the FPL API responses the build and the live relay read. Only the
// fields in use are listed (Zod drops the rest), and anything the API leaves empty at
// some point in a season is nullable, so a parse failure means FPL really changed shape.

import { z } from 'zod';

const id = z.number().int();
/** Some numeric stats come back as strings ("0.45"). */
const numeric = z.union([z.number(), z.string()]);

// --- Draft: league/{id}/details ----------------------------------------------

export const LeagueDetails = z.object({
  league: z.object({
    name: z.string(),
    start_event: id,
    stop_event: id,
    draft_tz_show: z.string().nullish(),
  }),
  league_entries: z.array(
    z.object({
      id,
      /** Empty for a place nobody has joined yet. */
      entry_id: id.nullable(),
      entry_name: z.string(),
      short_name: z.string(),
      player_first_name: z.string(),
      player_last_name: z.string(),
      waiver_pick: z.number(),
    }),
  ),
  matches: z.array(
    z.object({
      event: id,
      league_entry_1: id,
      league_entry_2: id,
      league_entry_1_points: z.number(),
      league_entry_2_points: z.number(),
      started: z.boolean(),
      finished: z.boolean(),
    }),
  ),
  standings: z.array(
    z.object({
      league_entry: id,
      rank: z.number(),
      last_rank: z.number().nullable(),
      matches_won: z.number(),
      matches_drawn: z.number(),
      matches_lost: z.number(),
      points_for: z.number(),
      points_against: z.number(),
      total: z.number(),
    }),
  ),
});

// --- Draft: bootstrap-static -------------------------------------------------

export const Fixture = z.object({
  id,
  /** The match's id in the Premier League's own match centre. */
  code: z.number().optional(),
  team_h: id,
  team_a: id,
  started: z.boolean().nullable(),
  finished: z.boolean(),
  finished_provisional: z.boolean(),
  team_h_score: z.number().nullable(),
  team_a_score: z.number().nullable(),
  kickoff_time: z.string().nullish(),
  /** Minutes played so far. */
  minutes: z.number().nullish(),
});

const positionLimits = Object.fromEntries(
  ['GKP', 'DEF', 'MID', 'FWD'].flatMap((pos) => [
    [`min_play_${pos}`, z.number()],
    [`max_play_${pos}`, z.number()],
  ]),
) as Record<`${'min' | 'max'}_play_${'GKP' | 'DEF' | 'MID' | 'FWD'}`, z.ZodNumber>;

export const Bootstrap = z.object({
  events: z.object({
    data: z.array(
      z.object({
        id,
        finished: z.boolean(),
        deadline_time: z.string(),
        waivers_time: z.string().nullable(),
        trades_time: z.string().nullable(),
      }),
    ),
  }),
  elements: z.array(
    z.object({
      id,
      code: id,
      team: id,
      element_type: z.number(),
      web_name: z.string(),
      first_name: z.string(),
      second_name: z.string(),
      total_points: z.number(),
      status: z.string(),
      /** When FPL put him in the game: after the draft for a signing late in the window, or one later in the season. */
      added: z.string().nullish(),
      news: z.string().nullish(),
      form: numeric.nullish(),
      chance_of_playing_next_round: z.number().nullable(),
      chance_of_playing_this_round: z.number().nullish(),
      // His season so far, for the Premier League's Players tab (stats/season.json).
      minutes: z.number().optional(),
      goals_scored: z.number().optional(),
      assists: z.number().optional(),
      expected_goals: numeric.nullish(),
      expected_assists: numeric.nullish(),
      expected_goals_conceded: numeric.nullish(),
      clean_sheets: z.number().optional(),
      goals_conceded: z.number().optional(),
      own_goals: z.number().optional(),
      penalties_saved: z.number().optional(),
      penalties_missed: z.number().optional(),
      yellow_cards: z.number().optional(),
      red_cards: z.number().optional(),
      saves: z.number().optional(),
      bonus: z.number().optional(),
      bps: z.number().optional(),
      influence: numeric.nullish(),
      creativity: numeric.nullish(),
      threat: numeric.nullish(),
      ict_index: numeric.nullish(),
      clearances_blocks_interceptions: z.number().optional(),
      recoveries: z.number().optional(),
      tackles: z.number().optional(),
      defensive_contribution: z.number().optional(),
    }),
  ),
  teams: z.array(z.object({ id, code: id, name: z.string(), short_name: z.string() })),
  /** Upcoming fixtures by gameweek. */
  fixtures: z.record(z.string(), z.array(Fixture)).nullish(),
  settings: z.object({
    league: z.object({ h2h_win: z.number(), h2h_draw: z.number(), h2h_lose: z.number() }),
    // Points per position are looked up by name (goals_scored_DEF and so on).
    scoring: z.object({ long_play_limit: z.number(), concede_limit: z.number(), assists: z.number() }).catchall(z.unknown()),
    squad: z.object({ play: z.number(), ...positionLimits }),
  }),
});

// --- Draft: game -------------------------------------------------------------

export const Game = z.object({
  current_event: id.nullable(),
  current_event_finished: z.boolean(),
  next_event: id.nullable(),
});

// --- Draft: transactions, trades, draft choices, element status -------------

export const Transactions = z.object({
  transactions: z.array(
    z.object({
      entry: id,
      element_in: id,
      element_out: id,
      event: id,
      /** "w" waiver, "f" free agent. */
      kind: z.string(),
      /** "a" accepted; for waivers "di"/"do" when the player in or out was already gone. */
      result: z.string(),
      added: z.string(),
      index: z.number().nullable(),
      priority: z.number().nullable(),
    }),
  ),
});

export const Trades = z.object({
  trades: z.array(
    z.object({
      event: id,
      offered_entry: id,
      received_entry: id,
      offer_time: z.string(),
      response_time: z.string().nullable(),
      /** "p" processed (went through). */
      state: z.string(),
      tradeitem_set: z.array(z.object({ element_in: id, element_out: id })),
    }),
  ),
});

export const DraftChoices = z.object({
  choices: z.array(
    z.object({
      element: id.nullable(),
      entry: id,
      index: z.number(),
      round: z.number(),
      pick: z.number(),
      was_auto: z.boolean(),
      choice_time: z.string().nullish(),
    }),
  ),
});

export const ElementStatus = z.object({
  /** `status`: a available, o owned, l locked (dropped this round: not to be signed until the next waivers). */
  element_status: z.array(z.object({ element: id, owner: id.nullable(), status: z.string().optional() })),
});

// --- Draft: event/{gw}/live ----------------------------------------------------

const statList = z.array(z.object({ element: id, value: z.number() }));

export const LiveFeed = z.object({
  elements: z.record(
    z.string(),
    z.object({
      stats: z.object({
        total_points: z.number(),
        minutes: z.number(),
        goals_scored: z.number(),
        assists: z.number(),
        clean_sheets: z.number(),
        goals_conceded: z.number(),
        // For the icons on the pitches only, so a feed without them still parses.
        own_goals: z.number().optional(),
        penalties_saved: z.number().optional(),
        penalties_missed: z.number().optional(),
        yellow_cards: z.number().optional(),
        red_cards: z.number().optional(),
        bonus: z.number().optional(),
        starts: z.number().optional(),
        expected_goals: numeric.nullish(),
        expected_assists: numeric.nullish(),
        expected_goals_conceded: numeric.nullish(),
        // For the expected-points model (src/model), and the Premier League's player stats.
        saves: z.number().optional(),
        defensive_contribution: z.number().optional(),
        // For the Premier League's player stats only (PlStats in data.ts).
        bps: z.number().optional(),
        influence: numeric.nullish(),
        creativity: numeric.nullish(),
        threat: numeric.nullish(),
        ict_index: numeric.nullish(),
        clearances_blocks_interceptions: z.number().optional(),
        recoveries: z.number().optional(),
        tackles: z.number().optional(),
      }),
      /** Per match: [the stats that scored, with what each scored, fixture id]. */
      explain: z.array(z.tuple([z.array(z.object({ stat: z.string(), value: z.number(), points: z.number().optional() })), id])).optional(),
    }),
  ),
  fixtures: z.array(
    Fixture.extend({
      stats: z.array(z.object({ s: z.string(), h: statList, a: statList })).nullish(),
    }),
  ),
});

// --- Draft: entry/{id}/event/{gw} ----------------------------------------------

export const EntryPicks = z.object({
  picks: z.array(z.object({ element: id, position: z.number() })),
  subs: z.array(z.object({ element_in: id, element_out: id })).nullish(),
});

// --- Main FPL game: bootstrap-static (projections and players' details) -------

export const FplBootstrap = z.object({
  elements: z.array(
    z.object({
      /** The main game's own id for him (its element-summary's), which isn't the Draft game's. */
      id: id.optional(),
      code: id,
      ep_next: numeric.nullable(),
      ep_this: numeric.nullish(),
      penalties_order: z.number().nullish(),
      /** His country, an id in regions/; born and joined his club, as YYYY-MM-DD. The Draft game has none of them. */
      region: z.number().nullish(),
      birth_date: z.string().nullish(),
      team_join_date: z.string().nullish(),
      /** His price, in tenths of a million. */
      now_cost: z.number().nullish(),
    }),
  ),
  /** The season and its months, by gameweek. */
  phases: z.array(z.object({ name: z.string(), start_event: z.number(), stop_event: z.number() })).optional(),
  /** Whether FPL has checked each gameweek's stats (Opta's BPS, defensive contributions, contentious goals), after its matches. */
  events: z.array(z.object({ id, data_checked: z.boolean() })).optional(),
});

// --- Main FPL game: element-summary/{id}/ ----------------------------------------

const stat = numeric.nullish().transform((x) => Number(x ?? 0));

/** A player's earlier seasons in the Premier League, as FPL has them: older ones lack the expected stats and the defensive ones. */
export const FplElementSummary = z.object({
  history_past: z.array(
    z.object({
      season_name: z.string(),
      end_cost: stat,
      total_points: stat,
      minutes: stat,
      starts: stat,
      goals_scored: stat,
      assists: stat,
      expected_goals: stat,
      expected_assists: stat,
      clean_sheets: stat,
      goals_conceded: stat,
      defensive_contribution: stat,
      saves: stat,
      bonus: stat,
      bps: stat,
      yellow_cards: stat,
      red_cards: stat,
    }),
  ),
});
export type FplElementSummary = z.infer<typeof FplElementSummary>;

// --- Main FPL game: regions/ ----------------------------------------------------

/** The countries players come from, England, Scotland, Wales and Northern Ireland among them (EN, S1, WA and NN). */
export const FplRegions = z.array(z.object({ id, name: z.string(), iso_code_short: z.string() }));

// --- Main FPL game: fixtures/?future=1 (projections only) ----------------------

/** Every fixture still to come, with its gameweek (none while it is unscheduled). Clubs have the Draft game's ids. */
export const FplFixtures = z.array(Fixture.extend({ event: z.number().nullable() }));

// --- The Premier League's match centre: matches/{code}/lineups -----------------------

/** Each side's formation, its XI line by line from the goalkeeper (as player codes, FPL's too) and its substitutes; empty until the lineups are out. */
export const PlLineups = z.array(
  z.object({
    teamId: z.string(),
    formation: z.string().nullish(),
    lineup: z.array(z.array(z.string())),
    subs: z.array(z.string()).nullish(),
  }),
);

/** What happened in a match and when, each side's goals (with the assister), cards and substitutions, by player codes as in PlLineups. */
const minute = z.object({ period: z.string(), time: z.string() });
// Players can be missing (a coach's card), and those are left out.
const PlEventSide = z.object({
  goals: z.array(minute.extend({ goalType: z.string(), playerId: z.string().nullish(), assistPlayerId: z.string().nullish() })).nullish(),
  cards: z.array(minute.extend({ type: z.string(), playerId: z.string().nullish() })).nullish(),
  subs: z.array(minute.extend({ playerOnId: z.string().nullish(), playerOffId: z.string().nullish() })).nullish(),
});
export const PlEvents = z.object({ homeTeam: PlEventSide, awayTeam: PlEventSide });

export type LeagueDetails = z.infer<typeof LeagueDetails>;
export type Bootstrap = z.infer<typeof Bootstrap>;
export type Element = Bootstrap['elements'][number];
export type Fixture = z.infer<typeof Fixture>;
export type Game = z.infer<typeof Game>;
export type Transaction = z.infer<typeof Transactions>['transactions'][number];
export type Trade = z.infer<typeof Trades>['trades'][number];
export type DraftChoice = z.infer<typeof DraftChoices>['choices'][number];
export type LiveFeed = z.infer<typeof LiveFeed>;
export type EntryPicks = z.infer<typeof EntryPicks>;
export type FplBootstrap = z.infer<typeof FplBootstrap>;
export type FplFixtures = z.infer<typeof FplFixtures>;
export type FplRegions = z.infer<typeof FplRegions>;
export type PlLineups = z.infer<typeof PlLineups>;
export type PlEvents = z.infer<typeof PlEvents>;
