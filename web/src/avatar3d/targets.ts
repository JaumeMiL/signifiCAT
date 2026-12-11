/**
 * Lane A: from one avatar pose (lane B's player, body units) to where each bone should point.
 *
 * Model-agnostic: directions are unit vectors in avatar space, x = the signer's left, y up, z towards the camera.
 * World tracks carry measured depth. Clips without that track use two-bone inverse kinematics.
 */
import { BODY, type Pose } from '../avatar/pose';
import { boneTargets, palm, type BoneDirections, type RetargetFrame } from './retarget';

export type Vec = [number, number, number];
export type Side = 'left' | 'right';
export type AvatarPose = Pose & { world?: RetargetFrame['world'] };

export interface HandTargets {
  /** Wrist -> middle finger knuckle. */
  forward: Vec;
  /** Index knuckle -> little finger knuckle, across the palm. */
  across: Vec;
  /** Per finger (thumb, index, middle, ring, little), the direction of its 3 bones. */
  fingers: Vec[][];
}

export interface Targets {
  upperArm: Record<Side, Vec>;
  lowerArm: Record<Side, Vec>;
  hand: Record<Side, HandTargets | null>;
  /** Head turn and nod in radians, small. */
  head: { yaw: number; pitch: number; roll: number };
}

// Arm bones in shoulder widths (an adult: upper arm ~0.75, forearm ~0.65 of the shoulder width).
const UPPER = 0.78;
const FORE = 0.68;

function sub(a: Vec, b: Vec): Vec {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function norm(v: Vec): Vec {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** Body point i of the pose in avatar space (x towards the signer's left, y up), z = 0. */
function bodyPoint(pose: Pose, i: number): Vec {
  return [pose.body[i * 2], -pose.body[i * 2 + 1], 0];
}

/** Hand point j in avatar space. MediaPipe's z grows away from the camera. */
function handPoint(hand: Float32Array, j: number): Vec {
  return [hand[j * 3], -hand[j * 3 + 1], -hand[j * 3 + 2]];
}

// Where hands go when the clip cannot tell depth: in front of the chest while signing, near the body at rest.
const TORSO_HALF_WIDTH = 0.75;
const TORSO_TOP = 0.45; // above the shoulders: the neck and the chin
const WAIST = -1.2;
const SIGNING_DEPTH = 0.5; // in front of the shoulders' plane, in shoulder widths
const REST_DEPTH = 0.12;

function add(a: Vec, b: Vec, k = 1): Vec {
  return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
}
function dot(a: Vec, b: Vec): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * Two-bone arm: places the wrist where the clip has it (with a depth that keeps it out of the body) and lets
 * the elbow fall where an arm would put it, bent downwards and a little outwards.
 */
function arm(shoulder: Vec, wrist2d: Vec, side: 1 | -1): { upper: Vec; fore: Vec } {
  const inFront =
    Math.abs(wrist2d[0]) < TORSO_HALF_WIDTH + 0.2 && wrist2d[1] < TORSO_TOP && wrist2d[1] > WAIST;
  const goal: Vec = [wrist2d[0], wrist2d[1], inFront ? SIGNING_DEPTH : REST_DEPTH];
  let toGoal = sub(goal, shoulder);
  const reach = UPPER + FORE;
  let d = Math.hypot(toGoal[0], toGoal[1], toGoal[2]);
  const u = norm(toGoal);
  d = Math.min(Math.max(d, Math.abs(UPPER - FORE) + 1e-3), reach * 0.999);
  toGoal = [u[0] * d, u[1] * d, u[2] * d];
  const along = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
  // Pole: elbows hang down, slightly out to the side and back.
  const hint: Vec = [side * 0.35, -1, -0.25];
  const pole = norm(sub(hint, [u[0] * dot(hint, u), u[1] * dot(hint, u), u[2] * dot(hint, u)]));
  const elbow = add(add(shoulder, u, along), pole, out);
  const wrist = add(shoulder, toGoal);
  return { upper: norm(sub(elbow, shoulder)), fore: norm(sub(wrist, elbow)) };
}

const FINGERS = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function hasHand(hand: ArrayLike<number>): boolean {
  if (hand.length !== 63) return false;
  let spread = 0;
  for (let j = 3; j < hand.length; j++) spread += Math.abs(hand[j] - hand[j % 3]);
  return Number.isFinite(spread) && spread > 1e-3;
}

function handTargets(hand: Float32Array): HandTargets | null {
  if (!hasHand(hand)) return null;
  const p = (j: number) => handPoint(hand, j);
  return {
    forward: norm(sub(p(9), p(0))),
    across: norm(sub(p(17), p(5))),
    fingers: FINGERS.map((chain) => [0, 1, 2].map((k) => norm(sub(p(chain[k + 1]), p(chain[k]))))),
  };
}

const WORLD_FINGERS = [
  ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'],
  ['IndexProximal', 'IndexIntermediate', 'IndexDistal'],
  ['MiddleProximal', 'MiddleIntermediate', 'MiddleDistal'],
  ['RingProximal', 'RingIntermediate', 'RingDistal'],
  ['LittleProximal', 'LittleIntermediate', 'LittleDistal'],
] as const;

function worldHand(pose: AvatarPose, side: Side, directions: BoneDirections): HandTargets | null {
  const track = pose.world?.[side];
  if (!track || !hasHand(track)) return null;
  const { forward, normal } = palm(pose, side);
  // Index to little points to opposite sides of the two mirrored palms.
  const across = side === 'left' ? cross(forward, normal) : cross(normal, forward);
  return {
    forward,
    across,
    fingers: WORLD_FINGERS.map(chain => chain.map(bone => directions[`${side}${bone}`])),
  };
}

export function targets(pose: AvatarPose): Targets {
  const world = pose.world?.body.length === 45 || pose.world?.body.length === 39
    ? boneTargets(pose) : null;
  const armL = world ? { upper: world.leftUpperArm, fore: world.leftLowerArm }
    : arm(bodyPoint(pose, BODY.leftShoulder), bodyPoint(pose, BODY.leftWrist), 1);
  const armR = world ? { upper: world.rightUpperArm, fore: world.rightLowerArm }
    : arm(bodyPoint(pose, BODY.rightShoulder), bodyPoint(pose, BODY.rightWrist), -1);
  const upperArm = { left: armL.upper, right: armR.upper };
  const lowerArm = { left: armL.fore, right: armR.fore };
  const nose = bodyPoint(pose, BODY.nose);
  const earL = bodyPoint(pose, BODY.leftEar);
  const earR = bodyPoint(pose, BODY.rightEar);
  const earMid: Vec = [(earL[0] + earR[0]) / 2, (earL[1] + earR[1]) / 2, 0];
  const earSpan = Math.hypot(earL[0] - earR[0], earL[1] - earR[1]) || 0.5;
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, Number.isFinite(v) ? v : 0));
  return {
    upperArm,
    lowerArm,
    hand: world ? { left: worldHand(pose, 'left', world), right: worldHand(pose, 'right', world) }
      : { left: handTargets(pose.left), right: handTargets(pose.right) },
    head: {
      yaw: clamp(((nose[0] - earMid[0]) / earSpan) * 1.2, 0.5),
      pitch: clamp(((nose[1] - earMid[1]) / earSpan - 0.15) * -0.8, 0.35),
      roll: clamp(Math.atan2(earL[1] - earR[1], earL[0] - earR[0]), 0.3),
    },
  };
}

interface Channel {
  raw: Vec;
  filtered: Vec;
  velocity: Vec;
}

export interface TargetFilter {
  update(input: Targets, timestampMs: number): Targets;
  reset(): void;
}

/**
 * A vector One Euro filter (Casiez, Roussel, Vogel, CHI 2012).
 * Keep one per avatar and reset it when playback is interrupted or repositioned.
 */
export function createTargetFilter(): TargetFilter {
  let channels = new Map<string, Channel>();
  let lastTime: number | undefined;
  let lastOutput: Targets | undefined;
  const reset = () => {
    channels.clear();
    lastTime = undefined;
    lastOutput = undefined;
  };

  function update(input: Targets, timestampMs: number): Targets {
    const dt = lastTime === undefined ? 0 : (timestampMs - lastTime) / 1000;
    if (dt === 0 && lastOutput) return lastOutput;
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.25) channels.clear();
    lastTime = timestampMs;
    const next = new Map<string, Channel>();
    const alpha = (cutoff: number) => 1 - 1 / (1 + 2 * Math.PI * cutoff * dt);
    const smooth = (key: string, value: Vec, direction = true): Vec => {
      const old = channels.get(key);
      const tooShort = direction && Math.hypot(...value) < 1e-6;
      if (tooShort && old) {
        next.set(key, old);
        return norm(old.filtered);
      }
      const raw = direction ? norm(value) : [...value] as Vec;
      if (!old) {
        next.set(key, { raw, filtered: raw, velocity: [0, 0, 0] });
        return raw;
      }
      const instantaneous = add([0, 0, 0], sub(raw, old.raw), 1 / dt);
      const velocity = add(old.velocity, sub(instantaneous, old.velocity), alpha(1.5));
      const speed = Math.hypot(...velocity);
      const filtered = add(old.filtered, sub(raw, old.filtered), alpha(1.6 + 0.9 * speed));
      next.set(key, { raw, filtered, velocity });
      return direction ? Math.hypot(...filtered) > 1e-6 ? norm(filtered) : raw : filtered;
    };

    const hand = (side: Side): HandTargets | null => {
      const current = input.hand[side];
      if (!current) return null;
      const forward = smooth(`${side}.forward`, current.forward);
      const across = smooth(`${side}.across`, current.across);
      const inPlane = add(across, forward, -dot(across, forward));
      return {
        forward,
        across: Math.hypot(...inPlane) > 1e-6 ? norm(inPlane) : current.across,
        fingers: current.fingers.map((chain, i) => chain.map((joint, j) => smooth(`${side}.${i}.${j}`, joint))),
      };
    };
    const [yaw, pitch, roll] = smooth('head', [input.head.yaw, input.head.pitch, input.head.roll], false);
    const output: Targets = {
      upperArm: { left: smooth('left.upper', input.upperArm.left), right: smooth('right.upper', input.upperArm.right) },
      lowerArm: { left: smooth('left.lower', input.lowerArm.left), right: smooth('right.lower', input.lowerArm.right) },
      hand: { left: hand('left'), right: hand('right') },
      head: { yaw, pitch, roll },
    };
    channels = next;
    lastOutput = output;
    return output;
  }

  return { update, reset };
}
