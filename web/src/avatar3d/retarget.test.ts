import { describe, expect, it } from 'vitest';
import { boneTargets, palm, retargetFrame, type Quaternion, type RetargetFrame } from './retarget';

type Point = [number, number, number];
type Side = 'left' | 'right';
const straight: Point[] = [
  [0, 0.6, 0.1], [0, 0.6, 0], [0, 0.6, 0], [0, 0.5, 0], [0, 0.5, 0], [0, 0.4, 0], [0, 0.4, 0],
  [0.5, 0, 0], [-0.5, 0, 0], [1.25, 0, 0], [-1.25, 0, 0], [1.9, 0, 0], [-1.9, 0, 0],
];
const leftOut: Point = [1, 0, 0];
const rightOut: Point = [-1, 0, 0];
const down: Point = [0, -1, 0];

function pack(points: Point[], stride: 2 | 3): number[] {
  return points.flatMap(([x, y, z]) => stride === 2 ? [x, -y] : [x, -y, -z]);
}

function hand(side: Side, bends: [number, number, number] = [0, 0, 0], point = false): Point[] {
  const sign = side === 'right' ? -1 : 1;
  const points: Point[] = [[0, 0, 0]];
  for (let i = 0; i < 4; i++) points.push([sign * (0.03 + i * 0.05), 0, 0.04 + i * 0.05]);
  for (const [i, offset] of [0.05, 0, -0.035, -0.07].entries()) {
    let x = sign * 0.2;
    let y = 0;
    let angle = 0;
    points.push([x, y, offset]);
    for (const bend of point && i === 0 ? [0, 0, 0] : bends) {
      angle += bend * Math.PI / 180;
      x += sign * Math.cos(angle) * 0.08;
      y -= Math.sin(angle) * 0.08;
      points.push([x, y, offset]);
    }
  }
  return points;
}

function apply([x, y, z, w]: Quaternion, [vx, vy, vz]: Point): Point {
  return [
    (1 - 2 * (y * y + z * z)) * vx + 2 * (x * y - z * w) * vy + 2 * (x * z + y * w) * vz,
    2 * (x * y + z * w) * vx + (1 - 2 * (x * x + z * z)) * vy + 2 * (y * z - x * w) * vz,
    2 * (x * z - y * w) * vx + 2 * (y * z + x * w) * vy + (1 - 2 * (x * x + y * y)) * vz,
  ];
}

const angleOf = (q: Quaternion): number => 2 * Math.atan2(Math.hypot(q[0], q[1], q[2]), Math.abs(q[3])) * 180 / Math.PI;

function near(actual: Readonly<Point>, expected: Readonly<Point>): void {
  for (let i = 0; i < 3; i++) expect(actual[i]).toBeCloseTo(expected[i], 6);
}

function rest(q: Quaternion): void {
  expect(angleOf(q)).toBeCloseTo(0, 6);
}

describe('retargetFrame', () => {
  it('puts both arms at rest and supplies all 36 local rotations without hand tracks', () => {
    const body = straight.slice();
    body[9] = [0.5, -0.75, 0];
    body[10] = [-0.5, -0.75, 0];
    body[11] = [0.5, -1.4, 0];
    body[12] = [-0.5, -1.4, 0];
    const pose = retargetFrame({ body: Float32Array.from(pack(body, 2)), left: null, right: null });
    expect(Object.keys(pose)).toHaveLength(36);
    near(apply(pose.rightUpperArm, rightOut), down);
    near(apply(pose.leftUpperArm, leftOut), down);
    rest(pose.rightLowerArm);
    rest(pose.leftLowerArm);
    rest(pose.rightHand);
    rest(pose.leftIndexIntermediate);
  });

  it('keeps canonical open hands in the T-pose on both sides', () => {
    const pose = retargetFrame({ body: pack(straight, 2), left: pack(hand('left'), 3), right: pack(hand('right'), 3) });
    for (const q of Object.values(pose)) rest(q);
  });

  it('curls all phalanges into a fist, with unit local rotations', () => {
    const pose = retargetFrame({ body: pack(straight, 2), right: pack(hand('right', [65, 90, 60]), 3) });
    expect(angleOf(pose.rightIndexProximal)).toBeCloseTo(65, 5);
    expect(angleOf(pose.rightIndexIntermediate)).toBeCloseTo(90, 5);
    expect(angleOf(pose.rightIndexDistal)).toBeCloseTo(60, 5);
    expect(angleOf(pose.rightLittleDistal)).toBeCloseTo(60, 5);
    expect(apply(pose.rightIndexProximal, rightOut)[1]).toBeLessThan(0);
    for (const q of Object.values(pose)) expect(Math.hypot(...q)).toBeCloseTo(1, 7);
  });

  it('keeps the pointing index straight while the other fingers bend', () => {
    const pose = retargetFrame({ body: pack(straight, 2), left: pack(hand('left', [70, 90, 45], true), 3) });
    rest(pose.leftIndexProximal);
    rest(pose.leftIndexIntermediate);
    rest(pose.leftIndexDistal);
    expect(angleOf(pose.leftRingIntermediate)).toBeCloseTo(90, 5);
    expect(apply(pose.leftRingProximal, leftOut)[1]).toBeLessThan(0);
  });

  it('prevents reverse finger hinges and keeps lateral movement at the base within 20 degrees', () => {
    const extension = retargetFrame({ body: pack(straight, 2), right: pack(hand('right', [-35, -45, -40]), 3) });
    rest(extension.rightIndexProximal);
    rest(extension.rightIndexIntermediate);
    rest(extension.rightIndexDistal);

    const spread = hand('left');
    const base = spread[5];
    for (let i = 6; i <= 8; i++) {
      const along = spread[i][0] - base[0];
      spread[i] = [base[0] + along * 0.5, 0, base[2] + along * Math.sqrt(0.75)];
    }
    const abducted = retargetFrame({ body: pack(straight, 2), left: pack(spread, 3) });
    expect(angleOf(abducted.leftIndexProximal)).toBeCloseTo(20, 5);
    rest(abducted.leftIndexIntermediate);
    rest(abducted.leftIndexDistal);
  });

  it('rotates the palm plane towards the viewer without curling an open hand', () => {
    const right = hand('right').map(([x, y, z]): Point => [x, z, -y]);
    const pose = retargetFrame({ body: pack(straight, 2), right: pack(right, 3) });
    near(apply(pose.rightHand, down), [0, 0, 1]);
    rest(pose.rightIndexIntermediate);
    rest(pose.rightLittleProximal);
  });

  it('reconstructs forward depth in v2 and respects measured depth in v3', () => {
    const body = straight.slice();
    body[10] = [-0.95, 0, -0.6];
    body[12] = [-0.95, -0.65, -0.6];
    const flat = pack(body, 2);
    const v2 = retargetFrame({ body: flat });
    near(apply(v2.rightUpperArm, rightOut), [-0.6, 0, 0.8]);
    near(apply(v2.rightUpperArm, apply(v2.rightLowerArm, rightOut)), down);
    const v3 = retargetFrame({ body: flat, body3d: pack(body, 3) });
    near(apply(v3.rightUpperArm, rightOut), [-0.6, 0, -0.8]);
    near(apply(v3.rightUpperArm, apply(v3.rightLowerArm, rightOut)), down);
    expect(retargetFrame({ body: pack(body, 3) })).toEqual(v3);
  });

  it('exposes world-space targets and a palm normal for rigs with different rest axes', () => {
    const right = hand('right', [70, 90, 45], true).map(([x, y, z]): Point => [x, z, -y]);
    const frame = { body: pack(straight, 2), right: pack(right, 3) };
    const targets = boneTargets(frame);
    const orientation = palm(frame, 'right');
    near(orientation.forward, rightOut);
    near(orientation.normal, [0, 0, 1]);
    near(targets.rightIndexDistal, rightOut);
    expect(targets.rightMiddleProximal[2]).toBeGreaterThan(0.9);
    for (const dir of Object.values(targets)) expect(Math.hypot(...dir)).toBeCloseTo(1, 7);
  });

  it('uses the additive v3 body and wrist-relative hands when both formats are present', () => {
    const body = straight.slice();
    body[10] = [-0.95, 0, -0.6];
    body[12] = [-0.95, -0.65, -0.6];
    const hips: Point[] = [[0.15, -0.5, 0], [-0.15, -0.5, 0]];
    const right = hand('right').map(([x, y, z]): Point => [x, z, -y]);
    const frame = {
      body: pack(body, 2),
      right: pack(hand('right'), 3),
      world: { body: pack([...body, ...hips], 3), right: pack(right, 3), left: null },
    };
    near(boneTargets(frame).rightUpperArm, [-0.6, 0, -0.8]);
    near(palm(frame, 'right').normal, [0, 0, 1]);
    near(palm({ ...frame, world: null }, 'right').normal, down);
  });

  it('keeps rotations finite for collapsed, missing, or implausible landmarks', () => {
    const missing: RetargetFrame = { body: Array(26).fill(0), left: Array(63).fill(NaN), right: null };
    const unavailable = retargetFrame(missing);
    near(apply(unavailable.leftUpperArm, leftOut), down);
    rest(unavailable.leftHand);

    const impossible = retargetFrame({ body: pack(straight, 2), right: pack(hand('right', [85, 145, 110]), 3) });
    expect(angleOf(impossible.rightIndexIntermediate)).toBeCloseTo(110, 5);
    expect(angleOf(impossible.rightIndexDistal)).toBeCloseTo(90, 5);
    for (const q of [...Object.values(unavailable), ...Object.values(impossible)]) {
      expect(Math.hypot(...q)).toBeCloseTo(1, 7);
    }
  });
});
