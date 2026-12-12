import { describe, expect, it } from 'vitest';
import { blendHand3d, handFrame, steadyHand, turnBetween } from './steady';

const VALUES = 63;

/** A flat hand from the wrist: fingers along `along`, knuckles across `across`. */
function hand(along: [number, number, number], across: [number, number, number]): Float32Array {
  const points = new Float32Array(VALUES);
  for (let finger = 0; finger < 5; finger++) {
    for (let joint = 0; joint < 4; joint++) {
      const at = (1 + finger * 4 + joint) * 3;
      const far = 0.03 + joint * 0.025;
      const side = (finger - 2) * 0.02;
      for (let c = 0; c < 3; c++) points[at + c] = along[c] * far + across[c] * side;
    }
  }
  return points;
}

function clip(frames: Float32Array[]): Float32Array {
  const track = new Float32Array(frames.length * VALUES);
  frames.forEach((frame, i) => track.set(frame, i * VALUES));
  return track;
}

const up = () => hand([0, -1, 0], [1, 0, 0]);
const down = () => hand([0, 1, 0], [-1, 0, 0]);
const length = (points: ArrayLike<number>, at = 0) =>
  Math.hypot(points[at + 27] - points[at], points[at + 28] - points[at + 1], points[at + 29] - points[at + 2]);

describe('blendHand3d', () => {
  it('turns a hand over without squeezing it', () => {
    const [a, b] = [down(), up()];
    const out = new Float32Array(VALUES);
    for (const k of [0.25, 0.5, 0.75]) {
      blendHand3d(a, b, k, out);
      expect(length(out)).toBeCloseTo(length(a), 5);
    }
  });

  it('turns at an even pace from one orientation to the other', () => {
    const [a, b] = [down(), hand([1, 0, 0], [0, 1, 0])];
    const whole = turnBetween(handFrame(a)!, handFrame(b)!);
    const out = new Float32Array(VALUES);
    blendHand3d(a, b, 0.25, out);
    expect(turnBetween(handFrame(a)!, handFrame(out)!)).toBeCloseTo(whole / 4, 4);
  });

  it('gives both ends back', () => {
    const [a, b] = [down(), up()];
    const out = new Float32Array(VALUES);
    blendHand3d(a, b, 0, out);
    for (let i = 0; i < VALUES; i++) expect(out[i]).toBeCloseTo(a[i], 6);
    blendHand3d(a, b, 1, out);
    for (let i = 0; i < VALUES; i++) expect(out[i]).toBeCloseTo(b[i], 6);
  });
});

describe('steadyHand', () => {
  it('drops a frame where the hand was read the other way round', () => {
    const frames = [up(), up(), up(), down(), up(), up(), up()];
    const track = clip(frames);
    steadyHand(track, frames.length);
    const steady = handFrame(up())!;
    for (let i = 0; i < frames.length; i++) {
      expect(turnBetween(handFrame(track, i * VALUES)!, steady)).toBeLessThan(0.01);
    }
  });

  it('keeps a turn that stays', () => {
    const frames = [up(), up(), up(), up(), down(), down(), down(), down(), down(), down(), down(), down()];
    const track = clip(frames);
    steadyHand(track, frames.length);
    expect(turnBetween(handFrame(track, 0)!, handFrame(up())!)).toBeLessThan(0.01);
    expect(turnBetween(handFrame(track, 11 * VALUES)!, handFrame(down())!)).toBeLessThan(0.05);
  });

  it('never turns faster than a wrist does', () => {
    const frames = [up(), up(), up(), up(), down(), down(), down(), down(), down(), down()];
    const track = clip(frames);
    steadyHand(track, frames.length, 25);
    for (let i = 1; i < frames.length; i++) {
      const turn = turnBetween(handFrame(track, (i - 1) * VALUES)!, handFrame(track, i * VALUES)!);
      expect(turn).toBeLessThan((900 / 25) * (Math.PI / 180) + 1e-3);
    }
  });

  it('keeps the shape of the hand', () => {
    const bent = up();
    // The index finger curls towards the palm.
    bent[8 * 3 + 2] = 0.04;
    const frames = [up(), bent, up(), up(), up()];
    const track = clip(frames);
    steadyHand(track, frames.length);
    const tip = (points: ArrayLike<number>, at: number) =>
      Math.hypot(points[at + 24] - points[at + 15], points[at + 25] - points[at + 16], points[at + 26] - points[at + 17]);
    expect(tip(track, VALUES)).toBeCloseTo(tip(bent, 0), 5);
  });

  it('leaves a clip without that hand alone', () => {
    const track = new Float32Array(3 * VALUES);
    steadyHand(track, 3);
    expect(track.every((value) => value === 0)).toBe(true);
  });
});
