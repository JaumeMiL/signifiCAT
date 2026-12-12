import { createAvatar } from '../web/src/avatar';
import type { AvatarPlayer, GlossToken } from '../web/src/contracts';
import { preferenceKey, preferences, rateForCue, server, serverRequest, trimLiveQueue } from './core.mjs';
import './panel.css';

type Cue = {
  kind: 'cue'; text: string; source: 'captions' | 'audio'; timestamp: number; cadence: number; videoRate: number;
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
      postMessage(message: { kind: 'hold'; hold: boolean }): void;
    };
  };
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(value: Record<string, unknown>): Promise<void> };
    onChanged: { addListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void };
  };
};

const stage = document.querySelector<HTMLElement>('#avatar')!;
const status = document.querySelector<HTMLElement>('#status')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const sync = document.querySelector<HTMLButtonElement>('#sync')!;
const skippedLabel = document.querySelector<HTMLElement>('#skipped')!;
const glosses = document.querySelector<HTMLOListElement>('#glosses')!;
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => typeof input === 'string' && input.startsWith('/api/')
  ? nativeFetch(server + input, init) : nativeFetch(input, init);

let settings = preferences(undefined);
let depth: Layer | null = null;
let loadingDepth = false;
let unavailableDepth = false;
let closed = false;
let rendered = false;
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

function showGlosses(tokens: GlossToken[]) {
  glosses.replaceChildren(...tokens.map(token => {
    const item = document.createElement('li');
    item.textContent = token.label || token.id;
    return item;
  }));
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

const flat = createLayer('2d', createAvatar);
let active = flat;

function disposeDepth() {
  depth?.avatar.destroy();
  depth?.element.remove();
  depth = null;
}

function choosePlayer() {
  const state = depth?.element.dataset.avatar;
  active = depth && settings.display === '3d' && (state === 'idle' || state === 'playing') ? depth : flat;
  flat.element.toggleAttribute('data-visible', active === flat);
  depth?.element.toggleAttribute('data-visible', active === depth);
  flat.element.setAttribute('aria-hidden', String(active !== flat));
  depth?.element.setAttribute('aria-hidden', String(active !== depth));
  stage.dataset.display = active.mode;
  if (settings.display === '2d') disposeDepth();
  return active.avatar;
}

const depthReady = new MutationObserver(() => {
  if (depth?.element.dataset.avatar === 'error') {
    unavailableDepth = true;
    disposeDepth();
  }
  if (!running) choosePlayer();
});

async function warmDepth() {
  if (!rendered || settings.display !== '3d' || depth || loadingDepth || unavailableDepth || closed) return;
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
  }
}

function setHold(hold: boolean) {
  if (!connected || holding === hold) return;
  holding = hold;
  port.postMessage({ kind: 'hold', hold });
}

function updateHold() {
  setHold(!closed && settings.sync === 'pause' && (running || queue.length > 0));
}

function showSkipped() {
  skippedLabel.hidden = skipped === 0;
  skippedLabel.textContent = skipped === 1 ? '1 fragment omès en directe' : `${skipped} fragments omesos en directe`;
}

function trimQueue() {
  if (settings.sync !== 'live') return;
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
      if (!tokens.length) {
        setStatus('El servidor no ha trobat signes per a aquest tros.');
        continue;
      }
      const player = choosePlayer();
      const run = generation;
      const speed = rateForCue(settings.speed, tokens.length, cue.cadence, cue.videoRate, settings.sync);
      stage.dataset.speed = String(speed);
      caption.textContent = cue.text;
      showGlosses(tokens);
      let started = false;
      await player.play(tokens, { speed, onToken: index => {
        if (run !== generation || index < 0) return;
        for (const [i, node] of Array.from(glosses.children).entries()) node.toggleAttribute('data-current', i === index);
        if (started) return;
        started = true;
        rendered = true;
        stage.dataset.delayMs = String(Math.max(0, Date.now() - cue.timestamp));
        const source = cue.source === 'captions' ? 'Subtítols' : 'Àudio';
        setStatus(active.mode === '2d' && settings.display === '3d' && !unavailableDepth
          ? source + ' · Preparant el 3D' : source);
      } });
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
  active.avatar.stop();
  caption.textContent = '';
  showGlosses([]);
  delete stage.dataset.delayMs;
}

const stored = await chrome.storage.local.get(preferenceKey);
settings = preferences(stored[preferenceKey]);
choosePlayer();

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
  flat.avatar.destroy();
  disposeDepth();
  window.fetch = nativeFetch;
}, { once: true });
