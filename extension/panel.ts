import { createAvatar } from '../web/src/avatar';
import type { AvatarPlayer, GlossToken } from '../web/src/contracts';
import { preferenceKey, preferences, rateForCue, server, serverRequest } from './core.mjs';
import './panel.css';

type Cue = {
  kind: 'cue'; text: string; source: 'captions' | 'audio'; timestamp: number; cadence: number; videoRate: number;
};
type Translation = { cue: Cue; tokens: GlossToken[] };
type Message = Cue | { kind: 'reset' } | { kind: 'status'; text: string; mode: string };
type Display = '2d' | '3d';
type Layer = { mode: Display; element: HTMLElement; avatar: AvatarPlayer };

declare const chrome: {
  runtime: {
    connect(info: { name: string }): {
      onMessage: { addListener(listener: (message: Message) => void): void };
      onDisconnect: { addListener(listener: () => void): void };
    };
  };
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>> };
    onChanged: { addListener(listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void };
  };
};

const stage = document.querySelector<HTMLElement>('#avatar')!;
const status = document.querySelector<HTMLElement>('#status')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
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
let pending: Cue | null = null;
let ready: Translation | null = null;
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

async function translateLatest() {
  if (translating) return;
  translating = true;
  try {
    while (pending) {
      const current: Cue = pending;
      const run = generation;
      const abort = new AbortController();
      pending = null;
      translation = abort;
      try {
        const response: { glosses?: GlossToken[]; unknown?: string[] } = await serverRequest('/api/cat2gloss', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: current.text }), signal: abort.signal,
        });
        if (run !== generation) continue;
        const tokens = response.glosses?.length
          ? response.glosses : (response.unknown ?? []).map(label => ({ id: '', label }));
        if (!tokens.length) {
          if (!running) setStatus('El servidor no ha trobat signes per a aquest tros.');
          continue;
        }
        ready = { cue: current, tokens };
        void playLatest();
      } catch (error) {
        if (run === generation && !abort.signal.aborted) {
          setStatus(error instanceof Error ? error.message : 'No s’ha pogut traduir aquest tros.', true);
        }
      } finally {
        if (translation === abort) translation = null;
      }
    }
  } finally {
    translating = false;
  }
}

async function playLatest() {
  if (running) return;
  running = true;
  try {
    while (ready) {
      const current: Translation = ready;
      const { cue, tokens } = current;
      const player = choosePlayer();
      const run = generation;
      const speed = rateForCue(settings.speed, tokens.length, cue.cadence, cue.videoRate, Date.now() - cue.timestamp);
      ready = null;
      caption.textContent = cue.text;
      showGlosses(tokens);
      let started = false;
      await player.play(tokens, { speed, onToken: index => {
        if (run !== generation || index < 0) return;
        const newer = ready as Translation | null;
        if (started && settings.speed === 'auto' && newer && Date.now() - newer.cue.timestamp > 1800) {
          queueMicrotask(() => { if (run === generation) player.stop(); });
          return;
        }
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
    choosePlayer();
    void warmDepth();
  }
}

function reset() {
  generation++;
  translation?.abort();
  pending = null;
  ready = null;
  active.avatar.stop();
  caption.textContent = '';
  showGlosses([]);
  delete stage.dataset.delayMs;
}

const stored = await chrome.storage.local.get(preferenceKey);
settings = preferences(stored[preferenceKey]);
choosePlayer();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[preferenceKey]) return;
  settings = preferences(changes[preferenceKey].newValue);
  if (!running) {
    choosePlayer();
    void warmDepth();
  }
});

const port = chrome.runtime.connect({ name: 'pont-panel' });
port.onMessage.addListener(message => {
  if (message.kind === 'reset') { reset(); return; }
  if (message.kind === 'status') { setStatus(message.text); return; }
  pending = message;
  void translateLatest();
});
port.onDisconnect.addListener(() => {
  reset();
  setStatus('PONT està aturat en aquesta pestanya.');
});
window.addEventListener('pagehide', () => {
  closed = true;
  reset();
  depthReady.disconnect();
  flat.avatar.destroy();
  disposeDepth();
  window.fetch = nativeFetch;
}, { once: true });
