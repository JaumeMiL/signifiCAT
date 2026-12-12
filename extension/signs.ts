import { drawFrame } from '../web/src/capture/draw';
import type { RecognizedGloss } from '../web/src/contracts';
import { glossesToCatalanLocal } from '../web/src/conversation/local-cat';
import { createRecognizer } from '../web/src/recognize/index';
import './signs.css';

/**
 * signifiCAT · Escriu amb signes (lane C). The camera reads the signs with lane B's model, which ships
 * with the extension (sign-model/), the local grammar turns them into Catalan, and write.js puts the
 * sentence in the text field the cursor was in. Nothing is sent to a server.
 */

const PAUSE_MS = 1200;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const camera = $<HTMLDivElement>('camera');
const canvas = $<HTMLCanvasElement>('overlay');
const notice = $<HTMLDivElement>('notice');
const sentence = $<HTMLParagraphElement>('sentence');
const field = $<HTMLParagraphElement>('field');
const glossRow = $<HTMLDivElement>('glosses');
const writeButton = $<HTMLButtonElement>('write');
const clearButton = $<HTMLButtonElement>('clear');
const videoButton = $<HTMLButtonElement>('video');
const retry = $<HTMLButtonElement>('retry');
const auto = $<HTMLInputElement>('auto');

let pending: RecognizedGloss[] = [];
let text = '';
let pauseTimer = 0;
let fieldReady = false;

function toPage(message: Record<string, unknown>): void {
  window.parent.postMessage({ source: 'significat-signs', ...message }, '*');
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || event.data?.source !== 'significat-page') return;
  if (event.data.kind === 'field') {
    fieldReady = event.data.ready === true;
    field.textContent = fieldReady ? 'S’escriurà al camp on tens el cursor' : 'Posa el cursor en un camp de text de la pàgina';
    field.dataset.ready = String(fieldReady);
  } else if (event.data.kind === 'written' && !event.data.ok) {
    field.textContent = 'Posa el cursor en un camp de text de la pàgina';
    field.dataset.ready = 'false';
  }
});

function render(): void {
  glossRow.replaceChildren(...pending.map((g) => {
    const chip = document.createElement('span');
    chip.className = g.confidence < 0.6 ? 'gloss unsure' : 'gloss';
    chip.textContent = g.confidence < 0.6 ? `${g.label} ?` : g.label;
    return chip;
  }));
  writeButton.disabled = !text;
}

function show(next: string, hint = false): void {
  sentence.textContent = next;
  sentence.classList.toggle('hint', hint);
}

function send(): void {
  if (!text) return;
  toPage({ kind: 'write', text });
  text = '';
  render();
}

function finish(): void {
  clearTimeout(pauseTimer);
  if (!pending.length) return;
  pauseTimer = window.setTimeout(() => {
    text = glossesToCatalanLocal(pending.map((g) => g.label || g.id));
    pending = [];
    show(text || 'No ho he entès. Torna-hi.', !text);
    render();
    if (auto.checked && text) send();
  }, PAUSE_MS);
}

// No server behind the extension: classify with the model the extension carries, without asking one.
document.documentElement.dataset.demo = '';
const recognizer = createRecognizer(null);
recognizer.onGloss((gloss) => {
  clearTimeout(pauseTimer);
  pending.push(gloss);
  show('…', true);
  render();
});
recognizer.onUtteranceEnd(finish);

let offFrame: (() => void) | null = null;
function attach(): void {
  const source = recognizer.source;
  if (!source || offFrame) return;
  if (source.video && !camera.contains(source.video)) camera.prepend(source.video);
  const ctx = canvas.getContext('2d');
  offFrame = source.onFrame((frame) => {
    const video = source.video;
    if (!ctx) return;
    if (video?.videoWidth && canvas.width !== video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    drawFrame(ctx, frame, { mirror: true });
  });
}
recognizer.onStatus((state) => {
  notice.hidden = state !== 'no-camera';
  if (state === 'calibrating') show('Mans avall i quietes un moment', true);
  else if (state === 'rest' && !text && !pending.length) show('Quan vulguis, fes els signes', true);
  if (state !== 'starting' && state !== 'no-camera') attach();
});

let usingVideo = false;
function restart(video: string | null): void {
  offFrame?.();
  offFrame = null;
  camera.querySelectorAll('video').forEach((v) => v.remove());
  usingVideo = video !== null;
  videoButton.textContent = usingVideo ? 'Torna a la càmera' : 'Prova amb un vídeo';
  recognizer.stop();
  recognizer.useVideo(video);
  recognizer.start();
}

writeButton.addEventListener('click', send);
clearButton.addEventListener('click', () => { pending = []; text = ''; show('Fes els signes davant la càmera', true); render(); });
videoButton.addEventListener('click', () => restart(usingVideo ? null : './sign-model/demo.mp4'));
retry.addEventListener('click', () => restart(null));

recognizer.start();
toPage({ kind: 'hello' });
render();
