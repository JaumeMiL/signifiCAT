import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
let build;
try {
  ({ build } = await import('../web/node_modules/vite/dist/node/index.js'));
} catch {
  throw new Error('Instal·la primer les dependències de la web amb npm ci al directori web/.');
}

const out = resolve(here, 'dist');
await build({
  configFile: false, root: here, base: './', publicDir: false,
  build: { outDir: out, emptyOutDir: true, rollupOptions: { input: [resolve(here, 'panel.html'), resolve(here, 'popup.html')] } },
});

for (const file of [
  'manifest.json', 'background.mjs', 'content.js', 'core.mjs',
  'offscreen.html', 'offscreen.mjs', 'audio-worklet.js', 'wav.mjs',
]) {
  await cp(resolve(here, file), resolve(out, file));
}
await cp(resolve(here, 'icons'), resolve(out, 'icons'), { recursive: true });
const avatar = resolve(here, '../web/public/avatar3d');
await mkdir(resolve(out, 'avatar3d'), { recursive: true });
await cp(avatar, resolve(out, 'avatar3d'), { recursive: true });
console.log('Extensió preparada a extension/dist.');
