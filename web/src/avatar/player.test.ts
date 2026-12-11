import { describe, expect, it } from 'vitest';
import { BODY_VALUES, HAND_VALUES, WORLD_BODY_VALUES, type Clip } from './clips';
import { letterPart, plan, poseAt, signPart, totalMs } from './player';
import { BODY, blendPose, restPose, sampleClip, type Pose } from './pose';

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

describe('3D pose', () => {
  /** A clip whose right wrist is 0.3 m in front of the chest and whose middle fingertip points up by `finger` metres. */
  function worldClip(finger: number): Clip {
    const base = clipAt(-0.4, -0.2, 8);
    const rest = restPose().world!;
    const body = new Float32Array(8 * WORLD_BODY_VALUES);
    const right = new Float32Array(8 * HAND_VALUES);
    for (let frame = 0; frame < 8; frame++) {
      body.set(rest.body, frame * WORLD_BODY_VALUES);
      body.set([-0.15, 0.1, -0.3], frame * WORLD_BODY_VALUES + BODY.rightWrist * 3);
      right.set([0, -finger, 0], frame * HAND_VALUES + 12 * 3);
    }
    return { ...base, world: { body, right, left: null } };
  }

  it('rest has both arms hanging at the sides, slightly forwards', () => {
    const world = restPose().world!;
    expect(world.body[BODY.leftWrist * 3]).toBeGreaterThan(0.15);
    expect(world.body[BODY.rightWrist * 3]).toBeLessThan(-0.15);
    expect(world.body[BODY.rightWrist * 3 + 1]).toBeCloseTo(0.5);
    expect(world.right[12 * 3 + 1]).toBeGreaterThan(0.1); // fingers point down
  });

  it('is sampled from the clip, with the unused arm at rest', () => {
    const world = sampleClip(worldClip(0.09), 3.5).world!;
    expect(world.body[BODY.rightWrist * 3 + 2]).toBeCloseTo(-0.3);
    expect(world.right[12 * 3 + 1]).toBeCloseTo(-0.09);
    expect(world.body[BODY.leftWrist * 3 + 1]).toBeCloseTo(0.5);
  });

  it('follows the whole sentence, transitions included', () => {
    const steps = plan(restPose(), [signPart(worldClip(0.09), 0)]);
    const halfway = poseAt(steps, steps[0].ms / 2).pose.world!;
    expect(halfway.body[BODY.rightWrist * 3 + 2]).toBeLessThan(-0.06);
    expect(halfway.body[BODY.rightWrist * 3 + 2]).toBeGreaterThan(-0.3);
    expect(poseAt(steps, steps[0].ms + 50).pose.world!.body[BODY.rightWrist * 3 + 2]).toBeCloseTo(-0.3);
    expect(poseAt(steps, totalMs(steps) + 10).pose.world).toBeDefined();
  });

  it('swings the hand forwards on a long transition, not through the body', () => {
    const from = restPose();
    const to = sampleClip(worldClip(0.09), 0);
    const z = (pose: Pose) => pose.world!.body[BODY.rightWrist * 3 + 2];
    const straight = (z(from) + z(to)) / 2;
    expect(z(blendPose(from, to, 0.5))).toBeLessThan(straight - 0.05);
    expect(z(blendPose(from, to, 0))).toBeCloseTo(z(from));
    expect(z(blendPose(from, to, 1))).toBeCloseTo(z(to));
    // A hand that barely moves keeps its line.
    expect(z(blendPose(to, to, 0.5))).toBeCloseTo(z(to));
  });

  it('is left out when a clip has no 3D tracks', () => {
    const steps = plan(restPose(), [signPart(clipAt(-0.4, -0.2, 8), 0)]);
    expect(poseAt(steps, steps[0].ms + 50).pose.world).toBeUndefined();
    expect(poseAt(steps, steps[0].ms / 2).pose.world).toBeUndefined();
  });
});
