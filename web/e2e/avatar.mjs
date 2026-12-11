// End-to-end check of the signing avatar (lane B) against the clips in assets/clips.
//
//   node e2e/avatar.mjs
//
// Environment:
//   PONT_E2E_SHOTS   folder for screenshots (optional)
//   PONT_CHROMIUM    Chromium binary to use instead of Playwright's own (optional)
//   PONT_DATA_DIR    data folder to serve local-only clips from (optional; an empty one by default)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = join(WEB_DIR, '..', 'server');
const API_PORT = 8012;
const WEB_PORT = 5185;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const SHOTS = process.env.PONT_E2E_SHOTS;

const ownData = process.env.PONT_DATA_DIR ? null : mkdtempSync(join(tmpdir(), 'pont-avatar-'));
const children = [];
let failures = 0;

function check(condition, message) {
  console.log(`  ${condition ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!condition) failures++;
}

function run(command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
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

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

/** Where the figure's light pixels (face and hands) are: count and topmost row on the left half of the stage. */
const lightPixels = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('#avatar-stage canvas');
    const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    let handTop = height;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        if (data[i] > 230 && data[i + 1] > 180 && data[i + 3] > 200) {
          count++;
          // Left third of the picture: only the signer's right hand gets there.
          if (x < width * 0.4 && y < handTop) handTop = y;
        }
      }
    }
    return { count, handTop: handTop / height };
  });

async function main() {
  const server = run('uv', ['run', 'uvicorn', 'app.main:app', '--port', String(API_PORT)], {
    cwd: SERVER_DIR,
    env: { ...process.env, PONT_DATA_DIR: process.env.PONT_DATA_DIR || ownData },
  });
  const web = run('npx', ['vite', '--host', '127.0.0.1'], {
    cwd: WEB_DIR,
    env: { ...process.env, PONT_WEB_PORT: String(WEB_PORT), PONT_API: `http://127.0.0.1:${API_PORT}` },
  });
  await waitFor(`http://127.0.0.1:${API_PORT}/api/health`, server, 'server');
  await waitFor(BASE, web, 'web');

  const index = await (await fetch(`http://127.0.0.1:${API_PORT}/api/clips`)).json();
  console.log(`Avatar with ${index.clips.length} signs and ${Object.keys(index.letters).length} letters`);
  check(index.clips.length > 0, 'there are clips to play');
  check('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').every((letter) => index.letters[letter]), 'every letter can be fingerspelled');

  const browser = await chromium.launch({ headless: true, executablePath: process.env.PONT_CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('response', (response) => response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`));

  await page.goto(`${BASE}/#/avatar`);
  await page.waitForFunction(() => document.querySelectorAll('#avatar-signs li').length > 0);
  await page.waitForFunction(() => document.querySelector('#avatar-stage')?.dataset.avatar === 'idle');
  await page.waitForTimeout(200);
  const idle = await lightPixels(page);
  check(idle.count > 300, 'the figure is drawn at rest');
  check(idle.handTop > 0.75, 'at rest the hands hang low');
  await shot(page, 'avatar-01-repos');

  // A sentence of signs: each gloss in turn, hands up while signing, back to rest at the end.
  const words = ['AVUI', 'DOLOR', 'CAP'].filter((word) => index.lookup[word]);
  await page.evaluate(() => {
    window.__seen = [];
    new MutationObserver(() => {
      const token = document.querySelector('#avatar-stage').dataset.token;
      if (token !== undefined && window.__seen[window.__seen.length - 1] !== token) window.__seen.push(token);
    }).observe(document.querySelector('#avatar-stage'), { attributes: true });
  });
  await page.fill('#avatar-glosses', words.join(' '));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#avatar-stage').dataset.token === '1', null, { timeout: 15000 });
  await page.waitForTimeout(450);
  const signing = await lightPixels(page);
  check(signing.handTop < 0.6, 'while signing the hand is raised');
  check((await page.locator('#avatar-sentence .chip.current').count()) === 1, 'the gloss being signed is highlighted');
  await shot(page, 'avatar-02-signant');
  await page.waitForFunction(() => document.querySelector('#avatar-stage').dataset.avatar === 'idle', null, { timeout: 20000 });
  check((await page.evaluate(() => window.__seen.join(','))) === words.map((_, i) => i).join(','), 'glosses are signed in order');
  await page.waitForTimeout(100);
  check((await lightPixels(page)).handTop > 0.75, 'the avatar goes back to rest');
  check((await page.textContent('.avatar-credit')).includes('CC BY'), 'the source of the signs is credited');

  // A word without a sign is fingerspelled.
  await page.fill('#avatar-glosses', 'PENICIL·LINA');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#avatar-sentence .chip.spell');
  await page.waitForFunction(() => document.querySelector('#avatar-stage').dataset.avatar === 'playing');
  await page.waitForTimeout(1500);
  check((await lightPixels(page)).handTop < 0.6, 'fingerspelling holds the hand up');
  await shot(page, 'avatar-03-lletrejant');
  await page.waitForFunction(() => document.querySelector('#avatar-stage').dataset.avatar === 'idle', null, { timeout: 20000 });

  // A new sentence interrupts the one in course, and the list plays a sign on click.
  await page.fill('#avatar-glosses', 'PENICIL·LINA');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await page.fill('#avatar-search', 'dolor');
  await page.click('#avatar-signs li button');
  await page.waitForFunction(() => document.querySelector('#avatar-sentence .chip')?.textContent.startsWith('DOLOR'));
  await page.waitForFunction(() => document.querySelector('#avatar-stage').dataset.avatar === 'idle', null, { timeout: 20000 });
  check(true, 'a sign picked from the list interrupts and plays');

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

try {
  await main();
} catch (error) {
  failures++;
  console.error(error);
} finally {
  for (const child of children) child.kill();
  if (ownData) rmSync(ownData, { recursive: true, force: true });
}
console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
