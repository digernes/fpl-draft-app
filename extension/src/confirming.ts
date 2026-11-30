// Asking you about a move in the companion's own window (confirm.html), which no web page can draw
// or click for you: the move in FPL Draft's names, for your team, and Make it or Cancel. Closing the
// window, or leaving it for five minutes, is a no.

/** A move to ask about: in FPL Draft's names, and the team it's for. */
export interface Asking {
  words: string;
  team: string;
}

/** What the window says to the background: yes or no. And what it's told: the move, or that it's gone. */
export type FromWindow = { yes: boolean };
export type ToWindow = Asking | { gone: true };

export const CONFIRM_MS = 5 * 60_000;
const KEEP_AWAKE_MS = 20_000;

/** The parts of the browser's extension API asking uses, so tests can stand in for them. */
export interface WindowApi {
  windows: Pick<typeof chrome.windows, 'create' | 'remove'>;
  runtime: Pick<typeof chrome.runtime, 'getURL' | 'getPlatformInfo' | 'id'>;
}

/** A port from the window, as the background gets it. */
export type WindowPort = Pick<chrome.runtime.Port, 'name' | 'sender' | 'postMessage' | 'disconnect'> & {
  onMessage: Pick<chrome.runtime.Port['onMessage'], 'addListener'>;
  onDisconnect: Pick<chrome.runtime.Port['onDisconnect'], 'addListener'>;
};

/** `ask` opens a window for a move and waits for your answer there; `connect` takes the window's port when it opens. */
export function confirmer(api: WindowApi, waitMs = CONFIRM_MS) {
  const waiting = new Map<string, Asking & { decide: (yes: boolean) => void }>();
  const page = api.runtime.getURL('confirm.html');

  function ask(asking: Asking) {
    const id = crypto.randomUUID();
    return new Promise<boolean>((resolve) => {
      let windowId: number | undefined;
      // A browser stops an extension's background after half a minute without calls: one every 20 seconds keeps it while you decide.
      const awake = setInterval(() => void api.runtime.getPlatformInfo(), KEEP_AWAKE_MS);
      const timer = setTimeout(() => decide(false), waitMs);
      const decide = (yes: boolean) => {
        if (!waiting.delete(id)) return;
        clearInterval(awake);
        clearTimeout(timer);
        if (windowId !== undefined) api.windows.remove(windowId).catch(() => {});
        resolve(yes);
      };
      waiting.set(id, { ...asking, decide });
      api.windows.create({ url: `${page}#${id}`, type: 'popup', width: 440, height: 380, focused: true }).then(
        (w) => {
          windowId = w?.id;
          if (!waiting.has(id) && windowId !== undefined) api.windows.remove(windowId).catch(() => {});
        },
        () => decide(false),
      );
    });
  }

  function connect(port: WindowPort) {
    const from = port.sender?.url ?? '';
    if (port.name !== 'confirm' || port.sender?.id !== api.runtime.id || !from.startsWith(`${page}#`)) return port.disconnect();
    const w = waiting.get(from.slice(page.length + 1));
    if (!w) return port.postMessage({ gone: true } satisfies ToWindow);
    port.postMessage({ words: w.words, team: w.team } satisfies ToWindow);
    port.onMessage.addListener((m: unknown) => w.decide((m as FromWindow | null)?.yes === true));
    port.onDisconnect.addListener(() => w.decide(false));
  }

  return { ask, connect };
}
