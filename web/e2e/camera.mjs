// End-to-end check of signs -> text with the real model: sign videos play as the browser's camera.
//
//   node e2e/camera.mjs
//
// The browser gets a video of someone signing as its webcam. The Conversation page runs MediaPipe
// on it, cuts the signs at the rests, sends each one to /api/classify (the model in assets/model/)
// and turns the glosses into a sentence, or asks to confirm when the model is not sure.
// Each sign is its own video, played in a loop: the camera never jumps from one signer to another.
//
// The videos are dictionary entries kept out of git (data/mqdic/videos, see docs/FONTS-I-LLICENCIES.md).
// Their keypoints are part of the model's training examples, so this proves that the browser sees
// what the model was trained on, not how well a new person is read: that figure is in docs/CORPUS.md.
// Without the videos or without ffmpeg the check is skipped.
//
// Environment:
//   PONT_E2E_SIGNS     glosses to sign, comma separated (default below)
//   PONT_E2E_VIDEOS    folder with <GLOSS>.mp4 (default data/mqdic/videos)
//   PONT_E2E_LOCAL     1 = no server at all: the model inside the page reads the signs (the public site)
//   PONT_E2E_GPU       1 = MediaPipe on the real GPU (macOS, Metal); default is the CPU, slower
//   PONT_E2E_SHOTS     folder for screenshots (optional)
//   PONT_E2E_DUMP      folder for what the page sends to /api/classify, one file per sign (optional)
//   PONT_CHROMIUM      Chromium binary to use instead of Playwright's own (optional)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(WEB_DIR, '..');
const SERVER_DIR = join(REPO, 'server');
const API_PORT = 8015;
const WEB_PORT = 5188;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;
const SIGNS = (process.env.PONT_E2E_SIGNS ?? 'GOS,BUSCAR,GAT,SEURE,FINESTRA').split(',').filter(Boolean);
const VIDEOS = process.env.PONT_E2E_VIDEOS ?? join(REPO, 'data', 'mqdic', 'videos');
const SHOTS = process.env.PONT_E2E_SHOTS;
const DUMP = process.env.PONT_E2E_DUMP;
const GPU = process.env.PONT_E2E_GPU === '1';
const LOCAL = process.env.PONT_E2E_LOCAL === '1';
/** Times each sign is watched. */
const ROUNDS = 2;
/** Stillness before the sign, so the recogniser learns where the hands rest. */
const LEAD_S = 4;
/** Stillness after the sign: longer than the rest that closes a sentence. */
const TAIL_S = 3;
/** Below this many frames per second the model is not judged. Training takes have 25. */
const MIN_RATE = 15;

const workDir = mkdtempSync(join(tmpdir(), 'pont-camera-'));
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

/** One video for the fake camera: a still lead, the sign, a still tail. The browser plays it in a loop. */
function cameraFile(file, name) {
  const path = join(workDir, `${name}.y4m`);
  const graph = `[0:v]fps=25,scale=640:480,setsar=1,tpad=start_mode=clone:start_duration=${LEAD_S}:stop_mode=clone:stop_duration=${TAIL_S}[out]`;
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-filter_complex', graph, '-map', '[out]', '-pix_fmt', 'yuv420p', path], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`ffmpeg failed:\n${made.stderr}`);
  return path;
}

/** One sign in front of the camera, over and over: what the page answers each time. */
async function watch(sign, camera) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PONT_CHROMIUM || undefined,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${camera}`,
      '--use-gl=angle', '--ignore-gpu-blocklist',
      ...(GPU ? ['--use-angle=metal', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const notes = [];
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) notes.push(message.text().slice(0, 160)); });
  if (DUMP) {
    let segment = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/classify')) writeFileSync(join(DUMP, `${sign}-${segment++}.json`), request.postData() ?? '');
    });
  }

  // Without a GPU MediaPipe runs on the CPU: slow, but it runs on a machine without a screen.
  // The Conversation page needs the server for the sentence; without one the workbench page shows the signs.
  await page.goto(`${BASE}/${GPU ? '' : '?delegate=CPU'}${LOCAL ? '#/provar' : '#/conversa'}`);
  // Everything the page answers: a sentence, or the question it asks when it is not sure.
  await page.evaluate(() => {
    window.__answers = [];
    const note = () => {
      const text = document.querySelector('#patient-sentence')?.textContent?.trim() ?? '';
      const asks = document.querySelector('#patient-confirm')?.hidden === false;
      const answer = asks ? 'asks' : text && text !== '…' ? text : '';
      if (answer && window.__answers[window.__answers.length - 1] !== answer) window.__answers.push(answer);
    };
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  try {
    await page.waitForFunction(() => ['rest', 'signing'].includes(window.__pontRecognizer?.status), null, { timeout: 60_000 });
  } catch {
    const seen = await page.evaluate(() => ({
      status: window.__pontRecognizer?.status ?? 'no recogniser on the page',
      shown: document.querySelector('#recognizer-status')?.textContent ?? '',
      route: document.body.dataset.route ?? '',
    }));
    await browser.close();
    throw new Error(`the recogniser never saw the signer at rest (${JSON.stringify(seen)}; page errors: ${errors.join(' | ') || 'none'}; console: ${notes.slice(-6).join(' | ') || 'nothing'})`);
  }
  // The page may open in the middle of a sign: the first cut does not count.
  await page.waitForFunction((count) => (window.__pontRecognizer?.history.length ?? 0) >= count, ROUNDS + 1, { timeout: 150_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `camera-${sign}.png`) });
  const history = await page.evaluate(() => window.__pontRecognizer.history.map((entry) => ({ frames: entry.frames, ms: entry.ms, ...entry.answer })));
  const answers = await page.evaluate(() => window.__answers);
  await browser.close();
  return { history: history.slice(1, ROUNDS + 1), answers, errors };
}

async function signsToText(cameras) {
  console.log(`Sign videos at the camera end as text (${SIGNS.join(' ')}; ${GPU ? 'GPU' : 'CPU'}; ${LOCAL ? 'no server, the model inside the page' : 'the server classifies'})`);
  const info = LOCAL
    ? { trained: true, ...JSON.parse(readFileSync(join(WEB_DIR, 'public', 'sign-model', 'model.json'), 'utf8')) }
    : await (await fetch(`${API}/api/model`)).json();
  check(info.trained === true, `${LOCAL ? 'the page ships' : 'the server has'} a model (${info.classes?.length ?? 0} signs, threshold ${info.threshold})`);
  const known = SIGNS.filter((sign) => info.classes?.includes(sign));
  check(known.length === SIGNS.length, `the model knows the signs of the videos (${known.length}/${SIGNS.length})`);

  let cuts = 0;
  let right = 0;
  let among = 0;
  let answered = 0;
  const rates = [];
  const errors = [];
  for (const [i, sign] of SIGNS.entries()) {
    const seen = await watch(sign, cameras[i]);
    errors.push(...seen.errors);
    for (const entry of seen.history) {
      cuts++;
      rates.push(entry.frames / (entry.ms / 1000));
      const others = entry.alternatives.map((other) => `${other.gloss} ${other.confidence}`).join(', ');
      if (entry.top === sign) right++;
      if (entry.top === sign || entry.alternatives.some((other) => other.gloss === sign)) among++;
      console.log(`  info  ${sign}: ${entry.frames} frames, ${Math.round(entry.ms)} ms -> ${entry.top} ${entry.confidence} | ${others}`);
    }
    if (seen.answers.length) answered++;
    if (!LOCAL) console.log(`  info  ${sign}: the page answered ${seen.answers.map((answer) => (answer === 'asks' ? 'by asking to confirm' : `«${answer}»`)).join(', ') || 'nothing'}`);
  }
  const rate = rates.length ? rates.reduce((sum, value) => sum + value, 0) / rates.length : 0;
  check(cuts >= SIGNS.length * ROUNDS - 1, `each time the sign is made the page cuts it out (${cuts} of ${SIGNS.length * ROUNDS})`);
  const read = `${right}/${cuts} right, ${among}/${cuts} among the first four`;
  if (rate >= MIN_RATE) {
    check(true, `MediaPipe keeps up with the camera (${rate.toFixed(1)} frames per second inside a sign)`);
    check(right >= Math.ceil(cuts * 0.6), `the model reads the signs (${read})`);
  } else {
    // The model is trained on 25 frames per second: at a third of that the hands are missed too often.
    check(!GPU, `MediaPipe keeps up with the camera (${rate.toFixed(1)} frames per second inside a sign)`);
    console.log(`  info  too slow to judge the model (${read}): run with PONT_E2E_GPU=1`);
  }
  // Without a server the Conversation page has nobody to turn the glosses into a sentence.
  if (!LOCAL) check(answered === SIGNS.length, `the page answers with a sentence or asks to confirm (${answered}/${SIGNS.length} signs)`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
}

try {
  const files = SIGNS.map((sign) => join(VIDEOS, `${sign}.mp4`));
  const missing = files.filter((file) => !existsSync(file));
  const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  if (missing.length || !ffmpeg) {
    console.log(`Skipped: ${ffmpeg ? `no video for ${missing.map((file) => file.split(/[\\/]/).pop()).join(', ')} in ${VIDEOS}` : 'ffmpeg is not installed'}`);
  } else {
    const cameras = files.map((file, i) => cameraFile(file, SIGNS[i]));
    const server = LOCAL ? null : run('uv', ['run', 'uvicorn', 'app.main:app', '--port', String(API_PORT)], {
      cwd: SERVER_DIR,
      env: { ...process.env, PONT_DATA_DIR: join(workDir, 'data'), PONT_BUILD_LEXICON: '0', PONT_OFFLINE: '1' },
    });
    const web = run('npx', ['vite', '--host', '127.0.0.1'], {
      cwd: WEB_DIR,
      env: { ...process.env, PONT_API: API, PONT_WEB_PORT: String(WEB_PORT) },
    });
    if (server) await waitFor(`${API}/api/health`, server, 'server');
    await waitFor(BASE, web, 'web');
    await signsToText(cameras);
  }
} catch (error) {
  failures++;
  console.log(`  FAIL  ${error.message}`);
} finally {
  // With a shell on Windows, kill() would leave vite and uvicorn running: end the whole tree.
  children.forEach((child) => (process.platform === 'win32'
    ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    : child.kill()));
  rmSync(workDir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
