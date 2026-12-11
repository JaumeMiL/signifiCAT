import type { AvatarPlayer, GlossToken } from '../contracts';
import { ClipLibrary, resolve, type Clip } from './clips';
import { letterPart, plan, poseAt, signPart, totalMs, type Part, type Step } from './player';
import { clonePose, restPose, type Pose } from './pose';
import { drawAvatar } from './render';
import './styles.css';

/** One library for every avatar on the page: clips are fetched once. */
let shared: ClipLibrary | null = null;
export function clipLibrary(): ClipLibrary {
  shared ??= new ClipLibrary();
  return shared;
}

/** Whatever draws the avatar: the flat figure, or a 3D one. It is handed every pose to show. */
export interface AvatarRenderer {
  /** What is added to the container (a canvas, usually). */
  element: HTMLElement;
  /** Settles when the renderer can draw: play() waits for it (a 3D model takes a while to load). */
  ready: Promise<void>;
  /** Shows one pose. `pose.world` carries the same instant in 3D when the clips have it. */
  draw(pose: Pose): void;
  /** The element changed size, in CSS pixels. */
  resize(width: number, height: number): void;
  destroy(): void;
}

/** The flat figure drawn on a canvas. */
function canvasRenderer(): AvatarRenderer {
  const canvas = document.createElement('canvas');
  canvas.className = 'avatar-figure';
  const ctx = canvas.getContext('2d')!;
  let last: Pose = restPose();
  let size = { width: 0, height: 0 };

  function paint(): void {
    if (size.width === 0 || size.height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.width * ratio) || canvas.height !== Math.round(size.height * ratio)) {
      canvas.width = Math.round(size.width * ratio);
      canvas.height = Math.round(size.height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawAvatar(ctx, size.width, size.height, last);
  }

  return {
    element: canvas,
    ready: Promise.resolve(),
    draw(pose) {
      last = pose;
      paint();
    },
    resize(width, height) {
      size = { width, height };
      paint();
    },
    destroy() {
      canvas.remove();
    },
  };
}

/**
 * The signing avatar. Glosses with a sign are played from its clip, chained
 * without going back to rest; glosses without one are fingerspelled.
 *
 * The container gets data-avatar="idle" | "playing" and data-token with the
 * position of the gloss being signed, for styling and for tests.
 */
export function createAvatar(container: HTMLElement): AvatarPlayer {
  return createAvatarWith(container, canvasRenderer());
}

/**
 * The same avatar with another way of drawing it: a 3D figure, for instance.
 * Everything else is shared: which clip each gloss uses, chaining, fingerspelling,
 * timing, the data attributes and the credit line.
 *
 * Until the renderer is ready the container has data-avatar="loading", and
 * "error" if it never gets there (no WebGL, say): the caller can then fall back.
 */
export function createAvatarWith(container: HTMLElement, renderer: AvatarRenderer): AvatarPlayer {
  const library = clipLibrary();
  container.classList.add('avatar-host');
  const credit = document.createElement('div');
  credit.className = 'avatar-credit';
  container.append(renderer.element, credit);
  container.dataset.avatar = 'loading';
  let usable = false;
  let gone = false;
  const whenReady = renderer.ready.then(
    () => {
      usable = true;
      if (!gone && container.dataset.avatar === 'loading') container.dataset.avatar = 'idle';
      paint();
    },
    () => {
      if (!gone) container.dataset.avatar = 'error';
    },
  );
  const observer = new ResizeObserver(() => {
    renderer.resize(renderer.element.clientWidth, renderer.element.clientHeight);
    paint();
  });
  observer.observe(renderer.element);

  let pose: Pose = restPose();
  let run = 0;
  let request = 0;
  let frame = 0;
  let timer = 0;
  let finish: (() => void) | null = null;
  const credits = new Set<string>();
  function paint(): void {
    if (usable) renderer.draw(pose);
  }

  function halt(): void {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    const done = finish;
    finish = null;
    done?.();
  }

  function animate(steps: Step[], onToken?: (index: number) => void, speed = 1): Promise<void> {
    halt();
    const mine = ++run;
    const started = performance.now();
    const pace = Math.min(3, Math.max(0.25, Number.isFinite(speed) ? speed : 1));
    const length = totalMs(steps);
    let shown = -2;
    container.dataset.avatar = 'playing';

    return new Promise<void>((resolveDone) => {
      let settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        if (finish === end) finish = null;
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        if (mine === run) {
          container.dataset.avatar = 'idle';
          delete container.dataset.token;
        }
        resolveDone();
      };
      finish = end;

      const tick = () => {
        if (mine !== run) return;
        const at = poseAt(steps, (performance.now() - started) * pace);
        pose = at.pose;
        paint();
        if (at.token !== shown) {
          shown = at.token;
          if (at.token >= 0) {
            container.dataset.token = String(at.token);
            onToken?.(at.token);
          }
        }
        if (at.done) end();
        else frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      // A hidden tab stops animation frames: the sentence must still come to an end.
      timer = window.setTimeout(() => {
        if (mine !== run) return;
        pose = restPose();
        paint();
        end();
      }, length / pace + 400);
    });
  }

  return {
    async play(tokens: GlossToken[], options) {
      const mine = ++request;
      await whenReady;
      if (!usable) return;
      await library.ready;
      const parts: Part[] = [];
      const gaps: number[] = [];
      const loaded = await Promise.all(
        tokens.map(async (token) => {
          const found = resolve(token, library.index);
          const refs = found.kind === 'sign' ? [found.ref] : found.kind === 'spell' ? found.refs : [];
          const clips = await Promise.all(refs.map((ref) => library.clip(ref).catch(() => null)));
          return { letter: found.kind === 'spell', clips: clips.filter((clip): clip is Clip => clip !== null) };
        }),
      );
      if (mine !== request) return;
      loaded.forEach((entry, index) => {
        if (entry.clips.length === 0) gaps.push(index);
        for (const clip of entry.clips) {
          parts.push(entry.letter ? letterPart(clip, index) : signPart(clip, index));
          if (clip.credit) credits.add(clip.credit);
        }
      });
      credit.textContent = credits.size > 0 ? `Signes: ${[...credits].join(' / ')}` : '';
      await animate(plan(clonePose(pose), parts, gaps), options?.onToken, options?.speed);
    },
    stop() {
      request++;
      void animate(plan(clonePose(pose), []));
    },
    has(glossId: string) {
      return resolve({ id: glossId, label: '' }, library.index).kind === 'sign';
    },
    destroy() {
      request++;
      run++;
      halt();
      gone = true;
      observer.disconnect();
      renderer.destroy();
      renderer.element.remove();
      credit.remove();
      container.classList.remove('avatar-host');
      delete container.dataset.avatar;
      delete container.dataset.token;
    },
  };
}
