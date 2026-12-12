// End-to-end check of the main path: a voice at the microphone ends as signs on the 3D avatar.
//
//   node e2e/voice.mjs
//
// The browser gets a recorded voice as its microphone, the app records it with its own
// push-to-talk, sends it to /api/stt, turns the text into glosses and signs them in 3D.
//
// Without an API key the transcription is the one step that cannot run: the check then looks
// at what the app sent (a real recording, long enough, not silent) and answers in Whisper's place.
// With PONT_LIVE=1 and a key in server/.env nothing is replaced.
//
// Environment:
//   PONT_LIVE          1 = real Whisper and cat2gloss (needs AINA_API_KEY in server/.env)
//   PONT_E2E_VOICE     WAV file used as the microphone (optional; macOS makes one with `say`)
//   PONT_E2E_SENTENCE  what that voice says (default below)
//   PONT_E2E_SHOTS     folder for screenshots (optional)
//   PONT_CHROMIUM      Chromium binary to use instead of Playwright's own (optional)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = join(WEB_DIR, '..', 'server');
const API_PORT = 8014;
const WEB_PORT = 5187;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;
const LIVE = process.env.PONT_LIVE === '1';
const SENTENCE = process.env.PONT_E2E_SENTENCE ?? 'Demà anem al cinema';
const SHOTS = process.env.PONT_E2E_SHOTS;
const HOLD_MS = 2600;

const workDir = mkdtempSync(join(tmpdir(), 'pont-voice-'));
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

/** A hum that rises and falls: not speech, but a sound the recording has to carry. */
function hum(path, seconds = 4, rate = 48000) {
  const count = seconds * rate;
  const data = Buffer.alloc(44 + count * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + count * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const loud = 0.5 + 0.4 * Math.sin(2 * Math.PI * 3 * t);
    data.writeInt16LE(Math.round(12000 * loud * Math.sin(2 * Math.PI * 180 * t)), 44 + i * 2);
  }
  writeFileSync(path, data);
}

/** The voice the browser hears at its microphone, and whether it really says the sentence. */
function voiceFile() {
  if (process.env.PONT_E2E_VOICE) return { path: process.env.PONT_E2E_VOICE, spoken: true };
  const path = join(workDir, 'voice.wav');
  if (process.platform === 'darwin') {
    const voices = spawnSync('say', ['-v', '?'], { encoding: 'utf8' }).stdout ?? '';
    const catalan = voices.split('\n').find((line) => /\bca_ES\b/.test(line))?.split(/\s{2,}/)[0];
    if (catalan) {
      const made = spawnSync('say', ['-v', catalan, '-o', path, '--data-format=LEI16@48000', SENTENCE]);
      if (made.status === 0 && existsSync(path)) return { path, spoken: true };
    }
  }
  hum(path);
  return { path, spoken: false };
}

/** Length and loudness of a 16-bit PCM WAV, as the app sends it. */
function measure(wav) {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null;
  const rate = wav.readUInt32LE(24);
  const channels = wav.readUInt16LE(22);
  const count = Math.floor((wav.length - 44) / 2);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = wav.readInt16LE(44 + i * 2) / 32768;
    sum += v * v;
  }
  return { seconds: count / channels / rate, level: Math.sqrt(sum / Math.max(1, count)) };
}

const plain = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function voiceToSigns() {
  const voice = voiceFile();
  console.log(`A voice at the microphone ends as signs on the 3D avatar (${LIVE ? 'real Whisper' : 'Whisper replaced'}, ${voice.spoken ? 'spoken sentence' : 'a hum'})`);
  if (LIVE && !voice.spoken) throw new Error('PONT_LIVE=1 needs a spoken sentence: set PONT_E2E_VOICE to a WAV file');

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PONT_CHROMIUM || undefined,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${voice.path}`,
      // The 3D avatar needs WebGL, also on a machine without a screen.
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  let sent = null;
  await page.route('**/api/stt', async (route) => {
    sent = route.request().postDataBuffer();
    if (LIVE) return route.continue();
    return route.fulfill({ json: { text: SENTENCE, engine: 'whisper-large-v3-ca' } });
  });

  await page.goto(`${BASE}/#/parla`);
  await page.waitForSelector('#talk');
  await page.waitForFunction(() => ['idle', 'error'].includes(document.querySelector('#avatar-stage')?.dataset.avatar ?? ''), null, { timeout: 120_000 });
  check(await page.locator('#avatar-stage canvas.avatar3d-canvas').count() === 1, 'the 3D avatar is the one on screen');

  // Everything the stage goes through while the sentence is signed.
  await page.evaluate(() => {
    const stage = document.querySelector('#avatar-stage');
    window.__seen = { states: [], tokens: [] };
    const note = () => {
      const { states, tokens } = window.__seen;
      const state = stage.dataset.avatar ?? '';
      if (states[states.length - 1] !== state) states.push(state);
      const token = stage.dataset.token;
      if (token !== undefined && tokens[tokens.length - 1] !== token) tokens.push(token);
    };
    new MutationObserver(note).observe(stage, { attributes: true });
  });

  // Hold the button as a person does: press, speak, let go.
  const box = await page.locator('#talk').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('#talk')?.dataset.state === 'listening');
  check(true, 'holding the button starts listening');
  await page.waitForTimeout(HOLD_MS);
  const level = await page.evaluate(() => parseFloat(document.querySelector('.meter-fill')?.style.width ?? '0'));
  check(level > 0, `the level meter moves with the voice (${level} %)`);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'voice-1-listening.png') });
  await page.mouse.up();

  await page.waitForFunction(() => (document.querySelector('#speak-glosses')?.children.length ?? 0) > 0, null, { timeout: 60_000 });
  const heard = sent && measure(sent);
  check(Boolean(heard), 'the app sends a WAV recording to /api/stt');
  if (heard) {
    check(heard.seconds > HOLD_MS / 1000 - 1.2, `the recording lasts as long as the button was held (${heard.seconds.toFixed(1)} s)`);
    check(heard.level > 0.005, `the recording carries the voice, not silence (level ${heard.level.toFixed(3)})`);
  }

  const sentence = (await page.textContent('#speak-sentence')) ?? '';
  const words = plain(SENTENCE).split(/\s+/).filter((word) => word.length > 3);
  const found = words.filter((word) => plain(sentence).includes(word));
  check(found.length >= Math.ceil(words.length / 2), `the sentence heard is on screen («${sentence.trim()}»)`);

  const labels = await page.locator('#speak-glosses .gloss').allTextContents();
  check(labels.length > 0, `it becomes glosses (${labels.join(' ')})`);

  await page.waitForFunction(() => window.__seen.states.includes('playing'), null, { timeout: 60_000 });
  if (SHOTS) {
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(SHOTS, 'voice-2-signing.png') });
  }
  await page.waitForFunction(() => {
    const { states } = window.__seen;
    return states.includes('playing') && states[states.length - 1] === 'idle';
  }, null, { timeout: 120_000 });
  const seen = await page.evaluate(() => window.__seen);
  check(seen.tokens.length === labels.length, `the 3D avatar signs every gloss in turn (${seen.tokens.length}/${labels.length})`);

  const time = ((await page.textContent('#total-time')) ?? '').trim();
  check(/^\d+,\d s$/.test(time), `the time from the end of the sentence to the first sign is shown (${time})`);
  check(((await page.textContent('#history')) ?? '').includes(sentence.trim()), 'the sentence goes into the history');
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
}

try {
  const server = run('uv', ['run', 'uvicorn', 'app.main:app', '--port', String(API_PORT)], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PONT_DATA_DIR: join(workDir, 'data'),
      PONT_BUILD_LEXICON: '0',
      ...(LIVE ? {} : { PONT_OFFLINE: '1' }),
    },
  });
  const web = run('npx', ['vite', '--host', '127.0.0.1'], {
    cwd: WEB_DIR,
    env: { ...process.env, PONT_API: API, PONT_WEB_PORT: String(WEB_PORT) },
  });
  await waitFor(`${API}/api/health`, server, 'server');
  await waitFor(BASE, web, 'web');
  await voiceToSigns();
} catch (error) {
  failures++;
  console.error(error);
} finally {
  // With a shell on Windows, kill() would leave vite and uvicorn running: end the whole tree.
  children.forEach((child) => (process.platform === 'win32'
    ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    : child.kill()));
  rmSync(workDir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll checks passed' : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
