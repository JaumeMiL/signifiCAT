import { createAvatar } from '../web/src/avatar';
import type { AvatarPlayer, GlossToken } from '../web/src/contracts';
import { preferenceKey, preferences, rateForCue, server, serverRequest, trimLiveQueue, wordsForSigns } from './core.mjs';
import './panel.css';

type Cue = {
  kind: 'cue'; text: string; source: 'captions' | 'audio' | 'text'; timestamp: number; cadence: number; videoRate: number;
};
type QueuedCue = { cue: Cue; receivedAt: number; tokens?: GlossToken[] };
type Message = Cue | { kind: 'reset' } | { kind: 'status'; text: string; mode: string };
type Display = '2d' | '3d';
type Layer = { mode: Display; element: HTMLElement; avatar: AvatarPlayer };

declare const chrome: {
  runtime: {
    connect(info: { name: string }): {
      onMessage: { addListener(listener: (message: Message) => void): void };
      onDisconnect: { addListener(listener: () => void): void };
      postMessage(message: { kind: 'hold'; hold: boolean } | { kind: 'sign'; id: number; words: number[] | null }): void;
    };
  };
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(value: Record<string, unknown>): Promise<void> };
    onChanged: { addListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void };
  };
};

const stage = document.querySelector<HTMLElement>('#avatar')!;
const status = document.querySelector<HTMLElement>('#status')!;
const sync = document.querySelector<HTMLButtonElement>('#sync')!;
const skippedLabel = document.querySelector<HTMLElement>('#skipped')!;
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => typeof input === 'string' && input.startsWith('/api/')
  ? nativeFetch(server + input, init) : nativeFetch(input, init);

let settings = preferences(undefined);
let depth: Layer | null = null;
let loadingDepth = false;
let unavailableDepth = false;
let closed = false;
const queue: QueuedCue[] = [];
let skipped = 0;
let holding = false;
let connected = true;
let translating = false;
let running = false;
let translation: AbortController | null = null;
let generation = 0;

function setStatus(text: string, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function createLayer(mode: Display, factory: (element: HTMLElement) => AvatarPlayer): Layer {
  const element = document.createElement('div');
  element.className = 'player';
  element.setAttribute('aria-hidden', 'true');
  stage.append(element);
  try {
    return { mode, element, avatar: factory(element) };
  } catch (error) {
    element.remove();
    throw error;
  }
}

// The 3D interpreter comes first; the 2D one is made only if the 3D one cannot run or is switched off.
let flat: Layer | null = null;
let active: Layer | null = null;
function ensureFlat(): Layer {
  flat ??= createLayer('2d', createAvatar);
  return flat;
}

function disposeDepth() {
  depth?.avatar.destroy();
  depth?.element.remove();
  depth = null;
}

function choosePlayer() {
  if (settings.display === '2d') disposeDepth();
  active = depth && settings.display === '3d' && !unavailableDepth ? depth : ensureFlat();
  flat?.element.toggleAttribute('data-visible', active === flat);
  depth?.element.toggleAttribute('data-visible', active === depth);
  flat?.element.setAttribute('aria-hidden', String(active !== flat));
  depth?.element.setAttribute('aria-hidden', String(active !== depth));
  stage.dataset.display = active.mode;
  return active.avatar;
}

/** Before the first phrase, give the 3D interpreter time to load instead of showing the 2D one. */
function depthLoaded(timeoutMs = 20000): Promise<void> {
  const ready = () => ['idle', 'playing', 'error'].includes(depth?.element.dataset.avatar ?? 'error');
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => (ready() || Date.now() - started > timeoutMs || closed ? resolve() : setTimeout(check, 100));
    check();
  });
}

const depthReady = new MutationObserver(() => {
  if (depth?.element.dataset.avatar === 'error') {
    unavailableDepth = true;
    disposeDepth();
  }
  if (!running) choosePlayer();
});

async function warmDepth() {
  if (settings.display !== '3d' || depth || loadingDepth || unavailableDepth || closed) return;
  loadingDepth = true;
  try {
    const { createAvatar3d } = await import('../web/src/avatar3d');
    if (closed || settings.display !== '3d') return;
    depth = createLayer('3d', createAvatar3d);
    depthReady.observe(depth.element, { attributes: true, attributeFilter: ['data-avatar'] });
  } catch {
    unavailableDepth = true;
  } finally {
    loadingDepth = false;
    if (!running) choosePlayer();
  }
}

function setHold(hold: boolean) {
  if (!connected || holding === hold) return;
  holding = hold;
  port.postMessage({ kind: 'hold', hold });
}

/** Tells the page which words of a selected sentence are being signed; null when the sentence is over. */
function showReading(id: number, words: number[] | null) {
  if (connected) port.postMessage({ kind: 'sign', id, words });
}

function updateHold() {
  setHold(!closed && settings.sync === 'pause' && (running || queue.length > 0));
}

function showSkipped() {
  skippedLabel.hidden = skipped === 0;
  skippedLabel.textContent = skipped === 1 ? '1 fragment omès en directe' : `${skipped} fragments omesos en directe`;
}

function trimQueue() {
  // Selected text is signed whole; only a live video drops phrases that wait too long.
  if (settings.sync !== 'live' || queue.some(entry => entry.cue.source === 'text')) return;
  const count = trimLiveQueue(queue);
  if (!count) return;
  skipped += count;
  showSkipped();
}

async function translateLatest() {
  if (translating) return;
  translating = true;
  try {
    while (!closed) {
      trimQueue();
      const current = queue.find(entry => !entry.tokens);
      if (!current) break;
      const run = generation;
      const abort = new AbortController();
      translation = abort;
      try {
        const response: { glosses?: GlossToken[]; unknown?: string[] } = await serverRequest('/api/cat2gloss', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: current.cue.text }), signal: abort.signal,
        });
        if (run !== generation || !queue.includes(current)) continue;
        current.tokens = response.glosses?.length
          ? response.glosses : (response.unknown ?? []).map(label => ({ id: '', label }));
        void playLatest();
      } catch (error) {
        if (run === generation && !abort.signal.aborted) {
          const index = queue.indexOf(current);
          if (index >= 0) queue.splice(index, 1);
          setStatus(error instanceof Error ? error.message : 'No s’ha pogut traduir aquest tros.', true);
          void playLatest();
        }
      } finally {
        if (translation === abort) translation = null;
      }
    }
  } finally {
    translating = false;
    updateHold();
  }
}

async function playLatest() {
  if (running) return;
  running = true;
  updateHold();
  try {
    while (!closed) {
      trimQueue();
      const current = queue[0];
      if (!current?.tokens) break;
      queue.shift();
      const { cue, tokens } = current;
      if (!tokens.length) continue;
      if (settings.display === '3d' && !unavailableDepth) {
        if (!depth) await warmDepth();
        await depthLoaded();
      }
      const player = choosePlayer();
      const run = generation;
      const speed = rateForCue(settings.speed, tokens.length, cue.cadence, cue.videoRate, settings.sync);
      stage.dataset.speed = String(speed);
      let started = false;
      // Selected text only: the page marks the words of the sign being made. Never for a video.
      const words = cue.source === 'text' ? wordsForSigns(cue.text, tokens) : null;
      if (words) showReading(cue.timestamp, []);
      await player.play(tokens, { speed, onToken: index => {
        if (run !== generation || index < 0) return;
        if (words) showReading(cue.timestamp, words[index] ?? []);
        if (started) return;
        started = true;
        stage.dataset.delayMs = String(Math.max(0, Date.now() - cue.timestamp));
      } });
      if (words && run === generation) showReading(cue.timestamp, null);
    }
  } finally {
    running = false;
    if (!closed) {
      choosePlayer();
      void warmDepth();
    }
    updateHold();
  }
}

function reset() {
  generation++;
  translation?.abort();
  queue.length = 0;
  skipped = 0;
  showSkipped();
  setHold(false);
  showReading(0, null);
  active?.avatar.stop();
  delete stage.dataset.delayMs;
}

const stored = await chrome.storage.local.get(preferenceKey);
settings = preferences(stored[preferenceKey]);
if (settings.display === '3d') void warmDepth();
else choosePlayer();

const port = chrome.runtime.connect({ name: 'pont-panel' });
sync.setAttribute('aria-pressed', String(settings.sync === 'pause'));
sync.addEventListener('click', () => {
  const next = settings.sync === 'pause' ? 'live' : 'pause';
  void chrome.storage.local.set({ [preferenceKey]: { ...settings, sync: next } });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[preferenceKey]) return;
  settings = preferences(changes[preferenceKey].newValue);
  sync.setAttribute('aria-pressed', String(settings.sync === 'pause'));
  trimQueue();
  updateHold();
  if (!running) {
    choosePlayer();
    void warmDepth();
  }
});

port.onMessage.addListener(message => {
  if (message.kind === 'reset') { reset(); return; }
  if (message.kind === 'status') { setStatus(message.text); return; }
  queue.push({ cue: message, receivedAt: Date.now() });
  trimQueue();
  updateHold();
  void translateLatest();
});
port.onDisconnect.addListener(() => {
  connected = false;
  reset();
  setStatus('signifiCAT està aturat en aquesta pestanya.');
});
window.addEventListener('pagehide', () => {
  closed = true;
  reset();
  depthReady.disconnect();
  flat?.avatar.destroy();
  disposeDepth();
  window.fetch = nativeFetch;
}, { once: true });
