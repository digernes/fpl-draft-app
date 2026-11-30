// The companion's background: takes requests from its script on this site's tabs (site.ts) and
// answers them from FPL Draft's own page, running fpl-page.ts's and src/shared/fpl-draft-page.ts's
// functions there. It only listens to its own script, and only on the sites its manifest puts that
// script on; it checks every request's shape, and every answer FPL Draft's page gives, before passing
// it on. You confirm every move on the site; a free-agent signing, which can't be undone, it asks
// about once more in its own window (confirming.ts), which no web page can draw or click.

import { parsePlan, parseSent, parseTeamReading, planMove, readTeam, sendMove } from '../../src/shared/fpl-draft-page.ts';
import { answerOf, requestOf, type ExtensionAnswer, type ExtensionRequest, type MoveAnswer } from '../../src/shared/fpl-extension.ts';
import { confirmer, type Asking } from './confirming.ts';
import { whoAmI } from './fpl-page.ts';

const FPL = 'https://draft.premierleague.com';
const OPEN_MS = 20_000; // how long a tab opened for a request gets to load

/** The parts of the browser's extension API the background uses, so tests can stand in for them. */
export interface Browser {
  tabs: Pick<typeof chrome.tabs, 'query' | 'create' | 'remove' | 'get'> & {
    onUpdated: Pick<typeof chrome.tabs.onUpdated, 'addListener' | 'removeListener'>;
  };
  scripting: Pick<typeof chrome.scripting, 'executeScript'>;
  permissions: Pick<typeof chrome.permissions, 'contains'>;
}

/** Asks you about a move, in the companion's own window: yes or no. */
export type Confirm = (asking: Asking) => Promise<boolean>;

const failed = (error: Extract<ExtensionAnswer, { ok: false }>['error']) => ({ ok: false as const, error });

/** Whether `url` is one a match pattern of the manifest's takes: the same scheme and host, and any port when the pattern names none. */
export function matches(pattern: string, url: string) {
  const m = pattern.match(/^(https?):\/\/([^/:]+)(?::(\d+))?\//);
  if (!m) return false;
  try {
    const u = new URL(url);
    return u.protocol === `${m[1]}:` && u.hostname === m[2] && (!m[3] || u.port === m[3]);
  } catch {
    return false;
  }
}

/** Whether a message came from the companion's own script, on one of the sites its manifest puts it on, in the tab's top frame. */
export function fromSite(sender: chrome.runtime.MessageSender, ownId: string, sites: string[]) {
  const url = sender.origin ? `${sender.origin}/` : sender.url;
  return sender.id === ownId && sender.frameId === 0 && Boolean(url) && sites.some((p) => matches(p, url!));
}

// A tab opened for a request: once it's loaded, or not in time.
function loaded(api: Browser, tabId: number) {
  return new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      api.tabs.onUpdated.removeListener(on);
      resolve(ok);
    };
    const on = (id: number, change: { status?: string }) => id === tabId && change.status === 'complete' && done(true);
    const timer = setTimeout(() => done(false), OPEN_MS);
    api.tabs.onUpdated.addListener(on);
  });
}

/** Runs one of the functions meant for FPL Draft's page there, in the page's own world, and gives back what it returned. */
async function run<A extends unknown[]>(api: Browser, tabId: number, func: (...args: A) => unknown, args: A) {
  const [r] = await api.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
  return r?.result as unknown;
}

/**
 * The answer to a request, from an FPL Draft tab already open, or from one opened in the background
 * for it (when the request lets it) and closed once it's answered.
 */
export async function answer(request: ExtensionRequest, api: Browser, confirm: Confirm): Promise<ExtensionAnswer> {
  if (!(await api.permissions.contains({ origins: [`${FPL}/*`] }))) return failed('no-permission');
  const open = await api.tabs.query({ url: `${FPL}/*` });
  let tab = open.find((t) => t.status === 'complete') ?? open[0];
  let opened: number | undefined;
  if (!tab) {
    if (!request.open) return failed('no-tab');
    tab = await api.tabs.create({ url: `${FPL}/`, active: false });
    opened = tab.id;
  }
  try {
    if (tab.id === undefined) return failed('unreachable');
    if (opened !== undefined && !(await loaded(api, opened))) return failed('unreachable');
    // Signed out, FPL Draft may have sent the tab on to the Premier League's sign-in.
    const now = await api.tabs.get(tab.id);
    const signedOut = { ok: true, signedIn: false } as const;
    const there = Boolean(now.url && matches(`${FPL}/`, now.url));
    // On a page just opened, its app may not have set up the sign-in yet: whoAmI waits for it.
    const who = there ? answerOf(await run(api, tab.id, whoAmI, [request.league, opened !== undefined])) : signedOut;
    if (!who || !('signedIn' in who || 'error' in who)) return failed('unreachable');
    if (request.kind === 'account') return who;
    if (!who.ok) return who;
    if (!who.signedIn) return refused('You’re not signed in to FPL Draft in this browser. Sign in there, then try again.');
    if (request.kind === 'team') {
      const read = parseTeamReading(await run(api, tab.id, readTeam, [request.league]));
      if (!read) return failed('unreachable');
      if (!read.ok) return refused(read.problem);
      return { ok: true, team: { lineup: read.lineup, claims: read.claims, watchlist: read.watchlist, trades: read.trades } };
    }
    return await move(request, tab.id, api, confirm);
  } catch {
    return failed('unreachable');
  } finally {
    if (opened !== undefined) await api.tabs.remove(opened).catch(() => {});
  }
}

const refused = (message: string) => ({ ok: true as const, outcome: 'refused' as const, message });

// A move: checked and planned on FPL Draft's page, asked about in the companion's window, then sent there.
async function move(
  request: Extract<ExtensionRequest, { kind: 'move' }>,
  tabId: number,
  api: Browser,
  confirm: Confirm,
): Promise<MoveAnswer> {
  const plan = parsePlan(await run(api, tabId, planMove, [request.league, request.move]));
  if (!plan) return failed('unreachable');
  if (!plan.ok) return refused(plan.problem);
  // A signing, or accepting a trade, can't be undone.
  const undoable = request.move.kind !== 'free-agent' && !(request.move.kind === 'respond' && request.move.answer === 'accept');
  if (!undoable && !(await confirm({ words: plan.words, team: plan.entry.name }))) return { ok: true, outcome: 'cancelled' };
  const sent = parseSent(await run(api, tabId, sendMove, [plan.path, plan.body, plan.method]));
  if (!sent) return failed('unreachable');
  if (!sent.ok) return refused(`FPL Draft didn’t make it${sent.said ? `: ${sent.said}` : ` (${sent.status})`}`);
  return { ok: true, outcome: 'made', words: plan.words, entry: plan.entry.id, after: plan.after };
}

/** A message from the companion's script on this site: answered only when it's from there and a request the companion knows. */
export function onMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  api: Browser,
  confirm: Confirm,
  ownId: string,
  sites: string[],
) {
  if (!fromSite(sender, ownId, sites)) return null;
  const request = requestOf(message);
  return request ? answer(request, api, confirm) : Promise.resolve(failed('bad-request'));
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  const sites = (chrome.runtime.getManifest().content_scripts ?? []).flatMap((c) => c.matches ?? []);
  const asking = confirmer(chrome);
  chrome.runtime.onConnect.addListener(asking.connect);
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const answering = onMessage(message, sender, chrome, asking.ask, chrome.runtime.id, sites);
    if (!answering) return false;
    void answering.then(reply);
    return true; // answered later
  });
}
