/**
 * Lane A: from one avatar pose (lane B's player, body units) to where each bone should point.
 *
 * Model-agnostic: directions are unit vectors in avatar space, x = the signer's left, y up, z towards the camera.
 * Body points only have x and y: the depth of the elbow and wrist comes from the length of the bones.
 */
import { BODY, type Pose } from '../avatar/pose';

export type Vec = [number, number, number];
export type Side = 'left' | 'right';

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

function hasHand(hand: Float32Array): boolean {
  let spread = 0;
  for (let j = 1; j < 21; j++) spread += Math.abs(hand[j * 3] - hand[0]) + Math.abs(hand[j * 3 + 1] - hand[1]);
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

export function targets(pose: Pose): Targets {
  const shoulder = { left: bodyPoint(pose, BODY.leftShoulder), right: bodyPoint(pose, BODY.rightShoulder) };
  const wrist = { left: bodyPoint(pose, BODY.leftWrist), right: bodyPoint(pose, BODY.rightWrist) };
  const armL = arm(shoulder.left, wrist.left, 1);
  const armR = arm(shoulder.right, wrist.right, -1);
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
    hand: { left: handTargets(pose.left), right: handTargets(pose.right) },
    head: {
      yaw: clamp(((nose[0] - earMid[0]) / earSpan) * 1.2, 0.5),
      pitch: clamp(((nose[1] - earMid[1]) / earSpan - 0.15) * -0.8, 0.35),
      roll: clamp(Math.atan2(earL[1] - earR[1], earL[0] - earR[0]), 0.3),
    },
  };
}
