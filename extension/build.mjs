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
  // No server behind the extension: the sign recognizer uses the model it carries (sign-model/).
  define: { 'import.meta.env.VITE_PONT_STATIC': 'true' },
  build: { outDir: out, emptyOutDir: true, rollupOptions: { input: [resolve(here, 'panel.html'), resolve(here, 'popup.html'), resolve(here, 'signs.html')] } },
});

for (const file of [
  'manifest.json', 'background.mjs', 'content.js', 'core.mjs',
  'offscreen.html', 'offscreen.mjs', 'audio-worklet.js', 'wav.mjs', 'write.js',
]) {
  await cp(resolve(here, file), resolve(out, file));
}
await cp(resolve(here, 'icons'), resolve(out, 'icons'), { recursive: true });
const avatar = resolve(here, '../web/public/avatar3d');
await mkdir(resolve(out, 'avatar3d'), { recursive: true });
await cp(avatar, resolve(out, 'avatar3d'), { recursive: true });
// Escriu amb signes: the sign model (lane B) and MediaPipe's models and runtime, next to signs.html.
for (const folder of ['sign-model', 'models']) {
  await cp(resolve(here, '../web/public', folder), resolve(out, folder), { recursive: true });
}
// Only the runtime MediaPipe loads (not the ES-module twin): 15 MB instead of 30.
await mkdir(resolve(out, 'wasm'), { recursive: true });
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await cp(resolve(here, '../web/public/wasm', file), resolve(out, 'wasm', file));
}
console.log('Extensió preparada a extension/dist.');
