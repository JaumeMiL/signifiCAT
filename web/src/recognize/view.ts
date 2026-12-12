import { drawFrame } from '../capture/draw';
import type { Frame } from '../capture/types';
import { el } from '../ui/dom';
import { createRecognizer, labelFor, type ClassifyResponse, type RecognizerStatus } from './index';
import './styles.css';

/**
 * Lane A: the "Provar" page. Sign in front of the camera and see what the model reads,
 * with its top three guesses. For checking a new model, a new signer or the room's light.
 */

interface ModelInfo {
  trained: boolean;
  classes?: string[];
  threshold?: number;
  takes?: number;
  signers?: string[];
  accuracyLeaveSessionOut?: number | null;
  accuracyLeaveSignerOut?: number | null;
  savedAt?: string;
}

const STATUS_TEXT: Record<RecognizerStatus, string> = {
  idle: 'Aturat',
  starting: 'Obrint la càmera…',
  calibrating: 'Mans en repòs…',
  rest: 'Repòs · digues-ho en llengua de signes quan vulguis',
  signing: 'Llegint els signes…',
  classifying: 'Reconeixent…',
  'no-model': 'Encara no hi ha model: grava i executa make train',
  'no-camera': 'No s’ha pogut obrir la càmera',
  error: 'Error en reconèixer',
};

const percent = (value: number | null | undefined) => (value == null ? '—' : `${Math.round(value * 100)} %`);

export function mountTry(root: HTMLElement): () => void {
  const canvas = el('canvas', { class: 'overlay', width: 1280, height: 720 });
  const ctx = canvas.getContext('2d')!;
  const videoSlot = el('div', { class: 'video-slot' });
  const banner = el('div', { class: 'banner', id: 'try-status' }, STATUS_TEXT.starting);
  const big = el('div', { class: 'try-big', id: 'try-last' });
  const viewport = el('div', { class: 'viewport', 'data-phase': 'idle' }, videoSlot, canvas, banner, big);

  const sentence = el('div', { class: 'try-sentence', id: 'try-sentence' });
  const modelBox = el('div', { class: 'try-model' }, 'Carregant el model…');
  const history = el('ol', { class: 'try-history', id: 'try-history' });
  const clear = el('button', { type: 'button' }, 'Esborra');
  const panel = el(
    'aside',
    { class: 'panel try-panel' },
    el('h2', {}, 'Model'),
    modelBox,
    el('h2', {}, 'Frase en curs'),
    sentence,
    el('div', { class: 'try-head' }, el('h2', {}, 'Últims signes'), clear),
    history,
  );
  root.replaceChildren(el('main', { class: 'record try' }, el('section', { class: 'stage' }, viewport), panel));

  const recognizer = createRecognizer(null);
  let threshold = 0.6;
  let words: string[] = [];
  let unsubscribeFrames: (() => void) | null = null;
  let lastFrame: Frame | null = null;
  let raf = 0;

  async function loadModel(): Promise<void> {
    try {
      const info = (await (await fetch('/api/model')).json()) as ModelInfo;
      if (!info.trained) {
        modelBox.textContent = 'Encara no hi ha model entrenat. Grava preses i executa make train.';
        return;
      }
      threshold = info.threshold ?? threshold;
      modelBox.replaceChildren(
        el('div', {}, `${info.classes?.filter((c) => !c.startsWith('_')).length ?? 0} signes · ${info.takes ?? 0} preses · ${info.signers?.length ?? 0} persones`),
        el('div', {}, `Encert deixant fora una tanda: ${percent(info.accuracyLeaveSessionOut)}`),
        el('div', {}, `Encert deixant fora una persona: ${percent(info.accuracyLeaveSignerOut)}`),
        el('div', { class: 'muted' }, `Llindar ${percent(threshold)} · entrenat ${info.savedAt?.replace('T', ' ') ?? ''}`),
      );
    } catch {
      modelBox.textContent = 'No s’ha pogut llegir el model del servidor.';
    }
  }

  function addResult(answer: ClassifyResponse): void {
    const top = answer.top ?? answer.gloss ?? '_REBUIG';
    const rejected = top.startsWith('_');
    const sure = !rejected && answer.confidence >= threshold;
    big.textContent = rejected ? 'cap signe' : answer.label ?? labelFor(top);
    big.className = `try-big ${rejected ? 'reject' : sure ? 'sure' : 'unsure'}`;
    const options = [{ gloss: top, label: answer.label, confidence: answer.confidence }, ...answer.alternatives].slice(0, 3);
    history.prepend(
      el(
        'li',
        { class: rejected ? 'reject' : sure ? 'sure' : 'unsure' },
        ...options.map((option) =>
          el(
            'div',
            { class: 'try-option' },
            el('span', { class: 'name' }, option.gloss.startsWith('_') ? 'cap signe' : option.label ?? labelFor(option.gloss)),
            el('span', { class: 'try-bar' }, el('span', { class: 'try-fill', style: `width:${Math.round(option.confidence * 100)}%` })),
            el('span', { class: 'value' }, percent(option.confidence)),
          ),
        ),
      ),
    );
    while (history.childElementCount > 12) history.lastElementChild?.remove();
  }

  const offStatus = recognizer.onStatus((status, detail) => {
    viewport.dataset.phase = status === 'signing' ? 'sign' : status === 'rest' || status === 'calibrating' ? 'rest' : 'idle';
    banner.textContent = STATUS_TEXT[status] + (status === 'no-camera' && detail ? `: ${detail}` : '');
    const source = recognizer.source;
    if (source && !unsubscribeFrames && status !== 'starting' && status !== 'no-camera') {
      videoSlot.replaceChildren(...(source.video ? [source.video] : []));
      viewport.classList.toggle('mock', source.kind === 'mock');
      if (source.video?.videoWidth) {
        canvas.width = source.video.videoWidth;
        canvas.height = source.video.videoHeight;
      }
      unsubscribeFrames = source.onFrame((frame) => (lastFrame = frame));
    }
  });
  const offGloss = recognizer.onGloss((gloss) => {
    words.push(gloss.confidence >= threshold ? gloss.label : `${gloss.label}?`);
    sentence.textContent = words.join(' ');
  });
  const offEnd = recognizer.onUtteranceEnd(() => {
    if (words.length) sentence.textContent = `${words.join(' ')} ·`;
    words = [];
  });

  const offAnswer = recognizer.onAnswer(addResult);
  function paint(): void {
    drawFrame(ctx, lastFrame, { mirror: true });
    raf = requestAnimationFrame(paint);
  }

  clear.addEventListener('click', () => {
    history.replaceChildren();
    big.textContent = '';
    sentence.textContent = '';
    words = [];
  });

  void loadModel();
  // Picks up a model retrained while the page is open.
  const modelTimer = window.setInterval(() => void loadModel(), 5000);
  recognizer.start();
  raf = requestAnimationFrame(paint);

  return () => {
    cancelAnimationFrame(raf);
    window.clearInterval(modelTimer);
    offStatus();
    offGloss();
    offEnd();
    offAnswer();
    unsubscribeFrames?.();
    recognizer.stop();
  };
}
