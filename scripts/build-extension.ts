// Builds the Draft League companion, the browser extension in extension/.
//
//   node scripts/build-extension.ts            extension/dist/, for the live site, to load unpacked
//   node scripts/build-extension.ts --dev      the same, also for the dev server (localhost, 127.0.0.1)
//   node scripts/build-extension.ts --release  a zip for each store in extension/release/: the Chrome
//                                              Web Store's (Chrome, Edge, Brave, Arc, Opera) and Firefox
//                                              Add-ons', each with only the manifest keys its browsers know
//
// Unpacked: Chrome or Edge at chrome://extensions with developer mode on (Load unpacked, then
// extension/dist); Firefox at about:debugging, This Firefox (Load Temporary Add-on, then its manifest.json).

import * as esbuild from 'esbuild';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { deflateRawSync, crc32 } from 'node:zlib';

const dev = process.argv.includes('--dev');
const release = process.argv.includes('--release');

type Manifest = Record<string, unknown> & {
  version: string;
  name: string;
  background: { service_worker?: string; scripts?: string[] };
  content_scripts: { matches: string[] }[];
  browser_specific_settings?: unknown;
};

/** Bundles the scripts and copies the page, the icons and the manifest (as `shape` makes it) into `out`. */
async function build(out: string, shape: (m: Manifest) => Manifest) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await esbuild.build({
    entryPoints: { background: 'extension/src/background.ts', site: 'extension/src/site.ts', confirm: 'extension/src/confirm.ts' },
    outdir: out,
    bundle: true,
    format: 'iife',
    // Left readable: a store's reviewers read it, and the functions run on FPL Draft's page go there as their source.
    minify: false,
    target: ['es2022', 'chrome111', 'firefox128', 'safari16'],
    logLevel: 'warning',
  });
  const manifest = shape(JSON.parse(await readFile('extension/manifest.json', 'utf8')) as Manifest);
  await writeFile(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
  await cp('extension/icons', `${out}/icons`, { recursive: true });
  await cp('extension/confirm.html', `${out}/confirm.html`);
  return manifest;
}

/** A zip of every file in `dir` (deflated, as the stores take them), at its top level. */
async function zip(dir: string, to: string) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = `${f.parentPath}/${f.name}`.slice(dir.length + 1);
    const data = await readFile(`${dir}/${path}`);
    const packed = deflateRawSync(data);
    const name = Buffer.from(path);
    const crc = crc32(data);
    const header = (sig: number, size: number) => {
      const b = Buffer.alloc(size);
      b.writeUInt32LE(sig, 0);
      return b;
    };
    const local = header(0x04034b50, 30);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = header(0x02014b50, 46);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  await writeFile(to, Buffer.concat([...parts, ...central, end]));
}

if (release) {
  await mkdir('extension/release', { recursive: true });
  // The Chrome Web Store's: a service worker, and nothing of Firefox's.
  const chrome = await build('extension/release/chrome', ({ browser_specific_settings: _, ...m }) => ({
    ...m,
    background: { service_worker: m.background.service_worker },
  }));
  // Firefox's: its background as scripts, with its add-on id.
  const firefox = await build('extension/release/firefox', (m) => ({ ...m, background: { scripts: m.background.scripts } }));
  await zip('extension/release/chrome', `extension/release/draft-companion-chrome-${chrome.version}.zip`);
  await zip('extension/release/firefox', `extension/release/draft-companion-firefox-${firefox.version}.zip`);
  console.log(`Built extension/release/draft-companion-{chrome,firefox}-${chrome.version}.zip`);
} else {
  await build('extension/dist', (m) => {
    if (!dev) return m;
    m.content_scripts[0].matches.push('http://localhost/*', 'http://127.0.0.1/*');
    return { ...m, name: `${m.name} (dev)` };
  });
  console.log(`Built extension/dist/${dev ? ', for the dev server too' : ''}`);
}
