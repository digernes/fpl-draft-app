import { drawIntoNothing } from './fixtures/browser.ts';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { runAction } from '../src/app/actions.ts';
import { fpl } from '../src/app/fpl-account.ts';
import { COMPANION_STORES, companionStore } from '../src/app/fpl-extension.ts';
import { keepLink, linkedEntry, linking } from '../src/app/fpl-link.ts';
import { fplAccountCard, fplPlayerCard } from '../src/app/fpl-panel.ts';
import { setData } from '../src/app/state.ts';
import { text } from './fixtures/html.ts';
import { season } from './fixtures/league.ts';

drawIntoNothing();

// A localStorage that keeps what's set, for the team linked on this device.
const kept = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
});

const as = (ua: string) => Object.defineProperty(globalThis.navigator, 'userAgent', { value: ua, configurable: true });
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
const saved = navigator.userAgent;
const published = { ...COMPANION_STORES };

beforeEach(() => {
  kept.clear();
  setData(season());
  linking.note = null;
  fpl.status = { available: false, mock: false };
});
afterEach(() => {
  as(saved);
  Object.assign(COMPANION_STORES, published);
});

describe('the team linked on this device', () => {
  it('keeps a team of this league, and forgets it when unlinked', () => {
    keepLink(1);
    assert.equal(linkedEntry(), 1);
    runAction({ dataset: { action: 'fpl-unlink', value: '' } } as unknown as HTMLElement);
    assert.equal(linkedEntry(), null);
    assert.deepEqual(linking.note, { text: 'Unlinked on this device.', ok: true });
    keepLink(99); // not in the league
    assert.equal(linkedEntry(), null);
  });

  it('makes no moves without the companion, even with a team linked before', () => {
    keepLink(1);
    assert.match(fplPlayerCard(16), /href="#\/account">Get the Draft League companion</);
  });
});

describe('getting the Draft League companion, on the Account page', () => {
  it('is published on the Chrome Web Store', () => {
    assert.match(published.chrome, /^https:\/\/chromewebstore\.google\.com\/detail\/draft-league-companion\//);
  });

  it('asks Edge to allow extensions from other stores first', () => {
    as(`${CHROME} Edg/131.0.0.0`);
    assert.match(text(fplAccountCard()), /Edge asks first to allow extensions from other stores: say yes\./);
  });

  it('says it’s on its way until it’s published', () => {
    Object.assign(COMPANION_STORES, { chrome: '', firefox: '' });
    as(CHROME);
    assert.equal(companionStore(), null);
    assert.match(text(fplAccountCard()), /Manage your FPL Draft team.*on its way to the Chrome Web Store/s);
  });

  it('offers the store each browser installs from', () => {
    Object.assign(COMPANION_STORES, {
      chrome: 'https://chromewebstore.google.com/detail/x',
      firefox: 'https://addons.mozilla.org/firefox/addon/x/',
    });
    as(CHROME);
    assert.deepEqual(companionStore(), { url: 'https://chromewebstore.google.com/detail/x', name: 'the Chrome Web Store' });
    const html = fplAccountCard();
    assert.match(html, /href="https:\/\/chromewebstore\.google\.com\/detail\/x"[^>]*>Open the Chrome Web Store</);
    assert.match(
      text(html),
      /Set it up in three steps, once .*Add the extension\. Open it on the Chrome Web Store, click Add to Chrome, then Add extension \..*Sign in to FPL Draft in this browser.*Reload this page, and press Link my team \./s,
    );
    assert.match(html, /href="privacy\.html"/);
    as(FIREFOX);
    assert.equal(companionStore()?.url, 'https://addons.mozilla.org/firefox/addon/x/');
    as(ANDROID_FIREFOX);
    assert.equal(companionStore()?.name, 'Firefox Add-ons');
  });

  it('says where it runs, on a browser that takes no extensions', () => {
    Object.assign(COMPANION_STORES, { chrome: 'https://chromewebstore.google.com/detail/x' });
    for (const ua of [SAFARI, IPHONE, ANDROID_CHROME]) {
      as(ua);
      assert.equal(companionStore(), null, ua);
      assert.match(text(fplAccountCard()), /this browser takes no extensions, so make your moves from one of those/, ua);
      assert.doesNotMatch(fplAccountCard(), /Get it from/, ua);
    }
  });
});
