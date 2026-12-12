import { languageStatus } from '../conversation/api';
import { isDemo } from '../conversation/demo';
import { mountSpeak } from '../conversation/speak';
import { el } from './dom';

const base = import.meta.env.BASE_URL;
const brand = (name: string) => `${base}brand/${name}`;

const STEPS = [
  { title: 'Escolta', text: 'Whisper d’AINA Kit transcriu l’àudio en català.' },
  { title: 'Tradueix', text: 'ALIA ordena la frase en gloses, les etiquetes dels signes que farà l’avatar.' },
  { title: 'Interpreta', text: 'L’intèrpret virtual encadena signes del diccionari de LSC i lletreja els noms que hi falten.' },
];

// Results measured on the development setup, using a suite of 42 phrases for dictionary coverage.
const FIGURES = [
  { value: '2,7 s', text: 'Del final de la frase al primer signe en una prova de veu.' },
  { value: '91 %', text: 'Gloses trobades al diccionari en 42 frases de prova.' },
];

/** The Chrome mark drawn in one colour (outline, Lucide's 'chrome' geometry), so it takes the button's ink. */
export function chromeIcon(size: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: String(size), height: String(size), 'aria-hidden': 'true',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  const add = (tag: string, attrs: Record<string, string>) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  add('circle', { cx: '12', cy: '12', r: '10' });
  add('circle', { cx: '12', cy: '12', r: '4' });
  add('line', { x1: '21.17', y1: '8', x2: '12', y2: '8' });
  add('line', { x1: '3.95', y1: '6.06', x2: '8.54', y2: '14' });
  add('line', { x1: '10.88', y1: '21.94', x2: '15.46', y2: '14' });
  return svg;
}

/** The product at work, drawn in HTML: a selected paragraph, the right-click item and the interpreter beside it. */
function interpreterMock(featured: boolean): HTMLElement {
  const glosses = ['CONTRACTE', 'LLOGUER', 'REBUT', 'PRESENTAR'];
  return el('figure', { class: 'chrome-preview mock', 'aria-label': 'Un tràmit al navegador: el text seleccionat, l’opció Interpreta en LSC del clic dret i l’intèrpret virtual al costat' },
    el('div', { class: 'mock-window' },
      el('div', { class: 'mock-bar', 'aria-hidden': 'true' },
        el('span', { class: 'mock-dots' }, el('i'), el('i'), el('i')),
        el('span', { class: 'mock-url' }, 'tràmits · ajut al lloguer'),
      ),
      el('div', { class: 'mock-page', 'aria-hidden': 'true' },
        el('p', { class: 'mock-kicker' }, 'Tràmit'),
        el('p', { class: 'mock-title' }, 'Ajut per al pagament del lloguer'),
        el('p', {}, 'L’ajut cobreix una part del lloguer de l’habitatge habitual durant un any.'),
        el('p', {}, el('mark', {}, 'Per demanar-lo, cal presentar el contracte de lloguer i l’últim rebut pagat.')),
        el('p', { class: 'mock-faded' }, 'La sol·licitud es pot fer en línia o a les oficines d’atenció ciutadana.'),
        el('div', { class: 'mock-menu' },
          el('span', {}, 'Copia'),
          el('span', {}, 'Cerca la selecció'),
          el('span', { class: 'mock-menu-lsc' }, el('img', { src: brand('simbol.svg'), alt: '', width: 14, height: 14 }), 'Interpreta en LSC'),
        ),
      ),
    ),
    el('div', { class: 'mock-panel', 'aria-hidden': 'true' },
      el('div', { class: 'mock-panel-head' }, el('img', { src: brand('simbol.svg'), alt: '', width: 14, height: 14 }), 'Intèrpret'),
      el('img', { class: 'mock-avatar', src: brand('interpret.webp'), alt: '', width: 720, height: 900, loading: featured ? 'eager' : 'lazy' }),
      el('div', { class: 'mock-glosses' }, ...glosses.map((g, i) => el('span', { class: i === 1 ? 'on' : '' }, g))),
    ),
  );
}

function mountChromeSection(featured: boolean): HTMLElement {
  const logo = chromeIcon(20);
  return el('section', { class: `band chrome-band${featured ? ' featured' : ''}`, id: 'extensio' },
    el('div', { class: 'inner chrome-grid' },
      el('div', { class: 'chrome-copy' },
        el(featured ? 'h1' : 'h2', {}, 'Vídeos i webs, ', el('span', {}, 'en llengua de signes.')),
        el('p', { class: 'lead' }, 'Un intèrpret virtual tradueix a la llengua de signes catalana els subtítols de qualsevol vídeo, o el text que seleccionis amb el clic dret.'),
        el('div', { class: 'chrome-actions' },
          el('a', { class: 'chrome-download', href: `${base}significat-chrome.zip`, download: true, 'aria-label': 'Descarrega l’extensió per a Chrome' },
            logo,
            el('span', {}, 'Extensió'),
          ),
          featured && el('a', { class: 'scene-link', href: '#/demo' }, 'Prova-ho sense instal·lar res'),
        ),
        el('p', { class: 'pause-note' }, el('strong', {}, 'Pausa per interpretar. '), 'El vídeo espera l’intèrpret i continua quan acaba.'),
        el('details', { class: 'install' },
          el('summary', {}, 'Com instal·lar-la'),
          el('ol', {},
            el('li', {}, 'Descomprimeix el ZIP que t’has baixat.'),
            el('li', {}, 'Obre ', el('code', {}, 'chrome://extensions'), ' i activa el mode de desenvolupador.'),
            el('li', {}, 'Prem «Carrega l’extensió desempaquetada» i tria la carpeta descomprimida.'),
          ),
          el('p', {}, 'Engega el servidor de signifiCAT amb AINA Kit per traduir els subtítols o l’àudio.'),
        ),
      ),
      interpreterMock(featured),
    ),
  );
}

function mountMobileSection(): HTMLElement {
  return el('section', { id: 'mobil' },
    el('div', {},
      el('div', { class: 'mobile-copy' },
        el('img', { src: brand('app-192.png'), alt: '', loading: 'lazy', width: 78, height: 78 }),
        el('div', {},
          el('h2', {}, 'signifiCAT al mòbil'),
          el('p', { class: 'lead' }, 'Afegeix la web a la pantalla d’inici per obrir el traductor amb la seva icona.'),
        ),
      ),
      el('div', { class: 'mobile-instructions' },
        el('details', { class: 'install' },
          el('summary', {}, 'iPhone i iPad'),
          el('p', {}, 'A Safari, obre el menú Compartir, tria «Afegeix a la pantalla d’inici» i activa «Obre com a app web» si apareix.'),
        ),
        el('details', { class: 'install' },
          el('summary', {}, 'Android'),
          el('p', {}, 'A Chrome, obre el menú de tres punts, tria «Afegeix a la pantalla d’inici» i confirma «Instal·la» o «Afegeix».'),
        ),
      ),
    ),
  );
}

export function mountLanding(root: HTMLElement, section?: string): () => void {
  const demo = isDemo();
  const live = el('span', { class: 'live', id: 'language-status', role: 'status' }, demo ? 'Demostració pública' : 'Connectant…');
  const tool = el('div', { class: 'translator' });
  const introduction = el('div', { class: 'speak-intro' },
    el(demo ? 'h2' : 'h1', {}, demo ? 'Prova-ho aquí. ' : 'El català, ', el('span', {}, demo ? 'Una escena en LSC.' : 'en signes.')),
    el('p', { class: 'lead' }, demo
      ? 'Segueix una escena en llengua de signes catalana i decideix com continua.'
      : 'Parla o escriu en català i l’intèrpret virtual ho tradueix a la llengua de signes catalana.'),
    live,
  );

  const chrome = mountChromeSection(demo);
  const translator = el('section', {
    class: demo ? 'band hero scene-band dark' : 'band hero', id: 'demo', 'aria-label': 'Traductor',
  }, el('div', { class: 'inner' }, tool));
  root.replaceChildren(el('main', { class: 'landing' },
    ...(demo ? [chrome, translator] : [translator, chrome]),
    el('section', { class: 'band method', id: 'com-funciona' },
      el('div', { class: 'inner method-grid' },
        el('div', {},
          el('h2', {}, 'De la veu a la interpretació'),
          el('ol', { class: 'steps' }, ...STEPS.map((step) =>
            el('li', { class: 'step' }, el('h3', {}, step.title), el('p', {}, step.text)))),
        ),
        el('div', { class: 'results' },
          el('h3', {}, 'Resultats de les proves'),
          el('dl', { class: 'figures' }, ...FIGURES.map((figure) =>
            el('div', { class: 'figure' }, el('dt', {}, figure.value), el('dd', {}, figure.text)))),
          demo && el('a', { class: 'dashboard-link', href: `${base}tauler.html` }, 'Consulta el tauler de la demostració'),
        ),
      ),
    ),
    el('div', { class: 'band more-band' },
      el('div', { class: 'inner more-grid' },
        mountMobileSection(),
        el('section', { id: 'conversa' },
          el('h2', {}, 'Conversa en LSC'),
          el('p', { class: 'lead' }, 'El mode de conversa incorpora un reconeixedor experimental de signes amb la càmera.'),
          el('a', { class: 'button primary', href: '#/conversa' }, 'Obre el mode de conversa'),
        ),
      ),
    ),
    el('footer', {},
      el('div', { class: 'inner footer-grid' },
        el('a', { href: '#/' }, el('img', { src: brand('significat-negre.svg'), alt: 'signifiCAT', width: 106, height: 32 })),
        el('span', {}, 'Fet a l’AINA Hack 2026 amb AINA Kit. Avatar de Microsoft Rocketbox (MIT).'),
        el('img', { src: brand('aina-hack-fosc.svg'), alt: 'AINA Hack, 2a edició', class: 'aina-logo', width: 98, height: 50 }),
      ),
    ),
  ));

  const unmountSpeak = mountSpeak(tool, introduction);
  if (!demo) void languageStatus().then((status) => {
    live.textContent = status ? (status.online ? 'Models AINA en línia' : 'Mode sense xarxa') : 'Sense servidor';
    live.dataset.state = status?.online ? 'online' : 'offline';
  });
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView());
  return unmountSpeak;
}
