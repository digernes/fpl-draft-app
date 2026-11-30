// The Manage page: your own team on FPL Draft, managed from here, for the team linked on this device
// (fpl-account.ts has the calls). Tabs: your lineup; the free agents, to claim or sign and to put on
// your watchlist; your waiver claims in order; your trades, offered to you and by you; and your
// watchlist. Through the Draft League companion the claims, trades and watchlist are read from FPL
// Draft itself; with the relay (only its stand-ins, for now) the claims and trades are the relay's;
// with the FPL Draft link bookmark they can't be read, so those tabs point to FPL Draft.

import { PL_STATS, type PlStat, type Position } from '../../shared/data.ts';
import { onAction } from '../actions.ts';
import { avatar, card, chip, crest, empty, listRow, photo, seg } from '../components.ts';
import { esc } from '../format.ts';
import { canMove, fpl, loadTeam, myEntry, onWaivers, viaBookmark, viaExtension, watchShown } from '../fpl-account.ts';
import { fplLineupCard } from '../fpl-panel.ts';
import { mgr, player } from '../lookups.ts';
import type { PageView } from '../render.ts';
import { renderView } from '../render.ts';
import { seasonFile } from '../stats-files.ts';
import { href, MANAGE_TABS, type Route } from '../router.ts';
import { D } from '../state.ts';

const LABELS: Record<(typeof MANAGE_TABS)[number], string> = {
  lineup: 'Lineup',
  players: 'Free agents',
  waivers: 'Waivers',
  trades: 'Trades',
  watchlist: 'Watchlist',
};

const FREE_AGENTS_SHOWN = 40;
const LOCKED = 'Dropped this round: FPL Draft locks him until the next waivers';
const POSITIONS: Position[] = ['GKP', 'DEF', 'MID', 'FWD'];

// A player's season so far from stats/season.json (his minutes, then PL_STATS, then his xP), while it's loaded.
function seasonRow(pid: number) {
  const file = seasonFile();
  return typeof file === 'object' ? file.players[pid] : undefined;
}
const stat = (pid: number, name: PlStat) => seasonRow(pid)?.[1 + PL_STATS.indexOf(name)] ?? 0;
const minutes = (pid: number) => seasonRow(pid)?.[0] ?? 0;
// Per 90 minutes, for anyone who has played at least 90.
const per90 = (x: number, pid: number) => (minutes(pid) >= 90 ? (x / minutes(pid)) * 90 : 0);
// The site's projections for the gameweeks to come, summed, from the same file.
function ahead(pid: number) {
  const file = seasonFile();
  if (typeof file !== 'object' || !file.projected) return 0;
  return (file.projected.players[pid] ?? []).slice(0, file.projected.gws.length).reduce((a, b) => a + b, 0);
}
const aheadGws = () => {
  const file = seasonFile();
  return typeof file === 'object' ? (file.projected?.gws.length ?? 0) : 0;
};

interface Sort {
  group: string;
  label: string;
  of: (pid: number) => number;
  /** How a row shows it, when it's not among what every row has (points and xP next). */
  show?: (x: number) => string;
}

const one = (unit: string) => (x: number) => `${x.toFixed(1)} ${unit}`;
const two = (unit: string) => (x: number) => `${x.toFixed(2)} ${unit}`;
const whole = (unit: string) => (x: number) => `${Math.round(x)} ${unit}`;
const fromFile = (name: PlStat, label: string, show: (x: number) => string): Sort => ({
  group: 'Season so far',
  label,
  of: (pid) => stat(pid, name),
  show,
});

/** What the free agents can be sorted by, in the dropdown's groups. */
const SORTS: Record<string, Sort> = {
  xp: { group: 'Projected', label: 'xP next gameweek', of: (pid) => player(pid).ep ?? 0 },
  ahead: { group: 'Projected', label: 'xP over the coming gameweeks', of: ahead, show: one('xP to come') },
  points: { group: 'Season so far', label: 'Points', of: (pid) => player(pid).total },
  seasonXp: { group: 'Season so far', label: 'Expected points', of: (pid) => player(pid).xs?.[2] ?? 0, show: one('season xP') },
  minutes: { group: 'Season so far', label: 'Minutes', of: minutes, show: whole('mins') },
  goals: fromFile('goals_scored', 'Goals', whole('goals')),
  assists: fromFile('assists', 'Assists', whole('assists')),
  xg: { group: 'Season so far', label: 'xG', of: (pid) => player(pid).xs?.[0] ?? 0, show: two('xG') },
  xa: { group: 'Season so far', label: 'xA', of: (pid) => player(pid).xs?.[1] ?? 0, show: two('xA') },
  xgi: {
    group: 'Season so far',
    label: 'xGI (xG + xA)',
    of: (pid) => (player(pid).xs?.[0] ?? 0) + (player(pid).xs?.[1] ?? 0),
    show: two('xGI'),
  },
  cleanSheets: fromFile('clean_sheets', 'Clean sheets', whole('clean sheets')),
  defcon: fromFile('defensive_contribution', 'Defensive contributions', whole('def. contributions')),
  saves: fromFile('saves', 'Saves', whole('saves')),
  bonus: fromFile('bonus', 'Bonus', whole('bonus')),
  bps: fromFile('bps', 'BPS', whole('BPS')),
  ict: fromFile('ict_index', 'ICT index', one('ICT')),
  threat: fromFile('threat', 'Threat', whole('threat')),
  creativity: fromFile('creativity', 'Creativity', whole('creativity')),
  tackles: fromFile('tackles', 'Tackles', whole('tackles')),
  recoveries: fromFile('recoveries', 'Recoveries', whole('recoveries')),
  pp90: { group: 'Per 90 minutes', label: 'Points', of: (pid) => per90(player(pid).total, pid), show: two('pts per 90') },
  xg90: { group: 'Per 90 minutes', label: 'xG', of: (pid) => per90(player(pid).xs?.[0] ?? 0, pid), show: two('xG per 90') },
  xa90: { group: 'Per 90 minutes', label: 'xA', of: (pid) => per90(player(pid).xs?.[1] ?? 0, pid), show: two('xA per 90') },
  xgi90: {
    group: 'Per 90 minutes',
    label: 'xGI',
    of: (pid) => per90((player(pid).xs?.[0] ?? 0) + (player(pid).xs?.[1] ?? 0), pid),
    show: two('xGI per 90'),
  },
  defcon90: {
    group: 'Per 90 minutes',
    label: 'Defensive contributions',
    of: (pid) => per90(stat(pid, 'defensive_contribution'), pid),
    show: two('def. contributions per 90'),
  },
  price: { group: 'Other', label: 'Price', of: (pid) => player(pid).price ?? 0, show: (x) => (x ? `£${x.toFixed(1)}m` : 'no price') },
};

/** The free agents' position filter and what they're sorted by. */
export const manage = { pos: '' as Position | '', sort: 'xp' };

// The sort dropdown, its options in groups.
function sortPicker() {
  const groups = [...new Set(Object.values(SORTS).map((x) => x.group))];
  const label = (key: string) => (key === 'ahead' && aheadGws() ? `xP over the next ${aheadGws()} gameweeks` : SORTS[key].label);
  return `<span class="tc-select fpl-sort"><select data-action="manage-sort" aria-label="Sort by">${groups
    .map(
      (g) =>
        `<optgroup label="${g}">${Object.keys(SORTS)
          .filter((key) => SORTS[key].group === g)
          .map((key) => `<option value="${key}"${key === manage.sort ? ' selected' : ''}>${esc(label(key))}</option>`)
          .join('')}</optgroup>`,
    )
    .join('')}</select></span>`;
}

const nameOf = (pid: number) => esc(player(pid)?.name ?? `player ${pid}`);
const playerLink = (pid: number) => `<a href="${href.player(pid)}">${nameOf(pid)}</a> ${crest(player(pid).club, 14)}`;
const xp = (pid: number) => `${(player(pid).ep ?? 0).toFixed(1)} xP`;

// Whether the claims, trades and watchlist can be read here: through the companion or the relay.
const readable = () => !viaBookmark();

export function pageManage(route: Route): PageView {
  const id = myEntry();
  const tab = route.tab as (typeof MANAGE_TABS)[number];
  if (!id || !canMove())
    return {
      title: 'Manage',
      header: { title: 'Manage your team', sub: 'Your FPL Draft team, from here' },
      body: card({
        title: 'Link your FPL Draft team first',
        body: `<div class="fpl-card"><p>On the <a href="${href.account()}">Account page</a>, link your FPL Draft team with the Draft League companion or the FPL Draft link bookmark: then pick your lineup, claim and sign players, put your waiver claims in order and answer trades here.</p></div>`,
      }),
    };
  // Read from FPL Draft through the companion when the page first needs it.
  if (viaExtension() && !fpl.pending && !fpl.readingTeam && !fpl.teamProblem) queueMicrotask(() => void loadTeam());
  const tabs: Record<(typeof MANAGE_TABS)[number], () => string> = {
    lineup: () => `<div class="cols"><div class="col">${fplLineupCard(id)}</div><div class="col">${readCard()}</div></div>`,
    players: () => `<div class="cols"><div class="col">${freeAgentsCard()}</div><div class="col">${claimsCard()}${readCard()}</div></div>`,
    waivers: () => `<div class="cols"><div class="col">${claimsCard()}</div><div class="col">${readCard()}</div></div>`,
    trades: () => `<div class="cols"><div class="col">${tradesCard(id)}</div><div class="col">${readCard()}</div></div>`,
    watchlist: () => `<div class="cols"><div class="col">${watchlistCard()}</div><div class="col">${readCard()}</div></div>`,
  };
  const waiting = (fpl.pending?.trades ?? []).filter((t) => t.to === id && !t.accepted).length;
  return {
    title: 'Manage',
    header: {
      logo: avatar(id, 56),
      title: 'Manage',
      sub: esc(mgr(id)!.team),
      tabs: MANAGE_TABS.map((t) => ({
        id: t,
        label: t === 'trades' && waiting ? `${LABELS[t]} <span class="tab-count">${waiting}</span>` : LABELS[t],
        href: href.manage(t),
      })),
      tab,
    },
    body: tabs[tab](),
  };
}

// Where the claims, trades and watchlist come from, and reading them again.
function readCard() {
  if (viaBookmark())
    return card({
      title: 'On FPL Draft',
      body: `<div class="fpl-card"><p class="fpl-small">With the FPL Draft link bookmark this site can’t read your waiver claims, trades or watchlist: see them on <a href="https://draft.premierleague.com/team/transactions" target="_blank" rel="noopener">FPL Draft</a>. With the Draft League companion extension they’re all here.</p></div>`,
    });
  if (!viaExtension()) return '';
  const when = fpl.readAt ? new Date(fpl.readAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  const problem = fpl.teamProblem ? `<p class="fpl-error">${esc(fpl.teamProblem)}</p>` : '';
  return card({
    title: 'From FPL Draft',
    sub: fpl.readingTeam ? 'Reading it now…' : when ? `Read at ${when}` : '',
    body: `<div class="fpl-card">${problem}<p class="fpl-small">The Draft League companion reads your claims, trades and watchlist from FPL Draft, where you’re signed in, and makes your moves there.</p><div class="fpl-buttons"><button type="button" class="bet-button" data-action="fpl-team-load"${fpl.readingTeam ? ' disabled' : ''}>${fpl.readingTeam ? 'Reading FPL Draft…' : 'Read again'}</button></div></div>`,
  });
}

// Waiting for the first read, or why it didn't come.
const notRead = (title: string) =>
  card({ title, body: empty(fpl.teamProblem ? 'Couldn’t read it from FPL Draft' : 'Reading it from FPL Draft…') });

const upDown = (action: string, i: number, n: number) =>
  `<span class="fpl-row-buttons"><button type="button" class="fpl-icon" data-action="${action}" data-value="up:${i}" aria-label="Up"${i ? '' : ' disabled'}>↑</button><button type="button" class="fpl-icon" data-action="${action}" data-value="down:${i}" aria-label="Down"${i < n - 1 ? '' : ' disabled'}>↓</button><button type="button" class="fpl-icon" data-action="${action}" data-value="remove:${i}" aria-label="Remove">×</button></span>`;

const saveButtons = (save: string, undo: string, label: string) =>
  `<div class="fpl-buttons fpl-list-save"><button type="button" class="bet-button primary" data-action="${save}"${fpl.busy ? ' disabled' : ''}>${fpl.busy ? 'Saving…' : label}</button><button type="button" class="bet-button" data-action="${undo}"${fpl.busy ? ' disabled' : ''}>Undo</button></div>`;

/** Your waiver claims in order: moved up or down or taken out, then saved as one move (saving is the confirmation). */
export function claimsCard() {
  const title = 'Your waiver claims';
  if (!readable()) return '';
  const p = fpl.pending;
  if (!p) return notRead(title);
  const order = fpl.order ?? p.claims;
  const changed = fpl.order !== null && JSON.stringify(fpl.order) !== JSON.stringify(p.claims);
  const deadline = D.meta.nextWaivers
    ? `Processed ${new Date(D.meta.nextWaivers).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
    : '';
  // Past the deadline they wait to be processed, and can't be changed.
  const open = onWaivers();
  const rows = order.map((c, i) =>
    listRow({
      rank: i + 1,
      lead: photo(c.in, 32),
      title: `${nameOf(c.in)} <span class="muted">for ${nameOf(c.out)}</span>`,
      value: open ? upDown('fpl-claim', i, order.length) : '',
    }),
  );
  return card({
    title,
    sub: open ? deadline : rows.length ? 'Waivers have closed: FPL Draft processes these next' : '',
    body:
      (rows.length ? `<div class="list">${rows.join('')}</div>` : empty('No waiver claims: claim a free agent from the Free agents tab')) +
      (changed ? saveButtons('fpl-claims-save', 'fpl-claims-undo', 'Save this order') : ''),
  });
}

/** Your open trades: offered to you, to accept or reject; offered by you, to withdraw; and those accepted, waiting on FPL Draft. */
export function tradesCard(id: number) {
  if (!readable()) return '';
  const p = fpl.pending;
  if (!p) return notRead('Trades');
  const row = (t: (typeof p.trades)[number]) => {
    const ours = t.from === id;
    const other = ours ? t.to : t.from;
    const buttons = t.accepted
      ? '<span class="muted">Accepted: waiting on FPL Draft</span>'
      : ours
        ? `<button type="button" class="bet-button" data-action="fpl-trade" data-value="withdraw:${t.id}">Withdraw</button>`
        : `<button type="button" class="bet-button primary" data-action="fpl-trade" data-value="accept:${t.id}">Accept</button><button type="button" class="bet-button" data-action="fpl-trade" data-value="reject:${t.id}">Reject</button>`;
    const gives = (ours ? t.give : t.get).map(nameOf).join(', ');
    const gets = (ours ? t.get : t.give).map(nameOf).join(', ');
    return listRow({
      lead: avatar(other, 32),
      title: `${ours ? 'To' : 'From'} ${esc(mgr(other)?.first ?? '')}`,
      meta: `You give ${gives} · you get ${gets}`,
      value: `<span class="fpl-row-buttons">${buttons}</span>`,
    });
  };
  const toYou = p.trades.filter((t) => t.to === id);
  const fromYou = p.trades.filter((t) => t.from === id);
  const section = (head: string, list: typeof p.trades, none: string) =>
    `<div class="list-head">${head}</div>${list.length ? `<div class="list">${list.map(row).join('')}</div>` : empty(none)}`;
  return card({
    title: 'Trades',
    body:
      section('Offered to you', toYou, 'No offers waiting for you') +
      section('Offered by you', fromYou, 'No offers of yours open') +
      '<div class="fpl-card"><p class="fpl-small">To offer a trade, open the player you want and choose <b>Offer a trade</b>.</p></div>',
  });
}

/** Your FPL Draft watchlist in order: dragged into another, moved up or down or taken out, each saved at once. Players go on it from the Free agents tab. */
export function watchlistCard() {
  if (!viaExtension())
    return card({ title: 'Watchlist', body: empty('Your watchlist shows here with the Draft League companion extension') });
  if (!fpl.watchlist) return notRead('Watchlist');
  const { list, shown: order } = watchShown();
  const toggle = chip('Show available', 'fpl-watch-available', '', fpl.watchAvailable);
  const handle = '<button type="button" class="fpl-handle" data-drag-handle aria-label="Drag to put in order">⠿</button>';
  const rows = order.map(
    (pid, i) =>
      `<div class="fpl-drag" data-drag-item>${listRow({
        rank: i + 1,
        lead: handle + photo(pid, 32),
        title: playerLink(pid),
        meta: `${player(pid).pos} · ${player(pid).owner ? `${esc(mgr(player(pid).owner!)?.first ?? '')}’s` : 'Free agent'} · ${xp(pid)}`,
        value: upDown('fpl-watch-move', i, order.length),
      })}</div>`,
  );
  const none = !list.length
    ? 'Nobody on your watchlist: add players with ☆ on the Free agents tab'
    : 'Nobody on your watchlist is available now: they’re all in squads or locked';
  return card({
    title: 'Watchlist',
    sub: fpl.busy
      ? 'Saving…'
      : rows.length
        ? `${order.length === list.length ? `${list.length}` : `${order.length} of ${list.length}`} · drag to put in order: it saves as you go`
        : '',
    action: list.length ? toggle : '',
    body: rows.length ? `<div class="list" data-drag-list="fpl-watch-drag">${rows.join('')}</div>` : empty(none),
  });
}

/** The free agents (the first 40), by position, sorted by expected points next gameweek or another figure: claim or sign one, or put him on your watchlist. */
export function freeAgentsCard() {
  const pos = manage.pos;
  const sort = SORTS[manage.sort] ?? SORTS.xp;
  const free = Object.keys(D.players)
    .map(Number)
    .filter((pid) => {
      const p = player(pid);
      return p.owner === null && p.status !== 'u' && (!pos || p.pos === pos);
    })
    .sort((a, b) => sort.of(b) - sort.of(a) || player(b).total - player(a).total);
  const claimed = new Set((fpl.pending?.claims ?? []).map((c) => c.in));
  const watched = fpl.watchlist;
  const waivers = onWaivers();
  const rows = free.slice(0, FREE_AGENTS_SHOWN).map((pid) => {
    const p = player(pid);
    const star =
      watched && viaExtension()
        ? `<button type="button" class="fpl-icon fpl-star" data-action="fpl-watch" data-value="${pid}" aria-pressed="${watched.includes(pid)}" aria-label="${watched.includes(pid) ? 'Off your watchlist' : 'On your watchlist'}"${fpl.busy ? ' disabled' : ''}>${watched.includes(pid) ? '★' : '☆'}</button>`
        : '';
    const move = claimed.has(pid)
      ? '<span class="muted">Claimed</span>'
      : p.locked
        ? `<span class="muted" data-tip="${LOCKED}">Locked</span>`
        : `<button type="button" class="bet-button primary" data-action="fpl-start" data-value="${waivers ? 'claim' : 'sign'}:${pid}">${waivers ? 'Claim' : 'Sign'}</button>`;
    return listRow({
      lead: photo(pid, 32),
      title: playerLink(pid),
      meta: `${p.pos} · ${p.total} pts · ${xp(pid)}${sort.show ? ` · ${sort.show(sort.of(pid))}` : ''}${p.news ? ` · <span class="fpl-news">${esc(p.news)}</span>` : ''}`,
      value: `<span class="fpl-row-buttons">${star}${move}</span>`,
    });
  });
  const filter = seg('manage-pos', [['', 'All'], ...POSITIONS.map((x) => [x, x] as [string, string])], pos);
  return card({
    title: 'Free agents',
    sub: waivers ? 'Claimed on waivers until they’re processed' : 'Yours as soon as you sign them',
    action: filter,
    body:
      `<div class="fpl-sorts"><span class="muted">Sort by</span>${sortPicker()}</div>` +
      (rows.length ? `<div class="list">${rows.join('')}</div>` : empty('No free agents there')),
  });
}

onAction('manage-sort', (value) => {
  if (value in SORTS) manage.sort = value;
  renderView();
});

onAction('manage-pos', (value) => {
  manage.pos = value as Position | '';
  renderView();
});
