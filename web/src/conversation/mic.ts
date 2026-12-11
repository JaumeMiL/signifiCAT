/**
 * Push-to-talk microphone that produces a 16 kHz mono WAV, the format Whisper handles best.
 * Recording WAV ourselves avoids depending on which compressed formats the browser and the API share
 * (Safari's MediaRecorder gives mp4/aac, Chrome's webm/opus).
 *
 * Safari only lets an AudioContext run if it is created and resumed inside the user's gesture, so
 * start() does that synchronously, before waiting for the microphone. The microphone is released
 * after every recording, so the browser's recording indicator goes off.
 */
export interface PushToTalk {
  start(): Promise<void>;
  stop(): Promise<Blob | null>;
  readonly recording: boolean;
  /** 0 to 1, for the level meter. */
  level(): number;
  destroy(): void;
}

export type MicProblem = 'denied' | 'no-device' | 'busy' | 'insecure' | 'unsupported';

export class MicError extends Error {
  constructor(readonly problem: MicProblem, detail?: string) {
    super(detail ?? problem);
  }
}

/** What to tell the person, in Catalan, for each microphone problem. */
export const MIC_MESSAGES: Record<MicProblem, string> = {
  denied: 'Sense permís per al micròfon: permet-lo a la barra d’adreces i torna-ho a provar',
  'no-device': 'No s’ha trobat cap micròfon',
  busy: 'El micròfon l’està fent servir una altra aplicació',
  insecure: 'El micròfon només funciona amb https o a localhost',
  unsupported: 'Aquest navegador no pot gravar àudio',
};

const TARGET_RATE = 16000;
const MIN_SECONDS = 0.3;

function micError(error: unknown): MicError {
  const name = (error as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new MicError('denied', String(error));
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new MicError('no-device', String(error));
  if (name === 'NotReadableError' || name === 'AbortError') return new MicError('busy', String(error));
  return new MicError('unsupported', String(error));
}

export function createPushToTalk(): PushToTalk {
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let chunks: Float32Array[] = [];
  let recording = false;
  let starting: Promise<void> | null = null;
  let lastLevel = 0;

  function release(): void {
    processor?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => undefined);
    processor = null;
    stream = null;
    context = null;
    lastLevel = 0;
  }

  async function open(ctx: AudioContext): Promise<void> {
    if (!window.isSecureContext) throw new MicError('insecure');
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError('unsupported');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      throw micError(error);
    }
    if (ctx !== context) {
      // Stopped or destroyed while the permission prompt was open.
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
      return;
    }
    const source = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < input.length; i++) peak = Math.max(peak, Math.abs(input[i]));
      lastLevel = Math.min(1, peak * 1.5);
      if (recording) chunks.push(new Float32Array(input));
    };
    // Through a silent gain: the processor only runs when connected to the output, and nothing is heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute).connect(ctx.destination);
  }

  return {
    get recording() {
      return recording;
    },
    start() {
      if (starting || recording) return starting ?? Promise.resolve();
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return Promise.reject(new MicError('unsupported'));
      // Synchronously, inside the gesture: Safari keeps a context created later suspended.
      const ctx = new Ctor();
      void ctx.resume().catch(() => undefined);
      context = ctx;
      chunks = [];
      recording = true;
      starting = open(ctx)
        .catch((error) => {
          recording = false;
          release();
          throw error;
        })
        .finally(() => {
          starting = null;
        });
      return starting;
    },
    async stop() {
      if (!recording) return null;
      // Let go before the microphone even opened: wait for it, so the tail is kept and it is released.
      await starting?.catch(() => undefined);
      if (!recording || !context) {
        release();
        return null;
      }
      // Keep the tail of the last word.
      await new Promise((resolve) => setTimeout(resolve, 250));
      recording = false;
      const rate = context.sampleRate;
      const samples = concat(chunks);
      chunks = [];
      release();
      if (samples.length < rate * MIN_SECONDS) return null;
      return encodeWav(resample(samples, rate, TARGET_RATE), TARGET_RATE);
    },
    level() {
      return lastLevel;
    },
    destroy() {
      recording = false;
      release();
    },
  };
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    // Average the samples that fall into each output slot: a cheap low-pass.
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : input[start];
  }
  return out;
}

export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
