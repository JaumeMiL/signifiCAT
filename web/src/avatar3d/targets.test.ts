import { describe, expect, it } from 'vitest';
import { decodeClip } from '../avatar/clips';
import { restPose } from '../avatar/pose';
import { boneTargets, palm } from './retarget';
import { createTargetFilter, targets, type AvatarPose, type Targets, type Vec } from './targets';

const out: Vec = [1, 0, 0];

function fromDecodedClip(): AvatarPose {
  const base = restPose();
  const body3d = Array(45).fill(0);
  const point = (index: number, x: number, y: number, z: number) =>
    body3d.splice(index * 3, 3, x, y, z);
  point(7, 250, 0, 0);
  point(8, -250, 0, 0);
  point(9, 250, 360, 0);
  point(10, -475, 0, 300);
  point(11, 250, 690, 0);
  point(12, -475, 325, 300);
  const right = Array(63).fill(0);
  for (const [finger, z] of [2, 60, 35, 10, -15].entries()) {
    for (let j = 0; j < 4; j++) right.splice((1 + finger * 4 + j) * 3, 3, -75 - j * 20, 0, -z);
  }
  const toIntegers = (values: Float32Array) => Array.from(values, value => Math.round(value * 1000));
  const clip = decodeClip({
    v: 2, count: 1, fps: 25, scale: 1000, label: 'Prova', hold: [0, 0], still: true, steady: null,
    pose: toIntegers(base.body), left: null, right: toIntegers(base.right),
    world: { v: 3, scale: 1000, pose: body3d, left: null, right },
  }, 'test/example');
  return { ...base, world: clip.world };
}

function fixture(arm: Vec, finger = arm): Targets {
  return {
    upperArm: { left: arm, right: out },
    lowerArm: { left: out, right: out },
    hand: { left: { forward: out, across: [0, 0, 1], fingers: [[finger]] }, right: null },
    head: { yaw: 0, pitch: 0, roll: 0 },
  };
}

describe('targets from the clip player', () => {
  it('uses the v3 body in a decoded clip instead of inventing forward depth', () => {
    const pose = fromDecodedClip();
    const world = targets(pose);
    const flat = targets({ ...pose, world: null });
    expect(world.upperArm.right).toEqual(boneTargets(pose).rightUpperArm);
    expect(world.upperArm.right[2]).toBeCloseTo(-0.8);
    expect(flat.upperArm.right).not.toEqual(world.upperArm.right);
    expect(world.hand.left).toBeNull();
    expect(flat.hand.left).not.toBeNull();
  });

  it('supplies the Rocketbox hand target order and an orthogonal palm frame', () => {
    const pose = fromDecodedClip();
    const result = targets(pose).hand.right!;
    const expected = boneTargets(pose);
    expect(result.forward).toEqual(palm(pose, 'right').forward);
    expect(result.fingers).toHaveLength(5);
    expect(result.fingers[0][0]).toEqual(expected.rightThumbMetacarpal);
    expect(result.fingers[1][1]).toEqual(expected.rightIndexIntermediate);
    expect(result.fingers[4][2]).toEqual(expected.rightLittleDistal);
    expect(result.forward.reduce((sum, component, i) => sum + component * result.across[i], 0)).toBeCloseTo(0);
  });
});

describe('createTargetFilter', () => {
  it('reduces modest hand jitter but follows a quick change', () => {
    const filter = createTargetFilter();
    filter.update(fixture(out), 0);
    const jitter: Vec = [Math.sqrt(1 - 0.02 ** 2), 0.02, 0];
    const stable = filter.update(fixture(jitter), 16);
    const joint = stable.hand.left!.fingers[0][0];
    expect(Math.abs(joint[1])).toBeLessThan(0.01);
    expect(Math.hypot(...joint)).toBeCloseTo(1);
    const moved = filter.update(fixture([0, 1, 0]), 32).hand.left!.fingers[0][0];
    expect(moved[1]).toBeGreaterThan(0.6);
  });

  it('passes through first frames, handles duplicate timestamps and resets per avatar', () => {
    const a = createTargetFilter();
    const b = createTargetFilter();
    const original = a.update(fixture(out), 16);
    expect(a.update(fixture([0, 1, 0]), 16)).toBe(original);
    expect(b.update(fixture([0, 1, 0]), 16).upperArm.left).toEqual([0, 1, 0]);
    a.reset();
    expect(a.update(fixture([0, 0, 1]), 20).upperArm.left).toEqual([0, 0, 1]);
    expect(a.update(fixture(out), 600).upperArm.left).toEqual(out);
  });

  it('resets the hand channels across an inactive hand', () => {
    const filter = createTargetFilter();
    filter.update(fixture(out), 0);
    const inactive = fixture(out);
    inactive.hand.left = null;
    expect(filter.update(inactive, 16).hand.left).toBeNull();
    expect(filter.update(fixture(out, [0, 1, 0]), 32).hand.left!.fingers[0][0]).toEqual([0, 1, 0]);
  });
});
