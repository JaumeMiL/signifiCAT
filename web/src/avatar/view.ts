import type { AvatarPlayer, GlossToken } from '../contracts';
import { el } from '../ui/dom';
import { plain, resolve } from './clips';
import { clipLibrary, createAvatar } from './index';

const EXAMPLES = ['TU AL·LÈRGIA MEDICAMENT', 'ESPERAR AQUÍ', 'ARA METGE VENIR', 'AVUI DOLOR CAP', 'PENICIL·LINA'];
const LIST_LIMIT = 150;

/** Lane B workbench: type glosses, watch the avatar sign them, browse every sign there is. */
export function mountAvatarPreview(
  root: HTMLElement,
  make: (container: HTMLElement) => AvatarPlayer = createAvatar,
): () => void {
  const library = clipLibrary();
  const input = el('input', { type: 'text', id: 'avatar-glosses', placeholder: 'Gloses separades per espais', autocomplete: 'off' });
  const sentence = el('div', { class: 'sentence', id: 'avatar-sentence' });
  const stage = el('div', { class: 'avatar-stage', id: 'avatar-stage' });
  const search = el('input', { type: 'search', id: 'avatar-search', placeholder: 'Cerca un signe', autocomplete: 'off' });
  const count = el('h2', {}, 'Signes');
  const list = el('ul', { class: 'signs', id: 'avatar-signs' });
  const form = el('form', {}, input, el('button', { class: 'primary', type: 'submit' }, 'Interpreta'));
  const examples = el(
    'div',
    { class: 'examples' },
    ...EXAMPLES.map((text) => el('button', { type: 'button', onclick: () => sign(text) }, text)),
  );

  root.replaceChildren(
    el('main', { class: 'avatar-preview' },
      el('div', { class: 'main' }, form, el('div', {}, examples, sentence), stage),
      el('aside', {}, count, search, list),
    ),
  );

  const avatar = make(stage);

  async function play(tokens: GlossToken[]): Promise<void> {
    await library.ready;
    const chips = tokens.map((token) => {
      const found = resolve(token, library.index);
      const note = found.kind === 'spell' ? 'lletrejat' : found.kind === 'none' ? 'no hi és' : '';
      return el('span', { class: `chip ${found.kind}` }, token.label, note && el('small', {}, note));
    });
    sentence.replaceChildren(...chips);
    await avatar.play(tokens, {
      onToken: (index) => chips.forEach((chip, i) => chip.classList.toggle('current', i === index)),
    });
    chips.forEach((chip) => chip.classList.remove('current'));
  }

  function sign(text: string): void {
    input.value = text;
    const tokens = text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ({ id: plain(word), label: word.toUpperCase().replace(/_/g, ' ') }));
    void play(tokens);
  }

  function renderList(): void {
    const query = plain(search.value);
    const matches = library.index.clips.filter((clip) => !query || plain(clip.label).includes(query));
    const letters = Object.keys(library.index.letters).length;
    count.textContent = `${library.index.clips.length} signes · ${letters} lletres`;
    list.replaceChildren(
      ...matches.slice(0, LIST_LIMIT).map((clip) =>
        el('li', {},
          el('button', { type: 'button', onclick: () => void play([{ id: clip.id, label: clip.label.toUpperCase() }]) },
            el('span', {}, clip.label),
            el('small', {}, clip.ref.split('/')[0]),
          ),
        ),
      ),
      ...(matches.length > LIST_LIMIT ? [el('li', { class: 'more' }, `${matches.length - LIST_LIMIT} més: afina la cerca`)] : []),
    );
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sign(input.value);
  });
  search.addEventListener('input', renderList);
  void library.ready.then(renderList);

  return () => avatar.destroy();
}
