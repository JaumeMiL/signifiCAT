/**
 * Lane B (T2c): where the figure's wrist has to be, instead of which way the signer's bones pointed.
 *
 * The figure's arms are shorter for its shoulders than a signer's, so copying bone directions
 * leaves its hand short of the place: beside the head in every sign that touches the face.
 * The hand goes where the picture showed it, measured in shoulder widths from the middle of
 * the shoulders, and from the nose when the hand is at the head.
 *
 * Across and up are what the viewer sees, and they are kept. How far forward is the weakest
 * part of a clip (it comes from bone lengths), and a shorter arm cannot go as far: the figure
 * bends its arm as much as the signer did, and the depth follows from that.
 */
import { handAnchor } from '../avatar/anchor';
import { BODY, type PoseWorld } from '../avatar/pose';

type Vec = [number, number, number];

/**
 * The figure's own proportions, in its shoulder widths (the distance between its two
 * upper arm joints). Read from the bones of the Rocketbox adult at rest; x is the signer's
 * left, y up, z towards the camera, from the middle of the shoulders.
 */
export const FIGURE = {
  upper: 0.734,
  fore: 0.697,
  nose: [0, 0.594, 0.374] as Vec,
};

export interface Reach {
  /** The figure's shoulder joint. */
  shoulder: Vec;
  /** Where its wrist goes. */
  goal: Vec;
  /** Which way the signer's elbow was from the shoulder: the figure bends its arm to the same side. */
  elbow: Vec;
}

function sub(a: Vec, b: Vec): Vec {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function point(track: ArrayLike<number>, index: number): Vec {
  return [track[index * 3], track[index * 3 + 1], track[index * 3 + 2]];
}

/** The wrist goal of one arm, in the figure's space and shoulder widths. */
export function reach(world: PoseWorld, side: 'left' | 'right'): Reach {
  const left = point(world.body, BODY.leftShoulder);
  const right = point(world.body, BODY.rightShoulder);
  const width = Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]) || 1;
  const centre: Vec = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2, (left[2] + right[2]) / 2];
  // PoseWorld has y down and z away from the viewer.
  const figure = (p: Vec): Vec => [(p[0] - centre[0]) / width, -(p[1] - centre[1]) / width, -(p[2] - centre[2]) / width];

  const own = figure(side === 'left' ? left : right);
  const elbow = figure(point(world.body, side === 'left' ? BODY.leftElbow : BODY.rightElbow));
  const wrist = figure(point(world.body, side === 'left' ? BODY.leftWrist : BODY.rightWrist));

  // As bent as the signer's arm: the same share of the full reach, with the picture position kept.
  const span = Math.hypot(...sub(elbow, own)) + Math.hypot(...sub(wrist, elbow));
  const [x, y, z] = sub(wrist, own);
  if (span > 1e-6) {
    const far = (Math.hypot(x, y, z) / span) * (FIGURE.upper + FIGURE.fore);
    const flat = Math.hypot(x, y);
    wrist[2] = own[2] + Math.sign(z) * Math.sqrt(Math.max(0, far * far - flat * flat));
  }

  const anchor = handAnchor(world, side);
  const atHead: Vec = [
    FIGURE.nose[0] + anchor.offset[0],
    FIGURE.nose[1] - anchor.offset[1],
    FIGURE.nose[2] - anchor.offset[2],
  ];
  const k = anchor.head;
  return {
    shoulder: [side === 'left' ? 0.5 : -0.5, 0, 0],
    goal: [wrist[0] + (atHead[0] - wrist[0]) * k, wrist[1] + (atHead[1] - wrist[1]) * k, wrist[2] + (atHead[2] - wrist[2]) * k],
    elbow: sub(elbow, own),
  };
}
