import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { planMove, sendMove } from '../src/shared/fpl-draft-page.ts';

// FPL Draft's own page, as planMove and sendMove find it there: its /api/ as the page's fetch answers
// it, signed in, for Ann (entry 1) in the league; every move sent kept.
const LEAGUE = 23793;
const ann = { id: 1, name: 'Ann’s & Co', league_set: [LEAGUE] };
const NAMES: Record<number, string> = { 11: 'Raya', 12: 'Saka', 13: 'Palmer', 15: 'Haaland', 16: 'Isak', 18: 'Gabriel', 19: 'White' };

interface Page {
  dynamic?: unknown;
  squad?: number[];
  waivers?: { element_in: number; element_out: number; priority: number }[];
  answer?: [number, string];
}

function fplPage(o: Page = {}) {
  const sent: { path: string; method: string; body: unknown }[] = [];
  mock.method(globalThis, 'fetch', async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method) {
      sent.push({ path: url, method: init.method, body: init.body && JSON.parse(init.body) });
      const [status, body] = o.answer ?? [200, '{}'];
      return new Response(body, { status });
    }
    if (url === '/api/bootstrap-dynamic') return Response.json(o.dynamic ?? { player: {}, entries: [ann] });
    if (url === '/api/bootstrap-static')
      return Response.json({ elements: Object.entries(NAMES).map(([id, web_name]) => ({ id: Number(id), web_name })) });
    if (url === '/api/draft/entry/1/transactions')
      return Response.json({ picks: (o.squad ?? [11, 12, 18]).map((element) => ({ element })), waivers: o.waivers ?? [] });
    if (url === `/api/league/${LEAGUE}/details`)
      return Response.json({
        league_entries: [
          { entry_id: 1, entry_name: 'Ann’s & Co' },
          { entry_id: 2, entry_name: 'Bob FC' },
        ],
      });
    return new Response('', { status: 404 });
  });
  return sent;
}

afterEach(() => mock.restoreAll());

describe('a move planned on FPL Draft’s page', () => {
  it('signs a free agent with the request FPL Draft’s own screen sends, in FPL Draft’s names', async () => {
    fplPage();
    assert.deepEqual(await planMove(LEAGUE, { kind: 'free-agent', in: 16, out: 12 }), {
      ok: true,
      entry: { id: 1, name: 'Ann’s & Co' },
      words: 'Sign Isak, dropping Saka',
      method: 'POST',
      path: '/api/draft/entry/1/free-agency',
      body: [{ element_in: 16, element_out: 12 }],
      after: 'transfers',
    });
  });

  it('offers a trade, its players paired as FPL Draft pairs them, to a team named as FPL Draft names it', async () => {
    fplPage();
    const plan = await planMove(LEAGUE, { kind: 'trade', to: 2, give: [12], get: [13] });
    assert.ok(plan.ok);
    assert.equal(plan.words, 'Offer Bob FC Saka for Palmer');
    assert.equal(plan.path, '/api/draft/entry/1/trades/');
    assert.deepEqual(plan.body, { receiver: 2, trades: [{ element_in: 13, element_out: 12 }] });
  });

  it('plans nothing that doesn’t fit your squad as FPL Draft has it, or that it doesn’t know', async () => {
    const cases: [unknown, RegExp][] = [
      [{ kind: 'free-agent', in: 16, out: 13 }, /doesn’t fit your squad/], // Palmer isn't yours
      [{ kind: 'waiver', in: 12, out: 11 }, /doesn’t fit your squad/], // Saka is already yours
      [{ kind: 'trade', to: 1, give: [12], get: [13] }, /doesn’t fit the squads/], // with yourself
      [{ kind: 'trade', to: 2, give: [13], get: [15] }, /doesn’t fit the squads/], // giving someone else's
      [{ kind: 'trade', to: 9, give: [12], get: [13] }, /doesn’t fit the squads/], // a team not in the league
      [{ kind: 'trade', to: 2, give: [12, 11], get: [13] }, /doesn’t fit the squads/], // uneven
      [{ kind: 'lineup', picks: [11, 12, 18] }, /isn’t your squad/],
      [{ kind: 'sell-everyone' }, /isn’t a move FPL Draft takes/],
      ['not-a-move', /isn’t a move FPL Draft takes/],
    ];
    for (const [move, said] of cases) {
      fplPage();
      const plan = await planMove(LEAGUE, move);
      assert.equal(plan.ok, false, JSON.stringify(move));
      assert.match((plan as { problem: string }).problem, said, JSON.stringify(move));
      mock.restoreAll();
    }
    fplPage({ waivers: [{ element_in: 16, element_out: 12, priority: 1 }] });
    assert.match((await planMove(LEAGUE, { kind: 'waiver', in: 16, out: 11 })).ok ? '' : 'already', /already/);
  });

  it('says to sign in, or that the account has no team in the league', async () => {
    fplPage({ dynamic: { player: null, entries: [] } });
    assert.match(
      ((await planMove(LEAGUE, { kind: 'free-agent', in: 16, out: 12 })) as { problem: string }).problem,
      /Sign in to FPL Draft first/,
    );
    mock.restoreAll();
    fplPage({ dynamic: { player: {}, entries: [{ id: 99, name: 'Office XI', league_set: [5] }] } });
    assert.match(
      ((await planMove(LEAGUE, { kind: 'free-agent', in: 16, out: 12 })) as { problem: string }).problem,
      /no team in the league/,
    );
  });
});

describe('a move sent on FPL Draft’s page', () => {
  it('sends only the requests a move may be, and says what FPL Draft said when it won’t', async () => {
    const sent = fplPage({ answer: [400, '{"detail":"Free agency is not open"}'] });
    assert.deepEqual(await sendMove('/api/draft/entry/1/free-agency', [{ element_in: 16, element_out: 12 }]), {
      ok: false,
      status: 400,
      said: 'detail : Free agency is not open',
    });
    assert.equal((await sendMove('/api/entry/1/delete', {})).said, 'not a move');
    assert.equal((await sendMove('/api/draft/entry/1/waivers', [], 'DELETE')).said, 'not a move');
    assert.equal(sent.length, 1);
  });
});
