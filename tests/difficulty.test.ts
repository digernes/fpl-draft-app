import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { difficultyOf, fixtureChips, nextGws } from '../src/app/difficulty.ts';
import { setData } from '../src/app/state.ts';
import type { ClubStrength, Data, PlMatch } from '../src/shared/data.ts';
import { season } from './fixtures/league.ts';

drawIntoNothing();

// Five clubs, from the strongest (1: best attack and defence) to the weakest (5).
const strength = (): ClubStrength => ({
  gw: 4,
  base: 0.25,
  home: 0.2,
  ratings: { 1: [0.4, 0.4], 2: [0.2, 0.2], 3: [0, 0], 4: [-0.2, -0.2], 5: [-0.4, -0.4] },
  size: 10,
  season: {},
});

const plMatch = (id: number, gw: number, home: number, away: number): PlMatch => ({ id, gw, home, away, ko: null }) as PlMatch;

function data(): Data {
  const d = season();
  d.clubStrength = strength();
  d.plMatches = [plMatch(1, 4, 1, 5), plMatch(2, 4, 2, 3), plMatch(3, 5, 5, 1), plMatch(4, 5, 4, 1)];
  d.meta.lastGw = 6;
  return d;
}

beforeEach(() => setData(data()));

describe('how hard a match is', () => {
  it('rests on the opponent and the venue alone: the strongest away hardest, the weakest at home easiest', () => {
    assert.equal(difficultyOf(1, false), 5);
    assert.equal(difficultyOf(5, true), 1);
    for (const club of [1, 2, 3, 4, 5]) assert.ok(difficultyOf(club, false) >= difficultyOf(club, true), `away at ${club} no easier`);
  });

  it('spreads the clubs, home and away, evenly over easy, middling and hard, each split at its ends', () => {
    const counts = [0, 0, 0, 0, 0, 0];
    for (const club of [1, 2, 3, 4, 5]) for (const home of [true, false]) counts[difficultyOf(club, home)]++;
    // Ten ratings in thirds: four easy (two of them the easiest), three middling, three hard (one of them the hardest).
    assert.deepEqual(counts, [0, 2, 2, 3, 2, 1]);
  });

  it('has no bands without the model’s ratings', () => {
    const d = data();
    delete d.clubStrength;
    setData(d);
    assert.equal(difficultyOf(1, false), 0);
  });
});

describe('a club’s matches as chips', () => {
  it('names the opponent and the venue in its difficulty’s colour, two in a double, a dash in a blank', () => {
    assert.match(fixtureChips(1, 4), /^<span class="fdr d\d" data-tip="\? \(H\) · [a-z ]+">\? <span class="fdr-venue">H<\/span><\/span>$/); // at home to 5, a club without a name here
    assert.match(fixtureChips(4, 5), /data-tip="Arsenal \(H\) · /);
    assert.equal((fixtureChips(1, 5).match(/class="fdr d/g) ?? []).length, 2);
    assert.match(fixtureChips(3, 6), /class="fdr blank" data-tip="No match">–/);
  });

  it('looks at the next gameweeks within the season', () => {
    assert.deepEqual(nextGws(), [4, 5, 6]);
    assert.deepEqual(nextGws(2), [4, 5]);
  });
});
