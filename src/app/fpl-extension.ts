// The page's side of the Draft League companion, the browser extension in extension/: whether it's
// installed (its script marks the page before this loads), asking it things with window messages
// (src/shared/fpl-extension.ts), and linking your team through it, which keeps the team on this
// device (fpl-link.ts).

import type { FplResult } from '../shared/fpl-actions.ts';
import {
  answerOf,
  FROM_EXTENSION,
  PRESENT_ATTR,
  PROTOCOL,
  TO_EXTENSION,
  type ExtensionAnswer,
  type ExtensionRequest,
} from '../shared/fpl-extension.ts';
import { onAction } from './actions.ts';
import { keepLink, linking } from './fpl-link.ts';
import { mgr } from './lookups.ts';
import { renderView } from './render.ts';
import { D } from './state.ts';

const WAIT_MS = 30_000; // opening FPL Draft in a background tab and asking it can take a while
/** A move waits for you in the companion's window, which gives up after five minutes. */
export const MOVE_WAIT_MS = 6 * 60_000;

/** The protocol the installed companion speaks, or 0 when it isn't installed (or isn't on this site). */
// (Pages drawn without a document, as in tests, have no companion either.)
export const extensionProtocol = () => Number(globalThis.document?.documentElement?.getAttribute(PRESENT_ATTR)) || 0;

export const hasExtension = () => extensionProtocol() > 0;

/** Whether the installed companion speaks another protocol than this page: one of them needs updating. */
export const extensionOutdated = () => hasExtension() && extensionProtocol() !== PROTOCOL;

export const extension = { busy: false };

/**
 * Where to get the companion, once it's published (extension/store/listing.md): its Chrome Web
 * Store page, for Chrome, Edge, Brave, Arc and Opera, and its Firefox Add-ons page, for Firefox.
 * Empty until then, and the Account page says it's on its way.
 */
export const COMPANION_STORES = {
  chrome: 'https://chromewebstore.google.com/detail/draft-league-companion/bnhdeggjcjmefdfkenbdpdamdpfejgep',
  firefox: '',
};

/** Which build of the companion this browser takes: Firefox's, or the Chrome Web Store's (Chrome, Edge, Brave, Arc, Opera) on a computer; none for phones' Chrome and Safari, which take no extensions. */
export function companionBrowser(): 'chrome' | 'firefox' | null {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Android|iPhone|iPad|Mobile/.test(ua)) return null;
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return null;
  return 'chrome';
}

/** Where this browser gets the companion, once it's published there. */
export function companionStore(): { url: string; name: string } | null {
  const browser = companionBrowser();
  if (browser === 'firefox') return COMPANION_STORES.firefox ? { url: COMPANION_STORES.firefox, name: 'Firefox Add-ons' } : null;
  if (browser === 'chrome') return COMPANION_STORES.chrome ? { url: COMPANION_STORES.chrome, name: 'the Chrome Web Store' } : null;
  return null;
}

let asked = 0;

/** Asks the companion, and waits for its answer, or `unreachable` when none comes in time. */
export function askExtension(request: ExtensionRequest, waitMs = WAIT_MS): Promise<ExtensionAnswer> {
  return new Promise((resolve) => {
    const id = `q${Date.now()}-${++asked}`;
    const done = (a: ExtensionAnswer) => {
      clearTimeout(timer);
      window.removeEventListener('message', on);
      resolve(a);
    };
    const on = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const m = e.data as { type?: unknown; id?: unknown; answer?: unknown } | null;
      if (m?.type === FROM_EXTENSION && m.id === id) done(answerOf(m.answer) ?? { ok: false, error: 'unreachable' });
    };
    const timer = setTimeout(() => done({ ok: false, error: 'unreachable' }), waitMs);
    window.addEventListener('message', on);
    window.postMessage({ type: TO_EXTENSION, id, request }, location.origin);
  });
}

const PROBLEMS: Record<Extract<ExtensionAnswer, { ok: false }>['error'], string> = {
  'no-tab': 'Open FPL Draft in this browser, then try again.',
  'no-permission':
    'Your browser hasn’t let the companion use FPL Draft yet: allow it on draft.premierleague.com from the browser’s extensions menu (the puzzle piece), then try again.',
  unreachable: 'FPL Draft didn’t answer in time. Try again in a moment.',
  'bad-request': 'The companion didn’t understand this page: update it, then try again.',
};

/** What a move through the companion came to, as the panel says it. */
export function moveResult(a: ExtensionAnswer): FplResult {
  if (!a.ok) return { ok: false, message: PROBLEMS[a.error] };
  if (!('outcome' in a)) return { ok: false, message: PROBLEMS.unreachable };
  if (a.outcome === 'made') return { ok: true, message: a.words };
  if (a.outcome === 'cancelled') return { ok: false, message: 'You cancelled it in the companion’s window, so nothing changed.' };
  return { ok: false, message: a.message };
}

/** What linking through the companion came to, for the Account page to say, and the team kept on this device when it's one of this league's. */
export function linkFrom(a: ExtensionAnswer) {
  if (!a.ok) return (linking.note = { text: PROBLEMS[a.error], ok: false });
  if (!('signedIn' in a)) return (linking.note = { text: PROBLEMS.unreachable, ok: false });
  if (!a.signedIn)
    return (linking.note = { text: 'You’re not signed in to FPL Draft in this browser. Sign in there, then try again.', ok: false });
  const id = a.account?.entry;
  if (!id || !mgr(id)) return (linking.note = { text: 'Your FPL Draft account has no team in this league.', ok: false });
  keepLink(id);
  return (linking.note = { text: `Linked to ${mgr(id)!.team}.`, ok: true });
}

onAction('fpl-ext-link', async () => {
  if (extension.busy) return;
  extension.busy = true;
  linking.note = null;
  renderView();
  linkFrom(await askExtension({ kind: 'account', league: D.meta.leagueId, open: true }));
  extension.busy = false;
  renderView();
});
