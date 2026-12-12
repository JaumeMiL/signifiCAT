import { BODY, type PoseWorld } from './pose';

/**
 * Helpers for a figure whose proportions are not the signer's. Bone directions alone
 * put its hand somewhere else when the sign touches the head: these say where the hand
 * is relative to the head, and how the head is turned relative to the body.
 */

type Vec = [number, number, number];

export interface HandAnchor {
  /** 0 to 1: how surely the hand is at the head (touching it or within a couple of centimetres). */
  head: number;
  /** The wrist measured from the tip of the nose, in shoulder widths. Axes as in PoseWorld: x to the picture's right, y down, z away from the viewer. */
  offset: Vec;
}

export interface HeadTurn {
  /** Radians, relative to the body. Positive: the face turns to the signer's left (the picture's right). */
  yaw: number;
  /** Positive: the face looks down. A level head reads about 0.2, since the nose sits a little below the ears. */
  pitch: number;
  /** Positive: the head tilts towards the signer's left shoulder (the picture's right). */
  roll: number;
}

// The head as the clip builder sees it (ml/clips.py), in distances between the ears.
const HEAD_WIDE = 0.58;
const HEAD_TALL = 0.8;
const HEAD_RAISED = 0.1;
const HEAD_AHEAD = 0.25;
const FACE_DEPTH = 0.015;
/**
 * Metres from the head within which the hand counts as at it. The band is wide because a signer leans
 * and shifts the head towards the hand and a figure may only turn it: near the head, what counts
 * is where the hand is from the nose.
 */
const NEAR_SURE = 0.06;
const NEAR_BAND = 0.25;

function point(track: ArrayLike<number>, index: number): Vec {
  return [track[index * 3], track[index * 3 + 1], track[index * 3 + 2]];
}

function distance(a: Vec, b: Vec): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Where the hand of that side is relative to the head. */
export function handAnchor(world: PoseWorld, side: 'left' | 'right'): HandAnchor {
  const nose = point(world.body, BODY.nose);
  const leftEar = point(world.body, BODY.leftEar);
  const rightEar = point(world.body, BODY.rightEar);
  const wrist = point(world.body, side === 'left' ? BODY.leftWrist : BODY.rightWrist);
  const width = distance(point(world.body, BODY.leftShoulder), point(world.body, BODY.rightShoulder)) || 1;
  const offset: Vec = [(wrist[0] - nose[0]) / width, (wrist[1] - nose[1]) / width, (wrist[2] - nose[2]) / width];

  const ears = distance(leftEar, rightEar);
  if (!(ears > 0.01)) return { head: 0, offset };
  const between: Vec = [(leftEar[0] + rightEar[0]) / 2, (leftEar[1] + rightEar[1]) / 2, (leftEar[2] + rightEar[2]) / 2];
  const centre: Vec = [
    between[0] + HEAD_AHEAD * (nose[0] - between[0]),
    between[1] + HEAD_AHEAD * (nose[1] - between[1]),
    between[2] + HEAD_AHEAD * (nose[2] - between[2]),
  ];
  const wide = HEAD_WIDE * ears;
  const tall = HEAD_TALL * ears;
  const deep = Math.max(0.05, distance(nose, centre) - FACE_DEPTH);
  centre[1] = between[1] - HEAD_RAISED * ears;

  const hand = world[side];
  let gap = Infinity;
  for (let i = 0; i < 21; i++) {
    const x = wrist[0] + hand[i * 3] - centre[0];
    const y = wrist[1] + hand[i * 3 + 1] - centre[1];
    const z = wrist[2] + hand[i * 3 + 2] - centre[2];
    const out = Math.hypot(x / wide, y / tall, z / deep);
    // How far outside the head, along the line from its middle.
    gap = Math.min(gap, out > 0 ? Math.hypot(x, y, z) * (1 - 1 / out) : -wide);
  }
  const head = Math.max(0, Math.min(1, (NEAR_BAND - gap) / (NEAR_BAND - NEAR_SURE)));
  return { head, offset };
}

/** How the head is turned, relative to the body (the signer's own turn is already out of PoseWorld). */
export function headTurn(world: PoseWorld): HeadTurn {
  const nose = point(world.body, BODY.nose);
  const leftEar = point(world.body, BODY.leftEar);
  const rightEar = point(world.body, BODY.rightEar);
  const across = leftEar[0] - rightEar[0];
  const down = leftEar[1] - rightEar[1];
  const forwards = (leftEar[2] + rightEar[2]) / 2 - nose[2];
  const sideways = nose[0] - (leftEar[0] + rightEar[0]) / 2;
  const below = nose[1] - (leftEar[1] + rightEar[1]) / 2;
  return {
    yaw: Math.atan2(sideways, forwards),
    pitch: Math.atan2(below, Math.hypot(sideways, forwards)),
    roll: Math.atan2(down, across),
  };
}
