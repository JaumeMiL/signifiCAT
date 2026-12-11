/** A single decoded clip frame in body units, with the original MediaPipe axes. */
export interface RetargetFrame {
  /** Thirteen packed body landmarks (x, y). A 3D-only frame may pass the XYZ body instead. */
  body: ArrayLike<number>;
  /** Optional packed XYZ body with thirteen points, or fifteen with hips. */
  body3d?: ArrayLike<number> | null;
  /** A frame sliced from the v3 world track. The hands are relative to their wrists. */
  world?: {
    body: ArrayLike<number>;
    left?: ArrayLike<number> | null;
    right?: ArrayLike<number> | null;
  } | null;
  /** Twenty-one packed hand landmarks (x, y, z). Null indicates an inactive hand. */
  left?: ArrayLike<number> | null;
  right?: ArrayLike<number> | null;
}

export type Quaternion = readonly [number, number, number, number];
type Vector = [number, number, number];
type Side = 'left' | 'right';
const fingers = ['Index', 'Middle', 'Ring', 'Little'] as const;
const phalanges = ['Proximal', 'Intermediate', 'Distal'] as const;
const thumbBones = ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'] as const;
type Finger = (typeof fingers)[number];
type Phalanx = (typeof phalanges)[number];
type BonePart = 'UpperArm' | 'LowerArm' | 'Hand' | (typeof thumbBones)[number] | `${Finger}${Phalanx}`;
export type BoneName = `${Side}${BonePart}`;
export type BoneRotations = Record<BoneName, Quaternion>;
export type BoneDirections = Record<BoneName, Vector>;

export interface PalmTargets {
  /** Direction from the wrist toward the middle knuckle in the palm plane. */
  forward: Vector;
  /** Outward normal from the palm side of the hand. */
  normal: Vector;
}

export interface RetargetOptions {
  /** Upper arm and forearm lengths in shoulder-width units, for clips without body depth. */
  armLengths?: readonly [upperArm: number, lowerArm: number];
}

const EPSILON = 1e-6;
const radians = Math.PI / 180;
const identity: Quaternion = [0, 0, 0, 1];
const up: Vector = [0, 1, 0];
const down: Vector = [0, -1, 0];
const defaultArmLengths = [0.75, 0.65] as const;
const armPoints = { left: [7, 9, 11], right: [8, 10, 12] } as const;

const add = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (v: Vector, n: number): Vector => [v[0] * n, v[1] * n, v[2] * n];
const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

function unit(v: Vector): Vector | null {
  const magnitude = Math.hypot(...v);
  return magnitude > EPSILON && Number.isFinite(magnitude) ? scale(v, 1 / magnitude) : null;
}

function axisAngle(axis: Vector, angle: number): Quaternion {
  const [x, y, z] = scale(axis, Math.sin(angle / 2));
  return [x, y, z, Math.cos(angle / 2)];
}

function multiply(a: Quaternion, b: Quaternion): Quaternion {
  const [x, y, z, w] = a;
  const [bx, by, bz, bw] = b;
  return [
    w * bx + x * bw + y * bz - z * by,
    w * by - x * bz + y * bw + z * bx,
    w * bz + x * by - y * bx + z * bw,
    w * bw - x * bx - y * by - z * bz,
  ];
}

const inverse = ([x, y, z, w]: Quaternion): Quaternion => [-x, -y, -z, w];

function rotate(q: Quaternion, v: Vector): Vector {
  const axis: Vector = [q[0], q[1], q[2]];
  const twice = scale(cross(axis, v), 2);
  return add(v, add(scale(twice, q[3]), cross(axis, twice)));
}

/** Minimal turn between two unit directions, including the antiparallel case. */
function turn(from: Vector, to: Vector, limit = Math.PI): Quaternion {
  const perpendicular = cross(from, to);
  const sine = Math.hypot(...perpendicular);
  const cosine = clamp(dot(from, to), -1, 1);
  if (sine > EPSILON) {
    return axisAngle(scale(perpendicular, 1 / sine), Math.min(limit, Math.atan2(sine, cosine)));
  }
  if (cosine >= 0) return identity;
  const helper: Vector = Math.abs(from[1]) < 0.9 ? up : [1, 0, 0];
  return axisAngle(unit(cross(from, helper))!, limit);
}

/** Convert the image-right, down, away-from-camera axes to VRM 1's Y-up, +Z-forward axes. */
function readPoint(track: ArrayLike<number>, index: number, stride: 2 | 3, withDepth: boolean): Vector | null {
  const at = index * stride;
  const p: Vector = [track[at], -track[at + 1], withDepth ? -track[at + 2] : 0];
  return p.every(Number.isFinite) ? p : null;
}

function armDirections(frame: RetargetFrame, side: Side, lengths: readonly [number, number]): [Vector, Vector] {
  const [shoulder, elbow, wrist] = armPoints[side];
  const isSpatial = (track: ArrayLike<number> | null | undefined): track is ArrayLike<number> =>
    track?.length === 39 || track?.length === 45;
  const stride = isSpatial(frame.body) ? 3 : 2;
  const depth = isSpatial(frame.world?.body) ? frame.world.body
    : isSpatial(frame.body3d) ? frame.body3d
      : stride === 3 ? frame.body : null;
  const detailed = depth && [
    readPoint(depth, shoulder, 3, true), readPoint(depth, elbow, 3, true), readPoint(depth, wrist, 3, true),
  ];
  if (detailed && detailed[0] && detailed[1] && detailed[2]) {
    const upper = unit(subtract(detailed[1], detailed[0])) ?? down;
    return [upper, unit(subtract(detailed[2], detailed[1])) ?? upper];
  }
  const leftShoulder = readPoint(frame.body, armPoints.left[0], stride, false);
  const rightShoulder = readPoint(frame.body, armPoints.right[0], stride, false);
  const hasBody = leftShoulder && rightShoulder && unit(subtract(leftShoulder, rightShoulder));
  const estimate = (start: number, end: number, length: number, fallback: Vector): Vector => {
    const a = readPoint(frame.body, start, stride, false);
    const b = readPoint(frame.body, end, stride, false);
    if (!a || !b) return fallback;
    const [x, y] = subtract(b, a);
    if (!hasBody && Math.hypot(x, y) < EPSILON) return fallback;
    const remaining = length * length - x * x - y * y;
    const forward = remaining > EPSILON ? Math.sqrt(remaining) : 0;
    return unit([x, y, forward]) ?? fallback;
  };
  const upper = estimate(shoulder, elbow, lengths[0], down);
  return [upper, estimate(elbow, wrist, lengths[1], upper)];
}

function readHand(frame: RetargetFrame, side: Side): (Vector | null)[] {
  const world = frame.world?.[side];
  const track = world?.length === 63 ? world : frame[side];
  return track?.length === 63 ? Array.from({ length: 21 }, (_, index) => readPoint(track, index, 3, true)) : [];
}

function handRotation(points: (Vector | null)[], out: Vector, sideSign: number): Quaternion | null {
  const [wrist, index, middle, ring, little] = [points[0], points[5], points[9], points[13], points[17]];
  if (!wrist || !index || !little) return null;
  const indexRay = subtract(index, wrist);
  const littleRay = subtract(little, wrist);
  const forward = unit(middle ? subtract(middle, wrist) : add(indexRay, littleRay));
  if (!forward) return null;
  // The outer knuckles define the across vector. The inner knuckles reinforce it
  // when they agree, so a noisy landmark has less leverage as the hand turns edge-on.
  const outerAcross = subtract(little, index);
  const innerAcross = middle && ring ? subtract(ring, middle) : null;
  const across = innerAcross && dot(outerAcross, innerAcross) > 0
    ? add(outerAcross, scale(innerAcross, 0.5)) : outerAcross;
  const blade = cross(forward, across);
  if (Math.hypot(...blade) < 0.025 * Math.hypot(...across)) return null;
  // The thumb edge lies toward +Z in the VRM rest pose. Swap the normal on the right hand.
  const dorsal = unit(scale(blade, sideSign));
  if (!dorsal) return null;
  const swing = turn(out, forward);
  const dorsalAfterSwing = rotate(swing, up);
  const twist = Math.atan2(dot(forward, cross(dorsalAfterSwing, dorsal)), dot(dorsalAfterSwing, dorsal));
  return multiply(axisAngle(forward, twist), swing);
}

function direction(points: (Vector | null)[], index: number): Vector | null {
  const a = points[index];
  const b = points[index + 1];
  return a && b ? unit(subtract(b, a)) : null;
}

function hingeAngle(a: Vector | null, b: Vector | null, axis: Vector, maximum: number): number {
  if (!a || !b) return 0;
  // Project onto the hinge plane so occlusion noise cannot bend a joint sideways.
  const from = unit(subtract(a, scale(axis, dot(a, axis))));
  const to = unit(subtract(b, scale(axis, dot(b, axis))));
  if (!from || !to) return 0;
  const angle = Math.atan2(dot(cross(from, to), axis), dot(from, to));
  return clamp(angle, 0, maximum * radians);
}

function writeFingers(poses: BoneRotations, side: Side, points: (Vector | null)[], sideSign: number): void {
  const flexAxis: Vector = [0, 0, -sideSign];
  for (const [fingerIndex, finger] of fingers.entries()) {
    const base = 5 + fingerIndex * 4;
    const proximal = direction(points, base);
    const middle = direction(points, base + 1);
    const distal = direction(points, base + 2);
    const splay = proximal
      ? clamp(Math.atan2(proximal[2], Math.max(0.1, sideSign * proximal[0])), -20 * radians, 20 * radians) : 0;
    const yaw = axisAngle(up, -sideSign * splay);
    const bendAxis = rotate(yaw, flexAxis);
    const forward = rotate(yaw, [sideSign, 0, 0]);
    const flex = proximal
      ? clamp(Math.atan2(-proximal[1], dot(proximal, forward)), 0, 95 * radians) : 0;
    poses[`${side}${finger}Proximal`] = multiply(yaw, axisAngle(flexAxis, flex));
    poses[`${side}${finger}Intermediate`] = axisAngle(flexAxis, hingeAngle(proximal, middle, bendAxis, 110));
    poses[`${side}${finger}Distal`] = axisAngle(flexAxis, hingeAngle(middle, distal, bendAxis, 90));
  }

  const thumbLimits = [65, 65, 85];
  const thumbRest = unit([sideSign, 0, 1])!;
  let parent = identity;
  for (const [i, bone] of thumbBones.entries()) {
    const observed = direction(points, i + 1);
    const local = observed ? turn(thumbRest, rotate(inverse(parent), observed), thumbLimits[i] * radians) : identity;
    poses[`${side}${bone}`] = local;
    parent = multiply(parent, local);
  }
}

function armLengths(options: RetargetOptions): readonly [number, number] {
  const supplied = options.armLengths;
  return supplied?.length === 2 && supplied.every(length => Number.isFinite(length) && length > 0)
    ? supplied : defaultArmLengths;
}

function armRotations(frame: RetargetFrame, side: Side, out: Vector, options: RetargetOptions) {
  const [upper, lower] = armDirections(frame, side, armLengths(options));
  const upperWorld = turn(out, upper);
  const lowerLocal = turn(out, rotate(inverse(upperWorld), lower));
  return { upperWorld, lowerLocal, lowerWorld: multiply(upperWorld, lowerLocal) };
}

/**
 * Computes parent-local VRM 1 quaternions, stored as [x, y, z, w].
 * Apply them to normalized humanoid bones with identity rotations in T-pose.
 * The caller interpolates between frames and sign clips.
 */
export function retargetFrame(frame: RetargetFrame, options: RetargetOptions = {}): BoneRotations {
  const poses = {} as BoneRotations;
  for (const side of ['left', 'right'] as const) {
    const sideSign = side === 'left' ? 1 : -1;
    const out: Vector = [sideSign, 0, 0];
    const { upperWorld, lowerLocal, lowerWorld } = armRotations(frame, side, out, options);
    const points = readHand(frame, side);
    const handWorld = handRotation(points, out, sideSign);

    poses[`${side}UpperArm`] = upperWorld;
    poses[`${side}LowerArm`] = lowerLocal;
    poses[`${side}Hand`] = handWorld ? multiply(inverse(lowerWorld), handWorld) : identity;
    const local = handWorld && inverse(handWorld);
    const handLocal = local ? points.map(point => point && rotate(local, point)) : [];
    writeFingers(poses, side, handLocal, sideSign);
  }
  return poses;
}

const fingerChains: readonly (readonly BonePart[])[] = [
  thumbBones,
  ...fingers.map(finger => phalanges.map(part => `${finger}${part}` as const)),
];

/** Unit directions in avatar space, suitable for aiming bones on rigs with arbitrary rest axes. */
export function boneTargets(frame: RetargetFrame, options: RetargetOptions = {}): BoneDirections {
  const pose = retargetFrame(frame, options);
  const targets = {} as BoneDirections;
  for (const side of ['left', 'right'] as const) {
    const sideSign = side === 'left' ? 1 : -1;
    const out: Vector = [sideSign, 0, 0];
    const upper = pose[`${side}UpperArm`];
    const lower = multiply(upper, pose[`${side}LowerArm`]);
    const hand = multiply(lower, pose[`${side}Hand`]);
    targets[`${side}UpperArm`] = rotate(upper, out);
    targets[`${side}LowerArm`] = rotate(lower, out);
    targets[`${side}Hand`] = rotate(hand, out);
    for (const chain of fingerChains) {
      const along = chain === thumbBones ? unit([sideSign, 0, 1])! : out;
      let world = hand;
      for (const part of chain) {
        const name = `${side}${part}` as const;
        world = multiply(world, pose[name]);
        targets[name] = rotate(world, along);
      }
    }
  }
  return targets;
}

/** Palm orientation for rig-independent wrist twist, with a forearm-aligned fallback. */
export function palm(frame: RetargetFrame, side: Side, options: RetargetOptions = {}): PalmTargets {
  const sideSign = side === 'left' ? 1 : -1;
  const out: Vector = [sideSign, 0, 0];
  const world = handRotation(readHand(frame, side), out, sideSign)
    ?? armRotations(frame, side, out, options).lowerWorld;
  return { forward: rotate(world, out), normal: rotate(world, down) };
}
