import { el } from './dom';

const base = import.meta.env.BASE_URL;

// Licences as each source declares them (model cards on Hugging Face, docs/FONTS-I-LLICENCIES.md).
type Source = { name: string; by: string; use: string; licence: string; href?: string };

const GROUPS: { title: string; text: string; items: Source[] }[] = [
  {
    title: 'Models d’AINA Kit',
    text: 'Els fem servir a través de l’API de l’AINA Hack 2026.',
    items: [
      { name: 'Whisper Large v3 · català', by: 'Projecte Aina', use: 'De la veu al text.', licence: 'Apache 2.0', href: 'https://huggingface.co/projecte-aina/whisper-large-v3-ca-3catparla' },
      { name: 'ALIA-40B', by: 'Barcelona Supercomputing Center', use: 'Del català a les gloses, i de les gloses al català.', licence: 'Apache 2.0', href: 'https://huggingface.co/BSC-LT/ALIA-40b' },
      { name: 'Matxa', by: 'Projecte Aina', use: 'Del text a la veu.', licence: 'GPL 3.0', href: 'https://huggingface.co/projecte-aina/matxa-tts-cat-multiaccent' },
      { name: 'alVoCat', by: 'Projecte Aina', use: 'El vocoder de la veu de Matxa.', licence: 'CC BY-NC 4.0', href: 'https://huggingface.co/projecte-aina/alvocat-vocos-22khz' },
    ],
  },
  {
    title: 'Avatar',
    text: 'L’intèrpret virtual que ho diu en llengua de signes a la pantalla.',
    items: [
      { name: 'Microsoft Rocketbox', by: 'Microsoft', use: 'La persona en 3D.', licence: 'MIT', href: 'https://github.com/microsoft/Microsoft-Rocketbox' },
      { name: 'three.js', by: 'Comunitat de three.js', use: 'La dibuixa al navegador.', licence: 'MIT', href: 'https://threejs.org/' },
    ],
  },
  {
    title: 'Signes',
    text: 'D’on surten els signes que fa l’avatar.',
    items: [
      { name: 'Vocabulari bàsic en LSC', by: 'Secretaria de Política Lingüística, Generalitat de Catalunya', use: 'Vídeos a Wikimedia Commons.', licence: 'CC BY 3.0' },
      { name: 'Wikisign LSC', by: 'Comunitat de Wikisign', use: 'Signes i l’abecedari dactilològic, per lletrejar.', licence: 'CC BY-SA 2.0 ES' },
      { name: 'Mira què dic!', by: 'Departament d’Educació, XTEC', use: 'Diccionari multimèdia de la LSC.', licence: 'No declarada' },
    ],
  },
  {
    title: 'Reconeixement i avaluació',
    text: 'Per llegir els signes amb la càmera i mesurar les traduccions.',
    items: [
      { name: 'Corpus de referència de la LSC', by: 'Institut d’Estudis Catalans, 2025', use: 'Entrena el reconeixement de signes.', licence: 'CC BY 4.0' },
      { name: 'MediaPipe', by: 'Google', use: 'Troba les mans i el cos a la imatge.', licence: 'Apache 2.0', href: 'https://ai.google.dev/edge/mediapipe' },
      { name: 'LSC-CARE', by: 'Barcelona Supercomputing Center', use: 'Exemples i avaluació de la traducció.', licence: 'CC BY 4.0', href: 'https://huggingface.co/datasets/BSC-LT/LSC-CARE' },
    ],
  },
];

/** Models i llicències: everything signifiCAT uses and did not make, on a page of its own. */
export function mountLicences(root: HTMLElement): () => void {
  root.replaceChildren(el('main', { class: 'landing' },
    el('section', { class: 'band licences' },
      el('div', { class: 'inner' },
        el('div', { class: 'method-head' },
          el('h1', {}, 'Models i llicències'),
          el('p', { class: 'lead' }, 'Tot el que fa servir signifiCAT i no hem fet nosaltres.'),
        ),
        ...GROUPS.map((group) => el('section', { class: 'licence-group' },
          el('div', { class: 'licence-intro' },
            el('h2', {}, group.title),
            el('p', {}, group.text),
          ),
          el('ul', { class: 'licence-list' }, ...group.items.map((item) => el('li', {},
            el('div', { class: 'licence-name' },
              item.href ? el('a', { href: item.href, target: '_blank', rel: 'noopener' }, item.name) : el('strong', {}, item.name),
              el('span', {}, item.by),
            ),
            el('p', {}, item.use),
            el('span', { class: 'licence-tag' }, item.licence),
          ))),
        )),
      ),
    ),
    el('footer', {},
      el('div', { class: 'inner footer-grid' },
        el('a', { href: '#/' }, el('img', { src: `${base}brand/significat-negre.svg`, alt: 'signifiCAT', width: 106, height: 32 })),
        el('a', { class: 'footer-link', href: '#/' }, 'Torna a l’inici'),
      ),
    ),
  ));
  return () => {};
}
