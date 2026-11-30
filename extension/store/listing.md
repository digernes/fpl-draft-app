# Draft League companion: store listings

What to paste into each store, and what to upload. Build the packages with
`npm run extension -- --release` (they land in `extension/release/`, which git ignores).

## Chrome Web Store (Chrome, Edge, Brave, Arc, Opera)

1. Register as a developer at https://chrome.google.com/webstore/devconsole ($5, once). The
   account's name is shown as the publisher; the contact email isn't shown on an unlisted item.
2. **New item**, then upload `extension/release/draft-companion-chrome-<version>.zip`.
3. Fill in the tabs as below, then **Submit for review**. Review usually takes from a few days
   to a week; updates are reviewed again.
4. Once it's published, put its address in `COMPANION_STORES.chrome` in `src/app/fpl-extension.ts`,
   so the Account page offers it.

Edge installs it from the Chrome Web Store once you allow extensions from other stores (Edge asks).

### Store listing

- **Name:** Draft League companion (from the manifest)
- **Summary** (from the manifest, 132 characters at most): Manage your FPL Draft team from
  draft.jostein.net: moves are made on FPL Draft’s own page, where you’re signed in. Unofficial.
- **Description:**

  > The companion to draft.jostein.net, a site for one private FPL Draft league. With it, the site’s Manage page can:
  >
  > - pick your lineup, by hand or by expected points;
  > - claim and sign free agents, and put your waiver claims in order;
  > - offer trades, and accept, reject or withdraw them;
  > - keep your watchlist in order.
  >
  > Every move is made on FPL Draft itself (draft.premierleague.com), in your browser, while you’re signed in there, with the same requests FPL Draft’s own pages make. FPL Draft’s page adds your sign-in itself: the extension never reads, keeps or sends your password or any token. You confirm every move on the site first; a signing or accepting a trade, which can’t be undone, it asks about once more in a window of its own.
  >
  > It runs only on draft.jostein.net and draft.premierleague.com, collects nothing, and sends nothing anywhere else.
  >
  > Unofficial: not made by or affiliated with the Premier League or Fantasy Premier League. The code is public at github.com/digernes/fpl-draft-app.

- **Category:** Lifestyle › Entertainment
- **Language:** English (United Kingdom)
- **Store icon:** `extension/icons/icon-128.png`
- **Screenshots** (1280 × 800): `extension/store/screenshot-*.png`
- **Homepage URL:** https://draft.jostein.net
- **Support URL:** https://github.com/digernes/fpl-draft-app/issues

### Privacy practices

- **Single purpose:** Lets draft.jostein.net show your FPL Draft team’s claims, trades, watchlist and lineup, and make the moves you confirm there, on FPL Draft’s own page while you’re signed in.
- **Permission justifications:**
  - `scripting`: to run the request a move needs, and the reading of your team, in an FPL Draft tab, as FPL Draft’s own page would make it, so the page adds your sign-in itself and the extension never handles it.
  - Host permission `https://draft.premierleague.com/*`: the only site those requests are made on.
  - Content script on `https://draft.jostein.net/*`: to tell the site the extension is installed and pass its requests to the extension; it does nothing else there.
- **Remote code:** No, I am not using remote code. (Everything it runs is in the package.)
- **Data usage:** tick none of the kinds of data. Certify that it doesn’t sell or transfer data to third parties, doesn’t use or transfer it for purposes unrelated to its single purpose, and doesn’t use it for creditworthiness or lending.
- **Privacy policy URL:** https://draft.jostein.net/privacy.html

### Distribution

- **Visibility:** Unlisted (only those with the link can find it).
- **Regions:** All regions.

## Firefox Add-ons (Firefox, also on Android)

1. Sign in at https://addons.mozilla.org/developers/ (free).
2. **Submit a New Add-on**, choose **On this site** (listed: Firefox on Android installs only from
   addons.mozilla.org, and listed add-ons update by themselves), and upload
   `extension/release/draft-companion-firefox-<version>.zip`.
3. If asked for source code (the scripts are bundled, though not minified), point to the
   repository and say `npm ci && npm run extension -- --release` builds it.
4. For the listing, the same name, summary and description as the Chrome Web Store's, the
   screenshots, category **Sports & Games** (or **Other**), the privacy policy
   https://draft.jostein.net/privacy.html, and the support site
   https://github.com/digernes/fpl-draft-app/issues.
5. Once it's approved, set `COMPANION_STORES.firefox` in `src/app/fpl-extension.ts` to its page
   on addons.mozilla.org, so the Account page offers it to Firefox.

Each update needs a higher `version` in `extension/manifest.json` before it's built and uploaded again.
