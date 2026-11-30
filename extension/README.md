# Draft League companion

A browser extension that links draft.jostein.net to your FPL Draft team and makes the moves you
confirm there, on FPL Draft's own page where you're signed in. The site stays the product: this is
only the way through to FPL Draft.

## How it works

- `src/site.ts` runs on draft.jostein.net (and, built with `--dev`, on localhost and 127.0.0.1). It
  marks the page with `data-draft-companion="<protocol>"` before the page loads, so the site knows
  it's there, and passes the page's window messages to the background and its answers back. It takes
  only messages the page posts to itself, from its own origin, in the shapes in
  `src/shared/fpl-extension.ts`.
- `src/background.ts` answers only its own script, in a tab's top frame, on the sites the manifest
  names. It finds an FPL Draft tab, or opens one in the background when the request lets it (and
  closes it after), and runs `src/fpl-page.ts`'s function there in the page's own world.
- FPL Draft's page adds your sign-in to its own `/api/` calls. So the companion never reads, keeps or
  sends anything that signs you in; nothing of it reaches the site or the relay; and FPL Draft sees
  the same requests its own screens make. Only your team's id comes back.

Requests: `account` (which of the signed-in account's teams is in the league), `team` (its lineup,
as FPL Draft's My team screen reads it, and its waiver claims, watchlist and open trades, from FPL
Draft's transactions) and `move` (a free agent, a waiver
claim after those already made, the claims put in another order or some taken out, a trade offer,
accepting or rejecting an offer to you or withdrawing yours, the watchlist, or the lineup). For a
move it runs `planMove` (`src/shared/fpl-draft-page.ts`, which the bookmark runs too) on FPL Draft's
page: it checks the move against your squad, claims, trades and the league as FPL Draft has them
and plans the request FPL Draft's own screens send, which `sendMove` sends, only to the paths and
methods a move may be (`isMoveRequest`). You've confirmed the move on the site; a free-agent signing
or accepting a trade, which can't be undone, the background asks about once more in its own window
(`confirm.html`, `src/confirming.ts`), in FPL Draft's names, and only a yes there sends it. Closing
the window, or leaving it for five minutes, is a no.

## Permissions

- `scripting` and `https://draft.premierleague.com/*`: to run its function in FPL Draft's tab.
- Its script on draft.jostein.net only.

No `tabs`, `cookies`, `storage`, `webRequest` or all-sites access.

## Trying it

```bash
npm run extension -- --dev
```

- **Chrome or Edge:** open `chrome://extensions` (or `edge://extensions`), turn on Developer mode,
  choose _Load unpacked_ and pick `extension/dist`. After a rebuild, press its reload button.
- **Firefox 128+:** open `about:debugging#/runtime/this-firefox`, _Load Temporary Add-on…_, and pick
  `extension/dist/manifest.json`. Firefox may hold back the access to FPL Draft until you allow it:
  Extensions menu (the puzzle piece) › the companion › _Always allow on draft.premierleague.com_.

Then sign in on draft.premierleague.com in that browser, open the site's Account page and press
_Link my team_.

## Publishing

`npm run extension -- --release` builds a zip for each store in `extension/release/` (git ignores
it): the Chrome Web Store's (Chrome, Edge, Brave, Arc, Opera), with a service worker and none of
Firefox's keys, and Firefox Add-ons', with its background as scripts and its add-on id. What to paste
into each store, and the screenshots to upload, are in [store/listing.md](store/listing.md); the
privacy policy the stores ask for is the site's `privacy.html`.

- **Chrome Web Store:** unlisted, $5 once for the developer account, a few days' review for each
  version.
- **Firefox Add-ons:** self-distributed (signed but not listed), free, signed in minutes; the signed
  file goes beside the site.
- **Safari** isn't worth it for a league: it needs an app built with Xcode, the Apple Developer
  Program ($99 a year) and App Store review. Phones' Chrome and Safari take no extensions, so phones
  keep the bookmark (Firefox on Android takes the Firefox one).

Once published, `COMPANION_STORES` in `src/app/fpl-extension.ts` takes each store's address, and the
Account page offers the right one to each browser on a computer. A new version needs a higher
`version` in `manifest.json`.

The name and description say it's not the Premier League's, and the extension uses nothing of FPL's
branding.
