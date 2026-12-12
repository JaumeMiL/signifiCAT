import type { GlossToken } from '../contracts';
import { steadyHand } from './steady';

/** Values per frame: 13 body points (x, y) and 21 hand points (x, y, z). */
export const BODY_VALUES = 26;
export const HAND_VALUES = 63;
/** Values per frame of the 3D body: the 13 points and the two hips, (x, y, z). */
export const WORLD_BODY_VALUES = 45;

/**
 * The 3D tracks of a clip (format version 3, see docs/CLIPS.md), in metres.
 * Axes: x to the right of the picture (the signer's left), y down, z away from the viewer.
 */
export interface ClipWorld {
  /** count x 15 points x (x, y, z); origin between the shoulders. */
  body: Float32Array;
  /** count x 21 points x (x, y, z), measured from that hand's wrist. */
  right: Float32Array;
  left: Float32Array | null;
}

export interface ClipIndex {
  /** Signs that can be played. `ref` is "source/id". */
  clips: { id: string; label: string; ref: string; durationMs: number; world?: boolean }[];
  /** Word (see plain) -> ref. */
  lookup: Record<string, string>;
  /** Fingerspelling letter -> ref. */
  letters: Record<string, string>;
}

export interface Clip {
  ref: string;
  label: string;
  fps: number;
  count: number;
  /** Frames where the hand is furthest from rest. */
  hold: [number, number];
  /** Calmest stretch of the handshape, when there is one. */
  steady: [number, number] | null;
  /** The hand stays in one place: a static handshape. */
  still: boolean;
  body: Float32Array;
  right: Float32Array;
  /** null when the left arm rests during the sign. */
  left: Float32Array | null;
  /** 3D tracks for the same frames, when the clip has them. */
  world: ClipWorld | null;
  /** Who made the source video and under which licence. */
  credit: string;
}

/** The form words take in the lookup: no accents, no punctuation, capitals. Same rule as ml/clips_index.py. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
}

interface RawClip {
  v: number;
  label: string;
  fps: number;
  count: number;
  scale: number;
  hold: [number, number];
  steady: [number, number] | null;
  still: boolean;
  pose: number[];
  right: number[] | null;
  left: number[] | null;
  attribution?: string;
  licence?: string;
  world?: { v: number; scale: number; pose: number[]; right: number[] | null; left: number[] | null };
}

function decodeWorld(raw: RawClip): ClipWorld | null {
  const world = raw.world;
  if (!world || world.v !== 3 || !world.right) return null;
  if (world.pose.length !== raw.count * WORLD_BODY_VALUES || world.right.length !== raw.count * HAND_VALUES) return null;
  // Millimetres to metres.
  const track = (values: number[]) => Float32Array.from(values, (value) => value / world.scale);
  const right = track(world.right);
  const left = world.left && world.left.length === raw.count * HAND_VALUES ? track(world.left) : null;
  // A figure with bones follows how the hand is turned: one misread frame makes it whip round.
  steadyHand(right, raw.count, raw.fps);
  if (left) steadyHand(left, raw.count, raw.fps);
  return { body: track(world.pose), right, left };
}

const NOSE = 0;
const SHOULDERS = [7, 8];
/** Below this the signer is taken to be standing straight. */
const MIN_LEAN = 0.05;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * Puts the head back over the shoulders when the signer of the source video stands turned
 * or leaning, so that every clip plays on the same upright figure.
 *
 * It is a shear, not a shift: a point moves by the full lean at the height of the nose and
 * not at all at the shoulders. A hand at the face stays at the face, and a hand on the chest
 * stays on the chest.
 */
export function straighten(body: Float32Array, hands: (Float32Array | null)[], count: number): void {
  if (count === 0) return;
  const noseX: number[] = [];
  const noseY: number[] = [];
  for (let frame = 0; frame < count; frame++) {
    noseX.push(body[frame * BODY_VALUES + NOSE * 2]);
    noseY.push(body[frame * BODY_VALUES + NOSE * 2 + 1]);
  }
  const lean = median(noseX);
  const height = median(noseY);
  if (Math.abs(lean) < MIN_LEAN || height > -0.2) return;
  const shift = (y: number) => lean * Math.min(1, Math.max(0, y / height));
  for (let frame = 0; frame < count; frame++) {
    const at = frame * BODY_VALUES;
    for (let point = 0; point < BODY_VALUES / 2; point++) {
      if (SHOULDERS.includes(point)) continue;
      body[at + point * 2] -= shift(body[at + point * 2 + 1]);
    }
    for (const hand of hands) {
      if (!hand) continue;
      const start = frame * HAND_VALUES;
      const move = shift(hand[start + 1]); // one amount for the whole hand: its shape must not bend
      for (let value = 0; value < HAND_VALUES; value += 3) hand[start + value] -= move;
    }
  }
}

export function decodeClip(raw: RawClip, ref: string): Clip {
  if (raw.v !== 2) throw new Error(`clip ${ref}: unsupported version ${raw.v}`);
  if (!raw.right || raw.pose.length !== raw.count * BODY_VALUES || raw.right.length !== raw.count * HAND_VALUES) {
    throw new Error(`clip ${ref}: tracks do not match its ${raw.count} frames`);
  }
  const track = (values: number[]) => Float32Array.from(values, (value) => value / raw.scale);
  const body = track(raw.pose);
  const right = track(raw.right);
  const left = raw.left && raw.left.length === raw.count * HAND_VALUES ? track(raw.left) : null;
  straighten(body, [right, left], raw.count);
  return {
    ref,
    label: raw.label,
    fps: raw.fps,
    count: raw.count,
    hold: raw.hold,
    steady: raw.steady,
    still: raw.still,
    body,
    right,
    left,
    world: decodeWorld(raw),
    credit: [raw.attribution, raw.licence].filter(Boolean).join(' · '),
  };
}

export type Resolved =
  | { kind: 'sign'; ref: string }
  | { kind: 'spell'; letters: string[]; refs: string[] }
  | { kind: 'none' };

/** The letters of a word that can be fingerspelled, in order. Characters without a handshape are dropped. */
const DIGITS = ['ZERO', 'UN', 'DOS', 'TRES', 'QUATRE', 'CINC', 'SIS', 'SET', 'VUIT', 'NOU'];

export function lettersOf(word: string, letters: Record<string, string>): string[] {
  const out: string[] = [];
  // Digits have no handshape of their own here: spell their name so the avatar never stands still.
  const text = word.replace(/\d/g, (digit) => ` ${DIGITS[Number(digit)]} `).toUpperCase();
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('L·L', i)) {
      if (letters['L·L']) out.push('L·L');
      else if (letters.L) out.push('L', 'L');
      i += 2;
      continue;
    }
    const char = text[i];
    const base = char.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (letters[char]) out.push(char);
    else if (letters[base]) out.push(base);
  }
  return out;
}

/** How a gloss will be shown: its own sign if there is one, fingerspelled otherwise. */
export function resolve(token: GlossToken, index: ClipIndex): Resolved {
  const ref = index.lookup[plain(token.id)] ?? index.lookup[plain(token.label)];
  if (ref) return { kind: 'sign', ref };
  const letters = lettersOf(token.label || token.id, index.letters);
  if (letters.length > 0) return { kind: 'spell', letters, refs: letters.map((letter) => index.letters[letter]) };
  return { kind: 'none' };
}

const EMPTY: ClipIndex = { clips: [], lookup: {}, letters: {} };

/** Loads the index once and each clip the first time it is needed. */
export class ClipLibrary {
  index: ClipIndex = EMPTY;
  readonly ready: Promise<void>;
  private readonly cache = new Map<string, Promise<Clip>>();

  constructor(private readonly base = '/api/clips') {
    this.ready = fetch(this.base)
      .then((response) => (response.ok ? response.json() : EMPTY))
      .then((index: Partial<ClipIndex>) => {
        this.index = { clips: index.clips ?? [], lookup: index.lookup ?? {}, letters: index.letters ?? {} };
      })
      .catch(() => {
        this.index = EMPTY;
      });
  }

  clip(ref: string): Promise<Clip> {
    let pending = this.cache.get(ref);
    if (!pending) {
      pending = fetch(`${this.base}/${ref}`).then(async (response) => {
        if (!response.ok) throw new Error(`clip ${ref}: ${response.status}`);
        return decodeClip((await response.json()) as RawClip, ref);
      });
      pending.catch(() => this.cache.delete(ref));
      this.cache.set(ref, pending);
    }
    return pending;
  }
}
