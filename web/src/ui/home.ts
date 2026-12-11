import { el } from './dom';

/** The front page: what PONT is, in one sentence, and the two directions. */
export function mountHome(root: HTMLElement): () => void {
  root.replaceChildren(
    el('main', { class: 'home' },
      el('section', { class: 'hero' },
        el('h1', {}, 'Del català a la ', el('span', {}, 'llengua de signes.')),
        el('p', { class: 'lead' },
          'PONT porta el català parlat i escrit a la llengua de signes catalana (LSC). Digues o escriu qualsevol frase i l’avatar la signa al moment.'),
      ),
      el('div', { class: 'directions' },
        el('a', { class: 'direction main', href: '#/parla', id: 'go-speak' },
          el('span', { class: 'icon', 'aria-hidden': 'true' }, '🎙'),
          el('strong', {}, 'Parla → Signes'),
          el('span', {}, 'Mantén premut el micròfon, parla, i l’avatar ho signa.'),
        ),
        el('a', { class: 'direction', href: '#/conversa', id: 'go-signs' },
          el('span', { class: 'icon', 'aria-hidden': 'true' }, '👋'),
          el('strong', {}, 'Signes → Veu ', el('em', { class: 'soon' }, 'aviat')),
          el('span', {}, 'Signa davant la càmera i PONT ho diu en veu alta. En proves: es pot provar a la Conversa.'),
        ),
      ),
      el('p', { class: 'note' },
        'Prototip de l’AINA Hack 2026 fet amb els models de català del projecte AINA (ALIA-40B, Whisper i Matxa). ',
        'Els signes encara no estan revisats per persones sordes signants.'),
    ),
  );
  return () => undefined;
}
