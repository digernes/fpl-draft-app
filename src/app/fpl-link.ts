// The FPL Draft link: one bookmark (a bookmarklet) you tap on FPL Draft's own page, signed in
// there, that links your team to this site and makes the moves you pick here. FPL Draft's page adds
// your sign-in to its own /api/ calls, so the bookmark never touches it, and nothing of it leaves
// FPL Draft: this site only ever gets your team's id back.
//
// - Linking: it asks FPL Draft which of your teams is in this league and, once you say yes, comes
//   back here with its id.
// - A move: this site opens FPL Draft with the move in the address's #fragment (which no server
//   sees). The bookmark doesn't take this site's word for anything: anyone can make such an
//   address. It checks the move against FPL Draft's own data and plans it (planMove, in
//   src/shared/fpl-draft-page.ts, which the Draft League companion extension runs too), and makes it
//   only once you confirm in FPL Draft's own window.
//
// The bookmark is bookmarkScript's source, with planMove's and sendMove's beside it, so each must
// stand alone: no imports, nothing from the page around it but the browser's own globals, and only
// what the build's targets run natively.

import { planMove, sendMove, type Handoff } from '../shared/fpl-draft-page.ts';
import { onAction } from './actions.ts';
import { mgr } from './lookups.ts';
import { renderView } from './render.ts';
import { D, store } from './state.ts';

const LINK = 'draft.fplLink';
export const FPL_DRAFT = 'https://draft.premierleague.com';

/** The team this device is linked to, from the bookmark, while it's one of this league's. */
export const linkedEntry = (): number | null => {
  const id = Number(store.get(LINK, ''));
  return id && mgr(id) ? id : null;
};

/** Keeps `id` as this device's team, or forgets it with null. */
export const keepLink = (id: number | null) => store.set(LINK, id ? String(id) : '');

/** How linking went, for the Account page to say. */
export const linking = { note: null as { text: string; ok: boolean } | null, copied: false };

/** Where on FPL Draft to make a move: the page its own screens make it on, the move in the #fragment. */
export function handoffUrl(h: Handoff) {
  const code = btoa(JSON.stringify(h)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${FPL_DRAFT}/${h.kind === 'lineup' ? 'team/my' : 'team/transactions'}#fpld=${code}`;
}

/**
 * What the bookmark runs, on FPL Draft's page: `league` is this league's id, `back` this site's
 * address to come back to, `plan` and `send` src/shared/fpl-draft-page.ts's planMove and sendMove,
 * put in the bookmark beside it. With a move in the address, it checks and makes that; otherwise it links.
 */
export async function bookmarkScript(league: number, back: string, plan: typeof planMove, send: typeof sendMove) {
  if (location.hostname !== 'draft.premierleague.com') {
    alert('Open FPL Draft (draft.premierleague.com), sign in, then tap this bookmark there.');
    return;
  }
  try {
    const found = location.hash.match(/fpld=([A-Za-z0-9_-]+)/);
    if (!found) {
      // FPL Draft's own page adds the signed-in manager's sign-in to its /api/ calls.
      const res = await fetch('/api/bootstrap-dynamic');
      if (!res.ok) throw new Error(`FPL Draft answered ${res.status}`);
      const d = (await res.json()) as { player?: unknown; entries?: { id: number; name: string; league_set?: number[] }[] };
      const entry = (d.entries ?? []).find((e) => (e.league_set ?? []).includes(league));
      if (!d.player) return alert('Sign in to FPL Draft first, then tap this bookmark again.');
      if (!entry) return alert('This FPL Draft account has no team in the league.');
      if (confirm(`Link ${entry.name} to ${new URL(back).host}? Only your team’s id is shared, nothing that signs you in.`))
        location.href = `${back}#/account/fpl-link/${entry.id}`;
      return;
    }
    // Taken out of the address at once, so the page reloaded can't make it again.
    history.replaceState(history.state, '', location.pathname + location.search);
    let move: unknown;
    try {
      move = JSON.parse(atob(found[1].replace(/-/g, '+').replace(/_/g, '/')));
    } catch {
      return alert('That isn’t a move FPL Draft takes from here. Pick it again on the site.');
    }
    const p = await plan(league, move);
    if (!p.ok) return alert(p.problem);
    if (!confirm(`${p.words}\n\nMake this move on FPL Draft for ${p.entry.name}?`)) return;
    const r = await send(p.path, p.body, p.method);
    if (!r.ok) return alert(`FPL Draft didn’t make it${r.said ? `: ${r.said}` : ` (${r.status})`}`);
    alert(`Done: ${p.words}`);
    location.href = `${back}#/team/${p.entry.id}/${p.after}`;
  } catch {
    alert('FPL Draft didn’t answer. Reload the page and try again.');
  }
}

/** The bookmark's address: bookmarkScript's source, run with this league, this site's address, and planMove's and sendMove's sources. */
export function bookmarkletUrl() {
  const back = `${location.origin}${location.pathname}${location.search}`;
  const args = [JSON.stringify(D.meta.leagueId), JSON.stringify(back), planMove.toString(), sendMove.toString()];
  return `javascript:${encodeURIComponent(`(${bookmarkScript.toString()})(${args.join(',')})`)}`;
}

/** Back from the bookmark: `#/account/fpl-link/<entry>`, kept on this device if it's one of this league's teams. */
export function takeFplLink() {
  const m = location.hash.match(/^#\/account\/fpl-link\/(\d+)$/);
  if (!m) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}#/account`);
  const id = Number(m[1]);
  if (!mgr(id)) {
    linking.note = { text: 'That FPL Draft team isn’t in this league.', ok: false };
    return;
  }
  keepLink(id);
  linking.note = { text: `Linked to ${mgr(id)!.team}.`, ok: true };
}

onAction('fpl-link-copy', async () => {
  try {
    await navigator.clipboard.writeText(bookmarkletUrl());
    linking.copied = true;
  } catch {
    linking.note = { text: 'Copying didn’t work here: press and hold the link to copy it.', ok: false };
  }
  renderView();
});

onAction('fpl-unlink', () => {
  keepLink(null);
  linking.note = { text: 'Unlinked on this device.', ok: true };
  renderView();
});
