import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from '../web/node_modules/vite/dist/node/index.js';
import { samples, scene } from './samples.mjs';

const site = dirname(fileURLToPath(import.meta.url));
const root = resolve(site, '..');
const out = resolve(site, 'dist');
const clips = resolve(root, 'assets/clips');
const bundled = resolve(out, 'demo-clips');
const catalog = JSON.parse(await readFile(resolve(clips, 'index.json'), 'utf8'));
const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/gu, '');
const unified = process.argv.includes('--app');
const lines = unified ? [...scene.opening, ...scene.choices.map(({ line }) => line), scene.closing] : samples;
const lookup = Object.fromEntries([...new Set(lines.flatMap(line => line.glosses.map(plain)))].map(label => {
  const ref = catalog.lookup[label];
  if (!ref) throw new Error(`El catàleg no conté la glossa ${label}.`);
  return [label, ref];
}));
// The live demo (web/src/conversation/local-gloss.ts) can sign every clip whose licence lets the page carry it.
if (unified) {
  for (const [label, ref] of Object.entries(catalog.lookup)) {
    const clip = JSON.parse(await readFile(resolve(clips, ref + '.json'), 'utf8'));
    if (clip.licence?.startsWith('CC BY ') && clip.attribution) lookup[label] = ref;
  }
}
// Fingerspelling on the public page: Wikisign's alphabet (CC BY-SA 2.0 ES), not the dictionary's letters (no licence stated).
const letters = {};
if (unified) {
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXY') letters[letter] = 'wikisign/' + letter;
  Object.assign(letters, { Z: 'wikisign/LLETRAZ', Ñ: 'wikisign/LLETRANYCAST', 'L·L': 'wikisign/LL' });
}
const refs = new Set([...Object.values(lookup), ...Object.values(letters)]);

await build({
  configFile: false,
  root: unified ? resolve(root, 'web') : site,
  base: './',
  define: { 'import.meta.env.VITE_PONT_STATIC': JSON.stringify(unified) },
  publicDir: unified ? 'public' : false,
  build: {
    outDir: out, emptyOutDir: true,
    rollupOptions: { input: unified
      ? resolve(root, 'web/index.html')
      : [resolve(site, 'index.html'), resolve(site, 'tauler.html')] },
  },
});
if (unified) {
  await build({
    configFile: false,
    root: site,
    base: './',
    define: { 'import.meta.env.VITE_PONT_STATIC': 'true' },
    publicDir: false,
    build: {
      outDir: out, emptyOutDir: false,
      rollupOptions: { input: resolve(site, 'tauler.html') },
    },
  });
}
await mkdir(bundled, { recursive: true });
await writeFile(resolve(bundled, 'index.json'), JSON.stringify({
  clips: catalog.clips.filter(clip => refs.has(clip.ref)), lookup, letters,
}));
for (const ref of refs) {
  const destination = resolve(bundled, ref + '.json');
  await mkdir(dirname(destination), { recursive: true });
  const source = resolve(clips, ref + '.json');
  const clip = JSON.parse(await readFile(source, 'utf8'));
  if (!clip.licence?.startsWith('CC BY') || !clip.attribution) {
    throw new Error(`La mostra pública ${ref} necessita una llicència i atribució.`);
  }
  await cp(source, destination);
}
await writeFile(resolve(out, 'catalog.json'), JSON.stringify({ clips: new Set(catalog.clips.map(clip => clip.ref)).size }));
if (!unified) {
  await cp(resolve(root, 'web/public/avatar3d'), resolve(out, 'avatar3d'), { recursive: true });
  await mkdir(resolve(out, 'media'), { recursive: true });
  await cp(resolve(site, 'media/avatar.webp'), resolve(out, 'media/avatar.webp'));
  for (const font of ['barlow-condensed', 'manrope']) {
    await cp(resolve(site, 'media', font + '-OFL.txt'), resolve(out, 'media', font + '-OFL.txt'));
  }
}
await writeFile(resolve(out, '.nojekyll'), '');

execFileSync(process.execPath, [resolve(root, 'extension/build.mjs')], { stdio: 'inherit' });
execFileSync('zip', ['-q', '-r', resolve(out, 'significat-chrome.zip'), '.'], {
  cwd: resolve(root, 'extension/dist'), stdio: 'inherit',
});
console.log('Web i paquet de Chrome preparats a site/dist.');
