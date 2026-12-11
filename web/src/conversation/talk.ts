import { beep } from '../ui/audio';
import { el } from '../ui/dom';
import { transcribe } from './api';
import { createPushToTalk, MIC_MESSAGES, MicError } from './mic';

export const IDLE_LABEL = 'Mantén premut per parlar';

export interface TalkButton {
  /** The button and its level meter, to place in the page. */
  element: HTMLElement;
  /** Puts the label back to the idle text. */
  reset(): void;
  destroy(): void;
}

/**
 * Push-to-talk shared by the screens that listen: hold the button (or the space bar) and speak,
 * let go and Whisper turns it into text. Every failure says why on the button itself.
 */
export function createTalkButton(handlers: {
  /** Before listening: stop whatever is signing or speaking. */
  onStart?: () => void;
  /** The text heard, with how long Whisper took and when the button was released. */
  onText: (text: string, ms: number, engine: string, released: number) => void | Promise<void>;
  /** Transcription failed: the screen may focus its text box. */
  onError?: () => void;
}): TalkButton {
  const label = el('span', { class: 'talk-label' }, IDLE_LABEL);
  const talk = el('button', { type: 'button', class: 'talk', id: 'talk' }, el('span', { class: 'talk-icon', 'aria-hidden': 'true' }, '🎙'), label);
  const fill = el('div', { class: 'meter-fill' });
  const meter = el('div', { class: 'meter' }, fill);
  const mic = createPushToTalk();
  let alive = true;
  let frame = 0;

  function state(next: '' | 'listening' | 'working' | 'error', text: string): void {
    talk.dataset.state = next;
    label.textContent = text;
  }

  function drawMeter(): void {
    fill.style.width = `${Math.round(mic.level() * 100)}%`;
    if (mic.recording) frame = requestAnimationFrame(drawMeter);
    else fill.style.width = '0%';
  }

  async function start(): Promise<void> {
    if (mic.recording) return;
    handlers.onStart?.();
    // start() creates the audio context right away, inside the gesture (Safari needs it).
    const opening = mic.start();
    state('listening', 'Escoltant… deixa anar per acabar');
    beep('start');
    drawMeter();
    try {
      await opening;
    } catch (error) {
      cancelAnimationFrame(frame);
      state('error', error instanceof MicError ? MIC_MESSAGES[error.problem] : 'No s’ha pogut obrir el micròfon');
      beep('error');
    }
  }

  async function stop(): Promise<void> {
    if (!mic.recording) return;
    const released = performance.now();
    const wav = await mic.stop();
    cancelAnimationFrame(frame);
    fill.style.width = '0%';
    if (!wav) {
      if (talk.dataset.state !== 'error') state('', 'Massa curt. Mantén premut mentre parles');
      return;
    }
    beep('end');
    state('working', 'Transcrivint…');
    try {
      const { value, ms } = await transcribe(wav);
      if (!alive) return;
      if (!value.text.trim()) {
        state('error', 'No s’ha entès res. Torna-ho a provar, més a prop del micròfon');
        return;
      }
      state('', IDLE_LABEL);
      await handlers.onText(value.text, ms, value.engine, released);
    } catch (error) {
      state('error', error instanceof Error ? error.message : 'La transcripció ha fallat. Escriu la frase');
      beep('error');
      handlers.onError?.();
    }
  }

  talk.addEventListener('pointerdown', (event) => { event.preventDefault(); talk.setPointerCapture(event.pointerId); void start(); });
  talk.addEventListener('pointerup', () => void stop());
  talk.addEventListener('pointercancel', () => void stop());

  // Space bar is push-to-talk too, unless someone is typing.
  const typing = () => document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code === 'Space' && !event.repeat && !typing()) { event.preventDefault(); void start(); }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space' && !typing()) { event.preventDefault(); void stop(); }
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  return {
    element: el('div', { class: 'talk-row' }, talk, meter),
    reset: () => state('', IDLE_LABEL),
    destroy() {
      alive = false;
      cancelAnimationFrame(frame);
      mic.destroy();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
