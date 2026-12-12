import type { AvatarPlayer, GlossToken } from '../web/src/contracts';
import { samples } from './samples.mjs';
import { record } from './history.mjs';

const stage = document.querySelector<HTMLElement>('#avatar')!;
const play = document.querySelector<HTMLButtonElement>('#play')!;
const listen = document.querySelector<HTMLButtonElement>('#listen')!;
const phrase = document.querySelector<HTMLSelectElement>('#phrase')!;
const hints = document.querySelector<HTMLElement>('#hint')!;
const glosses = document.querySelector<HTMLOListElement>('#glosses')!;
const nativeFetch = window.fetch.bind(window);
const clipsBase = new URL('./demo-clips/', document.baseURI);

window.fetch = (input, init) => {
  if (input === '/api/clips') return nativeFetch(new URL('index.json', clipsBase), init);
  if (typeof input === 'string' && input.startsWith('/api/clips/')) {
    return nativeFetch(new URL(input.slice('/api/clips/'.length) + '.json', clipsBase), init);
  }
  return nativeFetch(input, init);
};

let avatar: AvatarPlayer | null = null;
let boot: Promise<AvatarPlayer> | null = null;
let run = 0;
let working = false;
let using2D = false;

async function getPlayer(): Promise<AvatarPlayer> {
  if (avatar) return avatar;
  if (!boot) {
    boot = (async () => {
      try {
        const { createAvatar3d } = await import('../web/src/avatar3d');
        return createAvatar3d(stage);
      } catch {
        const { createAvatar } = await import('../web/src/avatar');
        using2D = true;
        return createAvatar(stage);
      }
    })();
  }
  try {
    avatar = await boot;
    return avatar;
  } finally {
    boot = null;
  }
}

async function switchTo2D() {
  if (using2D) return;
  using2D = true;
  avatar?.destroy();
  const { createAvatar } = await import('../web/src/avatar');
  avatar = createAvatar(stage);
}

function show(tokens = samples[Number(phrase.value)].glosses) {
  glosses.replaceChildren(...tokens.map(label => {
    const li = document.createElement('li');
    li.textContent = label;
    return li;
  }));
}

function stop() {
  run++;
  working = false;
  avatar?.stop();
  show();
  play.textContent = 'Reprodueix';
}

async function sign(kind: 'sample' | 'mic', speechEnd: number | null = null) {
  const sample = samples[Number(phrase.value)];
  const tokens: GlossToken[] = sample.glosses.map((label: string) => ({ id: label, label }));
  const current = ++run;
  let counted = false;
  working = true;
  play.textContent = 'Atura';
  hints.textContent = 'Preparant l’avatar…';
  show(sample.glosses);
  const onToken = (index: number) => {
    if (run !== current || index < 0) return;
    Array.from(glosses.children, (node, i) => node.toggleAttribute('data-current', i === index));
    hints.textContent = using2D ? 'Ho diu en llengua de signes amb l’avatar 2D.' : 'Ho diu en llengua de signes catalana.';
    if (counted) return;
    counted = true;
    record({
      phrase: sample.phrase, kind, glosses: tokens.length,
      spelled: tokens.filter(token => !avatar?.has(token.id)).length,
      delay: speechEnd === null ? null : Math.max(0, performance.now() - speechEnd),
    });
  };
  try {
    const player = await getPlayer();
    if (run !== current) return;
    await player.play(tokens, { onToken });
    if (run === current && !counted && stage.dataset.avatar === 'error' && !using2D) {
      await switchTo2D();
      if (run !== current || !avatar) return;
      await avatar.play(tokens, { onToken });
    }
    if (run === current) hints.textContent = counted ? 'Frase reproduïda.' : 'No s’ha pogut reproduir la frase.';
  } catch {
    if (run === current) hints.textContent = 'No s’ha pogut carregar l’avatar. Torna-ho a provar.';
  } finally {
    if (run === current) stop();
  }
}

play.addEventListener('click', () => {
  if (working) { stop(); hints.textContent = 'Reproducció aturada.'; }
  else void sign('sample');
});
phrase.addEventListener('change', () => { stop(); hints.textContent = 'Frase preparada.'; });
show();

interface Recognition {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onspeechend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
}
const browser = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
const key = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/gu, ' ').trim();

if (!Recognizer) {
  listen.disabled = true;
  listen.title = 'El navegador no té reconeixement de veu per a aquesta demostració.';
} else {
  listen.addEventListener('click', () => {
    const speech = new Recognizer();
    speech.lang = 'ca-ES';
    let endedAt: number | null = null;
    listen.disabled = true;
    hints.textContent = 'Digues una de les frases de la llista.';
    speech.onspeechend = () => { endedAt = performance.now(); };
    speech.onend = () => { listen.disabled = false; };
    speech.onerror = event => {
      listen.disabled = false;
      hints.textContent = event.error === 'not-allowed'
        ? 'Cal permís del micròfon per provar la veu.'
        : 'No hem entès la frase. També pots prémer Reprodueix.';
    };
    speech.onresult = event => {
      const transcript = event.results[0]?.[0]?.transcript ?? '';
      const found = samples.findIndex(sample => key(sample.phrase) === key(transcript));
      if (found < 0) { hints.textContent = 'Prova dient una de les tres frases seleccionables.'; return; }
      stop();
      phrase.value = String(found);
      void sign('mic', endedAt);
    };
    try { speech.start(); } catch { listen.disabled = false; hints.textContent = 'No s’ha pogut obrir el micròfon.'; }
  });
}
