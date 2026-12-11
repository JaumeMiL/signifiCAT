import { BODY_VALUES, HAND_VALUES, type Clip } from './clips';

/** One instant of the avatar, in body units: origin between the shoulders, one unit = shoulder width, y down. */
export interface Pose {
  body: Float32Array;
  right: Float32Array;
  left: Float32Array;
}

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
  const pose: Pose = { body, right: new Float32Array(HAND_VALUES), left: new Float32Array(HAND_VALUES) };
  restArm(pose, 'left');
  restArm(pose, 'right');
  return pose;
}

export function clonePose(pose: Pose): Pose {
  return { body: pose.body.slice(), right: pose.right.slice(), left: pose.left.slice() };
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
  return pose;
}

/** How far the hands are between two poses: the larger of the two wrist distances. */
export function handDistance(a: Pose, b: Pose): number {
  const right = Math.hypot(a.right[0] - b.right[0], a.right[1] - b.right[1]);
  const left = Math.hypot(a.left[0] - b.left[0], a.left[1] - b.left[1]);
  return Math.max(right, left);
}
