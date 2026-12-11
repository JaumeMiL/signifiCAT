import type { GlossToken } from '../contracts';
import { el } from '../ui/dom';
import { createAvatar } from './index';

/** Lane B workbench: type glosses, watch the avatar sign them. */
export function mountAvatarPreview(root: HTMLElement): () => void {
  const input = el('input', { type: 'text', id: 'avatar-glosses', placeholder: 'TU AL·LÈRGIA MEDICAMENT', autocomplete: 'off' });
  const stage = el('div', { class: 'avatar-stage' });
  const form = el('form', {}, input, el('button', { class: 'primary', type: 'submit' }, 'Signa'));
  root.replaceChildren(el('main', { class: 'avatar-preview' }, form, stage));

  const avatar = createAvatar(stage);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const tokens: GlossToken[] = input.value
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ({ id: word.toUpperCase(), label: word.toUpperCase() }));
    void avatar.play(tokens);
  });

  return () => avatar.destroy();
}
