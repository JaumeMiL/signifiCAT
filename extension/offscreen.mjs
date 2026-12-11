import { cleanText, serverRequest } from './core.mjs';
import { encodeWav } from './wav.mjs';

let session;

function close(active) {
  if (active !== session) return;
  session = null;
  active.abort.abort();
  active.stream?.getTracks().forEach(track => track.stop());
  active.context?.close().catch(() => {});
}

function result(active, message) {
  chrome.runtime.sendMessage({
    kind: 'audio-result', tabId: active.id, capture: active.capture, ...message,
  }).catch(() => {});
}

async function ingest(active, part) {
  if (active !== session) return;
  active.parts.push(part);
  active.samples += part.length;
  const rate = active.context.sampleRate;
  while (active.samples > rate * 2.6 && active.parts.length > 1) {
    active.samples -= active.parts.shift().length;
  }
  if (active.busy || Date.now() < active.retryAt || active.samples < rate * 1.45) return;
  const samples = new Float32Array(active.samples);
  let offset = 0;
  for (const piece of active.parts) {
    samples.set(piece, offset);
    offset += piece.length;
  }
  active.parts = [];
  active.samples = 0;
  const rms = Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
  if (rms < 0.0025) return;
  active.busy = true;
  const timestamp = Date.now() - Math.round(samples.length / rate * 1000);
  try {
    const response = await serverRequest('/api/stt', {
      method: 'POST', headers: { 'Content-Type': 'audio/wav' },
      body: encodeWav(samples, rate), signal: active.abort.signal,
    });
    if (active === session) result(active, { text: cleanText(response.text), timestamp });
  } catch (error) {
    if (active === session) {
      active.retryAt = Date.now() + (error.code === 'aina-unavailable' ? 10000 : 2000);
      result(active, { error: error.message });
    }
  } finally {
    active.busy = false;
  }
}

async function start(id, capture, streamId) {
  if (session) close(session);
  const active = { id, capture, parts: [], samples: 0, busy: false, retryAt: 0, abort: new AbortController() };
  session = active;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false,
    });
    if (active !== session) {
      stream.getTracks().forEach(track => track.stop());
      return { ok: false };
    }
    active.stream = stream;
    const context = active.context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    // Tab capture redirects playback. Route the source back so the viewer still hears the video.
    source.connect(context.destination);
    await context.audioWorklet.addModule('audio-worklet.js');
    if (active !== session) return { ok: false };
    const pcm = new AudioWorkletNode(context, 'pont-pcm');
    pcm.port.onmessage = ({ data }) => { void ingest(active, data); };
    source.connect(pcm);
    pcm.connect(context.destination);
    await context.resume();
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (active !== session) return;
        result(active, { error: 'S’ha acabat la captura d’àudio de la pestanya. Tria «Àudio del vídeo» per tornar-la a engegar.', fatal: true });
        close(active);
      });
    }
    return { ok: true };
  } catch (error) {
    close(active);
    return { ok: false, error: error.message };
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.target !== 'audio') return;
  if (message.kind === 'stop' && session?.capture === message.capture) close(session);
  if (message.kind === 'start') {
    start(message.tabId, message.capture, message.streamId).then(reply);
    return true;
  }
});
