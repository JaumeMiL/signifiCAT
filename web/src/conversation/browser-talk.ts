import { beep } from '../ui/audio';
import { el } from '../ui/dom';

interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionClass = new () => Recognition;

/** The browser's own Catalan speech recognition (Chrome, Edge, Safari), or null where there is none. */
export function speechRecognition(): RecognitionClass | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Public site, no server: tap, speak a Catalan sentence, and the browser writes it down.
 * The words appear as they are heard; the last result goes to `onText`.
 */
export function createBrowserTalkButton(handlers: {
  onStart?: () => void;
  onHeard: (text: string) => void;
  onText: (text: string) => void | Promise<void>;
}): { element: HTMLButtonElement; destroy(): void } | null {
  const Recognition = speechRecognition();
  if (!Recognition) return null;
  const label = el('span', {}, 'Parla');
  const button = el('button', { type: 'button', class: 'scene-action live-talk', 'aria-pressed': 'false' },
    el('span', { class: 'live-dot', 'aria-hidden': 'true' }), label) as HTMLButtonElement;
  let recognition: Recognition | null = null;
  let heard = '';

  function idle(text = 'Parla'): void {
    recognition = null;
    button.dataset.state = '';
    button.setAttribute('aria-pressed', 'false');
    label.textContent = text;
  }

  button.addEventListener('click', () => {
    if (recognition) {
      recognition.stop();
      return;
    }
    handlers.onStart?.();
    heard = '';
    const r = new Recognition();
    r.lang = 'ca-ES';
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onresult = (event) => {
      heard = Array.from(event.results, (result) => result[0]?.transcript ?? '').join(' ').trim();
      handlers.onHeard(heard);
    };
    r.onerror = (event) => {
      idle(event.error === 'not-allowed' ? 'Permet el micròfon i torna-hi' : event.error === 'no-speech' ? 'No t’he sentit, torna-hi' : 'Torna-hi');
      if (event.error !== 'no-speech') beep('error');
    };
    r.onend = () => {
      const text = heard;
      if (recognition === r) idle();
      if (text) void handlers.onText(text);
    };
    recognition = r;
    button.dataset.state = 'listening';
    button.setAttribute('aria-pressed', 'true');
    label.textContent = 'T’escolto…';
    beep('start');
    r.start();
  });

  return {
    element: button,
    destroy: () => recognition?.abort(),
  };
}
