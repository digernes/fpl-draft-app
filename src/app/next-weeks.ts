// The next gameweeks at a glance: for a squad, each player's opponents in the next five in their
// difficulty's colours (difficulty.ts) with his projected points under them and their sum; and
// for the Premier League, every club's next five opponents, the easiest run first.

import { card, crest, empty, photo } from './components.ts';
import { DIFFICULTY_WORDS, difficultyOf, fixtureChips, fixturesOf, nextGws } from './difficulty.ts';
import { esc } from './format.ts';
import { club, isArchive, nextXp, player } from './lookups.ts';
import { href } from './router.ts';
import { D } from './state.ts';
import { seasonFile } from './stats-files.ts';

const POSITIONS = ['GKP', 'DEF', 'MID', 'FWD'];

/**
 * His projected points in a gameweek still to come: the next one's as the cog's setting has them,
 * and later ones the site's, from stats/season.json (loaded once asked for); null until it's in.
 */
export function projectedAt(pid: number, gw: number): number | null {
  if (gw === D.meta.nextGw) return nextXp(pid);
  const file = seasonFile();
  if (typeof file !== 'object' || !file.projected) return null;
  const i = file.projected.gws.indexOf(gw);
  return i < 0 ? null : (file.projected.players[pid]?.[i] ?? 0);
}

/** A grid of `pids` by the next five gameweeks: their opponents and projected points, and the points summed. */
export function nextWeeksCard(pids: number[], { title, sub }: { title: string; sub?: string }) {
  const gws = nextGws();
  if (isArchive() || !gws.length || !pids.length) return '';
  const rows = pids.map((pid) => {
    const xps = gws.map((gw) => projectedAt(pid, gw));
    return { pid, xps, total: xps.every((x) => x !== null) ? xps.reduce((a, b) => a + (b ?? 0), 0) : null };
  });
  rows.sort(
    (a, b) =>
      POSITIONS.indexOf(player(a.pid).pos) - POSITIONS.indexOf(player(b.pid).pos) ||
      (b.total ?? b.xps[0] ?? 0) - (a.total ?? a.xps[0] ?? 0),
  );
  const head = `<tr><th>Player</th>${gws.map((gw) => `<th>GW ${gw}</th>`).join('')}<th>Total</th></tr>`;
  const body = rows
    .map(({ pid, xps, total }) => {
      const p = player(pid);
      const cells = gws.map(
        (gw, i) =>
          `<td><span class="nw-cell">${fixtureChips(p.club, gw)}${xps[i] !== null ? `<span class="nw-xp">${xps[i]!.toFixed(1)}</span>` : ''}</span></td>`,
      );
      return `<tr><td><a class="nw-who" href="${href.player(pid)}">${photo(pid, 28)}<span><span>${esc(p.name)}</span> <span class="nw-pos">${p.pos}</span></span></a></td>${cells.join('')}<td class="nw-total">${total !== null ? total.toFixed(1) : '–'}</td></tr>`;
    })
    .join('');
  return card({
    title,
    sub: sub ?? `Expected points, and how hard each match is (${DIFFICULTY_WORDS[1]} to ${DIFFICULTY_WORDS[5]})`,
    body: `<div class="nw-scroll"><table class="nw">${head}${body}</table></div>`,
  });
}

/** Every club's next five opponents, in their difficulty's colours: the easiest run first. */
export function difficultyGridCard() {
  const gws = nextGws();
  if (isArchive() || !gws.length || !D.clubStrength) return '';
  const clubs = Object.keys(D.clubs).map(Number);
  // A run's difficulty: its matches' bands summed, a blank counting as a very hard one, as it scores nothing.
  const run = (id: number) => gws.reduce((t, gw) => t + (fixturesOf(id, gw).reduce((s, f) => s + difficultyOf(f.opp, f.home), 0) || 5), 0);
  const rows = clubs
    .sort((a, b) => run(a) - run(b) || club(a)!.name.localeCompare(club(b)!.name))
    .map(
      (id) =>
        `<tr><td><span class="nw-who">${crest(id, 20)}<span>${esc(club(id)!.name)}</span></span></td>${gws.map((gw) => `<td>${fixtureChips(id, gw)}</td>`).join('')}</tr>`,
    )
    .join('');
  return card({
    title: 'Fixture difficulty',
    sub: 'The next five gameweeks, the easiest run first: how hard each opponent is, at home or away, as the site’s model rates them',
    body: rows
      ? `<div class="nw-scroll"><table class="nw"><tr><th>Club</th>${gws.map((gw) => `<th>GW ${gw}</th>`).join('')}</tr>${rows}</table></div>`
      : empty('No matches to come'),
  });
}
