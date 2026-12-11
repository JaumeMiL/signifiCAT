/**
 * Push-to-talk microphone that produces a 16 kHz mono WAV, the format Whisper handles best.
 * Recording WAV ourselves avoids depending on which compressed formats the browser and the API share.
 */
export interface PushToTalk {
  start(): Promise<void>;
  stop(): Promise<Blob | null>;
  readonly recording: boolean;
  /** 0 to 1, for the level meter. */
  level(): number;
  destroy(): void;
}

const TARGET_RATE = 16000;
const MIN_SECONDS = 0.3;

export function createPushToTalk(): PushToTalk {
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let chunks: Float32Array[] = [];
  let recording = false;
  let lastLevel = 0;

  async function ensureStream(): Promise<void> {
    if (stream && context) return;
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    context = new AudioContext();
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < input.length; i++) peak = Math.max(peak, Math.abs(input[i]));
      lastLevel = Math.min(1, peak * 1.5);
      if (recording) chunks.push(new Float32Array(input));
    };
    source.connect(processor);
    processor.connect(context.destination);
  }

  return {
    get recording() {
      return recording;
    },
    async start() {
      await ensureStream();
      await context!.resume();
      chunks = [];
      recording = true;
    },
    async stop() {
      if (!recording || !context) return null;
      // Keep the tail of the last word.
      await new Promise((resolve) => setTimeout(resolve, 250));
      recording = false;
      const samples = concat(chunks);
      chunks = [];
      if (samples.length < context.sampleRate * MIN_SECONDS) return null;
      return encodeWav(resample(samples, context.sampleRate, TARGET_RATE), TARGET_RATE);
    },
    level() {
      return lastLevel;
    },
    destroy() {
      recording = false;
      processor?.disconnect();
      source?.disconnect();
      stream?.getTracks().forEach((track) => track.stop());
      void context?.close();
      stream = null;
      context = null;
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
