// The draft league's Team of the week, as fotmob.com's in its league overview's side column:
// the best XI a gameweek's draft squads could have made between them, by the points their
// players scored, in a legal formation, with arrows to the rounds before. Each name is a pill
// in the colours of the manager who had him, only outlined where he sat on that manager's
// bench, and a tap on it opens that manager's head-to-head.

import { bestXi } from '../shared/best-xi.ts';
import { onAction } from './actions.ts';
import { card, ptsPill } from './components.ts';
import { plural } from './format.ts';
import { chevronSvg } from './icons.ts';
import { gwBonus, gwEvents, gwPoints, lineupFor, player } from './lookups.ts';
import { gwTiebreaks } from './lineup-filters.ts';
import { formationOf, pitch, type PitchPlayer } from './pitch.ts';
import { renderView } from './render.ts';
import { D, live, state } from './state.ts';

onAction('totw-gw', (value) => {
  state.totwGw = Number(value);
  renderView();
});

/** Every player in a squad that gameweek: whose he was, and whether on the bench. */
function squadsIn(gw: number) {
  const pool = new Map<number, { owner: number; benched: boolean }>();
  for (const m of D.managers) {
    const l = lineupFor(m.id, gw);
    for (const pid of l?.xi ?? []) pool.set(pid, { owner: m.id, benched: false });
    for (const pid of l?.bench ?? []) pool.set(pid, { owner: m.id, benched: true });
  }
  return pool;
}

/** The gameweek's best XI from the league's squads, with its points; none before anyone has scored. */
export function teamOfTheWeek(gw: number) {
  if (!D.meta.xiLimits) return undefined; // an archive from before the game's formation rules were kept
  const pool = squadsIn(gw);
  // Level on points, the more goals, then the more assists go first (the picker keeps the order
  // it's given between level players): not the BPS between them as elsewhere, which would load
  // the gameweek's stats file for the Overview's sake.
  const [goals, , assists] = gwTiebreaks(gw);
  const by = (f: (pid: number) => number | undefined) => (a: number, b: number) => (f(b) ?? 0) - (f(a) ?? 0);
  const ids = [...pool.keys()].sort((a, b) => by(goals)(a, b) || by(assists)(a, b) || a - b);
  const best = bestXi(
    ids,
    (pid) => gwPoints(pid, gw),
    (pid) => player(pid)?.pos,
    D.meta.xiLimits,
  );
  return best.pts > 0 ? { ...best, pool } : undefined;
}

// The gameweek it opens on: the one being played once anyone in it has scored, else the last.
function latest() {
  const { currentGw, lastFinishedGw } = D.meta;
  return teamOfTheWeek(currentGw) ? currentGw : lastFinishedGw;
}

export function teamOfTheWeekCard() {
  const last = latest();
  if (!last) return '';
  const gw = Math.min(Math.max(state.totwGw || last, D.meta.firstGw), last);
  const step = (to: number, dir: 'left' | 'right', label: string) =>
    `<button type="button" class="gw-step" data-action="totw-gw" data-value="${to}"${to < D.meta.firstGw || to > last ? ' disabled' : ''} aria-label="${label}">${chevronSvg(dir)}</button>`;
  const nav = `<div class="totw-nav">${step(gw - 1, 'left', 'Gameweek before')}<span>GW ${gw}</span>${step(gw + 1, 'right', 'Gameweek after')}</div>`;
  const team = teamOfTheWeek(gw);
  if (!team) return '';
  const star = Math.max(...team.ids.map((pid) => gwPoints(pid, gw)));
  const onPitch = (pid: number): PitchPlayer => {
    const pts = gwPoints(pid, gw);
    const { owner, benched } = team.pool.get(pid)!;
    return { pid, badge: ptsPill(pts, gwBonus(pid, gw), { top: pts === star }), events: gwEvents(pid, gw), owner, benched, gw };
  };
  const benched = team.ids.filter((pid) => team.pool.get(pid)!.benched).length;
  const soFar = live?.gw === gw && D.matches.some((m) => m.gw === gw && !m.finished);
  const sub = [
    `${plural(team.pts, 'point')}${soFar ? ' so far' : ''} · ${formationOf(team.ids)}`,
    benched ? `${benched} left on a bench` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return card({
    title: 'Team of the week',
    action: nav,
    body: `<div class="totw-sub">${sub}</div>${pitch(team.ids.map(onPitch))}`,
    cls: 'lineup-card totw',
  });
}
