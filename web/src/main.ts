import { mountAvatarPreview } from './avatar/view';
import { createAvatar3d } from './avatar3d';
import type { Delegate } from './capture/mediapipe';
import { detectDemo, isDemo } from './conversation/demo';
import { mountConversation } from './conversation/view';
import { mountTry } from './recognize/view';
import { mountRecord } from './record/view';
import { mountReview } from './review/view';
import { el } from './ui/dom';
import { chromeIcon, mountLanding } from './ui/landing';
import { mountLicences } from './ui/licences';

const params = new URLSearchParams(location.search);
const sourceKind = params.get('source') === 'mock' ? 'mock' : 'camera';
const delegate = params.get('delegate')?.toUpperCase() === 'CPU' ? ('CPU' as Delegate) : undefined;
const speed = Math.min(10, Math.max(1, Number(params.get('speed')) || 1));

// One entry per screen. Each lane mounts its own view from its own folder.
// `tool` routes are the team's workbench: they go in a smaller group at the end of the bar.
// The one page (#/) also answers its sections (#/com-funciona, #/extensio) and #/parla, without remounting.
const ROUTES: { hash: string; label: string; tool?: boolean; unlisted?: boolean; aliases?: string[]; mount: (root: HTMLElement, section?: string) => () => void }[] = [
  { hash: '#/', label: 'Tradueix', aliases: ['#/parla', '#demo', '#/demo', '#/com-funciona', '#/aina-kit', '#extensio', '#/extensio', '#/mobil', '#/qui-som', ''], mount: mountLanding },
  // Needs the server; on the published site there is no conversation to have, so it goes back to the demo.
  { hash: '#/conversa', label: 'Conversa', mount: (root) => {
    if (!isDemo()) return mountConversation(root);
    location.replace('#/demo');
    return () => {};
  } },
  // Linked from the footer only, not from the bar.
  { hash: '#/llicencies', label: 'Models i llicències', unlisted: true, mount: mountLicences },
  { hash: '#/gravar', label: 'Gravar', tool: true, mount: (root) => mountRecord(root, { sourceKind, delegate, speed }) },
  { hash: '#/revisar', label: 'Revisar', tool: true, mount: mountReview },
  { hash: '#/provar', label: 'Provar', tool: true, mount: mountTry },
  { hash: '#/avatar', label: 'Avatar', tool: true, mount: (root) => mountAvatarPreview(root) },
  { hash: '#/avatar3d', label: 'Avatar 3D', tool: true, mount: (root) => mountAvatarPreview(root, createAvatar3d) },
];
const SECTIONS = [
  { hash: '#/extensio', label: 'Extensió' },
  { hash: '#/demo', label: 'Prova-ho' },
  { hash: '#/com-funciona', label: 'Com funciona' },
  { hash: '#/aina-kit', label: 'AINA Kit' },
  { hash: '#/mobil', label: 'Mòbil' },
  { hash: '#/qui-som', label: 'Qui som' },
];
const home = ROUTES[0];

const app = document.querySelector<HTMLDivElement>('#app')!;
const link = (route: { hash: string; label: string; tool?: boolean }) => el('a', { href: route.hash, class: route.tool ? 'tool' : undefined }, route.label);
const homeLink = link(home);
const extensionLink = link(SECTIONS[0]);
const sceneLink = link(SECTIONS[1]);
const chromeDownload = el('a', {
  class: 'header-download',
  href: `${import.meta.env.BASE_URL}significat-chrome.zip`,
  download: true,
  hidden: true,
  'aria-label': 'Descarrega l’extensió per a Chrome',
}, chromeIcon(16), 'Extensió');
// Phones only (CSS): open the interpreter as an app, without the site around it.
const appLink = el('a', { class: 'header-app', href: './?app' }, 'App');
const nav = el('nav', { 'aria-label': 'Navegació principal' },
  homeLink, extensionLink, sceneLink, ...SECTIONS.slice(2).map(link),
  ...ROUTES.slice(1).filter((route) => !route.tool && !route.unlisted).map(link),
  el('span', { class: 'tools', 'aria-label': 'Eines de l’equip' }, ...ROUTES.filter((route) => route.tool).map(link)),
);
// Which links show depends on whether there is a server; keep the bar invisible (but in place) until we know.
nav.style.visibility = 'hidden';
const content = el('div', { class: 'content' });
app.append(
  el('header', { class: 'top' },
    el('a', { class: 'brand', href: '#/', title: 'signifiCAT' }, el('img', { src: `${import.meta.env.BASE_URL}brand/significat-negre.svg`, alt: 'signifiCAT', width: 101, height: 30 })),
    nav,
    sourceKind === 'mock' ? el('span', { class: 'badge' }, 'Font simulada') : null,
    appLink,
    chromeDownload,
  ),
  content,
);

const conversaLink = nav.querySelector<HTMLAnchorElement>('a[href="#/conversa"]')!;

function markCurrent(active: string, isSection: boolean): void {
  const links = Array.from(nav.querySelectorAll('a'));
  const activeLink = links.find((a) => !a.hidden && a.getAttribute('href') === active) ?? homeLink;
  links.forEach((a) => {
    const current = a === activeLink;
    a.classList.toggle('current', current);
    if (current) a.setAttribute('aria-current', isSection ? 'location' : 'page');
    else a.removeAttribute('aria-current');
  });
}

// On the one page, the bar follows the scroll: the section under the bar is the one marked.
content.addEventListener('scroll', () => {
  if (mounted !== home) return;
  {
    const line = content.getBoundingClientRect().top + content.clientHeight * 0.35;
    let active = home.hash;
    for (const s of SECTIONS) {
      const target = document.getElementById(s.hash.slice(2));
      if (target && target.offsetParent !== null && target.getBoundingClientRect().top <= line) active = s.hash;
    }
    if (content.scrollTop + content.clientHeight >= content.scrollHeight - 4) {
      const last = [...SECTIONS].reverse().find((s) => document.getElementById(s.hash.slice(2))?.offsetParent);
      if (last) active = last.hash;
    }
    markCurrent(active, active !== home.hash);
  }
}, { passive: true });

let unmount: (() => void) | null = null;
let mounted: (typeof ROUTES)[number] | null = null;

function render(): void {
  const hash = location.hash;
  const route = ROUTES.find((candidate) => candidate.hash === hash || candidate.aliases?.includes(hash)) ?? home;
  const demo = isDemo();
  chromeDownload.hidden = !demo;
  const section = hash === '#/parla' ? 'demo' : SECTIONS.find((candidate) => candidate.hash === hash || candidate.hash === `#/${hash.slice(1)}`)?.hash.slice(2);
  homeLink.textContent = demo ? 'Inici' : 'Tradueix';
  extensionLink.hidden = demo;
  sceneLink.hidden = !demo;
  nav.style.visibility = '';
  conversaLink.hidden = demo;
  markCurrent(section ? `#/${section}` : route.hash, Boolean(section));
  if (route === mounted && route === home) {
    // Same page: only scroll, so the avatar keeps playing.
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    if (section) document.getElementById(section)?.scrollIntoView({ behavior });
    else content.scrollTo({ top: 0, behavior });
    return;
  }
  unmount?.();
  document.body.dataset.route = route.hash.slice(2) || 'inici';
  content.scrollTop = 0;
  mounted = route;
  unmount = route.mount(content, section);
}

window.addEventListener('hashchange', render);
nav.addEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest('a');
  if (link?.getAttribute('href') === location.hash) render();
});
// Before the first avatar exists: without a server, the published site serves the bundled demo clips.
void detectDemo().finally(render);
