import './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { playerStatsTab } from '../src/app/pages/team-player-stats.ts';
import { pageTeam } from '../src/app/pages/team.ts';
import { setData, setLive } from '../src/app/state.ts';
import { SQUAD_STATS, type Data, type SquadStat } from '../src/shared/data.ts';
import { listRows, text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

const row = (s: Partial<Record<SquadStat, number>>) => SQUAD_STATS.map((key) => s[key] ?? 0);

// Ann's team after GW 2 (see season()): Saka, Gabriel and Raya in her squad, and White, let
// go since, who started once and sat on the bench twice.
function data(): Data {
  const d = season();
  d.squadStats = {
    1: {
      12: row({
        starts: 3,
        minutes: 270,
        points: 30,
        goals: 3,
        assists: 1,
        xg: 2.4,
        xa: 0.9,
        bonus: 5,
        bps: 80,
        yellow: 1,
        projected: 18,
        projectedGwPts: 24,
        hauls: 1,
      }),
      18: row({
        starts: 3,
        minutes: 270,
        points: 20,
        goals: 1,
        xg: 0.3,
        cleanSheets: 2,
        xgc: 2.7,
        defcons: 2,
        tackles: 9,
        recoveries: 12,
        projected: 15,
        projectedGwPts: 17,
      }),
      11: row({ starts: 2, minutes: 270, points: 12, cleanSheets: 1, saves: 7, xgc: 4.5, projected: 8, projectedGwPts: 9 }),
      19: row({ starts: 1, minutes: 90, points: 2, benchPts: 6, benchWeeks: 2, xgc: 1.5, autoSubs: 1 }),
    },
  };
  Object.assign(d.players[12], { price: 10.1 });
  Object.assign(d.players[18], { price: 6.2 });
  Object.assign(d.players[11], { price: 5.6 });
  Object.assign(d.players[19], { price: 4.5 });
  return d;
}

beforeEach(() => {
  setData(data());
  setLive(null);
});

// A card's rows, as "rank name value".
function cardRows(html: string, title: string) {
  const one = html.split(`<h3 class="card-title">${title}`)[1]?.split('</section>')[0] ?? '';
  return [...one.matchAll(/<div class="top3-row[^"]*">([\s\S]*?)<\/div>/g)].map((m) => text(m[1]).replace(/\s+/g, ' ').trim());
}

describe('a team’s player stats', () => {
  it('has a card for each stat with its top three, under a heading for each part of the game', () => {
    const html = playerStatsTab(1);
    assert.deepEqual(
      [...html.matchAll(/<h2 class="top3-title">(.*?)<\/h2>/g)].map((m) => m[1]),
      ['Top stats', 'Attack', 'Defence', 'Projections', 'Discipline', 'Squad'],
    );
    // White, fourth, is left off the card.
    assert.deepEqual(cardRows(html, 'Points'), ['1 Saka 30', '2 Gabriel 20', '3 Raya 12']);
    assert.match(html, /<a class="top3-head" href="#\/team\/1\/player-stats\/points"><h3 class="card-title">Points<\/h3>/);
    assert.match(html, /<span class="top3-val lead" style="--av-bg: var\(--m\d\)[^"]*">30<\/span>/);
  });

  it('leaves out a card nobody has a figure for, and those with none from the cards they have', () => {
    const html = playerStatsTab(1);
    assert.doesNotMatch(html, /Red cards/);
    assert.deepEqual(cardRows(html, 'Saves'), ['1 Raya 7']);
    assert.deepEqual(cardRows(html, 'Points on the bench'), ['1 White 6']);
  });

  it('values the squad now, its total in the title, leaving out those let go', () => {
    const html = playerStatsTab(1);
    assert.match(html, /<h3 class="card-title">Squad value <span class="top3-total">£21.9m<\/span><\/h3>/);
    assert.deepEqual(cardRows(html, 'Squad value'), ['1 Saka £10.1m', '2 Gabriel £6.2m', '3 Raya £5.6m']);
  });

  it('counts goalkeepers and defenders alone for clean sheets and xGC, fewest xGC per 90 first, with three matches’ minutes', () => {
    const html = playerStatsTab(1);
    assert.deepEqual(cardRows(html, 'Clean sheets'), ['1 Gabriel 2', '2 Raya 1']);
    assert.deepEqual(cardRows(html, 'xGC per 90'), ['1 Gabriel 0.90', '2 Raya 1.50']);
  });

  it('sets goals against xG and points against projections, with their signs', () => {
    const html = playerStatsTab(1);
    assert.deepEqual(cardRows(html, 'Goals above xG'), ['1 Gabriel +0.7', '2 Saka +0.6']);
    assert.deepEqual(cardRows(html, 'Points above projection'), ['1 Saka +6.0', '2 Gabriel +2.0', '3 Raya +1.0']);
    assert.deepEqual(cardRows(html, 'Points per start'), ['1 Saka 10.0', '2 Gabriel 6.7']);
  });

  it('ranks level figures in one place, the one with more points first', () => {
    assert.deepEqual(cardRows(playerStatsTab(1), 'Starts'), ['1 Saka 3', '1 Gabriel 3', '3 Raya 2']);
  });

  it('opens a stat’s whole list, with what it counts and a way back', () => {
    const html = playerStatsTab(1, 'points');
    assert.match(html, /<a class="top3-back" href="#\/team\/1\/player-stats"/);
    assert.match(html, /<div class="card-sub">Points in the XI<\/div>/);
    assert.deepEqual(listRows(html), [
      '1 Saka 3 starts · 1 haul 30',
      '2 Gabriel 3 starts · 0 hauls 20',
      '3 Raya 2 starts · 0 hauls 12',
      '4 White 1 start · 0 hauls 2',
    ]);
  });

  it('is the team page’s Player stats tab, a stat’s list in it, the cards for a stat it doesn’t know', () => {
    const tab = (arg?: string) => pageTeam({ page: 'team', tab: 'player-stats', id: 1, arg }).body;
    assert.match(tab(), /Top stats/);
    assert.match(tab('goals'), /top3-back/);
    assert.match(tab('nonsense'), /Top stats/);
  });

  it('says so for a season without the numbers', () => {
    const d = data();
    delete d.squadStats;
    setData(d);
    assert.match(playerStatsTab(1), /Not in this season’s data/);
  });
});
