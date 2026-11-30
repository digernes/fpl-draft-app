// The companion's window that asks about a move (confirming.ts): it gets the move from the
// background, shows it, and says yes or no back. Only this window can make the move go ahead.

import type { FromWindow, ToWindow } from './confirming.ts';

const $ = (id: string) => document.getElementById(id)!;
const yes = $('yes') as HTMLButtonElement;
const no = $('no') as HTMLButtonElement;
const port = chrome.runtime.connect({ name: 'confirm' });
const say = (m: FromWindow) => port.postMessage(m);

port.onMessage.addListener((m: ToWindow) => {
  if ('gone' in m) {
    $('words').textContent = 'This move isn’t waiting any more. Pick it again on the site.';
    no.textContent = 'Close';
    return;
  }
  $('words').textContent = m.words;
  $('team').textContent = `For ${m.team}, on FPL Draft.`;
  yes.hidden = false;
});

yes.addEventListener('click', () => {
  yes.disabled = no.disabled = true;
  yes.textContent = 'Making it…';
  say({ yes: true });
});

no.addEventListener('click', () => {
  say({ yes: false });
  window.close();
});
