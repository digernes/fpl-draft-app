// The home page, as fotmob.com's front page: the round in the middle (the draft league's
// head-to-heads, then the Premier League's matches), the leagues (with the team followed, and
// managing your FPL Draft team once it's linked) and the prize on the left, and on the right
// the next deadline (with the way to your moves before it), the table, the recent
// transfers and the monthly awards. Without the left column (narrower, and on phones under
// the round) the prize comes after the table, and the leagues are left to the bars.

import { avatar, card, gwNav } from '../components.ts';
import { countdown, esc, fmtShortDay, fmtTime, ordinal } from '../format.ts';
import { canMove } from '../fpl-account.ts';
import { leagueSvg, manageSvg, premierLeagueSvg, shirtSvg } from '../icons.ts';
import { first, isArchive, isLive, isSettling, mgr } from '../lookups.ts';
import { oddsToggle } from '../match-odds.ts';
import { featuredGw, matchList, roundSubtitle, showsOdds } from '../matches.ts';
import { plRound, plRoundList } from '../pl.ts';
import type { PageView } from '../render.ts';
import { href, type Route } from '../router.ts';
import { D, state } from '../state.ts';
import { awardsCard, gwPrizeCard, tableCard } from '../views/overview.ts';
import { recentTransfersCard } from './transfers.ts';

export function pageHome(route: Route): PageView {
  const { meta } = D;
  const gw = Math.min(Math.max(route.gw ?? featuredGw(), meta.firstGw), meta.lastGw);
  const nav = card({
    header: `<div class="round-nav">${gwNav(gw, meta.firstGw, meta.lastGw, href.home, { current: featuredGw() })}</div>`,
    body: `<div class="round-sub"><span>${roundSubtitle(gw) || '&nbsp;'}</span>${D.matches.some((m) => m.gw === gw && showsOdds(m)) ? oddsToggle() : ''}</div>`,
    cls: 'round-card',
  });
  const prize = gwPrizeCard({ compact: true });
  return {
    body: `<div class="front">
      <div class="front-main">${nav}${draftGroup(gw)}${plGroup(gw)}</div>
      <aside class="front-right">${deadlineCard()}${tableCard({ compact: true })}${prize ? `<div class="front-narrow">${prize}</div>` : ''}${recentTransfersCard()}${awardsCard({ compact: true })}</aside>
      <aside class="front-left">${leaguesCard()}${prize}</aside>
    </div>`,
  };
}

// A league's group of matches, as on fotmob.com's front page: its name, then the matches.
const groupHead = (icon: string, name: string, to: string, note = '') =>
  `<a class="group-head" href="${to}"><span class="group-icon">${icon}</span><span class="group-name">${name}</span>${note ? `<span class="group-note">${note}</span>` : ''}</a>`;

function draftGroup(gw: number) {
  const list = D.matches.filter((m) => m.gw === gw);
  // Under way, between its matches too: the dot by its name.
  const on = gw === D.meta.currentGw && isLive() && !isSettling() ? '<i class="live-dot" data-tip="Under way"></i>' : '';
  return card({
    header: groupHead(leagueSvg, esc(D.meta.name), href.league(), `${on}Gameweek ${gw}`),
    body: matchList(list),
    cls: 'match-group',
  });
}

// The round's real matches, day by day.
function plGroup(gw: number) {
  if (!plRound(gw).length) return '';
  return card({
    header: groupHead(premierLeagueSvg, 'Premier League', href.pl('fixtures', gw), `Round ${gw}`),
    body: plRoundList(gw),
    cls: 'match-group',
  });
}

// The next of the gameweek's deadlines, whichever comes first: waivers or the gameweek's
// own, both in its tip. (Trades are rare enough to leave out.)
function deadlineCard() {
  const { meta } = D;
  if (isArchive() || !meta.nextDeadline) return '';
  const at = (iso: string) => `${fmtShortDay.format(new Date(iso))}, ${fmtTime.format(new Date(iso))}`;
  const all = (
    [
      [`Waivers for gameweek ${meta.nextGw}`, meta.nextWaivers],
      [`Gameweek ${meta.nextGw}`, meta.nextDeadline],
    ] as [string, string | null][]
  ).filter((d): d is [string, string] => Boolean(d[1]));
  const next = all.find(([, iso]) => countdown(iso)) ?? all.at(-1)!;
  const tip = all.map(([what, iso]) => `${what}: ${at(iso)}`).join('\n');
  // With your FPL Draft team linked, the way to make your moves before it: the claims before the waivers, else the lineup.
  const waivers = next[1] === meta.nextWaivers;
  const footer = canMove()
    ? { href: href.manage(waivers ? 'waivers' : 'lineup'), label: waivers ? 'Your waiver claims' : 'Pick your lineup' }
    : null;
  return card({
    footer,
    body: `<div class="deadline">
      <div class="deadline-main"><span>Next deadline</span><strong class="countdown">${countdown(next[1]) ?? 'Passed'}</strong></div>
      <div class="deadline-sub" data-tip="${esc(tip)}">${next[0]} · ${at(next[1])}</div>
    </div>`,
  });
}

// The leagues, then the team followed, or the way to all of them and how to follow one.
function leaguesCard() {
  const row = (icon: string, name: string, to: string) =>
    `<a class="side-link" href="${to}"><span class="group-icon">${icon}</span><span>${name}</span></a>`;
  const id = state.myTeam !== null && mgr(state.myTeam) ? state.myTeam : null;
  const standing = id === null ? undefined : D.tables.overall.find((r) => r.id === id);
  const team =
    id === null
      ? `${row(shirtSvg, 'All teams', href.teams())}<p class="side-hint">Follow your team from its page to keep it here.</p>`
      : `<a class="side-link" href="${href.team(id)}">${avatar(id, 24)}<span class="side-link-text"><span>${esc(mgr(id)!.team)}</span><span class="muted">${first(id)}${standing ? ` · ${ordinal(standing.rank)}` : ''}</span></span>${standing ? `<span class="side-link-value">${standing.pts}</span>` : ''}</a>`;
  // With your FPL Draft team linked, the way to manage it.
  const manage = canMove() ? row(manageSvg, 'Manage your team', href.manage()) : '';
  return card({
    title: 'Leagues',
    body: `<div class="side-links">${row(leagueSvg, esc(D.meta.name), href.league())}${row(premierLeagueSvg, 'Premier League', href.pl())}</div>
      <div class="card-header side-head"><div class="card-title">Your team</div></div><div class="side-links">${team}${manage}</div>`,
  });
}
