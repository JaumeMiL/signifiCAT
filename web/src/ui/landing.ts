import { languageStatus } from '../conversation/api';
import { isDemo } from '../conversation/demo';
import { mountSpeak } from '../conversation/speak';
import { el } from './dom';

/** The Chrome extension, packed next to the page by site/build.mjs (Codex) for https://signifi.cat/. */
const EXTENSION_URL = `${import.meta.env.BASE_URL}pont-chrome.zip`;

const STEPS = [
  { title: 'Escolta', text: 'Whisper, entrenat per al català, passa la veu a text mentre encara deixes anar el botó.', tag: 'Whisper Large v3 · català' },
  { title: 'Tradueix', text: 'ALIA-40B torna a escriure la frase com es signa: gloses, ordre de la LSC i tipus de frase per a la cara.', tag: 'ALIA-40B · projecte AINA' },
  { title: 'Signa', text: 'L’avatar 3D encadena signes gravats per signants i lletreja els noms que encara no en tenen.', tag: 'Avatar 3D amb els clips del diccionari' },
];

// Measured, not estimated: language_eval (42 sentences), e2e/voice.mjs with real Whisper, the sign dictionary.
const FIGURES = [
  { value: '2,7 s', text: 'del final de la frase al primer signe, amb veu real' },
  { value: '91 %', text: 'dels signes de 42 frases de prova surten del diccionari; la resta es lletreja' },
  { value: '3.980', text: 'signes al diccionari, de Viquipèdia Commons i Mira què dic!' },
];

/** signifiCAT's one page: the translator first, then how it works, the extension and the rest. */
export function mountLanding(root: HTMLElement, section?: string): () => void {
  const live = el('span', { class: 'live', id: 'language-status' }, 'Connectant…');
  const tool = el('div', { class: 'tool' });

  root.replaceChildren(
    el('div', { class: 'landing' },
      el('section', { class: 'band hero' },
        el('div', { class: 'inner' },
          el('div', {},
            el('h1', {}, 'Parla en català. L’avatar ho signa en LSC.'),
            el('p', { class: 'lead' }, 'signifiCAT tradueix qualsevol frase a la llengua de signes catalana al moment. Mantén premut el micròfon, o escriu.'),
          ),
          live,
        ),
      ),
      el('section', { class: 'band tool-band', 'aria-label': 'Traductor' }, el('div', { class: 'inner' }, tool)),
      el('section', { class: 'band', id: 'com-funciona' },
        el('div', { class: 'inner' },
          el('h2', {}, 'De la veu a les mans en menys de tres segons.'),
          el('div', { class: 'steps' }, ...STEPS.map((step) =>
            el('div', { class: 'step' }, el('b', {}, step.title), el('p', {}, step.text), el('small', {}, step.tag)))),
          el('div', { class: 'figures' }, ...FIGURES.map((figure) =>
            el('div', { class: 'figure' }, el('strong', {}, figure.value), el('span', {}, figure.text)))),
        ),
      ),
      el('section', { class: 'band dark', id: 'extensio' },
        el('div', { class: 'inner split' },
          el('div', {},
            el('h2', {}, 'Signes al costat dels teus vídeos.'),
            el('p', { class: 'lead' }, 'L’extensió de Chrome llegeix els subtítols de YouTube i TikTok, o n’escolta l’àudio si no n’hi ha, i posa l’avatar a signar al costat del vídeo.'),
            el('div', { class: 'actions' },
              el('a', { class: 'button yellow', href: EXTENSION_URL, download: true }, 'Descarrega per a Chrome'),
            ),
            el('p', { class: 'lead', style: 'font-size:14px' }, 'Obre chrome://extensions, activa el mode de desenvolupador i arrossega-hi el fitxer.'),
          ),
          el('img', { src: `${import.meta.env.BASE_URL}brand/extensio.jpg`, alt: 'Un vídeo de YouTube amb l’avatar de signifiCAT signant al costat', loading: 'lazy' }),
        ),
      ),
      el('section', { class: 'band' },
        el('div', { class: 'inner two' },
          el('div', {},
            el('h3', {}, 'Conversa en les dues direccions'),
            el('p', {}, 'La persona sorda signa davant la càmera i signifiCAT ho diu en veu alta. El reconeixement de signes encara és en proves. ',
              el('a', { href: '#/conversa' }, 'Prova la Conversa')),
          ),
          el('div', {},
            el('h3', {}, 'Què encara no fa'),
            el('p', {}, 'Ningú de l’equip és signant i cap persona sorda ha revisat encara els signes. És un prototip: no substitueix un intèrpret de LSC.'),
          ),
        ),
      ),
      el('footer', {},
        el('img', { src: `${import.meta.env.BASE_URL}brand/significat-negre.svg`, alt: 'signifiCAT' }),
        el('span', {}, 'Fet a l’AINA Hack 2026 amb els models de català del projecte AINA. Avatar: Microsoft Rocketbox (MIT).'),
        el('img', { src: `${import.meta.env.BASE_URL}brand/aina-hack.svg`, alt: 'Aina Hack' }),
      ),
    ),
  );

  const unmountSpeak = mountSpeak(tool);
  if (isDemo()) {
    live.textContent = 'Demostració pública';
    live.dataset.state = 'offline';
  } else void languageStatus().then((status) => {
    live.textContent = status ? (status.online ? 'Models AINA en línia' : 'Mode sense xarxa: frases de demostració') : 'Sense servidor';
    live.dataset.state = status?.online ? 'online' : 'offline';
  });
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' }));
  return unmountSpeak;
}
