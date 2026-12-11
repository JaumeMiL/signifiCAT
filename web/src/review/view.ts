import { deleteTake, listTakes, loadTake, takesSummary } from '../api';
import type { SummaryRow, TakeKey, TakePayload } from '../api';
import { drawFrame } from '../capture/draw';
import { el } from '../ui/dom';
import { findSet, targetFor, vocabSets } from '../vocab';

/** Progress per sign and signer, with playback and deletion of individual takes. */
export function mountReview(root: HTMLElement): () => void {
  let summary: SummaryRow[] = [];
  let setId = vocabSets[0].id;
  let selected: { gloss: string; signer: string } | null = null;
  let playing: TakePayload | null = null;
  let playStart = 0;
  let raf = 0;
  let disposed = false;

  const setSelect = el('select', { id: 'review-set' }, ...vocabSets.map((set) => el('option', { value: set.id }, set.label)));
  const matrix = el('div', { class: 'matrix' });
  const takesTitle = el('h2', {}, 'Preses');
  const takesList = el('ul', { class: 'takes' });
  const canvas = el('canvas', { class: 'player', width: 640, height: 360 });
  const ctx = canvas.getContext('2d')!;
  const playerCaption = el('p', { class: 'player-caption' }, 'Tria una casella i després una presa.');

  root.replaceChildren(
    el(
      'main',
      { class: 'review' },
      el('section', { class: 'review-main' },
        el('div', { class: 'review-head' }, el('h1', {}, 'Progrés de les gravacions'), setSelect),
        matrix,
      ),
      el('aside', { class: 'review-side' }, canvas, playerCaption, takesTitle, takesList),
    ),
  );

  function renderMatrix(): void {
    const set = findSet(setId);
    const target = targetFor(set);
    const rows = summary.filter((row) => row.set === set.id);
    const signers = [...new Set(rows.map((row) => row.signer))].sort();
    if (signers.length === 0) {
      matrix.replaceChildren(el('p', { class: 'empty' }, 'Encara no hi ha cap presa d’aquest conjunt.'));
      return;
    }
    const count = (gloss: string, signer: string) =>
      rows.filter((row) => row.gloss === gloss && row.signer === signer).reduce((sum, row) => sum + row.count, 0);

    const table = el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Signe'), ...signers.map((signer) => el('th', {}, signer)))),
      el('tbody', {},
        ...set.glosses.map((gloss) =>
          el('tr', {},
            el('th', { scope: 'row' }, gloss.label),
            ...signers.map((signer) => {
              const n = count(gloss.id, signer);
              const level = n === 0 ? 'none' : n >= target ? 'full' : 'partial';
              const active = selected?.gloss === gloss.id && selected.signer === signer;
              return el('td', {},
                el('button', {
                  class: `cell ${level}${active ? ' active' : ''}`,
                  'data-gloss': gloss.id,
                  'data-signer': signer,
                  onclick: () => void select(gloss.id, signer),
                }, `${n}/${target}`),
              );
            }),
          ),
        ),
      ),
    );
    matrix.replaceChildren(table);
  }

  async function select(gloss: string, signer: string): Promise<void> {
    selected = { gloss, signer };
    renderMatrix();
    const set = findSet(setId);
    const label = set.glosses.find((g) => g.id === gloss)?.label ?? gloss;
    takesTitle.textContent = `${label} · ${signer}`;
    const keys = await listTakes({ set: setId, gloss, signer });
    if (disposed) return;
    takesList.replaceChildren(
      ...keys.map((key, index) =>
        el('li', {},
          el('button', { class: 'play', onclick: () => void play(key) }, `Presa ${index + 1} · tanda ${key.session.slice(1)}`),
          el('button', { class: 'danger', onclick: () => void remove(key) }, 'Esborra'),
        ),
      ),
    );
    if (keys.length === 0) takesList.replaceChildren(el('li', { class: 'empty' }, 'Cap presa.'));
  }

  async function play(key: TakeKey): Promise<void> {
    const take = await loadTake(key);
    if (disposed) return;
    playing = take;
    playStart = performance.now();
    const seconds = (take.frames[take.frames.length - 1].t / 1000).toFixed(1);
    playerCaption.textContent = `${take.frames.length} fotogrames · ${seconds} s · ${take.fps} fps`;
  }

  async function remove(key: TakeKey): Promise<void> {
    await deleteTake(key);
    playing = null;
    await refresh();
    if (selected) await select(selected.gloss, selected.signer);
  }

  async function refresh(): Promise<void> {
    summary = await takesSummary();
    if (!disposed) renderMatrix();
  }

  function loop(): void {
    if (disposed) return;
    if (playing) {
      const frames = playing.frames;
      const duration = frames[frames.length - 1].t + 400;
      const elapsed = (performance.now() - playStart) % duration;
      let index = 0;
      while (index < frames.length - 1 && frames[index + 1].t <= elapsed) index++;
      drawFrame(ctx, frames[index], { mirror: true });
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    raf = requestAnimationFrame(loop);
  }

  setSelect.addEventListener('change', () => {
    setId = setSelect.value;
    selected = null;
    takesList.replaceChildren();
    takesTitle.textContent = 'Preses';
    renderMatrix();
  });

  void refresh();
  loop();

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
  };
}
