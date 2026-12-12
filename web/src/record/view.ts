import { deleteTake, saveTake, takesSummary } from '../api';
import type { SummaryRow } from '../api';
import { drawFrame } from '../capture/draw';
import { CameraSource, listCameras } from '../capture/mediapipe';
import type { Delegate } from '../capture/mediapipe';
import { MockSource } from '../capture/mock';
import type { Frame, LandmarkSource, SourceKind } from '../capture/types';
import { beep } from '../ui/audio';
import { el, readStored, writeStored } from '../ui/dom';
import { findSet, targetFor, vocabSets } from '../vocab';
import type { VocabSet } from '../vocab';
import { Recorder } from './recorder';
import type { Phase, RecorderState } from './recorder';

export interface AppContext {
  sourceKind: SourceKind;
  delegate?: Delegate;
  /** Divides the guided timings. Only for automated tests. */
  speed: number;
}

interface Settings {
  signer: string;
  session: string;
  setId: string;
  reps: number;
  deviceId: string;
  sound: boolean;
}

const SETTINGS_KEY = 'pont.record';
const SESSIONS = ['t1', 't2', 't3', 't4'];

const PHASE_TEXT: Record<Phase, string> = {
  idle: 'A punt',
  intro: 'Següent signe',
  rest: 'Mans en repòs',
  sign: 'Fes el signe ara',
  saving: 'Desant',
  paused: 'En pausa',
  done: 'Tanda acabada',
};

export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function mountRecord(root: HTMLElement, context: AppContext): () => void {
  const settings: Settings = {
    signer: '',
    session: 't1',
    setId: vocabSets[0].id,
    reps: 10,
    deviceId: '',
    sound: true,
    ...readStored<Partial<Settings>>(SETTINGS_KEY, {}),
  };

  let source: LandmarkSource | null = null;
  let recorder: Recorder | null = null;
  let summary: SummaryRow[] = [];
  let unsubscribe: (() => void) | null = null;
  let disposed = false;
  const frameTimes: number[] = [];
  const stats = { frames: 0, poseFrames: 0, handFrames: 0, fps: 0, delegate: '' as string, ready: false };
  (window as unknown as { __pont?: unknown }).__pont = { stats };

  // --- Stage -----------------------------------------------------------------
  const canvas = el('canvas', { class: 'overlay', width: 1280, height: 720 });
  const ctx = canvas.getContext('2d')!;
  const videoSlot = el('div', { class: 'video-slot' });
  const banner = el('div', { class: 'banner' }, PHASE_TEXT.idle);
  const glossLabel = el('div', { class: 'gloss' });
  const hint = el('div', { class: 'hint' });
  const fill = el('div', { class: 'fill' });
  const dots = el('div', { class: 'dots' });
  const toast = el('div', { class: 'toast' });
  const chipFps = el('span', { class: 'chip' }, '— fps');
  const chipLeft = el('span', { class: 'chip hand-left' }, 'Mà esquerra');
  const chipRight = el('span', { class: 'chip hand-right' }, 'Mà dreta');
  const notice = el('div', { class: 'notice' }, 'Obrint la càmera…');

  const viewport = el(
    'div',
    { class: 'viewport', 'data-phase': 'idle' },
    videoSlot,
    canvas,
    el('div', { class: 'chips' }, chipFps, chipLeft, chipRight),
    banner,
    el('div', { class: 'caption' }, glossLabel, hint),
    el('div', { class: 'bar' }, fill),
    notice,
  );

  // --- Panel -----------------------------------------------------------------
  const signerInput = el('input', { type: 'text', id: 'signer', placeholder: 'nom', autocomplete: 'off', value: settings.signer });
  const sessionSelect = el('select', { id: 'session' }, ...SESSIONS.map((s) => el('option', { value: s }, `Tanda ${s.slice(1)}`)));
  const setSelect = el('select', { id: 'set' }, ...vocabSets.map((set) => el('option', { value: set.id }, set.label)));
  const repsInput = el('input', { type: 'number', id: 'reps', min: 1, max: 40, value: settings.reps });
  const cameraSelect = el('select', { id: 'camera' });
  const soundInput = el('input', { type: 'checkbox', id: 'sound' });
  sessionSelect.value = settings.session;
  setSelect.value = findSet(settings.setId).id;
  soundInput.checked = settings.sound;

  const startButton = el('button', { class: 'primary', id: 'start', disabled: true }, 'Comença');
  const pauseButton = el('button', { id: 'pause', disabled: true }, 'Pausa');
  const undoButton = el('button', { id: 'undo', disabled: true }, 'Desfés');
  const skipButton = el('button', { id: 'skip', disabled: true }, 'Salta');
  const queue = el('ol', { class: 'queue' });

  const field = (label: string, control: HTMLElement) => el('label', { class: 'field' }, el('span', {}, label), control);
  const cameraField = field('Càmera', cameraSelect);
  if (context.sourceKind === 'mock') cameraField.hidden = true;

  const panel = el(
    'aside',
    { class: 'panel' },
    el('div', { class: 'fields' },
      field('Persona', signerInput),
      field('Tanda', sessionSelect),
      field('Conjunt', setSelect),
      field('Repeticions per signe', repsInput),
      cameraField,
      el('label', { class: 'field inline' }, soundInput, el('span', {}, 'Senyal sonor')),
    ),
    el('div', { class: 'actions' }, startButton, pauseButton, undoButton, skipButton),
    el('p', { class: 'keys' }, 'Espai: pausa · Retrocés: desfés · →: salta'),
    queue,
  );

  const stage = el(
    'section',
    { class: 'stage' },
    viewport,
    el('div', { class: 'under' }, dots, toast),
  );
  const view = el('main', { class: 'record' }, stage, panel);
  root.replaceChildren(view);

  // --- Rendering -------------------------------------------------------------
  const currentSet = (): VocabSet => findSet(settings.setId);

  function renderQueue(state: RecorderState | null): void {
    const set = currentSet();
    const target = targetFor(set);
    const signer = slugify(settings.signer);
    queue.replaceChildren(
      ...set.glosses.map((gloss, index) => {
        const total = summary
          .filter((row) => row.set === set.id && row.gloss === gloss.id && row.signer === signer)
          .reduce((sum, row) => sum + row.count, 0);
        const active = state !== null && state.phase !== 'idle' && state.phase !== 'done' && state.glossIndex === index;
        return el(
          'li',
          { class: [active ? 'active' : '', total >= target ? 'complete' : ''].join(' ').trim() },
          el('span', { class: 'name' }, gloss.label),
          el('span', { class: 'count' }, `${total}/${target}`),
        );
      }),
    );
  }

  function renderState(state: RecorderState): void {
    viewport.dataset.phase = state.phase;
    banner.textContent = PHASE_TEXT[state.phase];
    const recording = state.phase !== 'idle' && state.phase !== 'done';
    glossLabel.textContent = recording && state.gloss ? state.gloss.label : '';
    hint.textContent = recording && state.gloss?.hint ? state.gloss.hint : '';
    fill.style.width = `${Math.round(state.progress * 100)}%`;

    if (dots.childElementCount !== state.reps || dots.dataset.done !== String(state.rep)) {
      dots.dataset.done = String(state.rep);
      dots.replaceChildren(
        ...Array.from({ length: recording ? state.reps : 0 }, (_, index) =>
          el('span', { class: index < state.rep ? 'dot done' : 'dot' }),
        ),
      );
    }

    toast.textContent = state.last?.message ?? '';
    toast.className = state.last ? (state.last.ok ? 'toast ok' : 'toast bad') : 'toast';

    startButton.textContent = recording ? 'Atura' : 'Comença';
    pauseButton.textContent = state.phase === 'paused' ? 'Continua' : 'Pausa';
    pauseButton.disabled = !recording || state.phase === 'saving';
    skipButton.disabled = !recording || state.phase === 'saving';
    undoButton.disabled = state.savedTotal === 0 || state.phase === 'saving';
    for (const control of [signerInput, sessionSelect, setSelect, repsInput, cameraSelect]) {
      control.disabled = recording;
    }
  }

  let lastQueueKey = '';
  function onRecorderState(state: RecorderState): void {
    renderState(state);
    const key = `${state.phase === 'done'}|${state.glossIndex}|${state.savedTotal}`;
    if (key !== lastQueueKey) {
      lastQueueKey = key;
      void refreshSummary(state);
    }
    if (state.phase === 'done') finish();
  }

  async function refreshSummary(state: RecorderState | null = recorder?.state ?? null): Promise<void> {
    try {
      summary = await takesSummary();
    } catch {
      // The queue keeps its last known counts.
    }
    if (!disposed) renderQueue(state);
  }

  function updateStartEnabled(): void {
    const recording = recorder !== null;
    startButton.disabled = !recording && (!stats.ready || slugify(settings.signer) === '');
  }

  function onFrame(frame: Frame): void {
    stats.frames++;
    if (frame.pose) stats.poseFrames++;
    if (frame.left || frame.right) stats.handFrames++;
    frameTimes.push(frame.t);
    while (frameTimes.length > 0 && frameTimes[0] < frame.t - 1000) frameTimes.shift();
    stats.fps = frameTimes.length;
    chipFps.textContent = `${stats.fps} fps`;
    chipLeft.classList.toggle('on', frame.left !== null);
    chipRight.classList.toggle('on', frame.right !== null);
    drawFrame(ctx, frame, { mirror: true });
  }

  // --- Source ----------------------------------------------------------------
  async function openSource(): Promise<void> {
    unsubscribe?.();
    source?.stop();
    stats.ready = false;
    updateStartEnabled();
    notice.hidden = false;
    notice.textContent = context.sourceKind === 'mock' ? 'Preparant la font simulada…' : 'Obrint la càmera i carregant els models…';

    const next: LandmarkSource =
      context.sourceKind === 'mock'
        ? new MockSource()
        : new CameraSource({ deviceId: settings.deviceId || undefined, delegate: context.delegate });
    try {
      await next.start();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      notice.textContent = `No s’ha pogut obrir la càmera: ${detail}`;
      return;
    }
    if (disposed) {
      next.stop();
      return;
    }
    source = next;
    videoSlot.replaceChildren(...(next.video ? [next.video] : []));
    viewport.classList.toggle('mock', next.kind === 'mock');
    if (next.video) {
      canvas.width = next.video.videoWidth || 1280;
      canvas.height = next.video.videoHeight || 720;
    }
    stats.delegate = next instanceof CameraSource ? next.delegate : 'mock';
    unsubscribe = next.onFrame(onFrame);
    stats.ready = true;
    notice.hidden = true;
    updateStartEnabled();
    if (next.kind === 'camera') await fillCameras();
  }

  async function fillCameras(): Promise<void> {
    const cameras = await listCameras();
    cameraSelect.replaceChildren(
      ...cameras.map((camera, index) => el('option', { value: camera.deviceId }, camera.label || `Càmera ${index + 1}`)),
    );
    if (settings.deviceId) cameraSelect.value = settings.deviceId;
  }

  // --- Recording -------------------------------------------------------------
  function begin(): void {
    if (!source) return;
    const set = currentSet();
    const signer = slugify(settings.signer);
    const existing: Record<string, number> = {};
    for (const row of summary) {
      if (row.set === set.id && row.signer === signer && row.session === settings.session) {
        existing[row.gloss] = row.count;
      }
    }
    recorder = new Recorder(
      source,
      {
        setId: set.id,
        purpose: set.purpose,
        signer,
        session: settings.session,
        glosses: set.glosses,
        reps: settings.reps,
        existing,
        introMs: 2500 / context.speed,
        restMs: set.restMs / context.speed,
        signMs: set.signMs / context.speed,
        prerollMs: 400 / context.speed,
        video: source.video ? { width: source.video.videoWidth, height: source.video.videoHeight } : null,
      },
      {
        save: saveTake,
        remove: deleteTake,
        onState: onRecorderState,
        signal: (kind) => {
          if (settings.sound) beep(kind);
        },
      },
    );
    lastQueueKey = '';
    recorder.start();
    updateStartEnabled();
  }

  function finish(): void {
    const done = recorder?.state.phase === 'done';
    const saved = recorder?.state.savedTotal ?? 0;
    recorder?.stop();
    recorder = null;
    updateStartEnabled();
    if (done) {
      banner.textContent = PHASE_TEXT.done;
      viewport.dataset.phase = 'done';
      toast.textContent = saved > 0 ? `Tanda acabada · ${saved} preses desades` : 'Aquesta tanda ja estava completa.';
      toast.className = 'toast ok';
    }
    void refreshSummary(null);
  }

  // --- Events ----------------------------------------------------------------
  const persist = () => writeStored(SETTINGS_KEY, settings);

  signerInput.addEventListener('input', () => {
    settings.signer = signerInput.value;
    persist();
    updateStartEnabled();
    renderQueue(null);
  });
  sessionSelect.addEventListener('change', () => {
    settings.session = sessionSelect.value;
    persist();
  });
  setSelect.addEventListener('change', () => {
    settings.setId = setSelect.value;
    settings.reps = currentSet().purpose === 'avatar' ? 3 : 10;
    repsInput.value = String(settings.reps);
    persist();
    renderQueue(null);
  });
  repsInput.addEventListener('change', () => {
    settings.reps = Math.min(40, Math.max(1, Number(repsInput.value) || 10));
    repsInput.value = String(settings.reps);
    persist();
  });
  soundInput.addEventListener('change', () => {
    settings.sound = soundInput.checked;
    persist();
  });
  cameraSelect.addEventListener('change', () => {
    settings.deviceId = cameraSelect.value;
    persist();
    void openSource();
  });

  startButton.addEventListener('click', () => (recorder ? finish() : begin()));
  pauseButton.addEventListener('click', () => recorder?.togglePause());
  undoButton.addEventListener('click', () => void recorder?.undo());
  skipButton.addEventListener('click', () => recorder?.skip());

  const onKey = (event: KeyboardEvent) => {
    if (!recorder) return;
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    if (event.code === 'Space') recorder.togglePause();
    else if (event.code === 'Backspace') void recorder.undo();
    else if (event.code === 'ArrowRight') recorder.skip();
    else return;
    event.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  renderQueue(null);
  void refreshSummary(null);
  void openSource();

  return () => {
    disposed = true;
    window.removeEventListener('keydown', onKey);
    recorder?.stop();
    unsubscribe?.();
    source?.stop();
  };
}
