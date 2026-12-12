// Selected text in an unpacked build, in Chromium for Testing: while the interpreter signs,
// the page marks the sentence and the word of each sign, and clears the marks at the end.
//   node extension/build.mjs && node extension/test/selection.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../web/node_modules/playwright/index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(join(tmpdir(), 'pont-extension-selection-'));
const installed = join(temp, 'extension');
const api = 'http://127.0.0.1:18772';
const shots = process.env.PONT_TEST_SHOTS;
let server;
let browser;

async function eventually(check, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    await new Promise(done => setTimeout(done, 50));
  }
  throw new Error('Timed out waiting for the test fixture.');
}

try {
  await cp(join(root, 'extension', 'dist'), installed, { recursive: true });
  const workerFile = join(installed, 'background.mjs');
  await writeFile(workerFile, (await readFile(workerFile, 'utf8')) + '\nglobalThis.interpretFixture = interpretSelection;\n');
  for (const relative of ['core.mjs', ...(await readdir(join(installed, 'assets')))
    .filter(file => file.endsWith('.js')).map(file => 'assets/' + file)]) {
    const path = join(installed, relative);
    await writeFile(path, (await readFile(path, 'utf8')).replaceAll('http://127.0.0.1:8000', api));
  }
  server = spawn(process.env.PONT_TEST_PYTHON || join(root, 'server', '.venv', 'bin', 'python'),
    ['-m', 'uvicorn', 'app.main:app', '--port', '18772'], {
      cwd: join(root, 'server'), stdio: 'ignore',
      env: { ...process.env, PONT_OFFLINE: '1', PONT_DATA_DIR: join(temp, 'data') },
    });
  await eventually(async () => (await fetch(api + '/api/health')).ok);
  browser = await chromium.launchPersistentContext(join(temp, 'profile'), {
    executablePath: process.env.PONT_TEST_CHROMIUM || undefined,
    args: [`--disable-extensions-except=${installed}`, `--load-extension=${installed}`,
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    headless: true,
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ pontPreferences: { display: '2d', speed: 1 } }));

  const url = 'http://localhost/significat-text';
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><html lang="ca"><title>Tràmits · Ajuntament</title>
      <style>
        body {margin:0;background:#fbfaf8;color:#24221e;font:19px/1.6 Georgia,serif}
        header {padding:20px 8%;font:750 18px system-ui;border-bottom:1px solid #e4dfd3}
        main {margin:44px 8%;max-width:640px}
        h1 {font:700 34px/1.15 system-ui;letter-spacing:-.02em;margin:0 0 .6em}
      </style>
      <body><header>Ajuntament · Tràmits</header><main><h1>Carnet de la biblioteca</h1>
        <p id="text">Hola, <b>avui</b> obrim la biblio<i>teca</i> a la tarda. Gràcies!</p>
        <p>Per a qualsevol dubte, veniu a l’oficina d’atenció ciutadana.</p></main></body></html>`,
  }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.bringToFront();
  const original = await page.locator('#text').innerHTML();
  const selected = await page.evaluate(() => {
    getSelection().selectAllChildren(document.querySelector('#text'));
    // What the page shows as marked ("sentence | words"), sampled on every frame.
    window.marks = [];
    const sample = () => {
      const now = ['significat-sentence', 'significat-word']
        .map(name => [...(CSS.highlights.get(name) ?? [])].map(range => range.toString()).join('+')).join(' | ');
      if (window.marks.at(-1) !== now) window.marks.push(now);
      requestAnimationFrame(sample);
    };
    sample();
    return getSelection().toString();
  });
  await worker.evaluate(async ({ url, selected }) => {
    // The fixture does not simulate the right-click that grants the tab; localhost is already allowed.
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) throw new Error('No active fixture tab');
    await globalThis.interpretFixture({ id: tab.id, url }, selected);
  }, { url, selected });
  await eventually(async () => page.frames().find(frame => frame.url().startsWith('chrome-extension://')));
  try {
    await page.waitForFunction(() => window.marks.at(-1)?.endsWith('| biblioteca'), null, { timeout: 40000 });
    if (shots) await page.screenshot({ path: join(shots, 'text-word.png') });
    await page.waitForFunction(() => window.marks.some(mark => mark.includes('Gràcies')) && window.marks.at(-1) === ' | ',
      null, { timeout: 60000 });
  } catch (error) {
    console.error('Marks seen:', await page.evaluate(() => window.marks), errors);
    throw error;
  }
  const marks = await page.evaluate(() => window.marks);
  const first = 'Hola, avui obrim la biblioteca a la tarda';
  const words = marks.map(mark => mark.split(' | ')[1]).filter(Boolean).filter((word, i, all) => word !== all[i - 1]);
  // Which words have a sign depends on the dictionary; these four always do, and nothing else may be marked.
  const inText = selected.match(/[\p{L}]+/gu);
  assert(words.every(word => inText.includes(word)), `Only words of the selection are marked: ${JSON.stringify(marks)}`);
  assert.deepEqual(words.filter(word => ['Hola', 'avui', 'biblioteca', 'Gràcies'].includes(word)), ['Hola', 'avui', 'biblioteca', 'Gràcies'],
    `Each sign marks its own word, in order: ${JSON.stringify(marks)}`);
  assert(marks.includes(`${first} | Hola`) && marks.includes(`${first} | biblioteca`) && marks.includes('Gràcies | Gràcies'),
    `The sentence being signed is marked whole: ${JSON.stringify(marks)}`);
  assert.equal(await page.evaluate(() => CSS.highlights.size), 0, 'The marks go away when the interpreter ends');
  assert.equal(await page.evaluate(() => getSelection().isCollapsed), true, 'The marks replace the selection');
  assert.equal(await page.locator('#text').innerHTML(), original, 'The page’s own elements are left as they were');
  assert.deepEqual(errors, []);
  console.log('selected text: marked', words.join(' → '), 'and cleared at the end');
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
  await rm(temp, { recursive: true, force: true });
}
