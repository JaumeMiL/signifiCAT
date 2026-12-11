// End-to-end check of the recording tool against an isolated server and data folder.
//
//   node e2e/run.mjs
//
// Environment:
//   PONT_E2E_SHOTS   folder for screenshots (optional)
//   PONT_E2E_CAMERA  .mjpeg or .y4m file used as the camera feed for the real-capture check (optional)
//   PONT_CHROMIUM    Chromium binary to use instead of Playwright's own (optional)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = join(WEB_DIR, '..', 'server');
const API_PORT = 8010;
const WEB_PORT = 5183;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;
const SHOTS = process.env.PONT_E2E_SHOTS;
const CAMERA_FILE = process.env.PONT_E2E_CAMERA;

const dataDir = mkdtempSync(join(tmpdir(), 'pont-e2e-'));
const children = [];
let failures = 0;

function check(condition, message) {
  if (condition) {
    console.log(`  ok    ${message}`);
  } else {
    failures++;
    console.log(`  FAIL  ${message}`);
  }
}

function run(command, args, options) {
  // Windows: npx and uv are .cmd/.exe shims that only start through a shell.
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', ...options });
  child.output = '';
  child.stdout.on('data', (chunk) => (child.output += chunk));
  child.stderr.on('data', (chunk) => (child.output += chunk));
  children.push(child);
  return child;
}

async function waitFor(url, child, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`${label} exited early:\n${child.output}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${label} did not start:\n${child.output}`);
}

const summary = async () => (await fetch(`${API}/api/takes/summary`)).json();
const total = (rows) => rows.reduce((sum, row) => sum + row.count, 0);
const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

async function launch(extraArgs = []) {
  return chromium.launch({
    headless: true,
    executablePath: process.env.PONT_CHROMIUM || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', ...extraArgs],
  });
}

async function guidedRecording() {
  console.log('Guided recording with the simulated signer');
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (response) => response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`));

  await page.goto(`${BASE}/?source=mock&speed=5#/gravar`);
  await page.waitForFunction(() => window.__pont?.stats.ready);
  check(await page.locator('#start').isDisabled(), 'cannot start without a signer name');

  await page.fill('#signer', 'Prova Ú');
  await page.fill('#reps', '2');
  await page.locator('#reps').blur();
  await shot(page, '01-gravar-a-punt');
  await page.click('#start');

  await page.waitForSelector('.viewport[data-phase="sign"]');
  check((await page.textContent('.gloss')) === 'HOLA', 'first sign shown is HOLA');
  await shot(page, '02-gravar-signa');

  // Undo the first saved take: the same sign must be asked for again.
  await page.waitForFunction(() => document.querySelectorAll('.dot.done').length === 1);
  await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent?.includes('esborrada'));
  check(total(await summary()) === 0, 'undo removes the take from disk');
  check((await page.textContent('.gloss')) === 'HOLA', 'undo stays on the same sign');

  // Pause must hold the flow, and resuming must continue it.
  await page.keyboard.press('Space');
  check((await page.getAttribute('.viewport', 'data-phase')) === 'paused', 'space pauses');
  const savedWhilePaused = total(await summary());
  await page.waitForTimeout(1500);
  check(total(await summary()) === savedWhilePaused, 'nothing is recorded while paused');
  await page.keyboard.press('Space');

  // Skip the third sign (NO) once it comes up.
  await page.waitForFunction(() => document.querySelector('.gloss')?.textContent === 'NO');
  await page.keyboard.press('ArrowRight');

  await page.waitForSelector('.viewport[data-phase="done"]', { timeout: 120_000 });
  await shot(page, '03-gravar-acabat');
  let rows = await summary();
  check(total(rows) === 22, `22 takes after skipping one sign (got ${total(rows)})`);
  check(!rows.some((row) => row.gloss === 'NO'), 'the skipped sign has no takes');
  check(rows.every((row) => row.signer === 'prova-u' && row.session === 't1'), 'takes filed under the signer slug and session');

  // A second run of the same session only records what is missing.
  await page.click('#start');
  await page.waitForSelector('.viewport[data-phase="sign"]');
  check((await page.textContent('.gloss')) === 'NO', 'second run goes straight to the missing sign');
  await page.waitForSelector('.viewport[data-phase="done"]', { timeout: 60_000 });
  rows = await summary();
  check(total(rows) === 24 && rows.every((row) => row.count === 2), 'second run completes the session: 12 signs x 2');

  // What was stored must be usable for training.
  const folder = join(dataDir, 'takes', 'rec-n1', 'MAL', 'prova-u', 't1');
  const take = JSON.parse(readFileSync(join(folder, readdirSync(folder)[0]), 'utf8'));
  check(take.source === 'mock' && take.gloss === 'MAL', 'stored take carries its metadata');
  check(take.frames.length >= 10, `stored take has frames (${take.frames.length})`);
  check(take.cueMs > 0 && take.cueMs < 200, `stored take includes rest before the cue (${take.cueMs} ms)`);
  check(take.frames[0].t === 0 && take.frames.every((f) => f.pose.length === 25 && f.right.length === 21), 'frames have 25 body and 21 hand landmarks');

  // Review: progress table, playback and deletion.
  await page.click('nav a[href="#/revisar"]');
  await page.waitForSelector('.matrix table');
  check((await page.locator('.matrix tbody tr').count()) === 12, 'review lists the 12 signs of the set');
  const cell = page.locator('.cell[data-gloss="MAL"][data-signer="prova-u"]');
  check((await cell.textContent()) === '2/20', 'review shows 2 of 20 for MAL');
  await cell.click();
  await page.waitForSelector('.takes .play');
  check((await page.locator('.takes .play').count()) === 2, 'review lists both takes of MAL');
  await page.locator('.takes .play').first().click();
  await page.waitForFunction(() => document.querySelector('.player-caption')?.textContent?.includes('fotogrames'));
  await page.waitForTimeout(400);
  const painted = await page.evaluate(() => {
    const canvas = document.querySelector('canvas.player');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
    return false;
  });
  check(painted, 'playback draws the recorded skeleton');
  await shot(page, '04-revisar');
  await page.locator('.takes .danger').first().click();
  await page.waitForFunction(() => document.querySelector('.cell[data-gloss="MAL"]')?.textContent === '1/20');
  check(total(await summary()) === 23, 'deleting in review removes one take');

  check(errors.length === 0, `no errors in the browser console${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

async function conversationLoop() {
  console.log('Conversation loop with the lane placeholders');
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  await page.goto(`${BASE}/#/conversa`);
  await page.waitForFunction(() => typeof window.__pontSign === 'function');
  await page.evaluate(() => {
    window.__pontSign('MAL', 'MAL', 0.9);
    window.__pontSign('PANXA', 'PANXA', 0.8);
  });
  // The texts are the language lane's to word: check what must hold, not the exact sentence.
  const compact = async (selector) => ((await page.textContent(selector)) ?? '').replace(/\s+/g, '');
  await page.waitForFunction(() => document.querySelector('#patient-glosses')?.textContent?.includes('PANXA'));
  check((await compact('#patient-glosses')) === 'MALPANXA', 'recognised glosses are listed as they arrive');
  await page.evaluate(() => window.__pontEndUtterance());
  await page.waitForFunction(() => /panxa/i.test(document.querySelector('#patient-sentence')?.textContent ?? ''));
  check(true, 'end of the utterance turns the glosses into a sentence');

  await page.fill('#nurse-text', 'Tens al·lèrgia a algun medicament?');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /AL·LÈRGIA.*MEDICAMENT/.test(document.querySelector('#nurse-glosses')?.textContent ?? ''));
  await page.waitForFunction(() => document.querySelector('.avatar-stage')?.dataset.token === '1', null, { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('.avatar-stage')?.dataset.avatar === 'idle', null, { timeout: 20000 });
  check(true, 'the nurse sentence becomes glosses and the avatar plays them in order');
  await shot(page, '06-conversa');

  // The whole last sentence of the demo script: a sign-less word is spelled, the rest are signs, in order.
  await page.fill('#nurse-text', "D'acord, no et donarem penicil·lina. Espera aquí, ara ve el metge.");
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /D'ACORD.*PENICIL·LINA.*ESPERAR.*METGE.*VENIR/.test(document.querySelector('#nurse-glosses')?.textContent ?? ''));
  check(await page.$eval('#nurse-glosses', (el) => [...el.querySelectorAll('.gloss.spelled')].some((g) => g.textContent === 'PENICIL·LINA')),
    'a word without a sign is marked to be spelled');
  check(/gloses/.test((await page.textContent('#timings')) ?? ''), 'the time of each step is on screen');
  await page.waitForFunction(() => document.querySelector('.avatar-stage')?.dataset.avatar === 'idle', null, { timeout: 30000 });
  check(true, 'the avatar signs the whole sentence and goes back to rest');

  // Any sentence, not only the script: words of the dictionary become signs even without the AINA API.
  await page.fill('#nurse-text', 'Demà cinema');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /DEMÀ.*CINEMA/.test(document.querySelector('#nurse-glosses')?.textContent ?? ''));
  check(true, 'a free sentence gives signs from the general dictionary');
  await page.waitForFunction(() => document.querySelector('.avatar-stage')?.dataset.avatar === 'idle', null, { timeout: 20000 });

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

async function speakScreen() {
  console.log('Front page and Parla → Signes');
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  await page.goto(`${BASE}/`);
  check(await page.isVisible('#go-speak') && await page.isVisible('#go-signs'), 'the front page shows both directions');
  await page.click('#go-speak');
  await page.waitForSelector('#speak-text');
  await page.fill('#speak-text', 'Demà cinema');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /DEMÀ.*CINEMA/.test(document.querySelector('#speak-glosses')?.textContent ?? ''));
  check(((await page.textContent('#speak-sentence')) ?? '').includes('Demà cinema'), 'the sentence is shown under the avatar');
  await page.waitForFunction(() => document.querySelector('.avatar-stage')?.dataset.avatar === 'idle', null, { timeout: 20000 });
  check(((await page.textContent('#history')) ?? '').includes('Demà cinema'), 'the sentence goes into the history');
  await shot(page, '07-parla');
  await page.setViewportSize({ width: 375, height: 812 });
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= 380);
  check(fits, 'the screen fits a phone without sideways scrolling');
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

async function realCapture() {
  console.log('Landmark capture from a camera feed');
  const browser = await launch([
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${CAMERA_FILE}`,
  ]);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  await page.goto(`${BASE}/#/gravar`);
  await page.waitForFunction(() => window.__pont?.stats.ready, null, { timeout: 60_000 });
  await page.waitForFunction(() => window.__pont.stats.frames >= 40, null, { timeout: 60_000 });
  const stats = await page.evaluate(() => window.__pont.stats);
  console.log(`  info  delegate ${stats.delegate}, ${stats.fps} fps, ${stats.frames} frames`);
  check(stats.poseFrames / stats.frames > 0.9, `body found in ${stats.poseFrames}/${stats.frames} frames`);
  check(stats.handFrames / stats.frames > 0.9, `hands found in ${stats.handFrames}/${stats.frames} frames`);
  check(await page.locator('.chip.hand-left.on, .chip.hand-right.on').count() > 0, 'hand indicators light up');
  await shot(page, '05-gravar-camera');

  // The quality gate must accept a take with visible hands and store it as a camera take.
  await page.fill('#signer', 'camera');
  await page.fill('#reps', '1');
  await page.locator('#reps').blur();
  await page.selectOption('#set', 'avatar-demo');
  await page.fill('#reps', '1');
  await page.locator('#reps').blur();
  await page.click('#start');
  await page.waitForSelector('.toast.ok, .toast.bad', { timeout: 30_000 });
  const toast = await page.textContent('.toast');
  check(toast.startsWith('Desada'), `a camera take passes the quality check (${toast})`);
  await page.click('#start');
  const rows = (await summary()).filter((row) => row.signer === 'camera');
  check(total(rows) >= 1, 'the camera take reaches disk');

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

try {
  const server = run('uv', ['run', 'uvicorn', 'app.main:app', '--port', String(API_PORT)], {
    cwd: SERVER_DIR,
    env: { ...process.env, PONT_DATA_DIR: dataDir, PONT_ALLOW_MOCK: '1', PONT_OFFLINE: '1', PONT_BUILD_LEXICON: '0' },
  });
  const web = run('npx', ['vite', '--host', '127.0.0.1'], {
    cwd: WEB_DIR,
    env: { ...process.env, PONT_API: API, PONT_WEB_PORT: String(WEB_PORT) },
  });
  await waitFor(`${API}/api/health`, server, 'server');
  await waitFor(BASE, web, 'web');

  await guidedRecording();
  await conversationLoop();
  await speakScreen();
  if (CAMERA_FILE) await realCapture();
  else console.log('Landmark capture from a camera feed: skipped (set PONT_E2E_CAMERA)');
} catch (error) {
  failures++;
  console.error(error);
} finally {
  // With a shell on Windows, kill() would leave vite and uvicorn running: end the whole tree.
  children.forEach((child) => (process.platform === 'win32'
    ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    : child.kill()));
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
