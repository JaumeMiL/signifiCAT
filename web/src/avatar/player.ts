import type { Clip } from './clips';
import { blendPose, clonePose, handDistance, restPose, sampleClip, type Pose } from './pose';

/** A stretch of a clip to show for one gloss. Letters of a fingerspelled word are one part each. */
export interface Part {
  clip: Clip;
  first: number;
  last: number;
  /** Position of the gloss in the sentence. */
  token: number;
  letter: boolean;
}

export type Step =
  | { kind: 'move'; from: Pose; to: Pose; ms: number; token: number }
  | { kind: 'clip'; clip: Clip; first: number; last: number; ms: number; token: number }
  | { kind: 'hold'; pose: Pose; ms: number; token: number };

const SIGN_PAUSE_MS = 70;
const LETTER_HOLD_MS = 280;
const MAX_LETTER_FRAMES = 30;
/** Shown when a gloss has neither a sign nor letters, so that the sentence keeps its rhythm. */
export const MISSING_MS = 350;

/** The whole clip for a sign. */
export function signPart(clip: Clip, token: number): Part {
  return { clip, first: 0, last: clip.count - 1, token, letter: false };
}

/** One letter: a single frame for a static handshape, the middle of the clip for one that moves. */
export function letterPart(clip: Clip, token: number): Part {
  if (clip.still || clip.hold[1] - clip.hold[0] < 4) {
    const [a, b] = clip.steady ?? clip.hold;
    const frame = Math.round((a + b) / 2);
    return { clip, first: frame, last: frame, token, letter: true };
  }
  let [first, last] = clip.hold;
  if (last - first > MAX_LETTER_FRAMES) {
    const middle = (first + last) / 2;
    first = Math.round(middle - MAX_LETTER_FRAMES / 2);
    last = first + MAX_LETTER_FRAMES;
  }
  return { clip, first, last, token, letter: true };
}

/** Time to get from one pose to the next: longer the further the hands have to go. */
export function moveMs(from: Pose, to: Pose, letter: boolean): number {
  const distance = handDistance(from, to);
  return letter ? Math.min(380, Math.max(110, 100 + 190 * distance)) : Math.min(520, Math.max(170, 150 + 230 * distance));
}

/**
 * Lays out a sentence: move to each sign, play it, move straight on to the
 * next one, and go back to rest only at the end.
 * `gaps` are glosses that cannot be shown at all.
 */
export function plan(start: Pose, parts: Part[], gaps: number[] = []): Step[] {
  const steps: Step[] = [];
  let current = clonePose(start);
  const queue: (Part | number)[] = [...parts, ...gaps].sort((a, b) => (typeof a === 'number' ? a : a.token) - (typeof b === 'number' ? b : b.token));
  for (const item of queue) {
    if (typeof item === 'number') {
      steps.push({ kind: 'hold', pose: current, ms: MISSING_MS, token: item });
      continue;
    }
    const entry = sampleClip(item.clip, item.first);
    steps.push({ kind: 'move', from: current, to: entry, ms: moveMs(current, entry, item.letter), token: item.token });
    if (item.first === item.last) {
      steps.push({ kind: 'hold', pose: entry, ms: LETTER_HOLD_MS, token: item.token });
      current = entry;
    } else {
      const ms = ((item.last - item.first) / item.clip.fps) * 1000;
      steps.push({ kind: 'clip', clip: item.clip, first: item.first, last: item.last, ms, token: item.token });
      current = sampleClip(item.clip, item.last);
      if (!item.letter) steps.push({ kind: 'hold', pose: current, ms: SIGN_PAUSE_MS, token: item.token });
    }
  }
  const rest = restPose();
  if (handDistance(current, rest) > 0.01) steps.push({ kind: 'move', from: current, to: rest, ms: moveMs(current, rest, false), token: -1 });
  return steps;
}

export function totalMs(steps: Step[]): number {
  return steps.reduce((sum, step) => sum + step.ms, 0);
}

function ease(k: number): number {
  return k * k * (3 - 2 * k);
}

/** The avatar at `ms` since the start of the plan. token is -1 once the sentence is over. */
export function poseAt(steps: Step[], ms: number): { pose: Pose; token: number; done: boolean } {
  let left = Math.max(0, ms);
  for (const step of steps) {
    if (left < step.ms) {
      const k = step.ms > 0 ? left / step.ms : 1;
      if (step.kind === 'move') return { pose: blendPose(step.from, step.to, ease(k)), token: step.token, done: false };
      if (step.kind === 'clip') return { pose: sampleClip(step.clip, step.first + (step.last - step.first) * k), token: step.token, done: false };
      return { pose: step.pose, token: step.token, done: false };
    }
    left -= step.ms;
  }
  return { pose: restPose(), token: -1, done: true };
}
