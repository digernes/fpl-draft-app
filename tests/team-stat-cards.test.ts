import './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { pageTeam } from '../src/app/pages/team.ts';
import { isStatTable, teamStatCards } from '../src/app/pages/team-stat-cards.ts';
import { setData, setLive } from '../src/app/state.ts';
import { SQUAD_STATS, type Data, type SquadStat } from '../src/shared/data.ts';
import { listRows, text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

const row = (s: Partial<Record<SquadStat, number>>) => SQUAD_STATS.map((key) => s[key] ?? 0);

// After GW 2 (see season()), with what each team's players did for it, and a fourth team,
// Dee's, whose only player has scored five.
function data(): Data {
  const d = season();
  d.managers.push({ id: 4, first: 'Dee', team: 'Dee Rovers', initials: 'DE' } as Data['managers'][number]);
  d.players[20] = { ...d.players[16], name: 'Gordon', owner: 4 };
  d.squadStats = {
    1: {
      12: row({ starts: 2, minutes: 180, points: 20, goals: 2, xg: 1.5, yellow: 1, projected: 12, projectedGwPts: 14 }),
      18: row({ starts: 2, minutes: 180, points: 10, cleanSheets: 1, xgc: 1.8 }),
      11: row({ starts: 2, minutes: 180, points: 8, cleanSheets: 1, xgc: 2, saves: 6 }),
    },
    2: {
      13: row({ starts: 2, minutes: 170, points: 25, goals: 3, xg: 2.1, projected: 15, projectedGwPts: 20 }),
      15: row({ starts: 1, minutes: 90, points: 9, goals: 1, xg: 0.9, red: 1 }),
    },
    3: {
      14: row({ starts: 2, minutes: 180, points: 30, goals: 2, xg: 1, projected: 16, projectedGwPts: 18 }),
      17: row({ starts: 1, minutes: 60, points: 5, goals: 1, xg: 0.4, yellow: 2 }),
    },
    4: { 20: row({ starts: 2, minutes: 180, points: 31, goals: 5, xg: 3 }) },
  };
  Object.assign(d.players[11], { price: 5.5 });
  Object.assign(d.players[12], { price: 10 });
  Object.assign(d.players[18], { price: 6 });
  Object.assign(d.players[13], { price: 10.5, born: '2002-05-04', nation: ['England', 'EN'] });
  Object.assign(d.players[15], { price: 14.5, born: '2000-07-21', nation: ['Norway', 'NO'] });
  return d;
}

beforeEach(() => {
  setData(data());
  setLive(null);
});

// A card's rows, as "rank team value", and whether its leader's figure is picked out.
function cardRows(html: string, title: string) {
  const one = html.split(`<h3 class="card-title">${title}</h3>`)[1]?.split('</section>')[0] ?? '';
  return [...one.matchAll(/<div class="top3-row[^"]*">([\s\S]*?)<\/div>/g)].map((m) => text(m[1]).replace(/\s+/g, ' ').trim());
}

describe('a team’s stats against the league’s', () => {
  it('ranks the teams at each stat, a card each, under a heading for each part of the game', () => {
    const html = teamStatCards(3);
    assert.deepEqual(
      [...html.matchAll(/<h2 class="top3-title">(.*?)<\/h2>/g)].map((m) => m[1]),
      ['Top stats', 'Attack', 'Defence', 'Projections', 'Discipline', 'Squad'],
    );
    assert.deepEqual(cardRows(html, 'Goals'), ['1 DE Dee Rovers 5', '2 BO Bob FC 4', '3 CY Cy United 3']);
    // Each card is a link to the whole table.
    assert.match(html, /<a class="top3-head" href="#\/team\/3\/stats\/goals"><h3 class="card-title">Goals<\/h3>/);
  });

  it('shows the top two and this team with its place where it’s lower down, as fotmob.com does', () => {
    assert.deepEqual(cardRows(teamStatCards(1), 'Goals'), ['1 DE Dee Rovers 5', '2 BO Bob FC 4', '4 AN Ann’s &#38; Co 2']);
  });

  it('puts the leader’s figure in its manager’s colours, and level teams in one place, in the table’s order', () => {
    const html = teamStatCards(1);
    assert.match(html, /<span class="top3-val lead" style="--av-bg: var\(--m\d\); --av-ink: var\(--ink-m\d, #fff\)">5<\/span>/);
    // Bob +5 over his projection; Ann and Cy +2 each, Cy first in the table.
    assert.deepEqual(cardRows(html, 'Points above projection'), ['1 BO Bob FC +5.0', '2 CY Cy United +2.0', '2 AN Ann’s &#38; Co +2.0']);
  });

  it('counts goalkeepers and defenders alone for clean sheets and xGC, fewer xGC ranking higher', () => {
    const html = teamStatCards(1);
    assert.deepEqual(cardRows(html, 'Clean sheets').slice(0, 1), ['1 AN Ann’s &#38; Co 2']);
    // 3.8 xGC in 360 minutes; the others have no goalkeepers or defenders in their XIs, so no rate.
    assert.deepEqual(cardRows(html, 'xGC per 90'), ['1 AN Ann’s &#38; Co 0.95']);
  });

  it('values the squad now at FPL’s prices, and gives its average age and countries where FPL has them', () => {
    const html = teamStatCards(2);
    assert.deepEqual(cardRows(html, 'Squad value'), ['1 BO Bob FC £25.0m', '2 AN Ann’s &#38; Co £21.5m']);
    // Born in 2002 and 2000, on 25 August 2026.
    assert.deepEqual(cardRows(html, 'Average age'), ['1 BO Bob FC 25.2']);
    assert.deepEqual(cardRows(html, 'Countries'), ['1 BO Bob FC 2']);
  });

  it('leaves out a card nobody has a figure for', () => {
    assert.doesNotMatch(teamStatCards(1), /Expected points \(xP\)/);
  });

  it('opens a stat’s whole table, this team picked out, with a way back to the cards', () => {
    assert.ok(isStatTable('goals') && !isStatTable('nonsense'));
    const html = teamStatCards(1, 'goals');
    assert.match(html, /<a class="top3-back" href="#\/team\/1\/stats"/);
    assert.match(html, /<div class="card-sub">Goals by its XI<\/div>/);
    assert.deepEqual(listRows(html), [
      '1 DE Dee Rovers Dee · 3.0 xG 5',
      '2 BO Bob FC Bob · 3.0 xG 4',
      '3 CY Cy United Cy · 1.4 xG 3',
      '4 AN Ann’s &#38; Co Ann · 1.5 xG 2',
    ]);
    assert.match(html, /<div class="lrow mine">\s*<span class="lrow-rank">4<\/span>/);
  });

  it('heads the Team stats tab, above the season, and gives a stat’s table the tab to itself', () => {
    const tab = (arg?: string) => pageTeam({ page: 'team', tab: 'stats', id: 1, arg }).body;
    assert.match(tab(), /Top stats[\s\S]*<h2 class="top3-title">Season<\/h2>/);
    assert.doesNotMatch(tab('goals'), /Season/);
    assert.match(tab('nonsense'), /Top stats/);
  });

  it('is left out for a season without the numbers, the season’s cards staying', () => {
    const d = data();
    delete d.squadStats;
    setData(d);
    assert.equal(teamStatCards(1), '');
    assert.match(pageTeam({ page: 'team', tab: 'stats', id: 1 }).body, /Season/);
  });
});
