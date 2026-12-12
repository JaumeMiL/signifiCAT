// Integration check of an unpacked build in Chromium for Testing, using synthetic caption tracks.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../web/node_modules/playwright/index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(join(tmpdir(), 'pont-extension-test-'));
const installed = join(temp, 'extension');
const api = 'http://127.0.0.1:18771';
let server;
let browser;

async function eventually(check, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for the test fixture.');
}

try {
  await cp(join(root, 'extension', 'dist'), installed, { recursive: true });
  const workerFile = join(installed, 'background.mjs');
  await writeFile(workerFile, (await readFile(workerFile, 'utf8')) + '\nglobalThis.activateFixture = activate; globalThis.sessionsFixture = sessions;\n');
  for (const relative of ['core.mjs', ...(await readdir(join(installed, 'assets')))
    .filter(file => file.endsWith('.js')).map(file => 'assets/' + file)]) {
    const path = join(installed, relative);
    await writeFile(path, (await readFile(path, 'utf8')).replaceAll('http://127.0.0.1:8000', api));
  }

  server = spawn(process.env.PONT_TEST_PYTHON || join(root, 'server', '.venv', 'bin', 'python'),
    ['-m', 'uvicorn', 'app.main:app', '--port', '18771'], {
      cwd: join(root, 'server'), stdio: 'inherit',
      env: { ...process.env, PONT_OFFLINE: '1', PONT_DATA_DIR: join(temp, 'data') },
    });
  await eventually(async () => (await fetch(api + '/api/health')).ok);
  browser = await chromium.launchPersistentContext(join(temp, 'profile'), {
    executablePath: process.env.PONT_TEST_CHROMIUM || undefined,
    args: [
      `--disable-extensions-except=${installed}`, `--load-extension=${installed}`,
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ],
    headless: true,
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const shots = process.env.PONT_TEST_SHOTS;
  const sites = [
    { url: 'https://www.youtube.com/watch?v=pont-fixture', container: 'class="html5-video-player"', caption: 'class="ytp-caption-segment"' },
    { url: 'https://www.tiktok.com/@pont/video/1234', container: 'data-e2e="feed-video"', caption: 'data-e2e="caption-content"' },
    { url: 'https://www.3cat.cat/3cat/pont-fixture/video/1234/', container: 'class="bitmovinplayer-container"', caption: 'class="bmpui-ui-subtitle-label"' },
  ];
  for (const { url, container, caption } of sites) {
    const threeCat = new URL(url).hostname === 'www.3cat.cat';
    const page = await browser.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(url, route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><html lang="ca"><title>PONT al vídeo</title>
        <style>
          body {margin:0;background:#e8eee8;color:#142c2b;font:18px system-ui}
          header {padding:20px 5%;font-weight:750;border-bottom:1px solid #becdc3}
          main {margin:34px 5%;max-width:780px}
          video {display:block;width:100%;height:auto;border-radius:12px;background:#1a3b3a}
          .cue {padding:12px 0;font-weight:650}
          h1 {margin:.3em 0;letter-spacing:-.03em}
          p {max-width:34ch}
        </style>
        <body><header>Vídeo de demostració de PONT</header><main><div ${container}>
          <video width="780" height="438" muted autoplay playsinline></video>
          <div class="cue"><span ${caption}>Hola avui</span></div>
        </div><h1>Un vídeo en català</h1><p>PONT mostra les gloses i els signes al costat del vídeo.</p></main>
        <script>
          const video = document.querySelector('video');
          const canvas = document.createElement('canvas');
          canvas.width = 780; canvas.height = 438;
          const frame = canvas.getContext('2d');
          video.srcObject = canvas.captureStream(12);
          video.play().catch(console.error);
          function draw() {
            frame.fillStyle = '#1a3b3a'; frame.fillRect(0,0,780,438);
            frame.fillStyle = '#c9dcc1'; frame.fillRect(54,63,82,6);
            frame.font = 'bold 55px system-ui'; frame.fillText('Hola, avui.', 52,205);
            frame.font = '24px system-ui'; frame.fillText('Demostració dels subtítols en català',55,254);
            requestAnimationFrame(draw);
          }
          draw();
        </script></body></html>`,
    }));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.bringToFront();
    await page.waitForFunction(() => !document.querySelector('video').paused);
    await worker.evaluate(async threeCat => {
      if (threeCat) await chrome.storage.local.set({ pontPreferences: { display: '2d', speed: 'auto', sync: 'live' } });
    }, threeCat);
    if (!threeCat) {
      await worker.evaluate(async display => {
        await chrome.storage.local.set({ pontPreferences: { display, speed: 1 } });
      }, url.includes('tiktok') ? '2d' : '3d');
    }
    await worker.evaluate(async url => {
      // The fixture does not simulate the permission-granting toolbar click.
      // Chrome exposes the active tab ID here, but hides its URL.
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab) throw new Error('No active fixture tab');
      await globalThis.activateFixture({ id: tab.id, url });
    }, url);
    const panel = await eventually(async () => page.frames().find(frame => frame.url().startsWith('chrome-extension://')));
    const overlay = await page.locator('#pont-video-overlay').boundingBox();
    assert(overlay && overlay.x >= 0 && overlay.y >= 0 && overlay.x + overlay.width <= 1280 && overlay.y + overlay.height <= 800,
      'The extension panel stays inside the video page viewport');
    const avatar = panel.locator('#avatar[data-delay-ms]');
    try {
      await avatar.waitFor({ timeout: 14000 });
    } catch (error) {
      console.error('Estat de la prova:', {
        status: await panel.locator('#status').textContent().catch(() => ''),
        errors,
        video: await page.locator('video').evaluate(video => ({
          paused: video.paused, ended: video.ended, size: [video.clientWidth, video.clientHeight],
        })),
        sessions: await worker.evaluate(() => Array.from(globalThis.sessionsFixture.values(), session => ({
          id: session.id, status: session.status, hasPanel: Boolean(session.panel),
          captionsAt: session.captionsAt, playingSince: session.playingSince, pending: Boolean(session.pending),
        }))),
      });
      throw error;
    }
    assert.equal(await panel.locator('#caption').textContent(), 'Hola avui');
    const delay = Number(await avatar.getAttribute('data-delay-ms'));
    assert(delay < 3000, `First sign after ${delay} ms`);
    assert.deepEqual(errors, []);
    assert.equal(await avatar.getAttribute('data-display'), '2d');
    assert.match(await panel.locator('#glosses').textContent(), /HOLAAVUI/);
    console.log(new URL(url).hostname, 'caption → first sign in', delay, 'ms');
    if (url.includes('youtube')) {
      await panel.locator('#avatar[data-display="3d"]').waitFor({ timeout: 24000 });
      await page.locator('.cue span').evaluate(el => { el.textContent = 'Gràcies'; });
      await panel.getByText('Gràcies', { exact: true }).waitFor();
      await panel.locator('#glosses [data-current]').waitFor({ timeout: 7000 });
      assert.match(await panel.locator('#glosses').textContent(), /GR[ÀA]CIES/i);
      const warmDelay = Number(await avatar.getAttribute('data-delay-ms'));
      assert(warmDelay < 3000, `First 3D sign after ${warmDelay} ms`);
      console.log('youtube.com warm 3D caption → first sign in', warmDelay, 'ms');
    }
    if (threeCat) {
      await panel.locator('#glosses [data-current]').waitFor();
      const phrases = ['Gràcies', 'Bon dia', 'Demà', 'Biblioteca', 'Bona nit', 'Hola', 'Avui', 'Espera', 'Fins demà'];
      const subtitle = page.locator('.bmpui-ui-subtitle-label');
      await page.evaluate(async phrases => {
        const subtitle = document.querySelector('.bmpui-ui-subtitle-label');
        for (const phrase of phrases) {
          subtitle.textContent = phrase;
          await new Promise(resolve => setTimeout(resolve, 330));
        }
      }, phrases);
      await panel.locator('#skipped').waitFor();
      await panel.getByText('Fins demà', { exact: true }).waitFor({ timeout: 12000 });
      assert(Number(await avatar.getAttribute('data-speed')) <= 1.25);
      console.log('3Cat fixture, rapid stream:', await panel.locator('#skipped').textContent(), '· latest phrase kept');
      await panel.locator('#sync').click();
      await panel.locator('#sync[aria-pressed="true"]').waitFor();
      await subtitle.evaluate(node => { node.textContent = 'Moltes gràcies'; });
      await page.waitForFunction(() => document.querySelector('video').paused);
      await panel.getByText('Moltes gràcies', { exact: true }).waitFor();
      assert.equal(await avatar.getAttribute('data-speed'), '1');
      await page.waitForFunction(() => !document.querySelector('video').paused, {}, { timeout: 16000 });
      console.log('3Cat fixture, pause mode: video paused and resumed at signing speed 1×');
    }
    if (shots && !threeCat) {
      await page.waitForTimeout(550);
      await page.screenshot({ path: join(shots, url.includes('tiktok') ? 'tiktok-2d.jpg' : 'youtube-3d.jpg'), quality: 91 });
    }
    await page.close();
  }
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
  await rm(temp, { recursive: true, force: true });
}
