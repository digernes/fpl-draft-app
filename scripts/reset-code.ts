// A one-time reset code for a betting account's forgotten PIN, for the league's admin: pass it on
// to that person, who sets a new PIN with it on the Account page (Forgot your PIN?). It works once,
// for a day. Needs the relay's BETS_ADMIN_KEY in the environment (the secret set with
// `npx wrangler secret put BETS_ADMIN_KEY`), which this never prints.
//
//   BETS_ADMIN_KEY=… node scripts/reset-code.ts <name>
//   … --relay http://localhost:8787 against `wrangler dev`

import { RELAY_URL } from '../src/build/config.ts';
import { parseArgs } from '../src/build/util.ts';

const args = parseArgs(process.argv.slice(2));
const name = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--relay');
const relay = typeof args.relay === 'string' ? args.relay : RELAY_URL;
const key = process.env.BETS_ADMIN_KEY;
if (!name || !key) {
  console.error('Usage: BETS_ADMIN_KEY=… node scripts/reset-code.ts <name> [--relay <url>]');
  process.exit(1);
}
const res = await fetch(`${relay}/bets/reset-code`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}` },
  body: JSON.stringify({ name }),
});
const body = (await res.json().catch(() => ({}))) as { name?: string; code?: string; until?: number; error?: string };
if (!res.ok || !body.code) {
  console.error(`No code: ${body.error ?? `the relay answered ${res.status}`}`);
  process.exit(1);
}
const until = new Date(body.until!).toLocaleString('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
console.log(`Reset code for ${body.name}: ${body.code} (works once, until ${until})`);
