import { createAvatar } from '../avatar/index';
import type { RecognizedGloss } from '../contracts';
import { createRecognizer } from '../recognize/index';
import { el } from '../ui/dom';
import { catalanToGlosses, glossesToCatalan } from './api';
import './styles.css';

/**
 * Lane C: the two-way conversation. This first version already goes all the way
 * round with the placeholders of the other lanes and the server fallbacks:
 *
 *   patient signs -> glosses -> Catalan sentence
 *   nurse writes  -> glosses -> avatar
 *
 * To do here: microphone and Whisper, spoken output, confirmation when unsure, layout.
 */
export function mountConversation(root: HTMLElement): () => void {
  const glossesLine = el('div', { class: 'glosses', id: 'patient-glosses' });
  const sentence = el('div', { class: 'sentence', id: 'patient-sentence' });
  const nurseInput = el('input', { type: 'text', id: 'nurse-text', placeholder: 'Escriu el que diu la infermera', autocomplete: 'off' });
  const nurseGlosses = el('div', { class: 'glosses', id: 'nurse-glosses' });
  const stage = el('div', { class: 'avatar-stage' });
  const form = el('form', {}, nurseInput, el('button', { class: 'primary', type: 'submit' }, 'Signa'));

  root.replaceChildren(
    el('main', { class: 'conversation' },
      el('section', {}, el('h2', {}, 'Pacient · LSC → català'), glossesLine, sentence),
      el('section', {}, el('h2', {}, 'Infermera · català → LSC'), form, nurseGlosses, stage),
    ),
  );

  const avatar = createAvatar(stage);
  const recognizer = createRecognizer(null);
  let pending: RecognizedGloss[] = [];

  const offGloss = recognizer.onGloss((gloss) => {
    pending.push(gloss);
    glossesLine.textContent = pending.map((g) => g.label).join(' ');
  });
  const offEnd = recognizer.onUtteranceEnd(async () => {
    if (pending.length === 0) return;
    const glosses = pending.map((g) => g.id);
    pending = [];
    try {
      sentence.textContent = (await glossesToCatalan(glosses)).text;
    } catch {
      sentence.textContent = 'No s’ha pogut traduir.';
    }
  });
  recognizer.start();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = nurseInput.value.trim();
    if (!text) return;
    try {
      const { glosses } = await catalanToGlosses(text);
      nurseGlosses.textContent = glosses.map((g) => g.label).join(' ');
      await avatar.play(glosses);
    } catch {
      nurseGlosses.textContent = 'No s’ha pogut traduir.';
    }
  });

  return () => {
    offGloss();
    offEnd();
    recognizer.stop();
    avatar.destroy();
  };
}
