import { describe, expect, it } from 'vitest';
import { BODY_VALUES, HAND_VALUES, type Clip } from './clips';
import { letterPart, plan, poseAt, signPart, totalMs } from './player';
import { blendPose, restPose, type Pose } from './pose';

/** A clip whose right hand sits at (x, y) pointing up, for `count` frames. */
function clipAt(x: number, y: number, count = 11, extra: Partial<Clip> = {}): Clip {
  const rest = restPose();
  const body = new Float32Array(count * BODY_VALUES);
  const right = new Float32Array(count * HAND_VALUES);
  for (let frame = 0; frame < count; frame++) {
    body.set(rest.body, frame * BODY_VALUES);
    for (let p = 0; p < 21; p++) {
      right[frame * HAND_VALUES + p * 3] = x;
      right[frame * HAND_VALUES + p * 3 + 1] = y - p * 0.02;
    }
  }
  return { ref: 't/X', label: 'X', fps: 25, count, hold: [2, count - 3], steady: [3, 6], still: true, body, right, left: null, world: null, credit: '', ...extra };
}

function fingerLength(pose: Pose): number {
  return Math.hypot(pose.right[36] - pose.right[0], pose.right[37] - pose.right[1]);
}

describe('plan', () => {
  it('chains signs without going back to rest in between', () => {
    const steps = plan(restPose(), [signPart(clipAt(-0.4, 0.2), 0), signPart(clipAt(-0.3, 0.3), 1)]);
    expect(steps.map((step) => step.kind)).toEqual(['move', 'clip', 'hold', 'move', 'clip', 'hold', 'move']);
    const between = steps[3];
    expect(between.kind === 'move' && between.ms).toBeLessThan(260);
  });

  it('starts and ends at rest and reports each gloss in turn', () => {
    const steps = plan(restPose(), [signPart(clipAt(-0.4, 0.2), 0), signPart(clipAt(-0.3, 0.3), 1)]);
    const length = totalMs(steps);
    const rest = restPose();
    expect(poseAt(steps, 0).pose.right[1]).toBeCloseTo(rest.right[1], 3);
    expect(poseAt(steps, length + 1)).toMatchObject({ token: -1, done: true });
    const seen: number[] = [];
    for (let ms = 0; ms < length; ms += 20) {
      const { token } = poseAt(steps, ms);
      if (token !== seen[seen.length - 1]) seen.push(token);
    }
    expect(seen).toEqual([0, 1, -1]);
  });

  it('gives a gloss that cannot be shown a beat of its own', () => {
    const steps = plan(restPose(), [signPart(clipAt(-0.4, 0.2), 1)], [0]);
    expect(steps[0]).toMatchObject({ kind: 'hold', token: 0 });
    expect(steps[1]).toMatchObject({ kind: 'move', token: 1 });
  });

  it('shows a static letter as one frame and a moving one as a stretch', () => {
    expect(letterPart(clipAt(0, 0), 0)).toMatchObject({ first: 5, last: 5 });
    const moving = letterPart(clipAt(0, 0, 60, { still: false, hold: [5, 55] }), 0);
    expect(moving.last - moving.first).toBe(30);
  });
});

describe('blendPose', () => {
  it('keeps the hand its size while it turns from pointing down to pointing up', () => {
    const down = restPose();
    const up = poseAt(plan(restPose(), [signPart(clipAt(-0.4, 0.2), 0)]), 100000).pose;
    const raised = blendPose(down, down, 0);
    // Flip the right hand around its wrist.
    for (let i = 0; i < HAND_VALUES; i += 3) {
      raised.right[i] = 2 * down.right[0] - down.right[i];
      raised.right[i + 1] = 2 * down.right[1] - down.right[i + 1];
    }
    const halfway = blendPose(down, raised, 0.5);
    expect(fingerLength(halfway)).toBeCloseTo(fingerLength(down), 3);
    expect(up.right[0]).toBeCloseTo(down.right[0], 3);
  });
});
