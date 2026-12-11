import { mountAvatarPreview } from './avatar/view';
import { createAvatar3d } from './avatar3d';
import type { Delegate } from './capture/mediapipe';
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
const ROUTES: { hash: string; label: string; mount: (root: HTMLElement) => () => void }[] = [
  { hash: '#/conversa', label: 'Conversa', mount: mountConversation },
  { hash: '#/gravar', label: 'Gravar', mount: (root) => mountRecord(root, { sourceKind, delegate, speed }) },
  { hash: '#/revisar', label: 'Revisar', mount: mountReview },
  { hash: '#/provar', label: 'Provar', mount: mountTry },
  { hash: '#/avatar', label: 'Avatar', mount: mountAvatarPreview },
  { hash: '#/avatar3d', label: 'Avatar 3D', mount: (root) => mountAvatarPreview(root, createAvatar3d) },
];
const DEFAULT_ROUTE = '#/gravar';

const app = document.querySelector<HTMLDivElement>('#app')!;
const nav = el('nav', {}, ...ROUTES.map((route) => el('a', { href: route.hash }, route.label)));
const content = el('div', { class: 'content' });
app.append(
  el('header', { class: 'top' },
    el('div', { class: 'brand' }, el('strong', {}, 'PONT'), el('span', {}, 'LSC ↔ català')),
    nav,
    sourceKind === 'mock' ? el('span', { class: 'badge' }, 'Font simulada') : null,
  ),
  content,
);

let unmount: (() => void) | null = null;

function render(): void {
  unmount?.();
  const route = ROUTES.find((candidate) => candidate.hash === location.hash) ?? ROUTES.find((candidate) => candidate.hash === DEFAULT_ROUTE)!;
  nav.querySelectorAll('a').forEach((link) => link.classList.toggle('current', link.getAttribute('href') === route.hash));
  unmount = route.mount(content);
}

window.addEventListener('hashchange', render);
render();
