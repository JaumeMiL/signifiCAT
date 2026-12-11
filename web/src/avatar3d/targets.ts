/**
 * Lane A: from one avatar pose (lane B's player, body units) to where each bone should point.
 *
 * Model-agnostic: directions are unit vectors in avatar space, x = the signer's left, y up, z towards the camera.
 * World tracks carry measured depth. Clips without that track use two-bone inverse kinematics.
 */
import { headTurn } from '../avatar/anchor';
import { BODY, type Pose, type PoseWorld } from '../avatar/pose';
import { FIGURE, reach } from './reach';
import { boneTargets, palm, type BoneDirections, type RetargetFrame } from './retarget';

export type Vec = [number, number, number];
export type Side = 'left' | 'right';
export type AvatarPose = Pick<Pose, 'body' | 'left' | 'right'> & { world?: NonNullable<RetargetFrame['world']> };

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
function bodyPoint(pose: Pick<Pose, 'body'>, i: number): Vec {
  return [pose.body[i * 2], -pose.body[i * 2 + 1], 0];
}

/** Hand point j in avatar space. MediaPipe's z grows away from the camera. */
function handPoint(hand: ArrayLike<number>, j: number): Vec {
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

interface ArmTargets {
  upper: Vec;
  fore: Vec;
}

function arm(shoulder: Vec, wrist2d: Vec, side: 1 | -1): ArmTargets {
  const inFront =
    Math.abs(wrist2d[0]) < TORSO_HALF_WIDTH + 0.2 && wrist2d[1] < TORSO_TOP && wrist2d[1] > WAIST;
  const goal: Vec = [wrist2d[0], wrist2d[1], inFront ? SIGNING_DEPTH : REST_DEPTH];
  // Elbows hang down, slightly out to the side and back.
  return solveArm(shoulder, goal, [side * 0.35, -1, -0.25]);
}

/** A two-bone solution with an elbow pole. A collision correction keeps its forward clearance at full reach. */
export function solveArm(shoulder: Vec, goal: Vec, hint: Vec, preserveDepth = false,
  upper = UPPER, fore = FORE): ArmTargets {
  let toGoal = sub(goal, shoulder);
  const reach = (upper + fore) * 0.999;
  if (preserveDepth) {
    const [x, y, z] = toGoal;
    const depth = Math.max(-reach, Math.min(reach, z));
    const maxPlanar = Math.sqrt(Math.max(0, reach ** 2 - depth ** 2));
    const ratio = Math.min(1, maxPlanar / (Math.hypot(x, y) || 1));
    toGoal = [x * ratio, y * ratio, depth];
  }
  const distance = Math.hypot(...toGoal);
  const u: Vec = distance > 1e-6 ? norm(toGoal) : [0, -1, 0];
  const d = Math.min(Math.max(distance, Math.abs(upper - fore) + 1e-3), reach);
  const along = (upper * upper - fore * fore + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, upper * upper - along * along));
  let pole = norm(add(hint, u, -dot(hint, u)));
  if (Math.hypot(...pole) < 1e-6) {
    const fallback: Vec = Math.abs(u[1]) < 0.9 ? [0, -1, 0] : [1, 0, 0];
    pole = norm(add(fallback, u, -dot(fallback, u)));
  }
  const elbow = add(add(shoulder, u, along), pole, out);
  const wrist = add(shoulder, u, d);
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

const WORLD_FINGERS = [
  ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'],
  ['IndexProximal', 'IndexIntermediate', 'IndexDistal'],
  ['MiddleProximal', 'MiddleIntermediate', 'MiddleDistal'],
  ['RingProximal', 'RingIntermediate', 'RingDistal'],
  ['LittleProximal', 'LittleIntermediate', 'LittleDistal'],
] as const;

function posedHand(pose: AvatarPose, side: Side, directions: BoneDirections): HandTargets | null {
  const track = pose.world ? pose.world[side] : pose[side];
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

interface Capsule {
  start: Vec;
  end: Vec;
  radius: number;
  depth: number;
}

const collisionMargin = 0.025;

function clearance(capsule: Capsule, point: Vec): number {
  const [x, y] = sub(point, capsule.start);
  const [dx, dy] = sub(capsule.end, capsule.start);
  const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
  const center = add(capsule.start, sub(capsule.end, capsule.start), t);
  const planar = Math.hypot(point[0] - center[0], point[1] - center[1]) / capsule.radius;
  if (planar >= 1) return 0;
  const surface = center[2] + capsule.depth * Math.sqrt(1 - planar * planar);
  return Math.max(0, surface + collisionMargin * (1 - planar) - point[2]);
}

function collisionSpace(pose: AvatarPose) {
  const track = pose.world?.body;
  const world = track && (track.length === 39 || track.length === 45) ? track : null;
  const shoulderSpan = world ? Math.hypot(...sub(handPoint(world, BODY.leftShoulder), handPoint(world, BODY.rightShoulder))) : 0;
  const hasWorld = world !== null && Number.isFinite(shoulderSpan) && shoulderSpan > 0.01;
  const unit = hasWorld ? shoulderSpan : 1;
  const rawPoint = (index: number) => hasWorld ? handPoint(world, index) : bodyPoint(pose, index);
  const left = rawPoint(BODY.leftShoulder);
  const center = add(left, sub(rawPoint(BODY.rightShoulder), left), 0.5);
  const point = (index: number) => add([0, 0, 0], sub(rawPoint(index), center), 1 / unit);
  const trackedHips = hasWorld && world.length === 45
    ? add(point(13), sub(point(14), point(13)), 0.5) : null;
  const hips: Vec = trackedHips?.every(Number.isFinite) && trackedHips[1] < -0.35
    ? trackedHips : [0, -1.05, 0];
  const [x, y, z] = point(BODY.nose);
  const headDepth = hasWorld ? z - 0.17 : 0;
  const capsules: Capsule[] = [
    { start: [0, -0.12, 0], end: hips, radius: 0.58, depth: 0.35 },
    { start: [x, y - 0.12, headDepth], end: [x, y + 0.16, headDepth], radius: 0.29, depth: 0.30 },
  ];
  return { point, unit, hasWorld, capsules };
}

function clearArm(pose: AvatarPose, side: Side, motion: ArmTargets, hand: HandTargets | null,
  space: ReturnType<typeof collisionSpace>): ArmTargets {
  const shoulder = space.point(side === 'left' ? BODY.leftShoulder : BODY.rightShoulder);
  const elbow = add(shoulder, motion.upper, UPPER);
  const wrist = add(elbow, motion.fore, FORE);
  const points = [wrist];
  const track = space.hasWorld ? pose.world?.[side] : pose[side];
  if (hand && track && hasHand(track)) {
    const root = handPoint(track, 0);
    for (const [i, chain] of FINGERS.entries()) {
      let tip = add(wrist, sub(handPoint(track, chain[0]), root), 1 / space.unit);
      for (let joint = 0; joint < 3; joint++) {
        const segment = sub(handPoint(track, chain[joint + 1]), handPoint(track, chain[joint]));
        const length = Math.min(0.24, Math.hypot(...segment) / space.unit);
        tip = add(tip, hand.fingers[i][joint], length);
      }
      points.push(tip);
    }
  }
  let lift = 0;
  for (const point of points) {
    for (const capsule of space.capsules) lift = Math.max(lift, clearance(capsule, point));
  }
  return lift > 1e-6
    ? solveArm(shoulder, add(wrist, [0, 0, 1], lift), motion.upper, true) : motion;
}

/** The 3D pose as lane B's player gives it: 15 body points and both hands. */
function isFull(world: NonNullable<AvatarPose['world']>): world is PoseWorld {
  return world.body.length === 45 && world.left?.length === 63 && world.right?.length === 63;
}

// How much of the signer's head movement the figure copies, where a level head reads, and the most it turns.
const HEAD_SHARE = 0.8;
const HEAD_LEVEL = 0.08;
const HEAD_SIGN = { yaw: 1, pitch: 1, roll: 1 };

/** The head from the 3D pose: relative to the body, so a signer who stands turned does not turn the figure's head. */
function headTargets(world: PoseWorld): Targets['head'] {
  const turn = headTurn(world);
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, Number.isFinite(v) ? v : 0));
  return {
    yaw: clamp(turn.yaw * HEAD_SHARE * HEAD_SIGN.yaw, 0.5),
    pitch: clamp((turn.pitch - HEAD_LEVEL) * HEAD_SHARE * HEAD_SIGN.pitch, 0.35),
    roll: clamp(turn.roll * HEAD_SIGN.roll, 0.6),
  };
}

export function targets(pose: AvatarPose): Targets {
  const hasWorld = pose.world?.body.length === 45 || pose.world?.body.length === 39;
  const frame = !hasWorld && pose.world ? { ...pose, world: undefined } : pose;
  const directions = boneTargets(frame);
  const hand = { left: posedHand(frame, 'left', directions), right: posedHand(frame, 'right', directions) };
  let upperArm: Record<Side, Vec>;
  let lowerArm: Record<Side, Vec>;
  let head: Targets['head'];
  if (hasWorld && pose.world && isFull(pose.world)) {
    // The wrist goes where the picture showed it; the clips already keep hands out of the head,
    // and the rig keeps them out of its own chest.
    const placed = (side: Side): ArmTargets => {
      const { shoulder, goal, elbow } = reach(pose.world as PoseWorld, side);
      return solveArm(shoulder, goal, elbow, false, FIGURE.upper, FIGURE.fore);
    };
    const armL = placed('left');
    const armR = placed('right');
    upperArm = { left: armL.upper, right: armR.upper };
    lowerArm = { left: armL.fore, right: armR.fore };
    head = headTargets(pose.world);
    return { upperArm, lowerArm, hand, head };
  }
  const armL = hasWorld ? { upper: directions.leftUpperArm, fore: directions.leftLowerArm }
    : arm(bodyPoint(pose, BODY.leftShoulder), bodyPoint(pose, BODY.leftWrist), 1);
  const armR = hasWorld ? { upper: directions.rightUpperArm, fore: directions.rightLowerArm }
    : arm(bodyPoint(pose, BODY.rightShoulder), bodyPoint(pose, BODY.rightWrist), -1);
  const space = collisionSpace(pose);
  const clearL = clearArm(pose, 'left', armL, hand.left, space);
  const clearR = clearArm(pose, 'right', armR, hand.right, space);
  upperArm = { left: clearL.upper, right: clearR.upper };
  lowerArm = { left: clearL.fore, right: clearR.fore };
  const nose = bodyPoint(pose, BODY.nose);
  const earL = bodyPoint(pose, BODY.leftEar);
  const earR = bodyPoint(pose, BODY.rightEar);
  const earMid: Vec = [(earL[0] + earR[0]) / 2, (earL[1] + earR[1]) / 2, 0];
  const earSpan = Math.hypot(earL[0] - earR[0], earL[1] - earR[1]) || 0.5;
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, Number.isFinite(v) ? v : 0));
  return {
    upperArm,
    lowerArm,
    hand,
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
  let possibleFlip: Partial<Record<Side, Vec>> = {};
  const reset = () => {
    channels.clear();
    lastTime = undefined;
    lastOutput = undefined;
    possibleFlip = {};
  };

  function update(input: Targets, timestampMs: number): Targets {
    const dt = lastTime === undefined ? 0 : (timestampMs - lastTime) / 1000;
    if (dt === 0 && lastOutput) return lastOutput;
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.25) reset();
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
      const velocity = add(old.velocity, sub(instantaneous, old.velocity), alpha(2.5));
      const speed = Math.hypot(...velocity);
      const filtered = add(old.filtered, sub(raw, old.filtered), alpha(4.5 + 1.4 * speed));
      next.set(key, { raw, filtered, velocity });
      return direction ? Math.hypot(...filtered) > 1e-6 ? norm(filtered) : raw : filtered;
    };

    const hand = (side: Side): HandTargets | null => {
      const current = input.hand[side];
      const previous = lastOutput?.hand[side];
      if (!current) {
        delete possibleFlip[side];
        return null;
      }
      let sample = current;
      if (previous && dot(previous.forward, current.forward) > 0.85 && dot(previous.across, current.across) < -0.5) {
        // The landmark order can briefly flip as a palm passes edge-on.
        // Confirm abrupt near-reversals on the next sample; ordinary turns are continuous.
        const candidate = possibleFlip[side];
        possibleFlip[side] = current.across;
        if (!candidate || dot(candidate, current.across) < 0.75) {
          sample = { ...current, across: previous.across, fingers: previous.fingers };
        }
      } else {
        delete possibleFlip[side];
      }
      const forward = smooth(`${side}.forward`, sample.forward);
      const across = smooth(`${side}.across`, sample.across);
      const inPlane = add(across, forward, -dot(across, forward));
      return {
        forward,
        across: Math.hypot(...inPlane) > 1e-6 ? norm(inPlane) : sample.across,
        fingers: sample.fingers.map((chain, i) => chain.map((joint, j) => smooth(`${side}.${i}.${j}`, joint))),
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
