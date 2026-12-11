export interface Point {
  x: number;
  y: number;
}

export interface DetectedHand {
  wrist: Point;
  /**
   * Label reported by the hand model. Checked against still images with
   * tasks-vision 1.3.0: on an unmirrored frame it names the signer's own hand.
   */
  label: 'Left' | 'Right' | string;
}

export interface HandSlots {
  left: number | null;
  right: number | null;
}

/** Below this difference (in image widths) the body wrists do not tell the hands apart. */
const AMBIGUOUS = 0.05;

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function byLabel(hands: DetectedHand[]): HandSlots | null {
  if (hands.length === 1) {
    if (hands[0].label === 'Left') return { left: 0, right: null };
    if (hands[0].label === 'Right') return { left: null, right: 0 };
    return null;
  }
  if (hands[0].label === 'Left' && hands[1].label === 'Right') return { left: 0, right: 1 };
  if (hands[0].label === 'Right' && hands[1].label === 'Left') return { left: 1, right: 0 };
  return null;
}

/**
 * Decides which detected hand is the signer's left and which is the right.
 *
 * The body model follows each arm, so the nearest body wrist is the main signal.
 * When the body wrists cannot separate the hands (body not visible, or the body
 * model has lost an arm and puts both wrists together) the hand model's own
 * label decides.
 */
export function assignHands(
  hands: DetectedHand[],
  poseLeftWrist: Point | null,
  poseRightWrist: Point | null,
): HandSlots {
  if (hands.length === 0) return { left: null, right: null };
  const candidates = hands.slice(0, 2);
  const labelled = byLabel(candidates);

  if (!poseLeftWrist || !poseRightWrist) {
    return labelled ?? (candidates.length === 1 ? { left: null, right: 0 } : { left: 1, right: 0 });
  }

  if (candidates.length === 1) {
    const toLeft = distance(candidates[0].wrist, poseLeftWrist);
    const toRight = distance(candidates[0].wrist, poseRightWrist);
    if (Math.abs(toLeft - toRight) < AMBIGUOUS && labelled) return labelled;
    return toLeft <= toRight ? { left: 0, right: null } : { left: null, right: 0 };
  }

  const straight = distance(candidates[0].wrist, poseLeftWrist) + distance(candidates[1].wrist, poseRightWrist);
  const crossed = distance(candidates[1].wrist, poseLeftWrist) + distance(candidates[0].wrist, poseRightWrist);
  if (Math.abs(straight - crossed) < AMBIGUOUS && labelled) return labelled;
  return straight <= crossed ? { left: 0, right: 1 } : { left: 1, right: 0 };
}
