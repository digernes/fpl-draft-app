import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { difficultyGridCard, projectedAt } from '../src/app/next-weeks.ts';
import { setData } from '../src/app/state.ts';
import type { Data, PlMatch } from '../src/shared/data.ts';
import { text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

drawIntoNothing();

const plMatch = (id: number, gw: number, home: number, away: number): PlMatch => ({ id, gw, home, away, ko: null }) as PlMatch;

// Arsenal and Chelsea play in GW 4 and 5, Liverpool and Man City in GW 4 alone.
function data(): Data {
  const d = season();
  d.meta.lastGw = 5;
  d.clubStrength = {
    gw: 4,
    base: 0.25,
    home: 0.2,
    ratings: { 1: [0.3, 0.3], 2: [0.1, 0.1], 3: [-0.1, -0.1], 4: [-0.3, -0.3] },
    size: 10,
    season: {},
  };
  d.plMatches = [plMatch(1, 4, 1, 2), plMatch(2, 4, 3, 4), plMatch(3, 5, 2, 1)];
  d.players[11].ep = 3.2; // Raya
  d.players[12].ep = 5.1; // Saka
  return d;
}

beforeEach(() => setData(data()));

describe('a player’s projected points to come', () => {
  it('has the next gameweek’s as the setting has them, and none for later ones until the season’s stats file is in', () => {
    assert.equal(projectedAt(12, 4), 5.1);
    assert.equal(projectedAt(12, 5), null);
  });
});

describe('every club’s next gameweeks', () => {
  it('lists the clubs by how hard their run is, a blank counting as a very hard week', () => {
    const rows = text(difficultyGridCard())
      .split(/(?=Arsenal|Chelsea|Liverpool|Man City)/)
      .slice(1);
    assert.equal(rows.length, 4);
    // Chelsea face the strongest, Arsenal, twice: the hardest run. Liverpool and Man City have a blank in GW 5.
    assert.match(rows.at(-1)!, /^Chelsea ARS A ARS H/);
    assert.match(
      rows.find((r) => r.startsWith('Liverpool'))!,
      /^Liverpool MCI H –/,
    );
  });

  it('is left out without the model’s ratings', () => {
    const d = data();
    delete d.clubStrength;
    setData(d);
    assert.equal(difficultyGridCard(), '');
  });
});
