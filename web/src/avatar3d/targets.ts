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

/** Direction of a bone of known length whose ends we only see in x, y: depth goes towards the camera. */
function lift(from: Vec, to: Vec, length: number): Vec {
  const d = sub(to, from);
  const flat = Math.hypot(d[0], d[1]);
  const z = flat < length ? Math.sqrt(length * length - flat * flat) : 0;
  return norm([d[0], d[1], z]);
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
  const elbow = { left: bodyPoint(pose, BODY.leftElbow), right: bodyPoint(pose, BODY.rightElbow) };
  const wrist = { left: bodyPoint(pose, BODY.leftWrist), right: bodyPoint(pose, BODY.rightWrist) };
  const upperArm = {
    left: lift(shoulder.left, elbow.left, UPPER),
    right: lift(shoulder.right, elbow.right, UPPER),
  };
  const lowerArm = {
    left: lift(elbow.left, wrist.left, FORE),
    right: lift(elbow.right, wrist.right, FORE),
  };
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
