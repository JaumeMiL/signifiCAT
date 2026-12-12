import { el, readStored, writeStored } from '../ui/dom';
import { mountSigns } from './signs';
import { mountSpeak } from './speak';

type Direction = 'speak' | 'signs';

/**
 * Lane C: both directions of the translator behind one switch, for the main page (lane A's landing).
 * "Parla → Signes" is mountSpeak (voice or text to the avatar); "Signes → Català" is mountSigns
 * (camera to a Catalan sentence and voice). Only one runs at a time: the camera and the avatar are heavy.
 */
export function mountTranslator(root: HTMLElement, introduction: HTMLElement): () => void {
  let direction: Direction = new URLSearchParams(location.search).get('dir') === 'signes'
    ? 'signs'
    : readStored<Direction>('pont.direction', 'speak') === 'signs' ? 'signs' : 'speak';
  const tabs: Record<Direction, HTMLButtonElement> = {
    speak: el('button', { type: 'button', role: 'tab', id: 'dir-speak', class: 'dir-tab' }, 'Parla → Signes'),
    signs: el('button', { type: 'button', role: 'tab', id: 'dir-signs', class: 'dir-tab' }, 'Signes → Català'),
  };
  const switcher = el('div', { class: 'direction-switch', role: 'tablist', 'aria-label': 'Direcció de la traducció' }, tabs.speak, tabs.signs);
  const panel = el('div', { class: 'direction-panel', role: 'tabpanel' });
  root.replaceChildren(switcher, panel);

  let unmount: (() => void) | null = null;
  function show(next: Direction): void {
    unmount?.();
    direction = next;
    writeStored('pont.direction', next);
    for (const [name, tab] of Object.entries(tabs) as [Direction, HTMLButtonElement][]) {
      tab.setAttribute('aria-selected', String(name === next));
      tab.classList.toggle('on', name === next);
    }
    // The introduction (lane A's title and lead) stays with the voice direction, where it was.
    unmount = next === 'speak' ? mountSpeak(panel, introduction) : mountSigns(panel);
  }
  tabs.speak.addEventListener('click', () => { if (direction !== 'speak') show('speak'); });
  tabs.signs.addEventListener('click', () => { if (direction !== 'signs') show('signs'); });
  show(direction);
  return () => unmount?.();
}
