import { languageStatus } from '../conversation/api';
import { isDemo } from '../conversation/demo';
import { mountSpeak } from '../conversation/speak';
import { el } from './dom';

/** The Chrome extension, packed next to the page by site/build.mjs (Codex) for https://signifi.cat/. */
const EXTENSION_URL = `${import.meta.env.BASE_URL}pont-chrome.zip`;

const STEPS = [
  { title: 'Escolta', text: 'Whisper d’AINA Kit transcriu l’àudio en català.' },
  { title: 'Tradueix', text: 'ALIA ordena la frase en gloses, les etiquetes dels signes que farà l’avatar.' },
  { title: 'Signa', text: 'L’avatar 3D encadena els signes del diccionari i lletreja els noms que hi falten.' },
];

// Measured, not estimated: language_eval (42 sentences), e2e/voice.mjs with real Whisper, the sign dictionary.
const FIGURES = [
  { value: '2,7 s', text: 'del final de la frase al primer signe, amb veu real' },
  { value: '91 %', text: 'dels signes de 42 frases de prova surten del diccionari; la resta es lletreja' },
];

/** signifiCAT's one page: the translator first, then how it works, the extension and the rest. */
export function mountLanding(root: HTMLElement, section?: string): () => void {
  const live = el('span', { class: 'live', id: 'language-status' }, 'Connectant…');
  const tool = el('div', { class: 'tool' });

  root.replaceChildren(
    el('main', { class: 'landing' },
      el('section', { class: 'band hero' },
        el('div', { class: 'inner hero-grid' },
          el('div', { class: 'hero-copy' },
            el('h1', {}, 'Del català a la ', el('span', {}, 'llengua de signes')),
            el('div', {},
              el('p', { class: 'lead' }, isDemo()
                ? 'Prova com signa l’avatar en llengua de signes catalana (LSC).'
                : 'Parla o escriu en català i mira com l’avatar signa la frase en llengua de signes catalana (LSC).'),
              live,
            ),
          ),
          el('section', { class: 'translator', 'aria-label': 'Traductor' }, tool),
        ),
      ),
      el('section', { class: 'band method', id: 'com-funciona' },
        el('div', { class: 'inner' },
          el('h2', {}, 'Com funciona'),
          el('div', { class: 'steps' }, ...STEPS.map((step) =>
            el('div', { class: 'step' }, el('h3', {}, step.title), el('p', {}, step.text)))),
          el('div', { class: 'figures' }, ...FIGURES.map((figure) =>
            el('div', { class: 'figure' }, el('strong', {}, figure.value), el('span', {}, figure.text)))),
          isDemo() && el('a', { class: 'dashboard-link', href: `${import.meta.env.BASE_URL}tauler.html` }, 'Consulta el tauler de la demostració'),
        ),
      ),
      el('section', { class: 'band dark', id: 'extensio' },
        el('div', { class: 'inner split' },
          el('div', {},
            el('h2', {}, 'Signes al costat dels teus vídeos'),
            el('p', { class: 'lead' }, 'Mira YouTube, 3Cat i TikTok amb l’avatar al costat. L’extensió fa servir els subtítols o escolta l’àudio amb AINA Kit. Activa «Pausa per signar» per donar temps a l’avatar entre fragments.'),
            el('div', { class: 'actions' },
              el('a', { class: 'button primary', href: EXTENSION_URL, download: true }, 'Descarrega per a Chrome'),
            ),
            el('details', { class: 'install' },
              el('summary', {}, 'Com instal·lar-la'),
              el('ol', {},
                el('li', {}, 'Descomprimeix el ZIP que t’has baixat.'),
                el('li', {}, 'Obre ', el('code', {}, 'chrome://extensions'), ' i activa el mode de desenvolupador.'),
                el('li', {}, 'Prem «Carrega l’extensió desempaquetada» i tria la carpeta descomprimida.'),
              ),
              el('p', {}, 'Per traduir vídeos, engega el servidor de PONT amb AINA Kit al teu ordinador.'),
            ),
          ),
          el('img', { src: `${import.meta.env.BASE_URL}brand/extensio.jpg`, alt: 'Un vídeo de YouTube amb l’avatar de signifiCAT signant al costat', loading: 'lazy' }),
        ),
      ),
      el('section', { class: 'band' },
        el('div', { class: 'inner two' },
          el('div', {},
            el('h3', {}, 'Conversa en les dues direccions'),
            el('p', {}, 'El mode de conversa incorpora un reconeixedor experimental de signes amb la càmera. ',
              el('a', { href: '#/conversa' }, 'Obre el mode de conversa')),
          ),
          el('div', {},
            el('h3', {}, 'Validació del prototip'),
            el('p', {}, 'Encara queda pendent revisar les traduccions amb persones signants de LSC.'),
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
    live.dataset.state = 'demo';
  } else void languageStatus().then((status) => {
    live.textContent = status ? (status.online ? 'Models AINA en línia' : 'Mode sense xarxa: frases de demostració') : 'Sense servidor';
    live.dataset.state = status?.online ? 'online' : 'offline';
  });
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' }));
  return unmountSpeak;
}
