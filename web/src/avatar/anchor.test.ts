import { describe, expect, it } from 'vitest';
import { handAnchor, headTurn } from './anchor';
import { BODY, restWorld, type PoseWorld } from './pose';

function set(world: PoseWorld, index: number, value: [number, number, number]): void {
  world.body.set(value, index * 3);
}

function get(world: PoseWorld, index: number): [number, number, number] {
  return [world.body[index * 3], world.body[index * 3 + 1], world.body[index * 3 + 2]];
}

describe('handAnchor', () => {
  it('says a resting hand is not at the head', () => {
    expect(handAnchor(restWorld(), 'right').head).toBe(0);
    expect(handAnchor(restWorld(), 'left').head).toBe(0);
  });

  it('says a hand on the face is at the head, and where the wrist is from the nose', () => {
    const world = restWorld();
    const nose = get(world, BODY.nose);
    const width = Math.hypot(
      world.body[BODY.leftShoulder * 3] - world.body[BODY.rightShoulder * 3],
      world.body[BODY.leftShoulder * 3 + 1] - world.body[BODY.rightShoulder * 3 + 1],
      world.body[BODY.leftShoulder * 3 + 2] - world.body[BODY.rightShoulder * 3 + 2],
    );
    // Wrist a hand's length below the nose, fingers pointing up to it.
    set(world, BODY.rightWrist, [nose[0], nose[1] + 0.15, nose[2]]);
    for (let i = 0; i < 21; i++) world.right.set([0, (-0.15 * i) / 20, 0], i * 3);
    const anchor = handAnchor(world, 'right');
    expect(anchor.head).toBe(1);
    expect(anchor.offset[0]).toBeCloseTo(0);
    expect(anchor.offset[1]).toBeCloseTo(0.15 / width);
    expect(anchor.offset[2]).toBeCloseTo(0);
    expect(handAnchor(world, 'left').head).toBe(0);
  });

  it('fades as the hand leaves the head', () => {
    const world = restWorld();
    const nose = get(world, BODY.nose);
    for (let i = 0; i < 21; i++) world.right.set([0, 0, 0], i * 3);
    const at = (ahead: number) => {
      set(world, BODY.rightWrist, [nose[0], nose[1], nose[2] - ahead]);
      return handAnchor(world, 'right').head;
    };
    expect(at(0.01)).toBe(1);
    expect(at(0.15)).toBeGreaterThan(0);
    expect(at(0.15)).toBeLessThan(1);
    expect(at(0.4)).toBe(0);
  });
});

describe('headTurn', () => {
  it('reads a head that faces the viewer as not turned', () => {
    const turn = headTurn(restWorld());
    expect(turn.yaw).toBeCloseTo(0, 1);
    expect(turn.roll).toBeCloseTo(0, 1);
  });

  it('gives each turn its sign', () => {
    const world = restWorld();
    const [lx, ly, lz] = get(world, BODY.leftEar);
    const [nx, ny, nz] = get(world, BODY.nose);
    // The left ear drops: the head tilts towards the signer's left shoulder.
    set(world, BODY.leftEar, [lx, ly + 0.04, lz]);
    expect(headTurn(world).roll).toBeGreaterThan(0.1);
    set(world, BODY.leftEar, [lx, ly, lz]);
    // The nose moves to the picture's right: the face turns to the signer's left.
    set(world, BODY.nose, [nx + 0.05, ny, nz]);
    expect(headTurn(world).yaw).toBeGreaterThan(0.1);
    // The nose drops: the face looks down.
    set(world, BODY.nose, [nx, ny + 0.05, nz]);
    expect(headTurn(world).pitch).toBeGreaterThan(headTurn(restWorld()).pitch + 0.1);
  });
});
