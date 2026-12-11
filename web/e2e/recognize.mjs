// End-to-end check of live recognition (lane A): record with the simulated signer,
// train a model, then sign in front of the Conversation page and see the glosses arrive.
//
//   node e2e/recognize.mjs
//
// Runs against an isolated server, data folder and model folder. Never touches data/ or assets/.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(WEB_DIR, '..');
const SERVER_DIR = join(REPO, 'server');
const API_PORT = 8011;
const WEB_PORT = 5184;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;
const GLOSSES = ['HOLA', 'SI', 'NO', 'MAL', 'PANXA', 'CAP', 'PIT', 'AHIR'];
const REPS = 6;

const work = mkdtempSync(join(tmpdir(), 'pont-recognize-'));
const dataDir = join(work, 'data');
const assetsDir = join(work, 'assets');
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

/** Records takes in the page with the same simulated signer the app uses, several at once. */
async function recordTakes(page, session) {
  return page.evaluate(
    async ({ glosses, reps, session }) => {
      const { MockSource } = await import('/src/capture/mock.ts');
      const one = async (gloss) => {
        const source = new MockSource();
        const frames = [];
        let start = null;
        source.onFrame((frame) => {
          start ??= frame.t;
          frames.push({ ...frame, t: Math.round((frame.t - start) * 10) / 10 });
        });
        await source.start();
        await new Promise((r) => setTimeout(r, 800));
        source.cue(gloss);
        await new Promise((r) => setTimeout(r, 2500));
        source.stop();
        const take = {
          version: 1, set: 'rec-n1', gloss, signer: 'mock', session, source: 'mock',
          cueMs: 800, fps: 30, video: null, frames, // like the recorder: the simulated signer has no video
        };
        const response = await fetch('/api/takes', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(take),
        });
        return response.status;
      };
      const statuses = [];
      for (let rep = 0; rep < reps; rep++) statuses.push(...(await Promise.all(glosses.map(one))));
      return statuses;
    },
    { glosses: GLOSSES, reps: REPS, session },
  );
}

async function main() {
  const server = run('uv', ['run', 'uvicorn', 'app.main:app', '--port', String(API_PORT)], {
    cwd: SERVER_DIR,
    env: { ...process.env, PONT_DATA_DIR: dataDir, PONT_ASSETS_DIR: assetsDir, PONT_ALLOW_MOCK: '1' },
  });
  const web = run('npx', ['vite', '--host', '127.0.0.1'], {
    cwd: WEB_DIR,
    env: { ...process.env, PONT_API: API, PONT_WEB_PORT: String(WEB_PORT) },
  });
  await waitFor(`${API}/api/health`, server, 'server');
  await waitFor(BASE, web, 'web');

  const browser = await chromium.launch({ headless: true, executablePath: process.env.PONT_CHROMIUM || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  console.log('Recording with the simulated signer');
  await page.goto(`${BASE}/?source=mock#/revisar`);
  const statuses = [...(await recordTakes(page, 't1')), ...(await recordTakes(page, 't2'))];
  check(statuses.every((s) => s === 201), `${statuses.length} takes saved`);

  console.log('Training');
  const trained = spawnSync('uv', ['run', '--project', 'server', 'python', 'ml/train.py', '--data', dataDir, '--out', join(assetsDir, 'model')], {
    cwd: REPO, encoding: 'utf8',
  });
  check(trained.status === 0, `ml/train.py finishes${trained.status ? `:\n${trained.stdout}\n${trained.stderr}` : ''}`);
  const info = await (await fetch(`${API}/api/model`)).json();
  check(info.trained && info.classes.length === GLOSSES.length, `server serves the model (${info.classes?.join(' ')})`);
  console.log(`  info  leave-session-out accuracy ${info.accuracyLeaveSessionOut}, threshold ${info.threshold}`);

  console.log('Live recognition in the conversation');
  await page.goto(`${BASE}/?source=mock#/conversa`);
  await page.waitForFunction(() => window.__pontRecognizer?.status === 'rest', null, { timeout: 10_000 });
  check(true, 'recognizer calibrates on the resting signer');

  for (const [i, gloss] of ['MAL', 'PANXA', 'AHIR'].entries()) {
    await page.evaluate((g) => window.__pontMockSign(g), gloss);
    await page.waitForFunction((n) => (document.querySelector('#patient-glosses')?.textContent ?? '').split(' ').filter(Boolean).length > n, i, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
  const shown = (await page.textContent('#patient-glosses')).trim();
  check(shown === 'MAL PANXA AHIR', `three signs recognised in order (got "${shown}")`);
  for (const h of await page.evaluate(() => window.__pontRecognizer.history)) {
    console.log(`  info  ${h.frames} frames, ${h.ms} ms -> ${h.answer.top} ${h.answer.confidence} | ${h.answer.alternatives.map((a) => `${a.gloss} ${a.confidence}`).join(', ')}`);
  }
  const segments = await page.evaluate(() => window.__pontRecognizer.segments);
  check(segments === 3, `one segment per sign (${segments})`);

  await page.waitForFunction(() => (document.querySelector('#patient-sentence')?.textContent ?? '').length > 0, null, { timeout: 8000 }).catch(() => {});
  const sentence = await page.textContent('#patient-sentence');
  check(sentence.length > 0, `the pause closes the sentence ("${sentence}")`);

  // Resting must not produce signs.
  const before = await page.evaluate(() => window.__pontRecognizer.segments);
  await page.waitForTimeout(3000);
  check((await page.evaluate(() => window.__pontRecognizer.segments)) === before, 'resting produces no signs');

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

try {
  await main();
} catch (error) {
  failures++;
  console.error(error);
} finally {
  children.forEach((child) => child.kill());
  rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
