import { drawFrame } from '../capture/draw';
import type { RecognizedGloss } from '../contracts';
import { createRecognizer, labelFor, type RecognizerStatus } from '../recognize/index';
import { beep } from '../ui/audio';
import { el } from '../ui/dom';
import { glossesToCatalan, synthesize } from './api';
import { isDemo } from './demo';
import { glossesToCatalanLocal } from './local-cat';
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
export const localSentence = glossesToCatalanLocal;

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

const STATUS_TEXT: Partial<Record<RecognizerStatus, string>> = {
  starting: 'Engegant la càmera…', 'no-camera': 'Cal activar la càmera',
  'no-model': 'El reconeixement no té model al servidor', error: 'Error de reconeixement',
  classifying: 'Llegint el signe…', calibrating: 'Mans avall i quietes un moment', signing: 'Signant…', rest: 'Signa quan vulguis',
};

/**
 * Lane C: "Signes → Català". The camera reads the signs (lane B's recognizer and model), ALIA-40B turns
 * the glosses into a Catalan sentence and Matxa says it aloud. Without a camera, it asks for one.
 */
export function mountSigns(root: HTMLElement): () => void {
  const demo = isDemo();
  const camCanvas = el('canvas', { class: 'cam-overlay' });
  const cam = el('div', { class: 'cam signs-cam', id: 'signs-camera' }, camCanvas);
  const recStatus = el('p', { class: 'rec-status', id: 'signs-status', role: 'status' }, 'Engegant la càmera…');
  const chips = el('div', { class: 'gloss-row', id: 'signs-glosses', 'aria-live': 'polite' });
  const sentence = el('p', { class: 'said hint', id: 'signs-sentence', 'aria-live': 'polite' }, 'Signa davant la càmera i aquí sortirà en català');
  const confirmBox = el('div', { class: 'confirm', id: 'signs-confirm', hidden: true });
  const speakAgain = el('button', { type: 'button', class: 'ghost small', disabled: true }, 'Torna-ho a dir');
  const undo = el('button', { type: 'button', class: 'ghost small' }, 'Desfés');
  const clear = el('button', { type: 'button', class: 'ghost small' }, 'Esborra');
  const translateNow = el('button', { type: 'button', class: 'ghost small on' }, 'Tradueix');
  const retry = el('button', { type: 'button', class: 'scene-action live-talk' }, 'Activa la càmera');
  // A recorded sentence instead of the camera (lane B: web/public/sign-model/demo.mp4 and demo.json).
  const videoButton = el('button', { type: 'button', class: 'ghost small', id: 'signs-video' }, 'Prova amb un vídeo');
  const videoInNotice = el('button', { type: 'button', class: 'ghost' }, 'O prova amb un vídeo');
  const credits = el('p', { class: 'signs-credits', id: 'signs-credits', hidden: true });
  const cameraNeeded = el('div', { class: 'signs-screen camera-needed', id: 'signs-no-camera', hidden: true },
    el('div', {},
      el('p', { class: 'said' }, 'Cal activar la càmera'),
      el('p', { class: 'camera-help' }, 'signifiCAT llegeix els signes amb la càmera. Permet-hi l’accés (la icona de la càmera a la barra d’adreces) i torna-ho a provar. El vídeo no surt del teu ordinador.'),
      el('div', { class: 'camera-actions' }, retry, videoInNotice)));

  let stageSection: HTMLElement;
  root.replaceChildren(
    el('main', { class: 'conversation speak signs' },
      stageSection = el('section', { class: 'speak-stage signs-stage' },
        cam,
        el('div', { class: 'speak-caption' }, recStatus),
      ),
      el('section', { class: 'speak-controls' },
        el('h2', { class: 'scene-title' }, 'Signes llegits'),
        chips,
        confirmBox,
        sentence,
        el('div', { class: 'row' }, undo, clear, el('span', { class: 'grow' }), speakAgain, translateNow),
        el('div', { class: 'row' }, videoButton),
        credits,
        el('p', { class: 'demo-note' }, demo
          ? 'Els signes es llegeixen al teu navegador: el vídeo de la càmera no s’envia enlloc. Mans avall i quietes mig segon abans de començar; un signe, mans avall, i el següent. Experimental: coneix 49 signes i encerta aproximadament la meitat dels d’una persona nova.'
          : 'Mans avall i quietes mig segon abans de començar. Un signe, mans avall, i el següent. Experimental: encerta aproximadament la meitat dels signes d’una persona nova.'),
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
      }, unsure ? `${g.label} ?` : g.label);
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

  // The camera and lane B's recognizer. On signifi.cat (no server) it classifies with the model the
  // page carries (web/public/sign-model/); the sentence is then shown large on the camera picture.
  if (demo) cam.append(el('div', { class: 'signs-subtitle' }, sentence));
  stageSection.append(cameraNeeded);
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
    cam.hidden = state === 'no-camera';
    cameraNeeded.hidden = state !== 'no-camera';
    if (state !== 'starting' && state !== 'no-camera') attachCamera();
  });
  recognizer.start();
  /** Start over with the camera (null) or a recorded video: the picture on the stage changes too. */
  let usingVideo = false;
  function restart(video: string | null): void {
    offFrame?.();
    offFrame = null;
    cam.querySelectorAll('video').forEach((v) => v.remove());
    usingVideo = video !== null;
    videoButton.textContent = usingVideo ? 'Torna a la càmera' : 'Prova amb un vídeo';
    credits.hidden = !usingVideo;
    recognizer.stop();
    recognizer.useVideo(video);
    recognizer.start();
  }
  const demoVideo = `${import.meta.env.BASE_URL}sign-model/demo.mp4`;
  async function showCredits(): Promise<void> {
    if (credits.childElementCount) return;
    try {
      const info = await (await fetch(`${import.meta.env.BASE_URL}sign-model/demo.json`)).json() as {
        signs: { label: string; sourceUrl: string; licence: string; attribution: string }[];
      };
      const first = info.signs[0];
      credits.replaceChildren('Vídeo fet amb signes de Wikimedia Commons (',
        ...info.signs.flatMap((sign, i) => [i ? ', ' : '', el('a', { href: sign.sourceUrl, target: '_blank', rel: 'noopener' }, sign.label)]),
        `), ${first?.attribution === 'Secretariat for Language Policy of the Generalitat of Catalonia' ? 'Secretaria de Política Lingüística de la Generalitat de Catalunya' : first?.attribution}, ${first?.licence}.`);
    } catch {
      credits.textContent = 'Vídeo fet amb signes de Wikimedia Commons (Secretaria de Política Lingüística, CC BY 3.0).';
    }
  }
  const tryVideo = () => { void showCredits(); restart(demoVideo); };
  videoButton.addEventListener('click', () => (usingVideo ? restart(null) : tryVideo()));
  videoInNotice.addEventListener('click', tryVideo);
  // After the visitor allows the camera: ask for it again.
  retry.addEventListener('click', () => restart(null));
  if (new URLSearchParams(location.search).has('video')) { usingVideo = true; videoButton.textContent = 'Torna a la càmera'; credits.hidden = false; void showCredits(); }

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
