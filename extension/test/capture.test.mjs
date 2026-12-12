import assert from 'node:assert/strict';
import test from 'node:test';

test('subtitles take priority over tab audio, which stops when subtitles appear again', async t => {
  const handlers = {};
  const actions = [];
  const base = 'chrome-extension://fixture/';
  t.mock.method(Date, 'now', () => now);
  let now = 1000;

  const listener = key => ({ addListener: fn => { handlers[key] = fn; } });
  globalThis.chrome = {
    action: { setBadgeText: async () => {} },
    tabs: { sendMessage: async (_id, message) => { if (message.kind === 'pont-hold') actions.push(message); }, onRemoved: listener('remove'), onUpdated: listener('update') },
    runtime: {
      onConnect: listener('connect'), onMessage: listener('video'), getURL: path => base + path,
      getContexts: async () => [{}],
      sendMessage: async message => { actions.push(message); return { ok: true }; },
    },
    tabCapture: {
      getMediaStreamId: async ({ targetTabId }) => { actions.push({ targetTabId }); return 'stream'; },
    },
  };
  t.after(() => { delete globalThis.chrome; });
  Date.now(); // The clock is controlled before loading the service worker.
  await import('../background.mjs');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const tab = { id: 21, url: 'https://www.youtube.com/watch?v=fixture' };
  const sender = { tab, url: tab.url, frameId: 0 };
  const tick = options => handlers.video({ kind: 'pont-video', playing: true, ...options }, sender);
  const popup = { url: base + 'popup.html' };
  const command = message => new Promise(resolve => handlers.video(message, popup, resolve));
  assert.deepEqual(await command({ kind: 'pont-state', tabId: tab.id }), { active: false });
  assert.deepEqual(await command({ kind: 'pont-toggle', tab }), { active: true });
  assert.deepEqual(await command({ kind: 'pont-state', tabId: tab.id }), { active: true });

  tick({ captionTrack: true });
  now = 2100;
  tick({ captionTrack: true });
  await flush();
  assert.equal(actions.length, 0, 'a native track has a short grace period for its first cue');

  now = 3900;
  tick({ captionTrack: true });
  await flush();
  assert.deepEqual(actions, [
    { targetTabId: 21 }, { target: 'audio', kind: 'start', tabId: 21, capture: 1, streamId: 'stream' },
  ], 'an empty track must not suppress audio indefinitely');

  handlers.video({ kind: 'audio-result', tabId: 21, capture: 1, error: 'Temporary transcription error' },
    { url: base + 'offscreen.html' });
  await flush();
  assert.equal(actions.length, 2, 'a transcription failure keeps the capture running');

  tick({ caption: 'Bon dia' });
  await flush();
  assert.deepEqual(actions.at(-1), { target: 'audio', kind: 'stop', tabId: 21, capture: 1 });

  now = 7000;
  tick({ captionTrack: false });
  await flush();
  assert.equal(actions.length, 3, 'a short gap between real cues keeps the subtitle source');

  now = 8200;
  tick({ captionTrack: false });
  await flush();
  assert.deepEqual(actions.at(-1), { target: 'audio', kind: 'start', tabId: 21, capture: 2, streamId: 'stream' });
  const panel = {
    name: 'pont-panel', sender: { tab, url: base + 'panel.html' }, postMessage() {},
    onMessage: listener('panelMessage'), onDisconnect: listener('panelclose'),
  };
  handlers.connect(panel);
  handlers.panelMessage({ kind: 'hold', hold: true });
  assert.deepEqual(actions.at(-1), { kind: 'pont-hold', hold: true });
  tick({ playing: false, held: true });
  assert.deepEqual(actions.at(-1), { kind: 'pont-hold', hold: true }, 'a pause due to signing keeps tab audio connected');

  handlers.panelclose();
  assert.deepEqual(actions.at(-1), { kind: 'pont-hold', hold: false });
  handlers.video({ kind: 'pont-close' }, sender);
});
