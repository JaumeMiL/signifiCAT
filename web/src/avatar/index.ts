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

/**
 * The signing avatar. Glosses with a sign are played from its clip, chained
 * without going back to rest; glosses without one are fingerspelled.
 *
 * The container gets data-avatar="idle" | "playing" and data-token with the
 * position of the gloss being signed, for styling and for tests.
 */
export function createAvatar(container: HTMLElement): AvatarPlayer {
  const library = clipLibrary();
  const canvas = document.createElement('canvas');
  canvas.className = 'avatar-figure';
  const credit = document.createElement('div');
  credit.className = 'avatar-credit';
  container.classList.add('avatar-host');
  container.append(canvas, credit);
  container.dataset.avatar = 'idle';

  const ctx = canvas.getContext('2d')!;
  let pose: Pose = restPose();
  let run = 0;
  let request = 0;
  let frame = 0;
  let timer = 0;
  let finish: (() => void) | null = null;
  const credits = new Set<string>();

  function paint(): void {
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawAvatar(ctx, width, height, pose);
  }

  const observer = new ResizeObserver(paint);
  observer.observe(canvas);

  function halt(): void {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    const done = finish;
    finish = null;
    done?.();
  }

  function animate(steps: Step[], onToken?: (index: number) => void): Promise<void> {
    halt();
    const mine = ++run;
    const started = performance.now();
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
        const at = poseAt(steps, performance.now() - started);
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
      }, length + 400);
    });
  }

  return {
    async play(tokens: GlossToken[], options) {
      const mine = ++request;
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
      await animate(plan(clonePose(pose), parts, gaps), options?.onToken);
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
      observer.disconnect();
      canvas.remove();
      credit.remove();
      container.classList.remove('avatar-host');
      delete container.dataset.avatar;
      delete container.dataset.token;
    },
  };
}
