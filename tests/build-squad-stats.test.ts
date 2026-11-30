import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { modelBefore } from '../src/build/expected.ts';
import { buildProjected, buildSquadStats } from '../src/build/squad-stats.ts';
import { SQUAD_STATS, type SquadStat } from '../src/shared/data.ts';
import { build } from './fixtures/build-league.ts';

// The test league after GW 2, with GW 3 being played (fixtures/build-league.ts).
const { season, lineups } = build();
const lineupIds = (gw: number) => [
  ...new Set(Object.values(lineups).flatMap((byGw) => [...(byGw[gw]?.xi ?? []), ...(byGw[gw]?.bench ?? [])])),
];
const liveEp = Object.fromEntries(lineupIds(3).map((pid) => [pid, pid / 10]));

describe('projected points at each deadline', () => {
  const projected = buildProjected(season, lineups, liveEp, null);

  it('has none for the first gameweek, with nothing before it to learn from', () => {
    assert.equal(projected[1], undefined);
  });

  it('works out a gameweek already played as the model would have from the ones before, for everyone in a lineup', () => {
    const before = modelBefore(season, 2)!;
    assert.deepEqual(
      Object.keys(projected[2])
        .map(Number)
        .sort((a, b) => a - b),
      lineupIds(2).sort((a, b) => a - b),
    );
    for (const [pid, ep] of Object.entries(projected[2])) assert.equal(ep, Math.round(before(Number(pid)) * 10) / 10);
  });

  it('takes the gameweek being played from its expected points at the deadline', () => {
    for (const pid of lineupIds(3)) assert.equal(projected[3][pid], pid / 10);
  });

  it('keeps what the last build had, for the gameweeks it had', () => {
    const kept = buildProjected(season, lineups, {}, { projected: { 2: Object.fromEntries(lineupIds(2).map((pid) => [pid, 7])) } });
    assert.ok(Object.values(kept[2]).every((ep) => ep === 7));
    assert.equal(kept[3], undefined); // the one being played still from live.ep, which has none here
  });
});

describe('what each player did for each team', () => {
  const projected = buildProjected(season, lineups, liveEp, null);
  const stats = buildSquadStats(season, lineups, projected);
  const at = (entry: number, pid: number, key: SquadStat) => stats[entry][pid]?.[SQUAD_STATS.indexOf(key)] ?? 0;
  const entries = Object.keys(lineups).map(Number);

  it('adds up to each team’s points, gameweek by gameweek in the XI', () => {
    for (const entry of entries) {
      const xi = Object.entries(lineups[entry]).flatMap(([gw, l]) => l.xi.map((pid) => season.pointsIn(pid, Number(gw))));
      const total = Object.keys(stats[entry]).reduce((t, pid) => t + at(entry, Number(pid), 'points'), 0);
      assert.equal(
        total,
        xi.reduce((t, x) => t + x, 0),
      );
    }
  });

  it('counts a player’s starts, minutes, goals, xG and cards from FPL’s feed for the gameweeks he was in the XI', () => {
    const entry = entries[0];
    const pid = lineups[entry][1].xi[0];
    const gws = Object.entries(lineups[entry])
      .filter(([, l]) => l.xi.includes(pid))
      .map(([gw]) => Number(gw));
    const sum = (f: (s: (typeof season.live)[number]['elements'][string]['stats']) => number) =>
      Math.round(gws.reduce((t, gw) => t + f(season.live[gw].elements[pid].stats), 0) * 100) / 100;
    assert.equal(at(entry, pid, 'starts'), gws.length);
    assert.equal(
      at(entry, pid, 'minutes'),
      sum((s) => s.minutes),
    );
    assert.equal(
      at(entry, pid, 'goals'),
      sum((s) => s.goals_scored),
    );
    assert.equal(
      at(entry, pid, 'xg'),
      sum((s) => Number(s.expected_goals)),
    );
    assert.equal(
      at(entry, pid, 'yellow'),
      sum((s) => s.yellow_cards ?? 0),
    );
  });

  it('counts what a bench player scored there, and an automatic substitute’s coming on', () => {
    const subs = entries.flatMap((entry) =>
      Object.entries(lineups[entry]).flatMap(([gw, l]) => l.subs.map((pid) => ({ entry, gw: Number(gw), pid }))),
    );
    assert.ok(subs.length, 'the fixture has automatic substitutions');
    for (const { entry, pid } of subs) assert.ok(at(entry, pid, 'autoSubs') >= 1);
    for (const entry of entries) {
      const bench = Object.entries(lineups[entry]).flatMap(([gw, l]) => l.bench.map((pid) => season.pointsIn(pid, Number(gw))));
      const total = Object.keys(stats[entry]).reduce((t, pid) => t + at(entry, Number(pid), 'benchPts'), 0);
      assert.equal(
        total,
        bench.reduce((t, x) => t + x, 0),
      );
    }
  });

  it('counts the times he reached the defensive contribution’s threshold, from FPL’s explanation of his points', () => {
    for (const entry of entries)
      for (const [gw, l] of Object.entries(lineups[entry]))
        for (const pid of l.xi) {
          const reached = (season.live[Number(gw)].elements[pid].explain ?? []).some(([s]) =>
            s.some((x) => x.stat === 'defensive_contribution' && (x.points ?? 0) > 0),
          );
          if (reached) assert.ok(at(entry, pid, 'defcons') >= 1);
        }
  });

  it('sets the XI’s projected points as picked against its points, over the finished gameweeks that have them', () => {
    for (const entry of entries) {
      const l = lineups[entry][2];
      const picked = [...l.xi.filter((pid) => !l.subs.includes(pid)), ...(l.off ?? [])];
      const total = Object.keys(stats[entry]).reduce((t, pid) => t + at(entry, Number(pid), 'projected'), 0);
      // GW 1 has none and GW 3 is still being played, so only GW 2's.
      assert.equal(Math.round(total * 10), Math.round(picked.reduce((t, pid) => t + projected[2][pid], 0) * 10));
      const scored = Object.keys(stats[entry]).reduce((t, pid) => t + at(entry, Number(pid), 'projectedGwPts'), 0);
      assert.equal(
        scored,
        l.xi.reduce((t, pid) => t + season.pointsIn(pid, 2), 0),
      );
    }
  });
});
