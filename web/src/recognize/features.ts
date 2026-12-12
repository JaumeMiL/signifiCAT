import type { Frame } from '../capture/types';

/**
 * Lane B: the frames of one sign -> one feature vector, in the browser.
 *
 * The same sums as ml/features.py, version 2, number for number: the page uses them where there
 * is no server to ask (the public site). A change there needs the same change here and a new
 * FEATURE_VERSION in both; fixtures/takes.json holds what the Python gives, and the tests compare.
 *
 * Per frame: elbows and wrists in the body frame (origin between the shoulders, one unit = the
 * shoulder width); for each hand where it is, how each finger bends and spreads, how far the
 * fingertips are from each other, where the palm faces, where the hand is from the nose and the
 * mouth, and whether it was seen; and one hand from the other. Then gaps are filled, the movement
 * is resampled to STEPS moments, and mean, spread and motion are added.
 */
export const FEATURE_VERSION = 2;
export const STEPS = 12;

const POSE_COUNT = 25;
const HAND_COUNT = 21;
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_ELBOW = 13;
const R_ELBOW = 14;
const L_WRIST = 15;
const R_WRIST = 16;
const NOSE = 0;
const MOUTH_L = 9;
const MOUTH_R = 10;
const INDEX_MCP = 5;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;
const INDEX_TIP = 8;
/** Thumb, index, middle, ring, little: the joints of each finger from the palm out. */
const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
/** Thumb tip to each other fingertip, and index tip to middle tip. */
const TIP_PAIRS = [[4, 8], [4, 12], [4, 16], [4, 20], [8, 12]];
/** The first columns of a frame are elbows and wrists: their signed motion says where the sign goes. */
const MOTION_COLUMNS = 8;

/** A wrist counts as signing when it is this many shoulder widths away from rest. */
const ACTIVE_DISTANCE = 0.35;
const REST_FRAMES = 4;
const PAD_FRAMES = 2;

const PER_HAND = 2 + 19 + TIP_PAIRS.length + 1 + 6 + 2 * (2 + 1);
const PER_FRAME = 4 * 2 + 2 * PER_HAND + 3;
export const FEATURE_SIZE = PER_FRAME * STEPS + PER_FRAME * 3 + 1 + MOTION_COLUMNS * (STEPS - 1);

type Side = 'left' | 'right';
const SIDES: Side[] = ['left', 'right'];
type Vec = [number, number, number];
/** One set of points of one frame, three numbers each; all NaN when it was not seen. */
type Points = Float64Array;

interface Sequence {
  t: number[];
  pose: Points[];
  hands: Record<Side, Points[]>;
  world: Record<Side, Points[]>;
}

function points(value: number[][] | null | undefined, count: number): Points {
  const out = new Float64Array(count * 3).fill(NaN);
  if (!Array.isArray(value) || value.length < count || !Array.isArray(value[0]) || value[0].length < 3) return out;
  for (let i = 0; i < count; i++) {
    for (let d = 0; d < 3; d++) {
      const v = value[i]?.[d];
      out[i * 3 + d] = typeof v === 'number' ? v : NaN;
    }
  }
  return out;
}

function toSequence(frames: Frame[], video: { width: number; height: number } | null): Sequence {
  const aspect = video && video.width && video.height ? video.width / video.height : 1;
  // Image x is a fraction of the width, y of the height: make one unit the same length in both.
  const widen = (p: Points) => {
    for (let i = 0; i < p.length; i += 3) p[i] *= aspect;
    return p;
  };
  return {
    t: frames.map((f, i) => (typeof f.t === 'number' ? f.t : i * 33.3)),
    pose: frames.map((f) => widen(points(f.pose, POSE_COUNT))),
    hands: { left: frames.map((f) => widen(points(f.left, HAND_COUNT))), right: frames.map((f) => widen(points(f.right, HAND_COUNT))) },
    world: { left: frames.map((f) => points(f.leftWorld, HAND_COUNT)), right: frames.map((f) => points(f.rightWorld, HAND_COUNT)) },
  };
}

const at = (p: Points, index: number): Vec => [p[index * 3], p[index * 3 + 1], p[index * 3 + 2]];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec) => Math.sqrt(dot(a, a));
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function unit(v: Vec): Vec {
  const size = length(v);
  return size > 1e-9 ? [v[0] / size, v[1] / size, v[2] / size] : [NaN, NaN, NaN];
}

/** Median that ignores what was not seen; NaN when nothing was. */
function median(values: number[]): number {
  const seen = values.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  if (seen.length === 0) return NaN;
  const half = seen.length >> 1;
  return seen.length % 2 ? seen[half] : (seen[half - 1] + seen[half]) / 2;
}

function bodyFrame(seq: Sequence): { origin: [number, number]; scale: number } {
  const mids: [number, number][] = [];
  const widths: number[] = [];
  for (const pose of seq.pose) {
    const ls = at(pose, L_SHOULDER);
    const rs = at(pose, R_SHOULDER);
    if (Number.isNaN(ls[0]) || Number.isNaN(ls[1]) || Number.isNaN(rs[0]) || Number.isNaN(rs[1])) continue;
    mids.push([(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2]);
    widths.push(Math.hypot(ls[0] - rs[0], ls[1] - rs[1]));
  }
  if (mids.length === 0) return { origin: [0.5, 0.5], scale: 0.25 };
  return { origin: [median(mids.map((m) => m[0])), median(mids.map((m) => m[1]))], scale: Math.max(median(widths), 1e-3) };
}

/** First and last frame (inclusive) of the movement. The whole take when nothing moves. */
function activeWindow(seq: Sequence, origin: [number, number], scale: number): [number, number] {
  const n = seq.t.length;
  // Both wrists in the body frame, from the pose, else from the hand.
  const tracks = seq.pose.map((pose, i) => SIDES.map((side, s) => {
    const fromPose = at(pose, s === 0 ? L_WRIST : R_WRIST);
    const fromHand = at(seq.hands[side][i], 0);
    return [0, 1].map((c) => ((Number.isNaN(fromPose[c]) ? fromHand[c] : fromPose[c]) - origin[c]) / scale);
  }));
  const head = tracks.slice(0, Math.max(REST_FRAMES, 1));
  const rest = [0, 1].map((s) => [0, 1].map((c) => median(head.map((frame) => frame[s][c]))));
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    let moving = false;
    for (let s = 0; s < 2; s++) {
      const here = tracks[i][s];
      const seen = !Number.isNaN(here[0]) && !Number.isNaN(here[1]);
      const noRest = Number.isNaN(rest[s][0]) || Number.isNaN(rest[s][1]);
      // A hand that only appears mid-take (it was out of the frame at rest) is moving.
      const distance = noRest && seen ? 1 : Math.hypot(here[0] - rest[s][0], here[1] - rest[s][1]);
      if (!Number.isNaN(distance) && distance > ACTIVE_DISTANCE) moving = true;
    }
    if (moving) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return [0, n - 1];
  return [Math.max(0, first - PAD_FRAMES), Math.min(n - 1, last + PAD_FRAMES)];
}

/** The bend at each finger joint and the spread between neighbouring fingers, as cosines. */
function fingerAngles(pts: Points): number[] {
  const out: number[] = [];
  const roots: Vec[] = [];
  for (const chain of FINGERS) {
    const joints = [0, ...chain];
    const bones = [0, 1, 2, 3].map((i) => unit(minus(at(pts, joints[i + 1]), at(pts, joints[i]))));
    for (let i = 0; i < 3; i++) out.push(dot(bones[i], bones[i + 1]));
    roots.push(bones[1]);
  }
  for (let i = 0; i < 4; i++) out.push(dot(roots[i], roots[i + 1]));
  return out;
}

/** How far the fingertips are from each other, in palm lengths (pinches, closed hands). */
function tipDistances(pts: Points): number[] {
  const palm = length(minus(at(pts, MIDDLE_MCP), at(pts, 0)));
  const size = palm > 1e-9 ? palm : NaN;
  return TIP_PAIRS.map(([a, b]) => length(minus(at(pts, a), at(pts, b))) / size);
}

/** Where the palm faces and where the fingers point, as unit vectors. */
function orientation(pts: Points, side: Side): number[] {
  const wrist = at(pts, 0);
  let normal = cross(minus(at(pts, INDEX_MCP), wrist), minus(at(pts, PINKY_MCP), wrist));
  // So both palms face the same way for the same number.
  if (side === 'left') normal = [-normal[0], -normal[1], -normal[2]];
  return [...unit(normal), ...unit(minus(at(pts, MIDDLE_MCP), wrist))];
}

/** Per-frame features of the active window, gaps not yet filled, and the times of those frames. */
function perFrame(seq: Sequence): { rows: number[][]; t: number[] } {
  const { origin, scale } = bodyFrame(seq);
  const [lo, hi] = activeWindow(seq, origin, scale);
  const body = (p: Vec): [number, number] => [(p[0] - origin[0]) / scale, (p[1] - origin[1]) / scale];
  const rows: number[][] = [];
  for (let i = lo; i <= hi; i++) {
    const pose = seq.pose[i];
    const row: number[] = [];
    for (const index of [L_ELBOW, R_ELBOW, L_WRIST, R_WRIST]) row.push(...body(at(pose, index)));
    const nose = body(at(pose, NOSE));
    const mouthL = at(pose, MOUTH_L);
    const mouthR = at(pose, MOUTH_R);
    const mouth = body([(mouthL[0] + mouthR[0]) / 2, (mouthL[1] + mouthR[1]) / 2, 0]);
    const centres: [number, number][] = [];
    for (const side of SIDES) {
      const hand = seq.hands[side][i];
      const world = seq.world[side][i];
      // Metric world coordinates when MediaPipe gave them, else the picture.
      const pts = Number.isNaN(world[0]) ? hand : world;
      const centre = body(at(hand, MIDDLE_MCP));
      const tip = body(at(hand, INDEX_TIP));
      centres.push(centre);
      row.push(...body(at(hand, 0))); // where the hand is
      row.push(...fingerAngles(pts)); // what shape it makes
      row.push(...tipDistances(pts));
      row.push(Number.isNaN(hand[0]) ? 0 : 1);
      row.push(...orientation(pts, side)); // how it is turned
      for (const place of [nose, mouth]) { // where it is on the face
        row.push(centre[0] - place[0], centre[1] - place[1]);
        row.push(Math.hypot(tip[0] - place[0], tip[1] - place[1]));
      }
    }
    const between = [centres[1][0] - centres[0][0], centres[1][1] - centres[0][1]];
    row.push(between[0], between[1], Math.hypot(between[0], between[1]));
    rows.push(row);
  }
  return { rows, t: seq.t.slice(lo, hi + 1) };
}

/** Linear interpolation like numpy.interp: flat before the first known point and after the last. */
function interp(x: number, xp: number[], fp: number[]): number {
  const last = xp.length - 1;
  if (x <= xp[0]) return fp[0];
  if (x >= xp[last]) return fp[last];
  let hi = 1;
  while (xp[hi] < x) hi++;
  const span = xp[hi] - xp[hi - 1];
  return span > 0 ? fp[hi - 1] + ((fp[hi] - fp[hi - 1]) * (x - xp[hi - 1])) / span : fp[hi];
}

/** Every column interpolated over the frames where it was not seen; never seen becomes 0. */
function fill(rows: number[][]): number[][] {
  const out = rows.map((row) => row.slice());
  const width = rows[0].length;
  for (let c = 0; c < width; c++) {
    const xp: number[] = [];
    const fp: number[] = [];
    rows.forEach((row, i) => {
      if (!Number.isNaN(row[c])) {
        xp.push(i);
        fp.push(row[c]);
      }
    });
    if (xp.length === rows.length) continue;
    for (let i = 0; i < rows.length; i++) out[i][c] = xp.length ? interp(i, xp, fp) : 0;
  }
  return out;
}

function resample(rows: number[][], t: number[], steps: number): number[][] {
  if (rows.length === 1) return Array.from({ length: steps }, () => rows[0].slice());
  const span = t[t.length - 1] - t[0];
  const tt = span > 0 ? t : t.map((_, i) => i);
  const start = tt[0];
  const stop = tt[tt.length - 1];
  const width = rows[0].length;
  const columns = Array.from({ length: width }, (_, c) => rows.map((row) => row[c]));
  return Array.from({ length: steps }, (_, s) => {
    const x = s === steps - 1 ? stop : start + (s * (stop - start)) / (steps - 1);
    return columns.map((column) => interp(x, tt, column));
  });
}

/** One live segment -> the feature vector the model was trained on. */
export function extract(frames: Frame[], video: { width: number; height: number } | null): Float32Array {
  if (frames.length === 0) throw new Error('extract needs at least one frame');
  const { rows, t } = perFrame(toSequence(frames, video));
  const x = fill(rows);
  const steps = resample(x, t, STEPS);
  const width = x[0].length;
  const out = new Float32Array(FEATURE_SIZE);
  let k = 0;
  for (const step of steps) for (const value of step) out[k++] = value;
  const mean = new Array<number>(width).fill(0);
  for (const row of x) for (let c = 0; c < width; c++) mean[c] += row[c] / x.length;
  for (let c = 0; c < width; c++) out[k++] = mean[c];
  for (let c = 0; c < width; c++) {
    let sum = 0;
    for (const row of x) sum += (row[c] - mean[c]) ** 2;
    out[k++] = Math.sqrt(sum / x.length);
  }
  for (let c = 0; c < width; c++) {
    let sum = 0;
    for (let s = 1; s < STEPS; s++) sum += Math.abs(steps[s][c] - steps[s - 1][c]);
    out[k++] = sum / (STEPS - 1);
  }
  out[k++] = t.length > 1 ? (t[t.length - 1] - t[0]) / 1000 : 0;
  for (let s = 1; s < STEPS; s++) for (let c = 0; c < MOTION_COLUMNS; c++) out[k++] = steps[s][c] - steps[s - 1][c];
  return out;
}
