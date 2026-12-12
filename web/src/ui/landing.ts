import { languageStatus } from '../conversation/api';
import { isDemo } from '../conversation/demo';
import { mountSpeak } from '../conversation/speak';
import { el } from './dom';

const base = import.meta.env.BASE_URL;
const brand = (name: string) => `${base}brand/${name}`;

const STEPS = [
  { title: 'Escolta', text: 'Whisper d’AINA Kit transcriu l’àudio en català.' },
  { title: 'Tradueix', text: 'ALIA passa la frase a gloses. Una glosa és el nom d’un signe, en majúscules; van en l’ordre de la LSC, que no és el del català: «On és l’hospital?» es fa HOSPITAL ON.' },
  { title: 'Interpreta', text: 'L’intèrpret virtual encadena signes del diccionari de LSC i lletreja els noms que hi falten.' },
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
        el(featured ? 'h1' : 'h2', {}, 'Vídeos i webs, ', el('span', {}, 'en llengua de signes.')),
        el('p', { class: 'lead' }, 'Un intèrpret virtual tradueix a la llengua de signes catalana els subtítols de qualsevol vídeo, o el text que seleccionis amb el clic dret.'),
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
function mountMethodSection(demo: boolean): HTMLElement {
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
  return el('section', { class: 'band method', id: 'com-funciona' },
    el('div', { class: 'inner' },
      el('div', { class: 'method-head' },
        el('h2', {}, 'De la veu a la interpretació'),
        el('p', { class: 'lead' }, 'Tres passos, de la veu al signe.'),
      ),
      el('ol', { class: 'flow' }, ...STEPS.map((step, i) => el('li', { class: 'flow-step' },
        visuals[i],
        el('span', { class: 'flow-index' }, String(i + 1).padStart(2, '0')),
        el('h3', {}, step.title),
        el('p', {}, step.text),
      ))),
      el('div', { class: 'proof' },
        ...FIGURES.map((figure) => el('div', { class: 'proof-figure' }, el('strong', {}, figure.value), el('span', {}, figure.text))),
        demo ? el('a', { class: 'dashboard-link', href: `${base}tauler.html` }, 'Consulta el tauler de la demostració') : null,
      ),
    ),
  );
}

/** The three AINA Kit models signifiCAT calls, in the same cards as Com funciona. */
function mountAinaSection(): HTMLElement {
  const listen = el('div', { class: 'step-visual kit-listen', 'aria-hidden': 'true' },
    el('div', { class: 'wave small' }, ...Array.from({ length: 12 }, (_, i) => el('i', { style: `--i:${i}` }))),
    el('span', { class: 'kit-text' }, 'Tinc mal de cap'),
  );
  const translate = el('div', { class: 'step-visual kit-both', 'aria-hidden': 'true' },
    el('span', { class: 'kit-text' }, 'Tinc mal de cap'),
    el('span', { class: 'kit-swap' }, '⇅'),
    el('span', { class: 'words-glosses' }, el('b', {}, 'JO'), el('b', {}, 'MAL DE CAP')),
  );
  const voice = el('div', { class: 'step-visual kit-voice', 'aria-hidden': 'true' },
    el('span', { class: 'kit-text' }, 'Bon dia'),
    el('span', { class: 'kit-speaker' }, el('i'), el('i'), el('i')),
  );
  const models = [
    { visual: listen, model: 'Whisper Large v3 · català', title: 'De la veu al text', text: 'Escolta l’àudio del vídeo o el micròfon i en treu la frase en català.' },
    { visual: translate, model: 'ALIA-40B', title: 'Entre el català i les gloses', text: 'Tradueix en tots dos sentits: del català als signes, i dels signes que llegeix la càmera al català.' },
    { visual: voice, model: 'Matxa', title: 'Del text a la veu', text: 'Diu en veu alta, en català, el que l’altra persona ha signat.' },
  ];
  return el('section', { class: 'band method kit', id: 'aina-kit' },
    el('div', { class: 'inner' },
      el('div', { class: 'method-head' },
        el('h2', {}, 'Fet amb AINA Kit'),
        el('p', { class: 'lead' }, 'Tres models en català, a través de l’API de l’AINA Hack. La clau no surt mai del servidor.'),
      ),
      el('ol', { class: 'flow' }, ...models.map((m) => el('li', { class: 'flow-step' },
        m.visual,
        el('span', { class: 'flow-index' }, m.model),
        el('h3', {}, m.title),
        el('p', {}, m.text),
      ))),
      el('p', { class: 'kit-licences' }, toLicences('Models, avatar i llicències, al final de la pàgina')),
    ),
  );
}

/** A link to the licences at the foot of the page that scrolls there without changing the route. */
function toLicences(text: string): HTMLElement {
  const link = el('a', { class: 'scene-link', href: '#llicencies' }, text);
  link.addEventListener('click', (event) => {
    event.preventDefault();
    document.getElementById('llicencies')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  });
  return link;
}

/** Conversation mode in the same three cards as Com funciona: you speak, they sign, you hear it. */
function mountConversaSection(): HTMLElement {
  const speak = el('div', { class: 'step-visual kit-listen', 'aria-hidden': 'true' },
    el('div', { class: 'wave small' }, ...Array.from({ length: 12 }, (_, i) => el('i', { style: `--i:${i}` }))),
    el('span', { class: 'kit-text' }, 'Què et passa?'),
  );
  const read = el('div', { class: 'step-visual words', 'aria-hidden': 'true' },
    el('span', { class: 'words-glosses' }, el('b', {}, 'AHIR'), el('b', {}, 'PANXA'), el('b', {}, 'MAL')),
    el('span', { class: 'words-arrow' }),
    el('span', { class: 'words-said' }, '«Ahir em feia mal la panxa.»'),
  );
  const voice = el('div', { class: 'step-visual kit-voice', 'aria-hidden': 'true' },
    el('span', { class: 'kit-text' }, 'Ahir em feia mal la panxa'),
    el('span', { class: 'kit-speaker' }, el('i'), el('i'), el('i')),
  );
  const steps = [
    { visual: speak, title: 'Tu parles', text: 'Whisper escriu el que dius i l’intèrpret virtual ho signa en LSC.' },
    { visual: read, title: 'L’altra persona signa', text: 'La càmera segueix les mans i el cos i reconeix els signes. ALIA en fa una frase en català.' },
    { visual: voice, title: 'Ho sents en veu alta', text: 'Matxa diu la frase en català, i també la veus escrita a la pantalla.' },
  ];
  return el('section', { class: 'band method conversa', id: 'conversa' },
    el('div', { class: 'inner' },
      el('div', { class: 'method-head' },
        el('h2', {}, 'Conversa en LSC'),
        el('p', { class: 'lead' }, 'En tots dos sentits. Experimental.'),
      ),
      el('ol', { class: 'flow' }, ...steps.map((step, i) => el('li', { class: 'flow-step' },
        step.visual,
        el('span', { class: 'flow-index' }, String(i + 1).padStart(2, '0')),
        el('h3', {}, step.title),
        el('p', {}, step.text),
      ))),
      el('div', { class: 'conversa-cta' }, el('a', { class: 'scene-link', href: '#/conversa' }, 'Obre el mode de conversa')),
    ),
  );
}

// Licences as declared by each source (model cards on Hugging Face, docs/FONTS-I-LLICENCIES.md).
type Licensed = { name: string; by: string; use: string; licence: string; href?: string };

/** One colour per kind of licence, so the page can be read at a glance. */
function licenceKind(licence: string): string {
  if (/NC/.test(licence)) return 'nc';
  if (/SA|GPL/.test(licence)) return 'share';
  if (/CC BY/.test(licence)) return 'by';
  if (/Apache|MIT/.test(licence)) return 'free';
  return 'none';
}
const chips = (licence: string) => licence.split(' · ').map((one) => el('span', { class: `lic lic-${licenceKind(one)}` }, one));

/** Small line icons drawn from a few SVG paths (24×24, stroked in the current colour). */
function icon(...paths: string[]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
const ICONS = {
  mic: () => icon('M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z', 'M5 10v1a7 7 0 0 0 14 0v-1', 'M12 18v4'),
  wave: () => icon('M2 12h3l2-6 3 12 3-9 2 6 2-3h5'),
  swap: () => icon('M7 4 3 8l4 4', 'M3 8h14', 'M17 12l4 4-4 4', 'M21 16H7'),
  speaker: () => icon('M11 5 6 9H2v6h4l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'),
  camera: () => icon('M3 8h4l2-3h6l2 3h4v12H3z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
  hand: () => icon('M8 13V6a1.5 1.5 0 0 1 3 0v5', 'M11 11V4.5a1.5 1.5 0 0 1 3 0V11', 'M14 11V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L2.3 13.6a1.5 1.5 0 0 1 2.5-1.7L8 15'),
  person: () => icon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'),
};

const RAILS = [
  { title: 'Català → LSC', nodes: [
    { icon: ICONS.mic, name: 'La teva veu', sub: 'Micròfon o vídeo' },
    { icon: ICONS.wave, name: 'Whisper Large v3', sub: 'Veu → text', licence: 'Apache 2.0' },
    { icon: ICONS.swap, name: 'ALIA-40B', sub: 'Text → gloses', licence: 'Apache 2.0' },
    { icon: ICONS.person, name: 'Intèrpret virtual', sub: 'Avatar i diccionaris de LSC', licence: 'MIT' },
  ] },
  { title: 'LSC → Català', nodes: [
    { icon: ICONS.camera, name: 'La càmera', sub: 'Mans, cos i cara' },
    { icon: ICONS.hand, name: 'Reconeixement', sub: 'MediaPipe i el Corpus de l’IEC', licence: 'Apache 2.0 · CC BY 4.0' },
    { icon: ICONS.swap, name: 'ALIA-40B', sub: 'Gloses → text', licence: 'Apache 2.0' },
    { icon: ICONS.speaker, name: 'Matxa', sub: 'Text → veu', licence: 'GPL 3.0 · CC BY-NC 4.0' },
  ] },
];

const AINA_MODELS: (Licensed & { icon: () => SVGSVGElement })[] = [
  { icon: ICONS.wave, name: 'Whisper Large v3 · català', by: 'Projecte Aina', use: 'Escolta i escriu el que es diu.', licence: 'Apache 2.0', href: 'https://huggingface.co/projecte-aina/whisper-large-v3-ca-3catparla' },
  { icon: ICONS.swap, name: 'ALIA-40B', by: 'Barcelona Supercomputing Center', use: 'Tradueix entre el català i les gloses, en tots dos sentits.', licence: 'Apache 2.0', href: 'https://huggingface.co/BSC-LT/ALIA-40b' },
  { icon: ICONS.speaker, name: 'Matxa', by: 'Projecte Aina', use: 'Diu en veu alta la frase en català.', licence: 'GPL 3.0', href: 'https://huggingface.co/projecte-aina/matxa-tts-cat-multiaccent' },
  { icon: ICONS.wave, name: 'alVoCat', by: 'Projecte Aina', use: 'El vocoder que fa sonar la veu de Matxa.', licence: 'CC BY-NC 4.0', href: 'https://huggingface.co/projecte-aina/alvocat-vocos-22khz' },
];
const SIGN_SOURCES: Licensed[] = [
  { name: 'Vocabulari bàsic en LSC', by: 'Secretaria de Política Lingüística · Wikimedia Commons', use: 'Signes de l’avatar.', licence: 'CC BY 3.0' },
  { name: 'Wikisign LSC', by: 'Comunitat de Wikisign', use: 'Signes i l’abecedari per lletrejar.', licence: 'CC BY-SA 2.0 ES' },
  { name: 'Mira què dic!', by: 'Departament d’Educació · XTEC', use: 'Diccionari de signes.', licence: 'No declarada' },
];
const RECOGNITION: Licensed[] = [
  { name: 'Corpus de referència de la LSC', by: 'Institut d’Estudis Catalans, 2025', use: 'Entrena el reconeixement de signes.', licence: 'CC BY 4.0' },
  { name: 'MediaPipe', by: 'Google', use: 'Troba les mans i el cos a la imatge.', licence: 'Apache 2.0' },
  { name: 'LSC-CARE', by: 'Barcelona Supercomputing Center', use: 'Exemples i avaluació de la traducció.', licence: 'CC BY 4.0' },
];
const LEGEND = [
  { kind: 'free', text: 'Lliure: Apache, MIT' },
  { kind: 'by', text: 'Cal citar l’autor: CC BY' },
  { kind: 'share', text: 'Es comparteix igual: GPL, CC BY-SA' },
  { kind: 'nc', text: 'Ús no comercial: CC BY-NC' },
  { kind: 'none', text: 'Sense llicència declarada' },
];

function sourceRow(item: Licensed): HTMLElement {
  return el('li', { class: 'lic-row' },
    el('div', {}, el('strong', {}, item.name), el('span', {}, item.by), el('p', {}, item.use)),
    el('div', { class: 'lic-chips' }, ...chips(item.licence)),
  );
}

function mountLicencesSection(): HTMLElement {
  return el('section', { class: 'band credits dark', id: 'llicencies' },
    el('div', { class: 'inner' },
      el('div', { class: 'method-head' },
        el('h2', {}, 'Models i llicències'),
        el('p', { class: 'lead' }, 'Tot el que fa servir signifiCAT i no hem fet nosaltres.'),
      ),
      el('div', { class: 'lic-rails' }, ...RAILS.map((rail) => el('div', { class: 'lic-rail' },
        el('h3', {}, rail.title),
        el('ol', {}, ...rail.nodes.map((node) => el('li', { class: `lic-node${node.licence ? '' : ' lic-start'}` },
          el('span', { class: 'lic-icon' }, node.icon()),
          el('strong', {}, node.name),
          el('span', { class: 'lic-sub' }, node.sub),
          node.licence ? el('span', { class: 'lic-chips' }, ...chips(node.licence)) : null,
        ))),
      ))),
      el('h3', { class: 'lic-title' }, 'Models d’AINA Kit'),
      el('ul', { class: 'lic-models' }, ...AINA_MODELS.map((model) => el('li', { class: 'lic-model' },
        el('span', { class: 'lic-icon big' }, model.icon()),
        el('strong', {}, model.name),
        el('span', { class: 'lic-by' }, model.by),
        el('p', {}, model.use),
        el('div', { class: 'lic-foot' },
          el('span', { class: 'lic-chips' }, ...chips(model.licence)),
          model.href ? el('a', { href: model.href, target: '_blank', rel: 'noopener' }, 'Fitxa ↗') : null,
        ),
      ))),
      el('div', { class: 'lic-more' },
        el('article', { class: 'lic-card lic-avatar' },
          el('div', { class: 'lic-avatar-pic' }, el('img', { src: brand('interpret.webp'), alt: '', width: 720, height: 900, loading: 'lazy' })),
          el('div', { class: 'lic-avatar-text' },
            el('h3', {}, 'Avatar'),
            el('ul', {},
              sourceRow({ name: 'Microsoft Rocketbox', by: 'Microsoft', use: 'La persona en 3D de l’intèrpret.', licence: 'MIT' }),
              sourceRow({ name: 'three.js', by: 'Comunitat de three.js', use: 'La dibuixa al navegador.', licence: 'MIT' }),
            ),
          ),
        ),
        el('article', { class: 'lic-card' }, el('h3', {}, 'Signes'), el('ul', {}, ...SIGN_SOURCES.map(sourceRow))),
        el('article', { class: 'lic-card' }, el('h3', {}, 'Reconeixement i avaluació'), el('ul', {}, ...RECOGNITION.map(sourceRow))),
      ),
      el('ul', { class: 'lic-legend', 'aria-label': 'Què vol dir cada color' },
        ...LEGEND.map((entry) => el('li', {}, el('i', { class: `lic-dot lic-${entry.kind}` }), entry.text))),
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
      el('p', { class: 'lead' }, 'Som alquerIA, un equip de tres. Hem fet signifiCAT a l’AINA Hack 2026.'),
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
      ? 'Digues una frase en català: el navegador l’escriu i l’intèrpret virtual la fa en llengua de signes catalana.'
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
    mountConversaSection(),
    el('div', { class: 'band more-band' },
      el('div', { class: 'inner' },
        mountMobileSection(),
      ),
    ),
    mountTeamSection(),
    mountLicencesSection(),
    el('footer', {},
      el('div', { class: 'inner footer-grid' },
        el('a', { href: '#/' }, el('img', { src: brand('significat-negre.svg'), alt: 'signifiCAT', width: 106, height: 32 })),
        el('span', {}, 'Fet a l’AINA Hack 2026 amb AINA Kit. Avatar de Microsoft Rocketbox (MIT).'),
        el('a', { class: 'aina-link', href: 'https://eurecat.org/calendari/aina-hack-2026/', target: '_blank', rel: 'noopener', 'aria-label': 'AINA Hack 2026, a Eurecat' }, el('img', { src: brand('aina-hack-fosc.svg'), alt: '', class: 'aina-logo', width: 98, height: 50 })),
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
