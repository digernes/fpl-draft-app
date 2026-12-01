import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildPastSeasons } from '../src/build/past-seasons.ts';
import type { FplElementSummary } from '../src/shared/fpl-api.ts';

const past = (season_name: string, total_points: number): FplElementSummary['history_past'][number] => ({
  season_name,
  end_cost: 55,
  total_points,
  minutes: 900,
  starts: 10,
  goals_scored: 2,
  assists: 1,
  expected_goals: 1.234,
  expected_assists: 0.5,
  clean_sheets: 3,
  goals_conceded: 9,
  defensive_contribution: 40,
  saves: 0,
  bonus: 4,
  bps: 150,
  yellow_cards: 1,
  red_cards: 0,
});

describe('everyone’s earlier seasons', () => {
  it('asks FPL’s main game about each player once, the latest season first, in PAST_STATS’ order', async () => {
    const asked: number[] = [];
    const out = await buildPastSeasons('2026/27', [{ code: 100, mainId: 7 }], null, async (id) => {
      asked.push(id);
      return { history_past: [past('2024/25', 80), past('2025/26', 120)] };
    });
    assert.deepEqual(asked, [7]);
    assert.deepEqual(out, {
      season: '2026/27',
      players: {
        100: [
          ['2025/26', 120, 900, 10, 2, 1, 1.23, 0.5, 3, 9, 40, 0, 4, 150, 1, 0, 5.5],
          ['2024/25', 80, 900, 10, 2, 1, 1.23, 0.5, 3, 9, 40, 0, 4, 150, 1, 0, 5.5],
        ],
      },
    });
  });

  it('keeps the last file’s players in the same season, and asks only about the new, the failed and every one in a new season', async () => {
    const kept = { season: '2026/27', players: { 100: [['2025/26', 1]] as [string, ...number[]][] } };
    const players = [
      { code: 100, mainId: 7 },
      { code: 200, mainId: 8 },
      { code: 300, mainId: 9 },
      { code: 400, mainId: undefined }, // not in the main game
    ];
    const asked: number[] = [];
    const answer = async (id: number) => (asked.push(id), id === 9 ? null : { history_past: [] });
    const out = await buildPastSeasons('2026/27', players, kept, answer);
    assert.deepEqual(asked.sort(), [8, 9]);
    assert.deepEqual(out.players, { 100: [['2025/26', 1]], 200: [] }); // 300 failed: asked again next time
    asked.length = 0;
    await buildPastSeasons('2027/28', players, kept, answer);
    assert.deepEqual(asked.sort(), [7, 8, 9]);
  });
});
