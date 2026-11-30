import './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fullListCard, money, ranksOf, signed, topThreeCard, topThreeSections, type Entry } from '../src/app/top-three.ts';

const entry = (rank: number, name: string, value: string, more: Partial<Entry> = {}): Entry => ({
  rank,
  lead: '',
  name,
  value,
  slot: 2,
  ...more,
});

describe('fotmob.com’s stat cards', () => {
  it('ranks level figures in one place, the next skipping as many', () => {
    assert.deepEqual(ranksOf([5, 4, 4, 2]), [1, 2, 2, 4]);
    assert.deepEqual(ranksOf(['+1.0', '+1.0', '+1.0']), [1, 1, 1]);
    assert.deepEqual(ranksOf([]), []);
  });

  it('shows a difference with its sign, nought as nought, and a price in millions', () => {
    assert.deepEqual([signed(1.25), signed(-0.5), signed(0.04), signed(-0.04)], ['+1.3', '−0.5', '0.0', '0.0']);
    assert.equal(money(91), '£91.0m');
  });

  it('is a card with its title linking to the whole list, the leader’s figure in its colours', () => {
    const html = topThreeCard('Goals', '#/team/1/stats/goals', [entry(1, 'Ann', '5'), entry(2, 'Bob', '4', { mine: true })]);
    assert.match(
      html,
      /^<section class="card top3"><a class="top3-head" href="#\/team\/1\/stats\/goals"><h3 class="card-title">Goals<\/h3>/,
    );
    assert.match(html, /<span class="top3-val lead" style="--av-bg: var\(--m2\); --av-ink: var\(--ink-m2, #fff\)">5<\/span>/);
    assert.match(html, /<div class="top3-row mine"><span class="top3-rank">2<\/span>/);
    assert.equal(topThreeCard('Goals', '#', []), '');
  });

  it('leaves out a section without cards, and says so when there are none at all', () => {
    const html = topThreeSections(
      [
        ['Attack', ['<section>x</section>']],
        ['Defence', ['', '']],
      ],
      'Nothing yet',
    );
    assert.match(html, /<h2 class="top3-title">Attack<\/h2>/);
    assert.doesNotMatch(html, /Defence/);
    assert.match(topThreeSections([['Defence', ['']]], 'Nothing yet'), /Nothing yet/);
  });

  it('lists a stat whole, with its way back and what it counts', () => {
    const html = fullListCard('Goals', 'Goals by its XI', '#/team/1/stats', [entry(1, 'Ann', '5', { meta: 'Ann' })]);
    assert.match(html, /<div class="top3-tab" style="--av-bg: var\(--m2\)[^"]*">/);
    assert.match(html, /<a class="top3-back" href="#\/team\/1\/stats"/);
    assert.match(html, /<span class="lrow-value top">5<\/span>/);
    assert.match(fullListCard('Goals', '', '#', []), /Nobody yet/);
  });
});
