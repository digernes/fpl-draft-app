import './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { gameweekReviewCard } from '../src/app/cards.ts';
import { setData, setLive } from '../src/app/state.ts';
import { listRows } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

beforeEach(() => setLive(null));

describe('a gameweek’s review', () => {
  it('names the player of the week: the XI player with the most points', () => {
    setData(season());
    // GW 2: Salah's 9 in Cy's XI, ahead of Watkins's 8.
    assert.ok(listRows(gameweekReviewCard(2)).some((r) => /^Player of the week Salah\s+· for Cy 9$/.test(r)));
  });

  it('has no player of the week while nobody in an XI has scored, as at a gameweek’s start', () => {
    const d = season();
    for (const p of Object.values(d.players)) if (p.pts) p.pts[1] = 0;
    setData(d);
    assert.ok(!listRows(gameweekReviewCard(2)).some((r) => r.startsWith('Player of the week')));
  });
});
