import './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { setData, setLive, state } from '../src/app/state.ts';
import { teamOfTheWeek, teamOfTheWeekCard } from '../src/app/team-of-the-week.ts';
import type { Data, Position } from '../src/shared/data.ts';
import { lineup, player, season } from './fixtures/league.ts';

const POS: Position[] = ['GKP', 'GKP', 'DEF', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD'];

// GW 1 with full squads for Ann (100-114) and Bob (200-214): everyone on 2 points, but Ann's
// first keeper on 8, a defender on her bench on 15 and a forward of Bob's on 20.
function data(points = (pid: number) => ({ 100: 8, 106: 15, 212: 20 })[pid] ?? 2): Data {
  const d = season();
  d.lineups = {};
  for (const id of [1, 2]) {
    const ids = POS.map((pos, i) => {
      const pid = id * 100 + i;
      d.players[pid] = { ...player(`P${pid}`, pos, 1, 0, id), pts: [points(pid)] };
      return pid;
    });
    d.lineups[id] = {
      1: lineup(
        [0, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13].map((i) => ids[i]),
        [1, 6, 11, 14].map((i) => ids[i]),
      ),
    };
  }
  return d;
}

beforeEach(() => {
  setData(data());
  setLive(null);
  state.totwGw = 0;
});

describe('the league’s team of the week', () => {
  it('is the best legal XI from every squad, its bench too, by the gameweek’s points', () => {
    const team = teamOfTheWeek(1)!;
    assert.equal(team.ids.length, 11);
    assert.equal(team.pts, 8 + 15 + 20 + 8 * 2);
    assert.ok([100, 106, 212].every((pid) => team.ids.includes(pid)));
    const count = (pos: Position) => team.ids.filter((pid) => POS[pid % 100] === pos).length;
    assert.equal(count('GKP'), 1);
    assert.ok(count('DEF') >= 3 && count('MID') >= 2 && count('FWD') >= 1);
    assert.deepEqual(team.pool.get(106), { owner: 1, benched: true });
    assert.deepEqual(team.pool.get(212), { owner: 2, benched: false });
  });

  it('has nobody before anyone has scored', () => {
    setData(data(() => 0));
    assert.equal(teamOfTheWeek(1), undefined);
  });

  it('puts them on a pitch, each name in its manager’s colours, outlined from a bench, the week’s best picked out', () => {
    state.totwGw = 1;
    const html = teamOfTheWeekCard();
    assert.match(html, /<h2 class="card-title">Team of the week<\/h2>/);
    assert.match(html, /<div class="totw-sub">59 points · \d-\d-\d · 1 left on a bench<\/div>/);
    assert.match(html, /<span class="ptsp top"[^>]*>20<\/span>/);
    assert.match(html, /class="pp-name owned m\d benched"[^>]*data-tip="P106: on Ann’s bench"/);
    assert.match(html, /class="pp-name owned m\d"[^>]*data-tip="P212: in Bob’s XI"/);
  });

  it('steps between the gameweeks played, from the latest that has one', () => {
    state.totwGw = 1;
    const html = teamOfTheWeekCard();
    assert.match(html, /data-action="totw-gw" data-value="0" disabled aria-label="Gameweek before"/);
    assert.match(html, /data-action="totw-gw" data-value="2" aria-label="Gameweek after"/);
    assert.match(html, /<span>GW 1<\/span>/);
    // GW 2, the last played, has no squads here, so there's nothing to show.
    state.totwGw = 0;
    assert.equal(teamOfTheWeekCard(), '');
  });
});
