import { describe, expect, it } from 'vitest';
import { assignHands } from './assign';

// Unmirrored frame: the signer's left side is on the right of the image.
const poseLeft = { x: 0.65, y: 0.7 };
const poseRight = { x: 0.35, y: 0.7 };
const hand = (x: number, y: number, label = '') => ({ wrist: { x, y }, label });

describe('assignHands', () => {
  it('returns empty slots without hands', () => {
    expect(assignHands([], poseLeft, poseRight)).toEqual({ left: null, right: null });
  });

  it('gives each hand to the nearest body wrist', () => {
    expect(assignHands([hand(0.36, 0.68), hand(0.66, 0.71)], poseLeft, poseRight)).toEqual({ left: 1, right: 0 });
  });

  it('trusts the body over a wrong label when the wrists are clearly apart', () => {
    expect(assignHands([hand(0.36, 0.68, 'Left'), hand(0.66, 0.71, 'Right')], poseLeft, poseRight)).toEqual({
      left: 1,
      right: 0,
    });
  });

  it('follows the arms when the hands cross', () => {
    const crossedLeft = { x: 0.4, y: 0.5 };
    const crossedRight = { x: 0.6, y: 0.5 };
    expect(assignHands([hand(0.41, 0.5), hand(0.59, 0.5)], crossedLeft, crossedRight)).toEqual({ left: 0, right: 1 });
  });

  it('assigns a single hand to the nearest wrist', () => {
    expect(assignHands([hand(0.34, 0.4)], { x: 0.65, y: 0.8 }, { x: 0.35, y: 0.42 })).toEqual({ left: null, right: 0 });
  });

  it('uses the labels when the body model puts both wrists in the same place', () => {
    const lost = { x: 0.52, y: 0.42 };
    const alsoLost = { x: 0.53, y: 0.41 };
    expect(assignHands([hand(0.46, 0.71, 'Left'), hand(0.49, 0.4, 'Right')], lost, alsoLost)).toEqual({
      left: 0,
      right: 1,
    });
  });

  it('uses the labels when the body is not visible', () => {
    expect(assignHands([hand(0.3, 0.5, 'Right'), hand(0.7, 0.5, 'Left')], null, null)).toEqual({ left: 1, right: 0 });
    expect(assignHands([hand(0.3, 0.5, 'Left')], null, null)).toEqual({ left: 0, right: null });
  });

  it('never puts two hands in the same slot when the labels repeat', () => {
    const slots = assignHands([hand(0.3, 0.5, 'Right'), hand(0.7, 0.5, 'Right')], null, null);
    expect(slots.left).not.toBeNull();
    expect(slots.right).not.toBeNull();
    expect(slots.left).not.toBe(slots.right);
  });
});
