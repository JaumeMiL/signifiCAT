/**
 * Lane B (T2c): where the figure's wrist has to be, instead of which way the signer's bones pointed.
 *
 * The figure's arms are shorter for its shoulders than a signer's, so copying bone directions
 * leaves its hand short of the place: beside the head in every sign that touches the face.
 * The hand goes where the picture showed it, measured in shoulder widths from the middle of
 * the shoulders, and from the nose when the hand is at the head.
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
    elbow: [elbow[0] - own[0], elbow[1] - own[1], elbow[2] - own[2]],
  };
}
