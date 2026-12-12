import { createAvatar } from '../avatar/index';
import { createAvatar3d } from '../avatar3d/index';
import type { AvatarPlayer } from '../contracts';
import { beep } from '../ui/audio';
import { el, readStored, writeStored } from '../ui/dom';
import { catalanToGlosses, type SentenceKind, type SignToken } from './api';
import { isDemo } from './demo';
import { createTalkButton } from './talk';
import { record } from '../../../site/history.mjs';
import { scene, type SceneLine } from '../../../site/samples.mjs';
import './styles.css';

const HISTORY_KEY = 'pont.history';
const HISTORY_SIZE = 8;
const SPEEDS = [0.7, 1, 1.3];

/**
 * Lane C: "Parla → Signes", the general screen. Any Catalan sentence, said or typed,
 * becomes LSC on the large avatar, with the sentence underneath and the last ones to sign again.
 */
export function mountSpeak(root: HTMLElement, introduction: HTMLElement): () => void {
  const stage = el('div', { class: 'avatar-stage', id: 'avatar-stage' });
  const said = el('p', { class: 'said', id: 'speak-sentence', 'aria-live': 'polite' }, 'Digues o escriu una frase en català');
  const glosses = el('div', { class: 'gloss-row', id: 'speak-glosses' });
  const total = el('span', { class: 'total', id: 'total-time' });

  const input = el('input', { type: 'text', id: 'speak-text', placeholder: 'Escriu una frase…', autocomplete: 'off', 'aria-label': 'Frase en català' });
  const form = el('form', { class: 'nurse-form' }, input, el('button', { class: 'primary', type: 'submit' }, 'Interpreta'));
  const replay = el('button', { type: 'button', class: 'ghost small', disabled: true, title: 'Torna a interpretar la frase' }, '↻ Repeteix');

  let speed = readStored<number>('pont.speed', 1);
  if (!SPEEDS.includes(speed)) speed = 1;
  const speedButtons = SPEEDS.map((value) => el('button', {
    type: 'button', class: `ghost small${value === speed ? ' on' : ''}`, 'data-speed': value, title: `Velocitat ${value}×`,
    'aria-pressed': String(value === speed),
  }, `${String(value).replace('.', ',')}×`));
  const speedControl = el('div', { class: 'speed', role: 'group', 'aria-label': 'Velocitat d’interpretació' }, ...speedButtons);

  let mode: '3d' | '2d' = readStored<'3d' | '2d'>('pont.avatar', '3d') === '2d' ? '2d' : '3d';
  const modeButton = el('button', { type: 'button', class: 'ghost small', title: 'Canvia entre l’avatar 3D i el 2D' });

  let history = readStored<string[]>(HISTORY_KEY, []).filter((t) => typeof t === 'string').slice(0, HISTORY_SIZE);
  const historyList = el('ol', { class: 'history-list', id: 'history' });

  const demo = isDemo();
  const sceneControls = demo ? createSceneControls() : null;
  const talkButton = demo ? null : createTalkButton({
    onStart: () => avatar.stop(),
    onText: (text, _ms, _engine, released) => { input.value = text; return sign(text, released); },
    onError: () => input.focus(),
  });

  root.replaceChildren(
    el('div', { class: 'conversation speak' },
      introduction,
      el('section', { class: 'speak-stage' },
        stage,
        el('div', { class: 'speak-caption' }, said, glosses),
      ),
      el('section', { class: 'speak-controls' },
        ...(talkButton ? [talkButton.element, form] : [sceneControls]),
        el('div', { class: 'row' }, speedControl, el('span', { class: 'grow' }), total, modeButton, demo ? null : replay),
        el('div', { class: 'history' }, el('h3', {}, 'Últimes frases'), historyList),
      ),
    ),
  );

  // --- Avatar: the realistic 3D signer, the 2D one if WebGL fails or on request ----------------
  let avatar: AvatarPlayer = startAvatar(mode);
  const fallback = new MutationObserver(() => {
    if (mode === '3d' && stage.dataset.avatar === 'error') useAvatar('2d');
  });
  function startAvatar(requested: '3d' | '2d'): AvatarPlayer {
    mode = requested;
    if (mode === '3d') {
      try {
        return createAvatar3d(stage);
      } catch {
        stage.replaceChildren();
        stage.className = 'avatar-stage';
        mode = '2d';
      }
    }
    return createAvatar(stage);
  }
  function useAvatar(next: '3d' | '2d'): void {
    fallback.disconnect();
    avatar.destroy();
    stage.replaceChildren();
    stage.className = 'avatar-stage';
    delete stage.dataset.avatar;
    delete stage.dataset.token;
    avatar = startAvatar(next);
    modeButton.textContent = mode === '3d' ? '2D' : '3D';
    fallback.observe(stage, { attributes: true, attributeFilter: ['data-avatar'] });
  }
  modeButton.textContent = mode === '3d' ? '2D' : '3D';
  fallback.observe(stage, { attributes: true, attributeFilter: ['data-avatar'] });
  modeButton.addEventListener('click', () => {
    writeStored('pont.avatar', mode === '3d' ? '2d' : '3d');
    useAvatar(mode === '3d' ? '2d' : '3d');
  });
  speedControl.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button) return;
    speed = Number(button.dataset.speed);
    writeStored('pont.speed', speed);
    speedButtons.forEach((b) => {
      b.classList.toggle('on', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });
  });

  // --- History -----------------------------------------------------------------------------------
  function renderHistory(): void {
    historyList.replaceChildren(...history.map((text) => el('li', {},
      el('button', { type: 'button', class: 'history-item', onclick: () => { input.value = text; void sign(text); } }, text))));
    historyList.parentElement!.hidden = history.length === 0;
  }
  function remember(text: string): void {
    if (demo) return;
    history = [text, ...history.filter((t) => t !== text)].slice(0, HISTORY_SIZE);
    writeStored(HISTORY_KEY, history);
    renderHistory();
  }
  renderHistory();
  if (demo) {
    said.textContent = '';
    historyList.parentElement!.hidden = true;
  }

  // --- Sentence -> signs ---------------------------------------------------------------------------
  let alive = true;
  let lastSigned: SignToken[] = [];
  let lastKind: SentenceKind = 'statement';
  let request = 0;

  function createSceneControls(): HTMLElement {
    const cue = el('p', { class: 'scene-cue', role: 'status' }, 'Algú busca l’hospital. Li indiques el camí?');
    const start = el('button', { type: 'button', class: 'scene-action' }, 'Comença l’escena');
    const directions = el('div', { class: 'scene-directions', hidden: true, role: 'group', 'aria-label': 'Indica el camí' });
    const choices = scene.choices.map(({ label, line }) => el('button', {
      type: 'button',
      class: 'scene-action',
      onclick: async () => {
        directions.hidden = true;
        start.hidden = false;
        cue.textContent = 'L’intèrpret indica la direcció que has triat.';
        await playLines([line, scene.closing]);
        if (!alive) return;
        cue.textContent = 'Has indicat el camí.';
        start.textContent = 'Torna a començar';
        if (document.activeElement === document.body) start.focus();
      },
    }, label));
    directions.append(...choices);
    start.addEventListener('click', async () => {
      cue.textContent = 'L’avatar et saluda i et demana una adreça.';
      await playLines(scene.opening);
      if (!alive) return;
      cue.textContent = 'Cap a on és l’hospital?';
      start.hidden = true;
      directions.hidden = false;
      if (document.activeElement === start || document.activeElement === document.body) choices[0]?.focus();
    });

    async function playLines(lines: SceneLine[]): Promise<void> {
      start.disabled = true;
      start.textContent = 'Interpretant…';
      modeButton.disabled = true;
      for (const button of speedButtons) button.disabled = true;
      for (const line of lines) {
        if (!alive) return;
        await sign(line.phrase, performance.now(), line);
      }
      start.disabled = false;
      modeButton.disabled = false;
      for (const button of speedButtons) button.disabled = false;
    }

    return el('div', { class: 'scene-controls' },
      el('h2', { class: 'scene-title' }, 'Una trobada al carrer'),
      cue,
      start,
      directions,
    );
  }

  async function sign(text: string, started = performance.now(), prepared?: SceneLine): Promise<void> {
    const mine = ++request;
    said.textContent = text;
    said.classList.remove('hint');
    glosses.textContent = '…';
    total.textContent = '';
    avatar.stop();
    try {
      const value = prepared
        ? { glosses: prepared.glosses.map((label) => ({ id: label, label })), sentence: prepared.kind }
        : (await catalanToGlosses(text)).value;
      if (!alive || mine !== request) return;
      remember(text);
      lastSigned = value.glosses;
      lastKind = value.sentence ?? 'statement';
      replay.disabled = value.glosses.length === 0;
      await play(value.glosses, started);
    } catch {
      if (mine !== request) return;
      glosses.textContent = 'No s’ha pogut traduir. Comprova la connexió i torna-hi.';
      beep('error');
    }
  }

  async function play(tokens: SignToken[], started: number | null = null): Promise<void> {
    const chips = tokens.map((t) => el('span', {
      class: `gloss${t.fingerspell ? ' spelled' : ''}`,
      title: t.fingerspell ? 'Es lletreja' : t.for ? `En lloc de «${t.for}»` : '',
    }, t.label));
    glosses.replaceChildren(...chips);
    let first = true;
    // `sentence` is read by lane A's 3D signer for the face (eyebrows); the 2D one ignores it.
    const options = {
      speed,
      sentence: lastKind,
      onToken: (index: number) => {
        if (first && started !== null) {
          const delay = performance.now() - started;
          const seconds = delay / 1000;
          if (demo) {
            record({
              phrase: said.textContent ?? '',
              kind: 'sample',
              glosses: tokens.length,
              spelled: tokens.filter((token) => token.fingerspell).length,
              delay,
            });
          } else {
            total.textContent = `${seconds.toFixed(1).replace('.', ',')} s`;
            total.title = 'Del final de la frase al primer signe';
            total.dataset.slow = String(seconds > 3);
          }
        }
        first = false;
        chips.forEach((chip, i) => chip.classList.toggle('current', i === index));
      },
    };
    await avatar.play(tokens, options);
    chips.forEach((chip) => chip.classList.remove('current'));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text) void sign(text);
  });
  replay.addEventListener('click', () => void play(lastSigned));
  said.classList.add('hint');

  return () => {
    alive = false;
    fallback.disconnect();
    avatar.destroy();
    talkButton?.destroy();
  };
}
