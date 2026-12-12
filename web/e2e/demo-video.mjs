// Lane B: the demo sentence (public/sign-model/demo.mp4) is read right, round after round.
//
// The video is dictionary signs joined by ml/demo_video.py; the page reads it instead of the camera
// (`?video=`), with no server: MediaPipe and the sign model run inside the page, as on the public site.
// Every round of the loop has to give exactly the signs of demo.json, in order.
//
// The page reads the file frame by frame on the film's own clock (capture/mediapipe.ts), so the
// reading does not depend on how fast the computer is: every round must be cut at the same frames.
//
//   PONT_E2E_GPU      1 = MediaPipe on the real GPU (Metal); without it, MediaPipe on the CPU (same reading, slower)
//   PONT_E2E_CPU      slow the page's CPU this many times (4 = a slow laptop), as DevTools does
//   PONT_E2E_ROUNDS   rounds of the video to watch (default 3)
//   PONT_E2E_VIDEO    another file under public/ (default sign-model/demo.mp4, with demo.json beside it)
//   PONT_E2E_DUMP     file to write every cut to (what the model answered), to choose the signs of the sentence
//   PONT_CHROMIUM     path to a Chromium, when Playwright's own is not installed
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_PORT = 5189;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const GPU = process.env.PONT_E2E_GPU === '1';
const ROUNDS = Number(process.env.PONT_E2E_ROUNDS ?? 3);
const SLOWDOWN = Number(process.env.PONT_E2E_CPU ?? 1);
const VIDEO = process.env.PONT_E2E_VIDEO ?? 'sign-model/demo.mp4';
const INFO = join(WEB_DIR, 'public', VIDEO.replace(/\.mp4$/, '.json'));
/** Under this many landmark frames per second the page loses the hands: the model is not judged. */

let failures = 0;
function check(ok, message) {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${message}`);
}

if (!existsSync(join(WEB_DIR, 'public', VIDEO)) || !existsSync(INFO)) {
  console.log(`Skipped: no ${VIDEO} with its .json (uv run --project server python ml/demo_video.py <signs>)`);
  process.exit(0);
}
const expected = JSON.parse(readFileSync(INFO, 'utf8')).glosses;
console.log(`The demo video is read as ${expected.join(' ')} (${ROUNDS} rounds; ${GPU ? 'GPU' : 'CPU'}${SLOWDOWN > 1 ? `; CPU slowed ×${SLOWDOWN}` : ''})`);

const web = spawn('npx', ['vite', '--host', '127.0.0.1'], {
  cwd: WEB_DIR, stdio: 'ignore', shell: process.platform === 'win32',
  // Built as the public site is: no server to ask, the page does everything.
  env: { ...process.env, PONT_WEB_PORT: String(WEB_PORT), PONT_API: 'http://127.0.0.1:9', VITE_PONT_STATIC: 'true' },
});
let browser = null;
try {
  for (let attempt = 0; ; attempt++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (attempt > 120) throw new Error('the web server did not start');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  browser = await chromium.launch({
    executablePath: process.env.PONT_CHROMIUM || undefined,
    args: GPU
      ? ['--use-gl=angle', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  if (SLOWDOWN > 1) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: SLOWDOWN });
  }
  const errors = [];
  const sent = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('request', (request) => {
    if (request.method() !== 'GET') sent.push(`${request.method()} ${request.url().split('?')[0]}`);
  });
  await page.goto(`${BASE}/?video=${VIDEO}${GPU ? '' : '&delegate=CPU'}#/provar`);
  await page.waitForFunction(() => ['rest', 'signing'].includes(window.__pontRecognizer?.status), null, { timeout: 90_000 });
  const wanted = expected.length * ROUNDS;
  try {
    await page.waitForFunction((count) => (window.__pontRecognizer?.history?.length ?? 0) >= count, wanted, { timeout: (60_000 + wanted * 12_000) * Math.max(1, SLOWDOWN) * (GPU ? 1 : 6) });
  } catch {
    // Fewer cuts than signs: reported below.
  }
  // Half a round more, to catch a cut that does not belong to any sign.
  await page.waitForTimeout(3000);
  const seen = await page.evaluate(() => ({
    fps: window.__pontRecognizer?.fps ?? 0,
    history: (window.__pontRecognizer?.history ?? []).map((cut) => ({ ms: Math.round(cut.ms), top: cut.answer?.top ?? String(cut.answer), confidence: cut.answer?.confidence ?? 0, gloss: cut.answer?.gloss ?? null })),
  }));
  if (process.env.PONT_E2E_DUMP) writeFileSync(process.env.PONT_E2E_DUMP, JSON.stringify({ expected, rounds: ROUNDS, ...seen }));
  const rounds = [];
  for (let start = 0; start + expected.length <= seen.history.length && rounds.length < ROUNDS; start += expected.length) {
    rounds.push(seen.history.slice(start, start + expected.length));
  }
  rounds.forEach((round, index) => console.log(`  info  round ${index + 1}: ${round.map((cut) => `${cut.top} ${cut.confidence}${cut.gloss ? '' : ' (unsure)'}`).join(', ')}`));
  const right = rounds.filter((round) => round.every((cut, index) => cut.top === expected[index])).length;
  check(rounds.length === ROUNDS, `the page cuts one movement per sign (${seen.history.length} cuts for ${wanted} signs)`);
  check(right === ROUNDS, `every round reads ${expected.join(' ')} (${right} of ${ROUNDS})`);
  const sure = rounds.flat().filter((cut) => cut.gloss).length;
  check(sure === rounds.flat().length, `every sign is above the model's threshold (${sure} of ${rounds.flat().length})`);
  const lengths = rounds.map((round) => round.map((cut) => cut.ms).join(' '));
  check(new Set(lengths).size <= 1, `every round is cut at the same frames, however fast the computer (${[...new Set(lengths)].join(' | ')} ms)`);
  // MediaPipe's own library reports usage to Google (odml.pa.googleapis.com): no video, no landmarks, but worth knowing.
  const ours = sent.filter((request) => request.includes(BASE));
  const others = [...new Set(sent.filter((request) => !request.includes(BASE)))];
  check(ours.length === 0, `the page sends nothing to its own site (${ours.join(', ') || 'no requests but GET'})`);
  if (others.length) console.log(`  info  third-party requests: ${others.join(', ')}`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (error) {
  failures++;
  console.log(`  FAIL  ${error.message}`);
} finally {
  await browser?.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(web.pid), '/t', '/f'], { stdio: 'ignore' });
  else web.kill();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
