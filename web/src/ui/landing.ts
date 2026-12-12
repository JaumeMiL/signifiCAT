import { languageStatus } from '../conversation/api';
import { isDemo } from '../conversation/demo';
import { mountSpeak } from '../conversation/speak';
import { mountTranslator } from '../conversation/translator';
import { el } from './dom';

const base = import.meta.env.BASE_URL;
const brand = (name: string) => `${base}brand/${name}`;

const STEPS = [
  { title: 'Escolta', text: 'Whisper d’AINA Kit transcriu l’àudio en català.' },
  { title: 'Tradueix', text: 'ALIA passa la frase a gloses. Una glosa és el nom d’un signe, en majúscules; van en l’ordre de la LSC, que no és el del català: «On és l’hospital?» es fa HOSPITAL ON.' },
  { title: 'Interpreta', text: 'L’intèrpret virtual encadena signes del diccionari de LSC i lletreja els noms que hi falten.' },
];

/** The other way: a person in sign language, and signifiCAT says it in Catalan. */
const STEPS_BACK = [
  { title: 'Mira', text: 'La càmera, o un vídeo, i MediaPipe segueix les mans i el cos a cada fotograma.' },
  { title: 'Reconeix', text: 'El nostre model reconeix cada signe i ALIA d’AINA Kit passa la frase de gloses al català: NO DORMIR ESPERAR és «No vagis a dormir, espera.»' },
  { title: 'Parla', text: 'Matxa d’AINA Kit diu la frase en veu alta, en català.' },
];

// Results measured on the development setup, using a suite of 42 phrases for dictionary coverage.
const FIGURES = [
  { value: '0,27 s', text: 'Del final de la frase al primer signe en una prova de veu.' },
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
    ),
  );
}

function mountChromeSection(featured: boolean): HTMLElement {
  const logo = chromeIcon(20);
  return el('section', { class: `band chrome-band${featured ? ' featured' : ''}`, id: 'extensio' },
    el('div', { class: 'inner chrome-grid' },
      el('div', { class: 'chrome-copy' },
        el(featured ? 'h1' : 'h2', {}, 'Un pont entre el català ', el('span', {}, 'i la llengua de signes.')),
        el('p', { class: 'lead' }, 'Un intèrpret virtual bilateral i sense barreres. Porta a la llengua de signes catalana qualsevol vídeo, el text que seleccionis en una web o el que li diguis. I el que fas amb signes davant la càmera, ho diu en català, en veu o escrit en qualsevol camp de text. Amb l’extensió de Chrome i al mòbil, com una app.'),
        el('div', { class: 'chrome-actions' },
          el('a', { class: 'chrome-download', href: `${base}significat-chrome.zip`, download: true, 'aria-label': 'Descarrega l’extensió per a Chrome' },
            logo,
            el('span', {}, 'Extensió'),
          ),
          featured && el('a', { class: 'scene-link', href: '#/demo' }, 'Prova-ho sense instal·lar res'),
        ),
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
  const step = (system: string, logo: string, text: string) => el('li', {},
    el('strong', {}, el('img', { src: brand(`os/${logo}.svg`), alt: '', width: 22, height: 22 }), system),
    el('span', {}, text));
  return el('section', { id: 'mobil', class: 'mobile-band' },
    el('div', { class: 'mobile-text' },
      el('h2', {}, 'Al mòbil, ', el('span', {}, 'com una app.')),
      el('p', { class: 'lead' }, 'Afegeix signifiCAT a la pantalla d’inici i obre l’intèrpret amb la seva icona, sense botiga d’aplicacions.'),
      el('ol', { class: 'mobile-steps' },
        step('iPhone', 'apple', 'Safari → Compartir → Afegeix a la pantalla d’inici'),
        step('Android', 'android', 'Chrome → menú ⋮ → Afegeix a la pantalla d’inici'),
      ),
    ),
    el('div', { class: 'phone', 'aria-hidden': 'true' },
      el('div', { class: 'phone-screen' },
        el('div', { class: 'phone-top' }, el('img', { src: brand('simbol.svg'), alt: '', width: 16, height: 16 }), 'signifiCAT'),
        el('img', { class: 'phone-avatar', src: brand('interpret.webp'), alt: '', width: 720, height: 900, loading: 'lazy' }),
        el('div', { class: 'phone-talk' }, el('span', { class: 'live-dot' })),
      ),
    ),
  );
}

/** How it works: three steps, each with a small picture of what happens, then the test figures. */
function mountMethodSection(_demo: boolean): HTMLElement {
  const wave = el('div', { class: 'step-visual wave', 'aria-hidden': 'true' },
    ...Array.from({ length: 18 }, (_, i) => el('i', { style: `--i:${i}` })));
  const words = el('div', { class: 'step-visual words', 'aria-hidden': 'true' },
    el('span', { class: 'words-said' }, '«On és l’hospital?»'),
    el('span', { class: 'words-arrow' }),
    el('span', { class: 'words-glosses' }, el('b', {}, 'HOSPITAL'), el('b', {}, 'ON')),
  );
  const signer = el('div', { class: 'step-visual signer', 'aria-hidden': 'true' },
    el('img', { src: brand('interpret.webp'), alt: '', width: 720, height: 900, loading: 'lazy' }));
  const visuals = [wave, words, signer];
  // Muted as a property too: without it Safari and Chrome will not start the video on their own.
  const clip = el('video', { src: `${base}sign-model/demo.mp4`, muted: true, autoplay: true, loop: true, playsinline: true, preload: 'metadata' }) as HTMLVideoElement;
  clip.muted = true;
  const camera = el('div', { class: 'step-visual signer watch', 'aria-hidden': 'true' }, clip);
  const back = el('div', { class: 'step-visual words', 'aria-hidden': 'true' },
    el('span', { class: 'words-glosses' }, el('b', {}, 'NO'), el('b', {}, 'DORMIR'), el('b', {}, 'ESPERAR')),
    el('span', { class: 'words-arrow' }),
    el('span', { class: 'words-said' }, '«No vagis a dormir, espera.»'),
  );
  const voice = el('div', { class: 'step-visual wave', 'aria-hidden': 'true' },
    ...Array.from({ length: 18 }, (_, i) => el('i', { style: `--i:${i}` })));
  const visualsBack = [camera, back, voice];
  const flow = (steps: typeof STEPS, pictures: HTMLElement[]) => el('ol', { class: 'flow' }, ...steps.map((step, i) => el('li', { class: 'flow-step' },
    pictures[i],
    el('span', { class: 'flow-index' }, String(i + 1).padStart(2, '0')),
    el('h3', {}, step.title),
    el('p', {}, step.text),
  )));
  return el('section', { class: 'band method', id: 'com-funciona' },
    el('div', { class: 'inner' },
      el('div', { class: 'method-head' },
        el('h2', {}, 'De la veu a la interpretació'),
        el('p', { class: 'lead' }, 'Tres passos, de la veu al signe.'),
      ),
      flow(STEPS, visuals),
      el('div', { class: 'method-head method-back' },
        el('h2', {}, 'De la interpretació a la veu'),
        el('p', { class: 'lead' }, 'I al revés, del signe a la veu.'),
      ),
      flow(STEPS_BACK, visualsBack),
      el('div', { class: 'proof' },
        ...FIGURES.map((figure) => el('div', { class: 'proof-figure' }, el('strong', {}, figure.value), el('span', {}, figure.text))),
      ),
    ),
  );
}

/** The three AINA Kit models signifiCAT calls: title and the way to the licences on the left, a card per model on the right. */
function mountAinaSection(): HTMLElement {
  const models = [
    { model: 'Whisper Large v3', title: 'De la veu al text', text: 'Escolta l’àudio del vídeo o el micròfon i en treu la frase en català.' },
    { model: 'ALIA-40B', title: 'Entre el català i les gloses', text: 'Tradueix en tots dos sentits: del català als signes, i dels signes que llegeix la càmera al català.' },
    { model: 'Matxa', title: 'Del text a la veu', text: 'Diu en veu alta, en català, el que l’altra persona ha dit en llengua de signes.' },
  ];
  return el('section', { class: 'band kit', id: 'aina-kit' },
    el('div', { class: 'inner kit-grid' },
      el('div', { class: 'kit-head' },
        el('h2', {}, 'Fet amb AINA Kit'),
        el('p', { class: 'lead' }, 'Tres models en català, a través de l’API de l’AINA Hack.'),
        el('a', { class: 'kit-licences', href: '#/llicencies' }, 'Tots els models i llicències', el('span', { 'aria-hidden': 'true' }, '→')),
      ),
      el('ul', { class: 'kit-models' }, ...models.map((m) => el('li', {},
        el('p', { class: 'kit-model' }, m.model),
        el('div', {},
          el('h3', {}, m.title),
          el('p', {}, m.text),
        ),
      ))),
    ),
  );
}

/** The team, briefly: who built what. */
function mountTeamSection(): HTMLElement {
  // A photo at public/team/<file>.jpg takes the place of the initials once it is there.
  const person = (name: string, file: string, role: string, url: string) => {
    const initials = el('span', { class: 'person-initial', 'aria-hidden': 'true' }, name.split(' ').map((w) => w[0]).join('').slice(0, 2));
    const photo = el('img', { class: 'person-photo', src: `${base}team/${file}.jpg`, alt: name, width: 88, height: 88 }) as HTMLImageElement;
    photo.addEventListener('load', () => initials.replaceWith(photo));
    return el('li', { class: 'person' },
      initials,
      el('strong', {}, name),
      el('span', {}, role),
      el('a', { href: url, target: '_blank', rel: 'noopener' }, 'LinkedIn'),
    );
  };
  return el('section', { class: 'band team-band', id: 'qui-som' },
    el('div', { class: 'inner' },
      el('h2', {}, 'Qui som'),
      el('ul', { class: 'team' },
        person('Sergi Adrover', 'adrover', 'Estudiant de Màster en Ciberseguretat', 'https://www.linkedin.com/in/sergi-adrover/'),
        person('Jaume Mora', 'mora', 'Estudiant de Màster en Computer Vision', 'https://www.linkedin.com/in/jaumemil'),
        person('Irene Pumares', 'pumares', 'Estudiant de Màster en Computer Vision', 'https://www.linkedin.com/in/irenepumares/'),
      ),
    ),
  );
}

/** True when signifiCAT runs from the phone's home screen (the installed web app). */
export function openedAsApp(): boolean {
  const query = new URLSearchParams(location.search);
  if (query.has('web')) return false;
  return query.has('app')
    || matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function mountLanding(root: HTMLElement, section?: string): () => void {
  const demo = isDemo();
  const live = el('span', { class: 'live', id: 'language-status', role: 'status', hidden: demo }, demo ? '' : 'Connectant…');
  const tool = el('div', { class: 'translator' });
  const introduction = el('div', { class: 'speak-intro' },
    el(demo ? 'h2' : 'h1', {}, demo ? 'Prova-ho aquí. ' : 'El català, ', el('span', {}, demo ? 'Parla-li i t’interpreta.' : 'en signes.')),
    el('p', { class: 'lead' }, demo
      ? 'Digues una frase en català i l’intèrpret virtual la fa en llengua de signes catalana.'
      : 'Parla o escriu en català i l’intèrpret virtual ho tradueix a la llengua de signes catalana.'),
    live,
  );

  const chrome = mountChromeSection(demo);
  const translator = el('section', {
    class: demo ? 'band hero scene-band dark' : 'band hero', id: 'demo', 'aria-label': 'Traductor',
  }, el('div', { class: 'inner' }, tool));
  if (openedAsApp()) {
    // Opened from the home-screen icon: only the interpreter you speak to.
    document.documentElement.dataset.app = '';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#1d1d21');
    root.replaceChildren(el('main', { class: 'landing app-only' }, translator));
    return mountSpeak(tool, el('div', { class: 'speak-intro app-bar' },
      el('span', { class: 'app-name' }, el('img', { src: brand('simbol.svg'), alt: '', width: 22, height: 22 }), 'signifiCAT'),
      el('a', { class: 'app-switch', href: './?web' }, 'Web')));
  }
  root.replaceChildren(el('main', { class: 'landing' },
    ...(demo ? [chrome, translator] : [translator, chrome]),
    mountMethodSection(demo),
    mountAinaSection(),
    el('div', { class: 'band more-band' },
      el('div', { class: 'inner' },
        mountMobileSection(),
      ),
    ),
    mountTeamSection(),
    el('footer', {},
      el('div', { class: 'inner footer-grid' },
        el('a', { href: '#/' }, el('img', { src: brand('significat-negre.svg'), alt: 'signifiCAT', width: 106, height: 32 })),
        el('span', {}, '© 2026 signifiCAT · Fet a l’AINA Hack 2026 amb AINA Kit · ', el('a', { class: 'footer-link', href: '#/llicencies' }, 'Models i llicències')),
        el('a', { class: 'aina-link', href: 'https://eurecat.org/calendari/aina-hack-2026/', target: '_blank', rel: 'noopener', 'aria-label': 'AINA Hack 2026, a Eurecat' }, el('img', { src: brand('aina-hack-fosc.svg'), alt: '', class: 'aina-logo', width: 98, height: 50 })),
      ),
    ),
  ));

  // Both directions: «Parla → Signes» and «Signes → Català» behind one switch.
  const unmountSpeak = mountTranslator(tool, introduction);
  if (!demo) void languageStatus().then((status) => {
    live.textContent = status ? (status.online ? 'Models AINA en línia' : 'Mode sense xarxa') : 'Sense servidor';
    live.dataset.state = status?.online ? 'online' : 'offline';
  });
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView());
  return unmountSpeak;
}
