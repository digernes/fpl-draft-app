// How hard a match is, the site's own fixture difficulty: it rests on the opponent and where it's
// played alone, whoever plays it, as the model's club ratings (data.json's clubStrength) have it.
// Each club is rated at home and away by what an average side would expect against it there (the
// goals it would score less those it would let in, the home side's advantage counted), and the
// forty ratings are split into thirds, easy (green), middling (orange) and hard (red), each as
// common as the others, the easier half of the easy ones (1) and the harder half of the hard ones
// (5) set apart from the rest of theirs (2, 4): so an away match comes out a little harder than
// the same one at home, and the colours stay spread out however the ratings move.

import { esc } from './format.ts';
import { club, clubFixtures } from './lookups.ts';
import { D } from './state.ts';

export type Difficulty = 0 | 1 | 2 | 3 | 4 | 5;

export const DIFFICULTY_WORDS = ['', 'easy', 'fairly easy', 'middling', 'hard', 'very hard'] as const;

let rated: { from: unknown; bands: Map<string, Difficulty> } | null = null;

// Each club's band at home and away ("<club>:h" / "<club>:a"), from the ratings data.json has now.
function bands() {
  const s = D.clubStrength;
  if (rated && rated.from === s) return rated.bands;
  const out = new Map<string, Difficulty>();
  if (s) {
    // What an average side (attack and defence 0) would expect against the club: playing it at home, or away at its ground.
    const edge = (opp: number, home: boolean) =>
      Math.exp(s.base + (home ? s.home : 0) - s.ratings[opp][1]) - Math.exp(s.base + (home ? 0 : s.home) + s.ratings[opp][0]);
    const all = Object.keys(s.ratings)
      .map(Number)
      .flatMap((opp) => [true, false].map((home) => ({ key: `${opp}:${home ? 'h' : 'a'}`, edge: edge(opp, home) })))
      .sort((a, b) => b.edge - a.edge);
    all.forEach((x, i) => {
      const at = (i * 3) / all.length; // 0 up to 3: its third, and how far into it
      const third = Math.floor(at);
      const firstHalf = at - third < 0.5;
      out.set(x.key, (third === 0 ? (firstHalf ? 1 : 2) : third === 1 ? 3 : firstHalf ? 4 : 5) as Difficulty);
    });
  }
  rated = { from: s, bands: out };
  return out;
}

/** How hard it is to play `opp` at home (`home`) or away: 1 (easy) to 5 (very hard), or 0 without the model's ratings. */
export const difficultyOf = (opp: number, home: boolean): Difficulty => bands().get(`${opp}:${home ? 'h' : 'a'}`) ?? 0;

/** A club's matches in a gameweek, as opponent and venue: none in a blank, two in a double. */
export const fixturesOf = (team: number, gw: number) =>
  clubFixtures(team, gw).map(([h, a]) => ({ opp: h === team ? a : h, home: h === team }));

/** An opponent as a chip in its difficulty's colour: "ARS (A)", its name and how hard in the tip. */
export function fixtureChip(opp: number, home: boolean) {
  const d = difficultyOf(opp, home);
  const name = club(opp)?.name ?? '?';
  const tip = `${name} (${home ? 'H' : 'A'})${d ? ` · ${DIFFICULTY_WORDS[d]}` : ''}`;
  return `<span class="fdr d${d}" data-tip="${esc(tip)}">${esc(club(opp)?.short ?? '?')} <span class="fdr-venue">${home ? 'H' : 'A'}</span></span>`;
}

/** A club's matches in a gameweek as chips, or a dash for a blank. */
export const fixtureChips = (team: number, gw: number) =>
  fixturesOf(team, gw)
    .map((f) => fixtureChip(f.opp, f.home))
    .join('') || '<span class="fdr blank" data-tip="No match">–</span>';

/** The next `n` gameweeks still to be played, from the next one, within the season. */
export const nextGws = (n = 5) =>
  Array.from({ length: n }, (_, i) => D.meta.nextGw + i).filter((gw) => gw >= D.meta.firstGw && gw <= D.meta.lastGw);
