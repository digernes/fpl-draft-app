// The next gameweeks: a player's projected points in each (for the lineup paged through them, and
// his page), and for the Premier League, every club's next five opponents in their difficulty's
// colours (difficulty.ts), the easiest run first.

import { card, crest, empty } from './components.ts';
import { difficultyOf, fixtureChips, fixturesOf, nextGws } from './difficulty.ts';
import { esc } from './format.ts';
import { club, isArchive, nextXp } from './lookups.ts';
import { D } from './state.ts';
import { seasonFile } from './stats-files.ts';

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
