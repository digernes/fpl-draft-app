// The Account page: signing up and in with a name and a PIN, which works the same on every
// device, and once signed in, the team you follow (kept on the account, so every device follows
// it) and your betting; beside either, connecting your FPL Draft account (fpl-panel.ts). The
// account and its calls to the relay are betting.ts's.

import { ALLOWANCE } from '../../shared/bets.ts';
import { coins } from '../bet-slip.ts';
import { account, betting } from '../betting.ts';
import { avatar, card, empty, seg } from '../components.ts';
import { esc } from '../format.ts';
import { fplAccountCard } from '../fpl-panel.ts';
import { personSvg } from '../icons.ts';
import { first, mgr } from '../lookups.ts';
import type { PageView } from '../render.ts';
import { href } from '../router.ts';
import { D, LIVE_URL, state } from '../state.ts';
import { balance } from './bets.ts';
import { followButton } from './team.ts';

export function pageAccount(): PageView {
  const me = account();
  return {
    title: 'Account',
    header: {
      logo: `<span class="bets-logo">${personSvg}</span>`,
      title: me ? esc(me.name) : 'Account',
      sub: me ? 'Signed in on this device' : 'One account for your phone and your computer',
    },
    body: !LIVE_URL
      ? card({ title: 'Account', body: empty('Accounts need the live relay, which this visit is without.') })
      : !betting.token
        ? `<div class="cols"><div class="col">${formCard()}</div><div class="col">${fplAccountCard()}${whyCard()}</div></div>`
        : !me
          ? card({ title: 'Account', body: empty('Loading…') })
          : `<div class="cols"><div class="col">${teamCard()}</div><div class="col">${fplAccountCard()}${bettingCard()}${pinCard()}${signOutCard()}</div></div>`,
  };
}

// Signing up, or in on another device: one form, switched between the two.
function formCard() {
  if (betting.mode === 'reset') return resetCard();
  const up = betting.mode === 'signup';
  const field = (id: string, label: string, hint: string, attrs: string) =>
    `<label class="bet-field" for="${id}"><span class="bet-label">${label}</span><input id="${id}" ${attrs}><span class="bet-help">${hint}</span></label>`;
  const busy = betting.busy ? ' disabled' : '';
  return card({
    title: up ? 'Create an account' : 'Sign in',
    sub: up ? 'A name and a PIN, the same on every device' : 'With the name and PIN you signed up with',
    action: seg(
      'bet-mode',
      [
        ['signup', 'Sign up'],
        ['signin', 'Sign in'],
      ],
      betting.mode,
    ),
    body: `<form class="bet-form">
      ${field(
        'bet-name',
        'Name',
        up ? 'Everyone sees it on the betting leaderboard: 3 to 16 letters, digits, - or _' : '',
        `data-action="bet-name" value="${esc(betting.name)}" maxlength="16" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="${up ? 'Pick a name' : 'Your name'}"`,
      )}
      ${field(
        'bet-pin',
        'PIN',
        up
          ? 'Six digits, to sign in with on your phone and your computer. Forget it, and you change it on a device you’re still signed in on, or with a reset code from the league’s admin.'
          : '',
        `data-action="bet-pin" value="${esc(betting.pin)}" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]*" autocomplete="${up ? 'new-password' : 'current-password'}" placeholder="••••••"`,
      )}
      <button type="submit" class="bet-button primary" data-action="bet-enter"${busy}>${up ? 'Create account' : 'Sign in'}</button>
      ${betting.formNote ? `<p class="bet-note" role="alert">${esc(betting.formNote)}</p>` : ''}
      ${up ? '' : '<button type="button" class="bet-forgot" data-action="bet-mode" data-value="reset">Forgot your PIN?</button>'}
    </form>`,
  });
}

// A forgotten PIN: set again with a reset code from the league's admin, or changed on a device still signed in.
function resetCard() {
  const busy = betting.busy ? ' disabled' : '';
  return card({
    title: 'Forgot your PIN?',
    sub: 'Set a new one with a reset code',
    body: `<form class="bet-form">
      <ol class="fpl-guide">
        <li><b>Still signed in on another device,</b> like your phone? Change your PIN on its Account page instead: no code needed.</li>
        <li>Otherwise, <b>ask the league’s admin for a reset code.</b> It works once, for a day.</li>
        <li><b>Type your name, the code and a new PIN</b> here.</li>
      </ol>
      ${betField('bet-name', 'Name', '', `data-action="bet-name" value="${esc(betting.name)}" maxlength="16" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Your name"`)}
      ${betField('bet-code', 'Reset code', '', `data-action="bet-code" value="${esc(betting.code)}" maxlength="12" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="ABCD-2345"`)}
      ${betField('bet-pin', 'New PIN', 'Six digits', `data-action="bet-pin" value="${esc(betting.pin)}" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]*" autocomplete="new-password" placeholder="••••••"`)}
      <button type="submit" class="bet-button primary" data-action="bet-enter"${busy}>Set new PIN</button>
      ${betting.formNote ? `<p class="bet-note" role="alert">${esc(betting.formNote)}</p>` : ''}
      <button type="button" class="bet-forgot" data-action="bet-mode" data-value="signin">Back to signing in</button>
    </form>`,
  });
}

const betField = (id: string, label: string, hint: string, attrs: string) =>
  `<label class="bet-field" for="${id}"><span class="bet-label">${label}</span><input id="${id}" ${attrs}><span class="bet-help">${hint}</span></label>`;

// Signed in: a new PIN, without the old one, the account's other devices signed out.
function pinCard() {
  const busy = betting.busy ? ' disabled' : '';
  const note = betting.pinNote
    ? `<p class="${betting.pinNote.ok ? 'fpl-ok' : 'bet-note'}" role="status">${esc(betting.pinNote.text)}</p>`
    : '';
  return card({
    title: 'Your PIN',
    sub: 'Change it here, even if you’ve forgotten it',
    body: `<form class="bet-form">
      ${betField('bet-new-pin', 'New PIN', 'Six digits. Any other devices are signed out, to sign in again with it.', `data-action="bet-new-pin" value="${esc(betting.newPin)}" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]*" autocomplete="new-password" placeholder="••••••"`)}
      <button type="submit" class="bet-button" data-action="bet-change-pin"${busy}>Change PIN</button>
      ${note}
    </form>`,
  });
}

function whyCard() {
  return card({
    title: 'What it’s for',
    body: `<ul class="bet-how">
      <li>The team you follow, on every device you sign in on.</li>
      <li>Betting fake money on the head-to-heads: ${coins(ALLOWANCE)} to stake every gameweek, on the <a href="${href.bets()}">Bets</a> page.</li>
      <li>Only your name is shown to anyone, on the betting leaderboard. Your PIN is never stored, only a scrambled copy of it.</li>
    </ul>`,
  });
}

// The league's teams, the one you follow first, each with its Follow button.
function teamCard() {
  const order = [...D.managers.map((m) => m.id)].sort((a, b) => Number(b === state.myTeam) - Number(a === state.myTeam));
  const rows = order.map(
    (id) => `<div class="team-row${id === state.myTeam ? ' mine' : ''}">
      <a class="team-link" href="${href.team(id)}">${avatar(id, 32)}<span class="team-text"><span class="team-title">${esc(mgr(id)!.team)}</span><span class="team-meta">${first(id)}</span></span></a>
      ${followButton(id)}
    </div>`,
  );
  return card({
    title: 'Your team',
    sub:
      state.myTeam && mgr(state.myTeam) ? 'Followed on every device you sign in on' : 'Follow yours, and every device you sign in on will',
    body: `<div class="teams-list">${rows.join('')}</div>`,
  });
}

function bettingCard() {
  return card({
    title: 'Betting',
    action: `<a class="bet-link" href="${href.bets()}">Bets</a>`,
    body: balance(betting.me!),
  });
}

function signOutCard() {
  return card({
    title: 'This device',
    body: `<div class="bet-slip"><button type="button" class="bet-button" data-action="bet-signout">Sign out</button></div>`,
  });
}
