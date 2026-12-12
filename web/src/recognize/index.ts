import { CameraSource } from '../capture/mediapipe';
import { MockSource } from '../capture/mock';
import type { Frame, LandmarkSource } from '../capture/types';
import type { RecognizedGloss, Recognizer } from '../contracts';
import { vocabSets } from '../vocab';
import { classifyLocal, loadLocalModel, type LocalModel } from './local';
import { Segmenter, type SegmenterState } from './segmenter';

/**
 * Lane A: live sign recognition.
 *
 *   landmark frames -> Segmenter (cuts at pauses with the hands at rest) -> POST /api/classify,
 *   or the model inside the page (local.ts) where there is no server
 *   -> onGloss for each sign, onUtteranceEnd after a longer rest.
 *
 * With `createRecognizer(null)` the recognizer opens its own source: the camera, or the
 * simulated signer when the page URL has ?source=mock. Pass a source to share one camera.
 *
 * A gloss below the model's confidence threshold is still reported, with its low confidence,
 * so the conversation can ask for confirmation. Movements that are not a sign are not reported.
 *
 * Hooks for tests and for driving the demo by hand (they work with or without a model):
 *   window.__pontSign('MAL', 'MAL', 0.9)   emit a gloss
 *   window.__pontEndUtterance()           close the sentence
 *   window.__pontMockSign('MAL')          make the simulated signer perform a sign
 *   window.__pontRecognizer               status: source, segmenter state, last answer
 */

export interface ClassifyResponse {
  gloss: string | null;
  /** The sign as written (BÉ for the id BE). Models trained on the Corpus LSC send it. */
  label?: string;
  confidence: number;
  alternatives: { gloss: string; label?: string; confidence: number }[];
  top?: string;
  threshold?: number;
}

export type RecognizerStatus =
  | 'idle'
  | 'starting'
  | SegmenterState
  | 'classifying'
  | 'no-model'
  | 'no-camera'
  | 'error';

export interface LiveRecognizer extends Recognizer {
  /** The landmark source in use once started, to show the video or draw the landmarks. */
  readonly source: LandmarkSource | null;
  readonly status: RecognizerStatus;
  /**
   * Landmark frames per second over the last two seconds; 0 until the camera gives frames.
   * The model learnt from 25: under about 15 the hands are lost too often and signs are misread.
   */
  readonly fps: number;
  onStatus(listener: (status: RecognizerStatus, detail?: string) => void): () => void;
  /** Every classified movement, including the ones that are not a sign. */
  onAnswer(listener: (answer: ClassifyResponse) => void): () => void;
  /**
   * Reads a video file (a path next to the page) instead of the camera, in a loop; null goes back
   * to the camera. For the demo: nobody has to sign, and no camera permission is needed.
   */
  useVideo(url: string | null): void;
}

const REJECT = '_REBUIG';
const RATE_WINDOW_MS = 2000;

const LABELS = new Map<string, string>();
for (const set of vocabSets) for (const gloss of set.glosses) if (!LABELS.has(gloss.id)) LABELS.set(gloss.id, gloss.label);
export const labelFor = (id: string) => LABELS.get(id) ?? id.replace(/_/g, ' ');

let local: Promise<LocalModel | null> | null = null;

/** The model that ships with the page, fetched the first time it is needed (about 4 MB). */
async function classifyHere(frames: Frame[], video: { width: number; height: number } | null): Promise<ClassifyResponse | null> {
  local ??= loadLocalModel();
  const model = await local;
  return model ? classifyLocal(model, frames, video) : null;
}

/** True on the public site: static files, no server. Set by the build and by the page's own check. */
function withoutServer(): boolean {
  return Boolean(import.meta.env.VITE_PONT_STATIC)
    || (typeof document !== 'undefined' && document.documentElement.dataset.demo !== undefined);
}

/** Statuses a static host gives to a POST: there is nobody to ask, now or later. */
const NO_SERVER = [404, 405, 501];
let serverGone = false;

/**
 * Asks the server, and where there is none (the public site is static files) or it has no trained
 * model, answers with the model inside the page. Both give the same answer for the same frames.
 * On the public site nothing is sent at all: the frames never leave the page.
 */
export async function classify(frames: Frame[], video: { width: number; height: number } | null): Promise<ClassifyResponse | 'no-model'> {
  let status = 0;
  if (!serverGone && !withoutServer()) {
    try {
      const response = await fetch('/api/classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frames, video }),
      });
      if (response.ok) return (await response.json()) as ClassifyResponse;
      status = response.status;
      serverGone = NO_SERVER.includes(status);
    } catch {
      // No network, or an answer that is not JSON (a static host's error page).
    }
  }
  const here = await classifyHere(frames, video);
  if (here) return here;
  if (status === 503 || withoutServer()) return 'no-model';
  throw new Error(`classify ${status || 'unreachable'}`);
}

/** What the conversation should hear about one classified movement, if anything. */
export function toRecognized(answer: ClassifyResponse): RecognizedGloss | null {
  const id = answer.gloss ?? answer.top ?? null;
  if (!id || id === REJECT) return null;
  return { id, label: LABELS.get(id) ?? answer.label ?? labelFor(id), confidence: answer.confidence };
}

/** Only a file next to the page: `?video=` must not make the page fetch from anywhere else. */
function localFile(path: string | null): string | null {
  return path && /^[\w./-]+$/.test(path) && !path.includes('..') && !path.startsWith('/') ? path : null;
}

function defaultSource(videoUrl: string | null): LandmarkSource {
  const params = new URLSearchParams(location.search);
  if (params.get('source') === 'mock') return new MockSource();
  const delegate = params.get('delegate')?.toUpperCase() === 'CPU' ? 'CPU' : undefined;
  // `?video=sign-model/demo.mp4` reads a file instead of the camera, to try the page without signing.
  const file = videoUrl ?? localFile(params.get('video'));
  return new CameraSource({ delegate, videoUrl: file ?? undefined });
}

export function createRecognizer(given: LandmarkSource | null): LiveRecognizer {
  const glossListeners = new Set<(gloss: RecognizedGloss) => void>();
  const endListeners = new Set<() => void>();
  const statusListeners = new Set<(status: RecognizerStatus, detail?: string) => void>();
  const answerListeners = new Set<(answer: ClassifyResponse) => void>();
  const hooks = window as unknown as {
    __pontSign?: (id: string, label?: string, confidence?: number) => void;
    __pontEndUtterance?: () => void;
    __pontMockSign?: (id: string) => void;
    __pontRecognizer?: unknown;
  };

  let source: LandmarkSource | null = given;
  /** A video file read instead of the camera, when the page asked for one. */
  let videoUrl: string | null = null;
  let ownsSource = false;
  let unsubscribe: (() => void) | null = null;
  let status: RecognizerStatus = 'idle';
  let running = false;
  /** Classifications in flight, so the sentence closes only after its last sign is in. */
  let queue: Promise<void> = Promise.resolve();
  const debug = {
    status: status as RecognizerStatus,
    segments: 0,
    fps: 0,
    last: null as ClassifyResponse | null,
    /** Last answers with the segment length, newest last. */
    history: [] as { frames: number; ms: number; answer: ClassifyResponse }[],
  };

  /** Times of the latest frames, to say how fast the camera and MediaPipe really go. */
  const stamps: number[] = [];
  const rate = () => {
    const span = stamps.length > 1 ? stamps[stamps.length - 1] - stamps[0] : 0;
    return span > 0 ? Math.round(((stamps.length - 1) * 10000) / span) / 10 : 0;
  };

  const setStatus = (next: RecognizerStatus, detail?: string) => {
    status = next;
    debug.status = next;
    statusListeners.forEach((listener) => listener(next, detail));
  };
  const emitGloss = (gloss: RecognizedGloss) => glossListeners.forEach((listener) => listener(gloss));
  const emitEnd = () => endListeners.forEach((listener) => listener());

  const videoSize = () => {
    const video = source?.video;
    return video && video.videoWidth ? { width: video.videoWidth, height: video.videoHeight } : null;
  };

  const segmenter = new Segmenter({
    onState: (state) => setStatus(state),
    onSegment: (frames) => {
      debug.segments++;
      const video = videoSize();
      queue = queue.then(async () => {
        try {
          const answer = await classify(frames, video);
          if (answer === 'no-model') {
            setStatus('no-model', 'Encara no hi ha model entrenat: make train');
            return;
          }
          debug.last = answer;
          debug.history = [...debug.history.slice(-19), { frames: frames.length, ms: Math.round(frames[frames.length - 1].t - frames[0].t), answer }];
          // A recorded video has nobody to ask «ho he entès bé?»: a reading the model is not sure of
          // is left out, instead of shown as a guess.
          if (source?.recorded && answer.gloss === null) return;
          if (running) answerListeners.forEach((listener) => listener(answer));
          const gloss = toRecognized(answer);
          if (gloss && running) emitGloss(gloss);
        } catch (error) {
          setStatus('error', String(error));
        }
      });
    },
    onUtteranceEnd: () => {
      queue = queue.then(() => {
        if (running) emitEnd();
      });
    },
  });

  async function startSource(): Promise<void> {
    if (!source) {
      source = defaultSource(videoUrl);
      ownsSource = true;
    }
    setStatus('starting');
    try {
      await source.start();
    } catch (error) {
      setStatus('no-camera', String(error));
      return;
    }
    if (!running) return;
    // The segmenter measures in shoulder widths; correct image x for the video's aspect ratio.
    const size = videoSize();
    if (size) segmenter.aspect = size.width / size.height;
    unsubscribe = source.onFrame((frame) => {
      stamps.push(frame.t);
      while (stamps.length > 2 && frame.t - stamps[0] > RATE_WINDOW_MS) stamps.shift();
      debug.fps = rate();
      segmenter.push(frame);
    });
    setStatus(segmenter.currentState);
  }

  return {
    get source() {
      return source;
    },
    get status() {
      return status;
    },
    get fps() {
      return rate();
    },
    start() {
      if (running) return;
      running = true;
      segmenter.reset();
      hooks.__pontSign = (id, label = labelFor(id), confidence = 1) => emitGloss({ id, label, confidence });
      hooks.__pontEndUtterance = emitEnd;
      hooks.__pontMockSign = (id) => source?.cue?.(id);
      hooks.__pontRecognizer = debug;
      void startSource();
    },
    stop() {
      running = false;
      stamps.length = 0;
      unsubscribe?.();
      unsubscribe = null;
      if (ownsSource) {
        source?.stop();
        source = null;
        ownsSource = false;
      }
      delete hooks.__pontSign;
      delete hooks.__pontEndUtterance;
      delete hooks.__pontMockSign;
      delete hooks.__pontRecognizer;
      setStatus('idle');
    },
    useVideo(url) {
      if (given || url === videoUrl) return;
      videoUrl = url;
      if (!running) return;
      this.stop();
      this.start();
    },
    onGloss(listener) {
      glossListeners.add(listener);
      return () => glossListeners.delete(listener);
    },
    onUtteranceEnd(listener) {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    onAnswer(listener) {
      answerListeners.add(listener);
      return () => answerListeners.delete(listener);
    },
  };
}
