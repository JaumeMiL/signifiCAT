import { mountAvatarPreview } from './avatar/view';
import { createAvatar3d } from './avatar3d';
import type { Delegate } from './capture/mediapipe';
import { mountSpeak } from './conversation/speak';
import { mountConversation } from './conversation/view';
import { mountTry } from './recognize/view';
import { mountRecord } from './record/view';
import { mountReview } from './review/view';
import { el } from './ui/dom';

const params = new URLSearchParams(location.search);
const sourceKind = params.get('source') === 'mock' ? 'mock' : 'camera';
const delegate = params.get('delegate')?.toUpperCase() === 'CPU' ? ('CPU' as Delegate) : undefined;
const speed = Math.min(10, Math.max(1, Number(params.get('speed')) || 1));

// One entry per screen. Each lane mounts its own view from its own folder.
// `tool` routes are the team's workbench: they go in a smaller group at the end of the bar.
const ROUTES: { hash: string; label: string; tool?: boolean; mount: (root: HTMLElement) => () => void }[] = [
  { hash: '#/parla', label: 'Parla → Signes', mount: mountSpeak },
  { hash: '#/conversa', label: 'Conversa', mount: mountConversation },
  { hash: '#/gravar', label: 'Gravar', tool: true, mount: (root) => mountRecord(root, { sourceKind, delegate, speed }) },
  { hash: '#/revisar', label: 'Revisar', tool: true, mount: mountReview },
  { hash: '#/provar', label: 'Provar', tool: true, mount: mountTry },
  { hash: '#/avatar', label: 'Avatar', tool: true, mount: mountAvatarPreview },
  { hash: '#/avatar3d', label: 'Avatar 3D', tool: true, mount: (root) => mountAvatarPreview(root, createAvatar3d) },
];
const DEFAULT_ROUTE = '#/parla';
// The product page (site/, published on GitHub Pages) explains PONT: the app opens straight on the translator.
const SITE_URL = 'https://jaumemil.github.io/ainahack2026/';

const app = document.querySelector<HTMLDivElement>('#app')!;
const link = (route: (typeof ROUTES)[number]) => el('a', { href: route.hash, class: route.tool ? 'tool' : undefined }, route.label);
const nav = el('nav', {},
  ...ROUTES.filter((route) => !route.tool).map(link),
  el('a', { href: SITE_URL, class: 'site-link' }, 'Què és PONT ↗'),
  el('span', { class: 'tools', 'aria-label': 'Eines de l’equip' }, ...ROUTES.filter((route) => route.tool).map(link)),
);
const content = el('div', { class: 'content' });
app.append(
  el('header', { class: 'top' },
    el('a', { class: 'brand', href: SITE_URL, title: 'Web de PONT' }, el('img', { src: `${import.meta.env.BASE_URL}pont.png`, alt: '', width: 26, height: 26 }), el('strong', {}, 'PONT'), el('span', {}, 'català ↔ LSC')),
    nav,
    sourceKind === 'mock' ? el('span', { class: 'badge' }, 'Font simulada') : null,
  ),
  content,
);

let unmount: (() => void) | null = null;

function render(): void {
  unmount?.();
  const route = ROUTES.find((candidate) => candidate.hash === location.hash) ?? ROUTES.find((candidate) => candidate.hash === DEFAULT_ROUTE)!;
  document.body.dataset.route = route.hash.slice(2);
  nav.querySelectorAll('a').forEach((link) => link.classList.toggle('current', link.getAttribute('href') === route.hash));
  unmount = route.mount(content);
}

window.addEventListener('hashchange', render);
render();
