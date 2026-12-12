import { BODY_VALUES, HAND_VALUES, WORLD_BODY_VALUES, type Clip } from './clips';
import { blendHand3d } from './steady';

/**
 * The same instant in 3D, in metres, for avatars with depth (clip format version 3, docs/CLIPS.md).
 * Axes: x to the right of the picture (the signer's left), y down, z away from the viewer.
 */
export interface PoseWorld {
  /** 15 points x (x, y, z): the 13 of BODY, then leftHip and rightHip. Origin between the shoulders. */
  body: Float32Array;
  /** 21 points x (x, y, z), measured from that hand's wrist. */
  right: Float32Array;
  left: Float32Array;
}

/** One instant of the avatar, in body units: origin between the shoulders, one unit = shoulder width, y down. */
export interface Pose {
  body: Float32Array;
  right: Float32Array;
  left: Float32Array;
  /** Present when every clip involved carries 3D tracks. */
  world?: PoseWorld;
}

/** Position of the hips inside PoseWorld.body, after the 13 points of BODY. */
export const WORLD_HIPS = { left: 13, right: 14 } as const;

/** Position of each body point inside Pose.body (two values each). Left and right are the signer's own. */
export const BODY = {
  nose: 0,
  leftEye: 1,
  rightEye: 2,
  leftEar: 3,
  rightEar: 4,
  mouthLeft: 5,
  mouthRight: 6,
  leftShoulder: 7,
  rightShoulder: 8,
  leftElbow: 9,
  rightElbow: 10,
  leftWrist: 11,
  rightWrist: 12,
} as const;

// Arm hanging at rest, measured from its shoulder. The signer's left arm is on the right of the picture.
const REST_ELBOW = [0.12, 0.8];
const REST_WRIST = [0.07, 1.5];

/** A relaxed hand hanging from a wrist at the origin. side is +1 for the signer's left hand, -1 for the right. */
function restHandShape(side: 1 | -1): Float32Array {
  const hand = new Float32Array(HAND_VALUES);
  const fingers = [
    { x: -0.07, length: 0.24, joints: [0.3, 0.6, 0.82, 1], z: -0.03 },
    { x: -0.03, length: 0.4, joints: [0.5, 0.72, 0.88, 1], z: -0.01 },
    { x: 0, length: 0.43, joints: [0.5, 0.72, 0.88, 1], z: 0 },
    { x: 0.025, length: 0.4, joints: [0.5, 0.72, 0.88, 1], z: 0.01 },
    { x: 0.05, length: 0.33, joints: [0.5, 0.72, 0.88, 1], z: 0.02 },
  ];
  fingers.forEach((finger, f) => {
    finger.joints.forEach((share, j) => {
      const at = (1 + f * 4 + j) * 3;
      hand[at] = side * finger.x * (0.5 + share * 0.5);
      hand[at + 1] = finger.length * share;
      hand[at + 2] = finger.z;
    });
  });
  return hand;
}

const REST_HAND = { left: restHandShape(1), right: restHandShape(-1) };

function placeHand(shape: Float32Array, x: number, y: number, out: Float32Array): void {
  for (let i = 0; i < HAND_VALUES; i += 3) {
    out[i] = shape[i] + x;
    out[i + 1] = shape[i + 1] + y;
    out[i + 2] = shape[i + 2];
  }
}

/** Lets one arm hang from its shoulder, wherever the shoulder is. */
function restArm(pose: Pose, side: 'left' | 'right'): void {
  const sign = side === 'left' ? 1 : -1;
  const shoulder = (side === 'left' ? BODY.leftShoulder : BODY.rightShoulder) * 2;
  const elbow = (side === 'left' ? BODY.leftElbow : BODY.rightElbow) * 2;
  const wrist = (side === 'left' ? BODY.leftWrist : BODY.rightWrist) * 2;
  const body = pose.body;
  body[elbow] = body[shoulder] + sign * REST_ELBOW[0];
  body[elbow + 1] = body[shoulder + 1] + REST_ELBOW[1];
  body[wrist] = body[shoulder] + sign * REST_WRIST[0];
  body[wrist + 1] = body[shoulder + 1] + REST_WRIST[1];
  placeHand(REST_HAND[side], body[wrist], body[wrist + 1], pose[side]);
}

// The arm at rest in 3D, in metres from its shoulder, for the signer's left side (x is mirrored for the right).
const REST_WORLD_ELBOW = [0.03, 0.27, 0.02];
const REST_WORLD_WRIST = [0.02, 0.5, -0.06];
/** Size of the 2D rest hand, drawn in body units, when laid out in metres. */
const HAND_METRES = 0.42;

/** How far forwards (metres) a wrist swings halfway through a long transition, and what counts as long. */
const SWING_FORWARD = 0.07;
const SWING_FULL_TRAVEL = 0.35;

/** A relaxed hand in 3D hanging from its wrist: fingers down, palm towards the leg, thumb forwards. */
function restWorldHand(side: 1 | -1): Float32Array {
  const flat = restHandShape(side);
  const hand = new Float32Array(HAND_VALUES);
  for (let i = 3; i < HAND_VALUES; i += 3) {
    hand[i] = side * 0.004;
    hand[i + 1] = flat[i + 1] * HAND_METRES;
    hand[i + 2] = side * flat[i] * HAND_METRES; // the spread of the fingers goes front to back
  }
  return hand;
}

const REST_WORLD_HAND = { left: restWorldHand(1), right: restWorldHand(-1) };

/** Lets one arm hang from its shoulder in the 3D pose. */
function restWorldArm(world: PoseWorld, side: 'left' | 'right'): void {
  const sign = side === 'left' ? 1 : -1;
  const shoulder = (side === 'left' ? BODY.leftShoulder : BODY.rightShoulder) * 3;
  const elbow = (side === 'left' ? BODY.leftElbow : BODY.rightElbow) * 3;
  const wrist = (side === 'left' ? BODY.leftWrist : BODY.rightWrist) * 3;
  const body = world.body;
  for (let axis = 0; axis < 3; axis++) {
    const mirror = axis === 0 ? sign : 1;
    body[elbow + axis] = body[shoulder + axis] + mirror * REST_WORLD_ELBOW[axis];
    body[wrist + axis] = body[shoulder + axis] + mirror * REST_WORLD_WRIST[axis];
  }
  world[side].set(REST_WORLD_HAND[side]);
}

export function restWorld(): PoseWorld {
  const body = new Float32Array(WORLD_BODY_VALUES);
  const set = (point: number, x: number, y: number, z: number) => body.set([x, y, z], point * 3);
  set(BODY.nose, 0, -0.19, -0.12);
  set(BODY.leftEye, 0.032, -0.23, -0.1);
  set(BODY.rightEye, -0.032, -0.23, -0.1);
  set(BODY.leftEar, 0.075, -0.21, -0.02);
  set(BODY.rightEar, -0.075, -0.21, -0.02);
  set(BODY.mouthLeft, 0.025, -0.15, -0.11);
  set(BODY.mouthRight, -0.025, -0.15, -0.11);
  set(BODY.leftShoulder, 0.18, 0, 0);
  set(BODY.rightShoulder, -0.18, 0, 0);
  set(WORLD_HIPS.left, 0.11, 0.48, 0.02);
  set(WORLD_HIPS.right, -0.11, 0.48, 0.02);
  const world: PoseWorld = { body, right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
  restWorldArm(world, 'left');
  restWorldArm(world, 'right');
  return world;
}

export function restPose(): Pose {
  const body = new Float32Array(BODY_VALUES);
  const set = (point: number, x: number, y: number) => {
    body[point * 2] = x;
    body[point * 2 + 1] = y;
  };
  set(BODY.nose, 0, -0.65);
  set(BODY.leftEye, 0.105, -0.75);
  set(BODY.rightEye, -0.105, -0.75);
  set(BODY.leftEar, 0.19, -0.69);
  set(BODY.rightEar, -0.19, -0.69);
  set(BODY.mouthLeft, 0.08, -0.52);
  set(BODY.mouthRight, -0.08, -0.52);
  set(BODY.leftShoulder, 0.5, 0);
  set(BODY.rightShoulder, -0.5, 0);
  const pose: Pose = { body, right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES), world: restWorld() };
  restArm(pose, 'left');
  restArm(pose, 'right');
  return pose;
}

export function clonePose(pose: Pose): Pose {
  const world = pose.world && { body: pose.world.body.slice(), right: pose.world.right.slice(), left: pose.world.left.slice() };
  return { body: pose.body.slice(), right: pose.right.slice(), left: pose.left.slice(), ...(world ? { world } : {}) };
}

function mix(a: Float32Array, b: Float32Array, k: number, out: Float32Array, offsetA = 0, offsetB = 0): void {
  for (let i = 0; i < out.length; i++) out[i] = a[offsetA + i] + (b[offsetB + i] - a[offsetA + i]) * k;
}

/** The avatar at a (fractional) frame of a clip. An arm the clip does not use hangs at rest. */
export function sampleClip(clip: Clip, frame: number): Pose {
  const at = Math.min(Math.max(frame, 0), clip.count - 1);
  const low = Math.floor(at);
  const high = Math.min(low + 1, clip.count - 1);
  const k = at - low;
  const pose: Pose = { body: new Float32Array(BODY_VALUES), right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
  mix(clip.body, clip.body, k, pose.body, low * BODY_VALUES, high * BODY_VALUES);
  mix(clip.right, clip.right, k, pose.right, low * HAND_VALUES, high * HAND_VALUES);
  if (clip.left) mix(clip.left, clip.left, k, pose.left, low * HAND_VALUES, high * HAND_VALUES);
  else restArm(pose, 'left');
  if (clip.world) {
    const world: PoseWorld = { body: new Float32Array(WORLD_BODY_VALUES), right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
    mix(clip.world.body, clip.world.body, k, world.body, low * WORLD_BODY_VALUES, high * WORLD_BODY_VALUES);
    const [from, to] = [low * HAND_VALUES, high * HAND_VALUES];
    blendHand3d(clip.world.right.subarray(from, from + HAND_VALUES), clip.world.right.subarray(to, to + HAND_VALUES), k, world.right);
    if (clip.world.left) blendHand3d(clip.world.left.subarray(from, from + HAND_VALUES), clip.world.left.subarray(to, to + HAND_VALUES), k, world.left);
    else restWorldArm(world, 'left');
    pose.world = world;
  }
  return pose;
}

/**
 * Blends two hands by turning one into the other instead of sliding every point
 * in a straight line: a hand that goes from pointing down to pointing up would
 * otherwise shrink to nothing halfway.
 */
function blendHand(a: Float32Array, b: Float32Array, k: number, out: Float32Array): void {
  const MIDDLE = 9 * 3;
  const angleA = Math.atan2(a[MIDDLE + 1] - a[1], a[MIDDLE] - a[0]);
  const angleB = Math.atan2(b[MIDDLE + 1] - b[1], b[MIDDLE] - b[0]);
  let turn = angleB - angleA;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  const angle = angleA + turn * k;
  const wristX = a[0] + (b[0] - a[0]) * k;
  const wristY = a[1] + (b[1] - a[1]) * k;
  const [cosA, sinA, cosB, sinB, cos, sin] = [Math.cos(angleA), Math.sin(angleA), Math.cos(angleB), Math.sin(angleB), Math.cos(angle), Math.sin(angle)];
  for (let i = 0; i < HAND_VALUES; i += 3) {
    const ax = a[i] - a[0];
    const ay = a[i + 1] - a[1];
    const bx = b[i] - b[0];
    const by = b[i + 1] - b[1];
    // Each point in its own hand's frame, where the middle finger lies along x.
    const localX = (ax * cosA + ay * sinA) * (1 - k) + (bx * cosB + by * sinB) * k;
    const localY = (-ax * sinA + ay * cosA) * (1 - k) + (-bx * sinB + by * cosB) * k;
    out[i] = wristX + localX * cos - localY * sin;
    out[i + 1] = wristY + localX * sin + localY * cos;
    out[i + 2] = a[i + 2] + (b[i + 2] - a[i + 2]) * k;
  }
}

export function blendPose(a: Pose, b: Pose, k: number): Pose {
  const pose: Pose = { body: new Float32Array(BODY_VALUES), right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
  for (let i = 0; i < BODY_VALUES; i++) pose.body[i] = a.body[i] + (b.body[i] - a.body[i]) * k;
  blendHand(a.right, b.right, k, pose.right);
  blendHand(a.left, b.left, k, pose.left);
  // The arm ends where the hand starts.
  pose.body[BODY.rightWrist * 2] = pose.right[0];
  pose.body[BODY.rightWrist * 2 + 1] = pose.right[1];
  pose.body[BODY.leftWrist * 2] = pose.left[0];
  pose.body[BODY.leftWrist * 2 + 1] = pose.left[1];
  if (a.world && b.world) {
    // The body in straight lines between the two: whoever turns these points into bone rotations
    // keeps the bone lengths. The hands turn from one orientation to the other, as in the picture.
    const world: PoseWorld = { body: new Float32Array(WORLD_BODY_VALUES), right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
    mix(a.world.body, b.world.body, k, world.body);
    blendHand3d(a.world.right, b.world.right, k, world.right);
    blendHand3d(a.world.left, b.world.left, k, world.left);
    // On its way the hand swings out in front of the body, as an arm does, instead of
    // cutting through the chest or the hip. The further it travels, the wider the arc.
    const swing = Math.sin(Math.PI * k);
    for (const [wrist, elbow] of [[BODY.leftWrist, BODY.leftElbow], [BODY.rightWrist, BODY.rightElbow]]) {
      const travel = Math.hypot(
        b.world.body[wrist * 3] - a.world.body[wrist * 3],
        b.world.body[wrist * 3 + 1] - a.world.body[wrist * 3 + 1],
        b.world.body[wrist * 3 + 2] - a.world.body[wrist * 3 + 2],
      );
      const forward = SWING_FORWARD * Math.min(1, travel / SWING_FULL_TRAVEL) * swing;
      world.body[wrist * 3 + 2] -= forward;
      world.body[elbow * 3 + 2] -= forward * 0.4;
    }
    pose.world = world;
  }
  return pose;
}

/** How far the hands are between two poses: the larger of the two wrist distances. */
export function handDistance(a: Pose, b: Pose): number {
  const right = Math.hypot(a.right[0] - b.right[0], a.right[1] - b.right[1]);
  const left = Math.hypot(a.left[0] - b.left[0], a.left[1] - b.left[1]);
  return Math.max(right, left);
}
