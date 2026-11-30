// The companion's script on this site's pages: it marks the page so the site knows the companion is
// there (and which protocol it speaks), and passes the page's requests to the companion's background
// and its answers back. It only takes messages the page posts to itself, in the shapes in
// src/shared/fpl-extension.ts, and only answers to the page's own origin.

import { FROM_EXTENSION, PRESENT_ATTR, PROTOCOL, requestOf, TO_EXTENSION, type ExtensionAnswer } from '../../src/shared/fpl-extension.ts';

/** Marks `win`'s page and passes its requests on with `send`, the background's answers back. */
export function bridge(win: Window, send: (request: unknown) => Promise<unknown>) {
  win.document.documentElement.setAttribute(PRESENT_ATTR, String(PROTOCOL));
  win.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== win || e.origin !== win.location.origin) return;
    const m = e.data as { type?: unknown; id?: unknown; request?: unknown } | null;
    if (m?.type !== TO_EXTENSION || typeof m.id !== 'string' || !/^[\w-]{1,64}$/.test(m.id)) return;
    const id = m.id;
    const reply = (answer: ExtensionAnswer | unknown) => win.postMessage({ type: FROM_EXTENSION, id, answer }, win.location.origin);
    const request = requestOf(m.request);
    if (!request) return reply({ ok: false, error: 'bad-request' });
    send(request).then(
      (answer) => reply(answer ?? { ok: false, error: 'unreachable' }),
      () => reply({ ok: false, error: 'unreachable' }),
    );
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id) bridge(window, (request) => chrome.runtime.sendMessage(request));
