// fotmob.com's stat cards, as on its team pages: a card a stat with the top three in it,
// under a heading for each part of the game, each card a link to the stat's whole list; and
// that list. The leader's figure is in its own colour, a manager's as fotmob.com's is in its
// club's.

import { card, empty, listRow } from './components.ts';
import { chevronSvg } from './icons.ts';

/** One line of a stat's list. */
export interface Entry {
  rank: number;
  /** An avatar or a photo, and the name, as links. */
  lead: string;
  name: string;
  /** Under the name in the whole list. */
  meta?: string;
  value: string;
  /** The manager colour slot (0 for none) the leader's figure takes. */
  slot: number;
  /** The team whose page this is, picked out in the whole list. */
  mine?: boolean;
}

export const one = (x: number) => x.toFixed(1);
export const two = (x: number) => x.toFixed(2);
export const signed = (x: number) => (Math.round(x * 10) > 0 ? `+${one(x)}` : Math.round(x * 10) < 0 ? `−${one(-x)}` : '0.0');
export const money = (x: number) => `£${x.toFixed(1)}m`;

/** Ranks for values in the order they're listed, as fotmob.com's: level ones share a place, the next skipping as many. */
export function ranksOf<T>(values: T[]): number[] {
  return values.map((v, i) => (i && v === values[i - 1] ? 0 : i + 1)).map((r, i, all) => r || all.slice(0, i).findLast(Boolean)!);
}

const colours = (slot: number) => ` style="--av-bg: var(--m${slot}); --av-ink: var(--ink-m${slot}, #fff)"`;

export function topThreeCard(title: string, link: string, entries: Entry[]) {
  if (!entries.length) return '';
  const header = `<a class="top3-head" href="${link}"><h3 class="card-title">${title}</h3><span class="top3-more" aria-label="See all">${chevronSvg('right')}</span></a>`;
  const rows = entries
    .map(
      (e) =>
        `<div class="top3-row${e.mine ? ' mine' : ''}"><span class="top3-rank">${e.rank}</span>${e.lead}<span class="top3-name">${e.name}</span><span class="top3-val${e.rank === 1 ? ' lead' : ''}"${e.rank === 1 ? colours(e.slot) : ''}>${e.value}</span></div>`,
    )
    .join('');
  return `<section class="card top3">${header}<div class="top3-rows">${rows}</div></section>`;
}

/** The cards under a heading for each part of the game, leaving out the parts with none. */
export function topThreeSections(sections: [title: string, cards: string[]][], none: string) {
  const parts = sections.flatMap(([title, cards]) => {
    const shown = cards.filter(Boolean);
    return shown.length
      ? [`<section class="top3-section"><h2 class="top3-title">${title}</h2><div class="top3-grid">${shown.join('')}</div></section>`]
      : [];
  });
  return `<div class="top3-tab">${parts.join('') || card({ body: empty(none) })}</div>`;
}

/** A stat's whole list, with a way back to the cards. */
export function fullListCard(title: string, about: string, back: string, entries: Entry[]) {
  const arrow = `<a class="top3-back" href="${back}" aria-label="All stats">${chevronSvg('left')}</a>`;
  const header = `<div class="top3-list-head">${arrow}<div class="card-heading"><h2 class="card-title">${title}</h2><div class="card-sub">${about}</div></div></div>`;
  const rows = entries.map((e) =>
    listRow({ rank: e.rank, lead: e.lead, title: e.name, meta: e.meta, value: e.value, top: e.rank === 1, mine: e.mine }),
  );
  // The leader's colours, for its figure.
  return `<div class="top3-tab"${colours(entries[0]?.slot ?? 0)}>${card({ header, cls: 'top3-list', body: rows.length ? `<div class="list">${rows.join('')}</div>` : empty('Nobody yet') })}</div>`;
}
