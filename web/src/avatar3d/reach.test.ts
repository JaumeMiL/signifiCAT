import { describe, expect, it } from 'vitest';
import { BODY, restWorld, type PoseWorld } from '../avatar/pose';
import { FIGURE, reach } from './reach';
import { solveArm, targets } from './targets';
import { restPose } from '../avatar/pose';

function set(world: PoseWorld, index: number, value: [number, number, number]): void {
  world.body.set(value, index * 3);
}

function get(world: PoseWorld, index: number): [number, number, number] {
  return [world.body[index * 3], world.body[index * 3 + 1], world.body[index * 3 + 2]];
}

function width(world: PoseWorld): number {
  const l = get(world, BODY.leftShoulder);
  const r = get(world, BODY.rightShoulder);
  return Math.hypot(l[0] - r[0], l[1] - r[1], l[2] - r[2]);
}

describe('reach', () => {
  it('puts the wrist where the picture had it, in shoulder widths from the middle of the shoulders', () => {
    const world = restWorld();
    const w = width(world);
    // 10 cm to the signer's right of the middle, 20 cm below the shoulders, 30 cm in front.
    set(world, BODY.rightWrist, [-0.1, 0.2, -0.3]);
    const { shoulder, goal } = reach(world, 'right');
    expect(shoulder).toEqual([-0.5, 0, 0]);
    expect(goal[0]).toBeCloseTo(-0.1 / w);
    expect(goal[1]).toBeCloseTo(-0.2 / w);
    expect(goal[2]).toBeGreaterThan(0);
  });

  it('bends the arm as much as the signer did, whatever the length of the bones', () => {
    const world = restWorld();
    const w = width(world);
    const shoulder = get(world, BODY.rightShoulder);
    // A signer with long arms: 35 cm and 30 cm, the elbow straight down, the wrist forwards from it.
    set(world, BODY.rightElbow, [shoulder[0], shoulder[1] + 0.35, shoulder[2]]);
    set(world, BODY.rightWrist, [shoulder[0], shoulder[1] + 0.35, shoulder[2] - 0.3]);
    const share = Math.hypot(0.35, 0.3) / 0.65;
    const { shoulder: own, goal } = reach(world, 'right');
    const far = Math.hypot(goal[0] - own[0], goal[1] - own[1], goal[2] - own[2]);
    expect(far / (FIGURE.upper + FIGURE.fore)).toBeCloseTo(share);
    // What the viewer sees stays: straight under the shoulder, 35 cm down.
    expect(goal[0]).toBeCloseTo(own[0]);
    expect(goal[1]).toBeCloseTo(-0.35 / w);
    expect(goal[2]).toBeLessThan(0.3 / w);
  });

  it('measures from the nose when the hand is at the head, so it touches the figure\'s own face', () => {
    const world = restWorld();
    const w = width(world);
    const nose = get(world, BODY.nose);
    // The wrist 12 cm under the nose and the fingers going up to it.
    set(world, BODY.rightWrist, [nose[0], nose[1] + 0.12, nose[2]]);
    for (let i = 0; i < 21; i++) world.right.set([0, (-0.12 * i) / 20, 0], i * 3);
    const { goal } = reach(world, 'right');
    expect(goal[0]).toBeCloseTo(FIGURE.nose[0]);
    expect(goal[1]).toBeCloseTo(FIGURE.nose[1] - 0.12 / w);
    expect(goal[2]).toBeCloseTo(FIGURE.nose[2]);
  });

  it('bends the arm to the side the signer\'s elbow was', () => {
    const world = restWorld();
    const shoulder = get(world, BODY.rightShoulder);
    set(world, BODY.rightElbow, [shoulder[0] - 0.2, shoulder[1] + 0.1, shoulder[2]]);
    const { elbow } = reach(world, 'right');
    expect(elbow[0]).toBeLessThan(0);
    expect(elbow[1]).toBeLessThan(0);
  });

  it('gives an arm that ends at the goal with the figure\'s own bones', () => {
    const world = restWorld();
    set(world, BODY.rightWrist, [-0.05, 0.1, -0.25]);
    const { shoulder, goal, elbow } = reach(world, 'right');
    const arm = solveArm(shoulder, goal, elbow, false, FIGURE.upper, FIGURE.fore);
    const wrist = [0, 1, 2].map((k) => shoulder[k] + arm.upper[k] * FIGURE.upper + arm.fore[k] * FIGURE.fore);
    for (const k of [0, 1, 2]) expect(wrist[k]).toBeCloseTo(goal[k], 3);
  });
});

describe('targets with a 3D pose', () => {
  it('holds the head level for a signer at rest', () => {
    const { head } = targets(restPose());
    expect(Math.abs(head.yaw)).toBeLessThan(0.1);
    expect(Math.abs(head.roll)).toBeLessThan(0.1);
    expect(Math.abs(head.pitch)).toBeLessThan(0.15);
  });

  it('tilts the head with the signer\'s, whichever way the body was turned in the picture', () => {
    const pose = restPose();
    const world = pose.world!;
    const [x, y, z] = get(world, BODY.rightEar);
    // The right ear drops 4 cm: the head leans to the signer's right.
    set(world, BODY.rightEar, [x, y + 0.04, z]);
    // The picture pose says nothing of it (it is the rest pose still).
    expect(targets(pose).head.roll).toBeLessThan(-0.15);
  });
});
