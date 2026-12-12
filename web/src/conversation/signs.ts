import { drawFrame } from '../capture/draw';
import type { RecognizedGloss } from '../contracts';
import { createRecognizer, labelFor, type RecognizerStatus } from '../recognize/index';
import { beep } from '../ui/audio';
import { el } from '../ui/dom';
import { glossesToCatalan, synthesize } from './api';
import { isDemo } from './demo';
import './styles.css';

/** Below this, the page shows the signs and asks "ho he entès bé?" before speaking. */
export const CONFIRM_THRESHOLD = 0.6;
/**
 * The recognizer closes a sentence after 1.5 s of rest, often between two signs of the same sentence.
 * Wait this much longer for another sign before turning the signs into Catalan.
 */
export const SENTENCE_PAUSE_MS = 1200;

/**
 * No server (signifi.cat): no ALIA. The signs, in order, as a plain Catalan sentence:
 * "GOS BUSCAR GRANOTA" → "Gos buscar granota." Honest about being word by word.
 */
export function localSentence(glosses: string[]): string {
  const words = glosses.map((g) => g.toLowerCase().replace(/[-_]+/g, ' ')).join(' ').trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}.` : '';
}

/** The browser's own Catalan voice, when Matxa (the server) is not there. */
function speakLocally(text: string): void {
  const synth = window.speechSynthesis;
  if (!synth) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'ca-ES';
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith('ca'));
  if (voice) utterance.voice = voice;
  synth.cancel();
  synth.speak(utterance);
}

/** The signs of lane B's model (assets/model/model.json), for the palette when no server answers. */
const MODEL_SIGNS: { id: string; label: string }[] = [{"id": "AGRADAR", "label": "AGRADAR"}, {"id": "ARBRE", "label": "ARBRE"}, {"id": "ASSOCIACIO", "label": "ASSOCIACIÓ"}, {"id": "BE", "label": "BÉ"}, {"id": "BITLLES", "label": "BITLLES"}, {"id": "BLAU", "label": "BLAU"}, {"id": "BUSCAR", "label": "BUSCAR"}, {"id": "CASA", "label": "CASA"}, {"id": "CERVOL", "label": "CÉRVOL"}, {"id": "CORRER", "label": "CÓRRER"}, {"id": "DESAPAREIXER", "label": "DESAPARÈIXER"}, {"id": "DINS", "label": "DINS"}, {"id": "DONA", "label": "DONA"}, {"id": "DORMIR", "label": "DORMIR"}, {"id": "DOS", "label": "DOS"}, {"id": "ESCAPAR", "label": "ESCAPAR"}, {"id": "ESCRIURE", "label": "ESCRIURE"}, {"id": "ESPERAR", "label": "ESPERAR"}, {"id": "FI", "label": "FI"}, {"id": "FINESTRA", "label": "FINESTRA"}, {"id": "FINS", "label": "FINS"}, {"id": "GAT", "label": "GAT"}, {"id": "GOS", "label": "GOS"}, {"id": "GRANOTA", "label": "GRANOTA"}, {"id": "HOME", "label": "HOME"}, {"id": "JUGAR", "label": "JUGAR"}, {"id": "LLEVAR-SE", "label": "LLEVAR SE"}, {"id": "MIRAR-PRISMATICS", "label": "MIRAR-PRISMÀTICS"}, {"id": "NIT", "label": "NIT"}, {"id": "NO", "label": "NO"}, {"id": "OCELL", "label": "OCELL"}, {"id": "PASSAT", "label": "PASSAT"}, {"id": "PEDRA", "label": "PEDRA"}, {"id": "PENSAR", "label": "PENSAR"}, {"id": "PERQUE", "label": "PERQUÈ"}, {"id": "PERSEGUIR", "label": "PERSEGUIR"}, {"id": "PORTA", "label": "PORTA"}, {"id": "SEURE", "label": "SEURE"}, {"id": "SI", "label": "SÍ"}, {"id": "SORD", "label": "SORD"}, {"id": "TAMBE", "label": "TAMBÉ"}, {"id": "TRANQUIL", "label": "TRANQUIL"}, {"id": "TRENCAR", "label": "TRENCAR"}, {"id": "TROBAR", "label": "TROBAR"}, {"id": "UN", "label": "UN"}, {"id": "VEURE", "label": "VEURE"}, {"id": "VIDRE", "label": "VIDRE"}, {"id": "VOLAR", "label": "VOLAR"}, {"id": "VOLER", "label": "VOLER"}];

const STATUS_TEXT: Partial<Record<RecognizerStatus, string>> = {
  starting: 'Engegant la càmera…', 'no-camera': 'No hi ha càmera: fes servir els signes de sota',
  'no-model': 'El reconeixement no té model al servidor', error: 'Error de reconeixement',
  classifying: 'Llegint el signe…', calibrating: 'Mans avall i quietes un moment', signing: 'Signant…', rest: 'Signa quan vulguis',
};

/**
 * Lane C: "Signes → Català". The camera reads the signs (lane B's recognizer and model), ALIA-40B turns
 * the glosses into a Catalan sentence and Matxa says it aloud. Without a camera, a palette of signs.
 */
export function mountSigns(root: HTMLElement): () => void {
  const demo = isDemo();
  const camCanvas = el('canvas', { class: 'cam-overlay' });
  const cam = el('div', { class: 'cam signs-cam', id: 'signs-camera' }, camCanvas);
  const recStatus = el('p', { class: 'rec-status', id: 'signs-status', role: 'status' }, demo ? '' : 'Engegant la càmera…');
  const chips = el('div', { class: 'gloss-row', id: 'signs-glosses', 'aria-live': 'polite' });
  const sentence = el('p', { class: 'said hint', id: 'signs-sentence', 'aria-live': 'polite' }, demo ? 'Tria uns signes i aquí sortiran en català' : 'Signa davant la càmera i aquí sortirà en català');
  const confirmBox = el('div', { class: 'confirm', id: 'signs-confirm', hidden: true });
  const speakAgain = el('button', { type: 'button', class: 'ghost small', disabled: true }, '🔊 Torna-ho a dir');
  const undo = el('button', { type: 'button', class: 'ghost small' }, '↶ Desfés');
  const clear = el('button', { type: 'button', class: 'ghost small' }, 'Esborra');
  const translateNow = el('button', { type: 'button', class: 'primary small' }, 'Tradueix');
  const palette = el('div', { class: 'palette signs-palette', hidden: true });
  const paletteToggle = el('button', { type: 'button', class: 'ghost small', 'aria-expanded': 'false' }, 'Sense càmera: tria els signes');

  let stageSection: HTMLElement;
  root.replaceChildren(
    el('main', { class: 'conversation speak signs' },
      stageSection = el('section', { class: 'speak-stage signs-stage' },
        cam,
        el('div', { class: 'speak-caption' }, recStatus),
      ),
      el('section', { class: 'speak-controls' },
        el('h3', { class: 'samples-title' }, 'Signes llegits'),
        chips,
        confirmBox,
        sentence,
        el('div', { class: 'row' }, undo, clear, el('span', { class: 'grow' }), speakAgain, translateNow),
        el('p', { class: 'demo-note' }, demo
          ? 'Demostració pública: tria els signes i signifiCAT els passa a català paraula per paraula. La càmera i la traducció amb ALIA funcionen amb el servidor de signifiCAT.'
          : 'Mans avall i quietes mig segon abans de començar. Un signe, mans avall, i el següent. Experimental: encerta aproximadament la meitat dels signes d’una persona nova.'),
        paletteToggle,
        palette,
      ),
    ),
  );

  let alive = true;
  let pending: (RecognizedGloss & { candidates?: { id: string; label: string }[] })[] = [];
  /** The last classifier answer: its top-4 become buttons when a sign comes in unsure. */
  let lastCandidates: { id: string; label: string }[] = [];
  let lastSentence = '';
  let audio: HTMLAudioElement | null = null;
  let pauseTimer = 0;

  function render(): void {
    chips.replaceChildren(...pending.map((g, index) => {
      const unsure = g.confidence < CONFIRM_THRESHOLD;
      const chip = el('span', {
        class: `gloss${unsure ? ' unsure' : ''}`,
        title: `confiança ${(g.confidence * 100).toFixed(0)} %`,
      }, g.label);
      if (!unsure || !g.candidates || g.candidates.length < 2) return chip;
      // A new signer: the right sign is often among the first four. Let them pick it.
      return el('span', { class: 'gloss-choice' }, chip, ...g.candidates.map((c) => el('button', {
        type: 'button', class: `ghost small candidate${c.id === g.id ? ' on' : ''}`,
        onclick: () => { pending[index] = { id: c.id, label: c.label, confidence: 1 }; render(); },
      }, c.label)));
    }));
  }

  function add(gloss: RecognizedGloss): void {
    clearTimeout(pauseTimer);
    confirmBox.hidden = true;
    const candidates = gloss.confidence < CONFIRM_THRESHOLD && lastCandidates.some((c) => c.id === gloss.id)
      ? lastCandidates : undefined;
    pending.push({ ...gloss, candidates });
    render();
  }

  async function speak(text: string): Promise<void> {
    audio?.pause();
    if (demo) {
      speakLocally(text);
      return;
    }
    try {
      const { value } = await synthesize(text);
      if (!value || !alive) return;
      audio = new Audio(URL.createObjectURL(value));
      void audio.play().catch(() => undefined);
    } catch {
      // The sentence is on screen; the voice is a bonus.
    }
  }

  async function translate(): Promise<void> {
    clearTimeout(pauseTimer);
    if (pending.length === 0) return;
    confirmBox.hidden = true;
    const glosses = pending.map((g) => g.label || g.id);
    sentence.classList.remove('hint');
    sentence.classList.add('working');
    sentence.textContent = '…';
    try {
      const value = demo ? { text: localSentence(glosses) } : (await glossesToCatalan(glosses)).value;
      if (!alive) return;
      lastSentence = value.text;
      sentence.textContent = value.text;
      speakAgain.disabled = false;
      pending = [];
      render();
      await speak(value.text);
    } catch {
      sentence.textContent = 'No s’ha pogut traduir. Comprova la connexió i torna-hi.';
      beep('error');
    } finally {
      sentence.classList.remove('working');
    }
  }

  /** The signer rested: wait a little for another sign, then translate or ask first. */
  function utteranceEnded(): void {
    clearTimeout(pauseTimer);
    if (pending.length === 0) return;
    pauseTimer = window.setTimeout(() => {
      if (!pending.some((g) => g.confidence < CONFIRM_THRESHOLD)) {
        void translate();
        return;
      }
      confirmBox.hidden = false;
      confirmBox.replaceChildren(
        el('span', { class: 'question' }, 'Ho he entès bé?'),
        el('button', { type: 'button', class: 'primary', onclick: () => void translate() }, 'Sí'),
        el('button', { type: 'button', onclick: () => { confirmBox.hidden = true; pending = []; render(); } }, 'No, torna-hi'),
      );
    }, SENTENCE_PAUSE_MS);
  }

  undo.addEventListener('click', () => { pending.pop(); render(); confirmBox.hidden = true; });
  clear.addEventListener('click', () => { pending = []; render(); confirmBox.hidden = true; });
  translateNow.addEventListener('click', () => void translate());
  speakAgain.addEventListener('click', () => { if (lastSentence) void speak(lastSentence); });
  paletteToggle.addEventListener('click', () => {
    palette.hidden = !palette.hidden;
    paletteToggle.setAttribute('aria-expanded', String(!palette.hidden));
  });

  // Signs to tap when there is no camera: the ones lane B's model knows (GET /api/model),
  // or the recognition vocabulary if there is no model. Shift+click marks one as unsure.
  const end = el('button', { type: 'button', class: 'sign-key end', onclick: utteranceEnded }, 'Fi de frase ⏎');
  function fillPalette(signs: { id: string; label: string }[]): void {
    palette.replaceChildren(...signs.map((gloss) => el('button', {
      type: 'button', class: 'sign-key',
      onclick: (event: Event) => add({ id: gloss.id, label: gloss.label, confidence: (event as MouseEvent).shiftKey ? 0.4 : 0.95 }),
    }, gloss.label)), end);
  }
  fillPalette([...MODEL_SIGNS].sort((x, y) => x.label.localeCompare(y.label, 'ca')));
  if (!demo) {
    void fetch('/api/model').then((r) => (r.ok ? r.json() : null)).then((model: { trained?: boolean; classes?: string[]; labels?: Record<string, string> } | null) => {
      if (!alive || !model?.trained || !model.classes?.length) return;
      fillPalette(model.classes.filter((id) => !id.startsWith('_'))
        .map((id) => ({ id, label: model.labels?.[id] ?? labelFor(id) }))
        .sort((x, y) => x.label.localeCompare(y.label, 'ca')));
    }).catch(() => undefined);
  }

  // The camera and lane B's recognizer: only with a server (it classifies at /api/classify).
  if (demo) {
    // Until the classifier runs in the browser (lane B), the public site shows the flow with the palette.
    // No camera reading yet: the dark stage shows the sentence, large.
    stageSection.replaceChildren(el('div', { class: 'signs-screen' }, sentence));
    palette.hidden = false;
    paletteToggle.hidden = true;
    return () => { alive = false; };
  }
  const recognizer = createRecognizer(null);
  const offGloss = recognizer.onGloss(add);
  const offEnd = recognizer.onUtteranceEnd(utteranceEnded);
  const offAnswer = recognizer.onAnswer((answer) => {
    const top = answer.gloss ?? answer.top;
    const list = [
      ...(top ? [{ gloss: top, label: answer.label, confidence: answer.confidence }] : []),
      ...answer.alternatives,
    ].filter((a) => !a.gloss.startsWith('_'));
    lastCandidates = [...new Map(list.map((a) => [a.gloss, { id: a.gloss, label: a.label ?? labelFor(a.gloss) }])).values()].slice(0, 4);
  });
  let offFrame: (() => void) | null = null;
  function attachCamera(): void {
    const source = recognizer.source;
    if (!source || offFrame) return;
    if (source.video && !cam.contains(source.video)) cam.prepend(source.video);
    const ctx = camCanvas.getContext('2d');
    offFrame = source.onFrame((frame) => {
      if (!ctx) return;
      const video = source.video;
      if (video?.videoWidth && camCanvas.width !== video.videoWidth) {
        camCanvas.width = video.videoWidth;
        camCanvas.height = video.videoHeight;
      }
      drawFrame(ctx, frame, { mirror: true });
    });
  }
  const offStatus = recognizer.onStatus((state, detail) => {
    recStatus.textContent = STATUS_TEXT[state] ?? (state === 'idle' ? '' : 'Signa quan vulguis');
    recStatus.title = detail ?? state;
    recStatus.dataset.state = state;
    if (state === 'no-camera') {
      cam.hidden = true;
      palette.hidden = false;
      paletteToggle.setAttribute('aria-expanded', 'true');
    }
    if (state !== 'starting' && state !== 'no-camera') attachCamera();
  });
  recognizer.start();

  return () => {
    alive = false;
    clearTimeout(pauseTimer);
    offGloss();
    offEnd();
    offAnswer();
    offStatus();
    offFrame?.();
    recognizer.stop();
    audio?.pause();
  };
}
