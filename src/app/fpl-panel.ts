// What a connected FPL Draft account shows (fpl-account.ts has the calls): the panel over the foot of
// every page where a move is picked and confirmed, as the betslip is; the Account page's card for
// connecting; a player page's moves for him; and on your own team's page, its moves still to go
// through and picking its team.

import { bestXi } from '../shared/best-xi.ts';
import type { Position } from '../shared/data.ts';
import { onAction } from './actions.ts';
import { avatar, card, crest, empty, photo, xpPill } from './components.ts';
import { esc } from './format.ts';
import { fixtureChips, nextGws } from './difficulty.ts';
import { canMove, describe, fpl, handoffOf, makeNow, myEntry, onWaivers, viaExtension } from './fpl-account.ts';
import { companionBrowser, companionStore, extension, extensionOutdated, hasExtension } from './fpl-extension.ts';
import { linkedEntry, linking } from './fpl-link.ts';
import { isArchive, lineupFor, mgr, nextParts, nextXp, opponents, player } from './lookups.ts';
import { chevronSvg } from './icons.ts';
import { projectedAt } from './next-weeks.ts';
import { formationOf, pitch, type PitchPlayer } from './pitch.ts';
import { renderView } from './render.ts';
import { href } from './router.ts';
import { D } from './state.ts';

const POSITIONS: Position[] = ['GKP', 'DEF', 'MID', 'FWD'];
const squadOf = (id: number) =>
  Object.keys(D.players)
    .map(Number)
    .filter((pid) => player(pid).owner === id);
const nameOf = (pid: number) => esc(player(pid)?.name ?? `player ${pid}`);

// Says it's the stand-ins, wherever a move is made with them.
const testNote = () =>
  fpl.status?.mock ? '<p class="fpl-test">Test mode: a stand-in for FPL Draft. Nothing changes in the real game.</p>' : '';

const panel = (title: string, body: string) =>
  `<aside class="bet-slip-panel fpl-panel" aria-label="${esc(title)}"><div class="bsp-head"><span class="bsp-title">${title}</span><button type="button" class="bsp-close" data-action="fpl-close" aria-label="Close">×</button></div><div class="fpl-panel-body">${body}</div></aside>`;

/** The panel: a move being picked, then confirmed, then what came of it; nothing otherwise. */
export function fplPanel() {
  if (fpl.flow) {
    const { kind, player: pid } = fpl.flow;
    const entry = myEntry();
    const mine = entry ? squadOf(entry).filter((id) => player(id).pos === player(pid).pos) : [];
    const verb = { sign: `Sign ${nameOf(pid)}`, claim: `Claim ${nameOf(pid)} on waivers`, trade: `Offer a trade for ${nameOf(pid)}` }[kind];
    const ask = kind === 'trade' ? `Who would you give ${esc(mgr(player(pid).owner)?.first ?? '')} for him?` : 'Who makes way for him?';
    const rows = mine
      .sort((a, b) => player(a).total - player(b).total)
      .map(
        (id) =>
          `<button type="button" class="fpl-pick" data-action="fpl-other" data-value="${id}">${photo(id, 28)}<span class="fpl-pick-name">${nameOf(id)} ${crest(player(id).club, 14)}</span><span class="fpl-pick-pts">${player(id).total} pts</span></button>`,
      );
    return panel(verb, `<p class="fpl-ask">${ask}</p>${rows.join('') || empty('Nobody in your squad plays there')}`);
  }
  // The companion adds a waiver claim after those already made, which only FPL Draft knows.
  const h = fpl.confirm && handoffOf(fpl.confirm);
  const words =
    fpl.confirm && h?.kind === 'waiver' && viaExtension()
      ? `Waiver claim: ${nameOf(h.in)} for ${nameOf(h.out)}, after any you’ve already made`
      : fpl.confirm && esc(describe(fpl.confirm));
  if (fpl.confirm && viaExtension()) {
    // A signing, or accepting a trade, can't be undone: the companion asks about it once more, in a window of its own.
    const signing = fpl.confirm.kind === 'free-agent' || (fpl.confirm.kind === 'trade-respond' && fpl.confirm.answer === 'accept');
    const how = signing
      ? 'The Draft League companion checks it against your squad as FPL Draft has it, then asks you once more in a window of its own, as this can’t be undone: only <b>Make it</b> there makes the move.'
      : 'The Draft League companion checks it against your squad as FPL Draft has it, then makes it on FPL Draft.';
    return panel(
      'Confirm your move',
      `<p class="fpl-summary">${words}</p>
      <p class="fpl-small">${how}</p>
      <div class="fpl-buttons"><button type="button" class="bet-button primary" data-action="fpl-confirm"${fpl.busy ? ' disabled' : ''}>${fpl.busy ? (signing ? 'Waiting for the companion…' : 'Making it…') : 'Confirm'}</button><button type="button" class="bet-button" data-action="fpl-close">Cancel</button></div>`,
    );
  }
  if (fpl.confirm)
    return panel(
      'Confirm your move',
      `<p class="fpl-summary">${esc(describe(fpl.confirm))}</p>${testNote()}
      <div class="fpl-buttons"><button type="button" class="bet-button primary" data-action="fpl-confirm"${fpl.busy ? ' disabled' : ''}>${fpl.busy ? 'Making it…' : 'Confirm'}</button><button type="button" class="bet-button" data-action="fpl-close">Cancel</button></div>`,
    );
  if (fpl.result)
    return panel(
      fpl.result.ok ? 'Done' : 'Not made',
      `<p class="fpl-summary${fpl.result.ok ? '' : ' fpl-error'}" role="status">${esc(fpl.result.message)}</p>`,
    );
  return '';
}

/**
 * The Account page's card: where the relay can connect an account (only its stand-ins, for now),
 * connecting and the account once connected; everywhere else, linking your team with the companion
 * extension where it's installed, or how to get it.
 */
export function fplAccountCard() {
  const s = fpl.status;
  if (!s?.available) return hasExtension() ? fplExtensionCard() : companionCard();
  const note = fpl.note ? `<p class="${fpl.note.ok ? 'fpl-ok' : 'fpl-error'}" role="status">${esc(fpl.note.text)}</p>` : '';
  const title = 'FPL Draft account';
  const a = fpl.account;
  const busy = fpl.busy ? ' disabled' : '';
  const connect = (label: string) => `<button type="button" class="bet-button primary" data-action="fpl-connect"${busy}>${label}</button>`;
  if (!a || !fpl.token)
    return card({
      title,
      body: `<div class="fpl-card">${note}${testNote()}<p>Connect your FPL Draft account to sign free agents, make waiver claims, offer and answer trades and pick your team from here.</p>
        <p class="fpl-small">You sign in on the Premier League’s own page: this app never sees your password, and you can disconnect at any time.</p>${connect('Connect FPL Draft account')}</div>`,
    });
  const team = mgr(a.entry);
  const who = team
    ? `<a class="team-link" href="${href.team(a.entry)}">${avatar(a.entry, 32)}<span class="team-text"><span class="team-title">${esc(team.team)}</span><span class="team-meta">${esc(team.first)}</span></span></a>`
    : `Team ${a.entry}`;
  const lapsed =
    a.status === 'reconnect' ? `<p class="fpl-error">FPL Draft wants you to sign in again.</p>${connect('Connect again')}` : '';
  return card({
    title,
    sub: `Connected since ${new Date(a.connectedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`,
    body: `<div class="fpl-card">${note}${testNote()}<div class="team-row">${who}</div>${lapsed}<button type="button" class="bet-button" data-action="fpl-disconnect"${busy}>Disconnect</button></div>`,
  });
}

const linkNote = () =>
  linking.note ? `<p class="${linking.note.ok ? 'fpl-ok' : 'fpl-error'}" role="status">${esc(linking.note.text)}</p>` : '';

const teamRow = (id: number) =>
  `<div class="team-row"><a class="team-link" href="${href.team(id)}">${avatar(id, 32)}<span class="team-text"><span class="team-title">${esc(mgr(id)!.team)}</span><span class="team-meta">${esc(mgr(id)!.first)}</span></span></a></div>`;

/**
 * Linking your FPL Draft team through the Draft League companion (fpl-extension.ts), once it's
 * installed: it asks FPL Draft, where you're signed in, which team is yours.
 */
export function fplExtensionCard() {
  const id = linkedEntry();
  const busy = extension.busy ? ' disabled' : '';
  const ask = (label: string, primary: boolean) =>
    `<button type="button" class="bet-button${primary ? ' primary' : ''}" data-action="fpl-ext-link"${busy}>${extension.busy ? 'Asking FPL Draft…' : label}</button>`;
  const outdated = extensionOutdated()
    ? '<p class="fpl-error">This version of the Draft League companion doesn’t match the site: update it.</p>'
    : '';
  if (id)
    return card({
      title: 'FPL Draft team',
      sub: 'Linked with the Draft League companion',
      body: `<div class="fpl-card">${linkNote()}${outdated}${teamRow(id)}
        <p class="fpl-small">The companion asked FPL Draft, where you’re signed in, which team is yours: this site knows its id, and nothing that signs you in. Pick your lineup, claim and sign free agents, put your waiver claims in order, answer trades and keep your watchlist on the <a href="${href.manage()}">Manage page</a>: the companion makes them on FPL Draft, asking once more in its own window before a signing or accepting a trade, which can’t be undone.</p>
        <div class="fpl-buttons">${ask('Check again', false)}<button type="button" class="bet-button" data-action="fpl-unlink">Unlink</button></div></div>`,
    });
  return card({
    title: 'Link your FPL Draft team',
    sub: 'Draft League companion installed',
    body: `<div class="fpl-card">${linkNote()}${outdated}
      ${guide(
        [
          '<b>Add the extension.</b> Done.',
          `<b>Sign in to FPL Draft</b> in this browser, if you aren’t already: <a href="https://draft.premierleague.com" target="_blank" rel="noopener">draft.premierleague.com</a>.`,
          `<b>Link your team.</b> The companion asks FPL Draft which team is yours, and tells this site only its id.<div class="fpl-buttons">${ask('Link my team', true)}</div>`,
        ],
        1,
      )}
      <p class="fpl-small">Then <b>Manage</b>, in the menu at the top right, is where you make your moves. If FPL Draft isn’t open, the companion opens it in a background tab for a moment.</p></div>`,
  });
}

/**
 * Getting the Draft League companion, for the Account page until it's installed: from the store this
 * browser installs from, once it's published there; or, where extensions don't run, that moves are
 * made from a computer.
 */
export function companionCard() {
  const store = companionStore();
  const what =
    '<p>With the Draft League companion, a browser extension, you manage your FPL Draft team here: your lineup, free agents, waiver claims, trades and watchlist, made on FPL Draft where you’re signed in.</p>';
  const privacy =
    '<p class="fpl-small">It runs only here and on FPL Draft, never sees your FPL sign-in, and collects nothing: <a href="privacy.html" target="_blank" rel="noopener">privacy</a>.</p>';
  const title = 'Manage your FPL Draft team';
  if (!companionBrowser())
    return card({
      title,
      body: `<div class="fpl-card">${what}<p class="fpl-small">It runs in Chrome, Edge, Brave, Arc, Opera and Firefox on a computer, and Firefox on Android; this browser takes no extensions, so make your moves from one of those.</p></div>`,
    });
  if (!store)
    return card({
      title,
      body: `<div class="fpl-card">${what}<p class="fpl-small">It’s on its way to the Chrome Web Store.</p>${privacy}</div>`,
    });
  const edge = /Edg\//.test(navigator.userAgent) ? ' Edge asks first to allow extensions from other stores: say yes.' : '';
  return card({
    title,
    sub: 'Set it up in three steps, once',
    body: `<div class="fpl-card">${what}
      ${guide([
        `<b>Add the extension.</b> Open it on ${esc(store.name)}, click <b>Add to ${store.name === 'Firefox Add-ons' ? 'Firefox' : 'Chrome'}</b>, then <b>Add extension</b>.${edge}<div class="fpl-buttons"><a class="bet-button primary" href="${esc(store.url)}" target="_blank" rel="noopener">Open ${esc(store.name)}</a></div>`,
        `<b>Sign in to FPL Draft</b> in this browser, if you aren’t already: <a href="https://draft.premierleague.com" target="_blank" rel="noopener">draft.premierleague.com</a>.`,
        '<b>Reload this page</b>, and press <b>Link my team</b>.',
      ])}
      ${privacy}</div>`,
  });
}

/** Numbered steps, those already done ticked. */
const guide = (steps: string[], done = 0) =>
  `<ol class="fpl-guide">${steps.map((step, i) => `<li${i < done ? ' class="done"' : ''}>${step}</li>`).join('')}</ol>`;

/** A player page's moves for him: sign or claim him, or offer a trade for him, once connected. */
export function fplPlayerCard(pid: number) {
  const entry = myEntry();
  if (isArchive()) return '';
  if (!entry || !canMove())
    return card({
      title: 'Your move',
      body: `<div class="fpl-card"><p><a href="#/account">${fpl.status?.available ? 'Connect your FPL Draft account' : hasExtension() ? 'Link your FPL Draft team' : 'Get the Draft League companion'}</a> to make moves from here.</p></div>`,
    });
  const p = player(pid);
  const button = (kind: string, label: string) =>
    `<button type="button" class="bet-button primary" data-action="fpl-start" data-value="${kind}:${pid}">${label}</button>`;
  const body =
    p.owner === entry
      ? '<p>He’s in your squad.</p>'
      : p.owner === null
        ? p.locked
          ? '<p>He was dropped this round: FPL Draft locks him until the next waivers.</p>'
          : onWaivers()
            ? `<p>He’s a free agent, claimed on waivers until they’re processed.</p>${button('claim', 'Claim on waivers')}`
            : `<p>He’s a free agent, yours as soon as you sign him.</p>${button('sign', 'Sign')}`
        : `<p>He’s in ${esc(mgr(p.owner)?.first ?? 'another manager')}’s squad.</p>${button('trade', 'Offer a trade')}`;
  return card({ title: 'Your move', body: `<div class="fpl-card">${body}</div>` });
}

/** On your own team's page: the way to the Manage page, where its lineup, claims, trades and watchlist are. */
export function fplManageCard(id: number, tab: 'lineup' | 'waivers') {
  if (id !== myEntry() || !canMove()) return '';
  const what = tab === 'lineup' ? 'Pick your lineup' : 'Your waiver claims, trades and free agents';
  return card({
    title: 'Manage your team',
    body: `<div class="fpl-card"><p class="fpl-small">${what}, and more, on the Manage page.</p><div class="fpl-buttons"><a class="bet-button primary" href="${href.manage(tab)}">Manage</a></div></div>`,
  });
}

// --- Picking the team ---------------------------------------------------------------------

/**
 * The squad as it's lined up now: as FPL Draft has it, when the companion has read it (or it was just
 * saved) and it's still this squad; else as it was picked for the gameweek in data.json, before any
 * automatic substitutions, its newcomers at the end.
 */
function lineupNow(id: number): number[] {
  const squad = new Set(squadOf(id));
  const read = fpl.lineupRead;
  if (read && read.length === squad.size && read.every((pid) => squad.has(pid))) return [...read];
  const l = lineupFor(id, D.meta.currentGw);
  const off = l?.off ?? [];
  const picked = l?.picks ?? [
    ...(l?.xi ?? []).filter((pid) => !l?.subs.includes(pid)),
    ...off,
    ...(l?.subs ?? []),
    ...(l?.bench ?? []).filter((pid) => !off.includes(pid)),
  ];
  const last = picked.filter((pid) => squad.delete(pid));
  const lineup = [...last, ...[...squad].sort((a, b) => POSITIONS.indexOf(player(a).pos) - POSITIONS.indexOf(player(b).pos))];
  // Newcomers can leave it outside the game's limits: then the best by expected points instead.
  return lineupProblem(lineup) ? autoPick(id) : lineup;
}

/** Why a lineup can't be picked: an XI outside the game's limits for each position. */
export function lineupProblem(picks: number[]): string | null {
  const xi = picks.slice(0, 11);
  for (const pos of POSITIONS) {
    const n = xi.filter((pid) => player(pid)?.pos === pos).length;
    const [lo, hi] = D.meta.xiLimits[pos];
    if (n < lo || n > hi)
      return `The XI needs ${lo === hi ? lo : `${lo} to ${hi}`} ${pos === 'GKP' ? 'goalkeeper' : pos === 'DEF' ? 'defenders' : pos === 'MID' ? 'midfielders' : 'forwards'}`;
  }
  return null;
}

onAction('fpl-swap', (value) => {
  const entry = myEntry();
  if (!entry) return;
  const picks = (fpl.lineup ??= lineupNow(entry));
  const pid = Number(value);
  if (fpl.swap === null || fpl.swap === pid) fpl.swap = fpl.swap === pid ? null : pid;
  else {
    const [a, b] = [picks.indexOf(fpl.swap), picks.indexOf(pid)];
    [picks[a], picks[b]] = [picks[b], picks[a]];
    fpl.swap = null;
  }
  renderView();
});

/** A lineup in the order FPL Draft takes it: the XI by position, then the bench's goalkeeper, then the rest of the bench as picked. */
export function inFplOrder(picks: number[]) {
  const at = (pid: number) => POSITIONS.indexOf(player(pid).pos);
  const bench = picks.slice(11);
  return [
    ...[...picks.slice(0, 11)].sort((a, b) => at(a) - at(b)),
    ...bench.filter((pid) => player(pid).pos === 'GKP'),
    ...bench.filter((pid) => player(pid).pos !== 'GKP'),
  ];
}

// Saving is itself the confirmation: the lineup is laid out on the card, and it can be changed again until the deadline.
onAction('fpl-lineup-save', () => {
  const later = fpl.lineupGw !== null && fpl.lineupGw !== D.meta.nextGw;
  if (fpl.lineup && !lineupProblem(fpl.lineup) && !fpl.busy && !later) makeNow({ kind: 'lineup', picks: inFplOrder(fpl.lineup) });
});

onAction('fpl-lineup-reset', () => {
  fpl.lineup = null;
  fpl.swap = null;
  renderView();
});

/**
 * The Manage page's Lineup tab: the XI on a pitch in its formation and the bench under it, a tap on
 * two players swapping them, or picked for you by expected points; paged through the next
 * gameweeks, each player with that gameweek's opponent (in its difficulty's colour) and projected
 * points. The lineup is the one for the next deadline, whichever gameweek it's shown against.
 */
export function fplLineupCard(id: number) {
  if (id !== myEntry() || !canMove() || squadOf(id).length !== 15) return '';
  const picks = inFplOrder(fpl.lineup ?? lineupNow(id));
  const problem = lineupProblem(picks);
  const gws = nextGws();
  const gw = gws.includes(fpl.lineupGw ?? 0) ? fpl.lineupGw! : D.meta.nextGw;
  const next = gw === D.meta.nextGw;
  const ep = (pid: number) => (next ? nextXp(pid) : projectedAt(pid, gw));
  // His projected points in the pill the match pitches use, and his opponents that gameweek under his name.
  const on = (pid: number): PitchPlayer => {
    const x = ep(pid);
    return {
      pid,
      badge: x === null ? '' : xpPill(x, next ? nextParts(pid) : undefined, opponents(player(pid).club, gw)),
      note: fixtureChips(player(pid).club, gw),
      action: { name: 'fpl-swap', value: String(pid), pressed: fpl.swap === pid },
    };
  };
  const changed = fpl.lineup !== null && JSON.stringify(picks) !== JSON.stringify(inFplOrder(lineupNow(id)));
  const xps = picks.slice(0, 11).map(ep);
  const total = xps.every((x) => x !== null) ? `${xps.reduce((a, b) => a! + b!, 0)!.toFixed(1)} xP` : 'Projections loading';
  const busy = fpl.busy ? ' disabled' : '';
  const at = gws.indexOf(gw);
  const step = (to: number | undefined, dir: 'left' | 'right', label: string) =>
    `<button type="button" class="gw-step" data-action="fpl-lineup-gw" data-value="${to ?? ''}" aria-label="${label}"${to === undefined ? ' disabled' : ''}>${chevronSvg(dir)}</button>`;
  const nav = `<div class="fpl-gw-nav">${step(gws[at - 1], 'left', 'Earlier gameweek')}<span class="fpl-gw-label">GW ${gw}</span>${step(gws[at + 1], 'right', 'Later gameweek')}</div>`;
  // Kept in its place on later weeks, only hidden, so the arrows beside it don't move as they're clicked.
  const auto = next
    ? `<button type="button" class="bet-button" data-action="fpl-lineup-auto"${busy}>Auto pick</button>`
    : '<button type="button" class="bet-button fpl-keep-place" aria-hidden="true" tabindex="-1" disabled>Auto pick</button>';
  // Saved only from the next gameweek's page, the one it's for; a later one is to look ahead with.
  const undo = fpl.lineup !== null ? `<button type="button" class="bet-button" data-action="fpl-lineup-reset"${busy}>Undo</button>` : '';
  const save = next
    ? `<div class="fpl-buttons"><button type="button" class="bet-button primary" data-action="fpl-lineup-save"${problem || !changed || fpl.busy ? ' disabled' : ''}>${fpl.busy ? 'Saving…' : 'Save lineup'}</button>${undo}</div>`
    : `<p class="fpl-small">A lineup is saved for the next gameweek: <button type="button" class="bet-forgot" data-action="fpl-lineup-gw" data-value="${D.meta.nextGw}">back to gameweek ${D.meta.nextGw}</button> to save it.</p>${undo ? `<div class="fpl-buttons">${undo}</div>` : ''}`;
  return card({
    title: `Your lineup · ${formationOf(picks.slice(0, 11))}`,
    sub: fpl.swap
      ? `Now tap who ${nameOf(fpl.swap)} swaps with`
      : next
        ? `${total} in gameweek ${gw} · tap two players to swap them`
        : `${total} in gameweek ${gw}, as it stands for gameweek ${D.meta.nextGw}’s deadline`,
    action: `<div class="fpl-lineup-head">${auto}${nav}</div>`,
    body: `<div class="fpl-lineup">${pitch(picks.slice(0, 11).map(on), picks.slice(11).map(on))}</div>
      <div class="fpl-card">${problem ? `<p class="fpl-error">${esc(problem)}</p>` : ''}
      ${save}</div>`,
  });
}

onAction('fpl-lineup-gw', (value) => {
  const gw = Number(value);
  if (!nextGws().includes(gw)) return;
  fpl.lineupGw = gw;
  renderView();
});

/** The lineup with the most expected points next gameweek: the best XI within the game's limits, the bench by expected points after its goalkeeper. */
export function autoPick(id: number) {
  const squad = squadOf(id);
  const ep = (pid: number) => nextXp(pid);
  const xi = bestXi(squad, ep, (pid) => player(pid)?.pos, D.meta.xiLimits).ids;
  const bench = squad.filter((pid) => !xi.includes(pid)).sort((a, b) => ep(b) - ep(a));
  return inFplOrder([...xi, ...bench]);
}

onAction('fpl-lineup-auto', () => {
  const entry = myEntry();
  if (!entry || fpl.busy) return;
  fpl.lineup = autoPick(entry);
  fpl.swap = null;
  renderView();
});
