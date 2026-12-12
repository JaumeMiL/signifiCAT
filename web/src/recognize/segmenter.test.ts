import { describe, expect, it } from 'vitest';
import type { Frame } from '../capture/types';
import { Segmenter } from './segmenter';

const FRAME_MS = 33;
const REST_RIGHT: [number, number] = [0.36, 0.88];
const REST_LEFT: [number, number] = [0.64, 0.88];

function frame(t: number, right: [number, number], left: [number, number] = REST_LEFT): Frame {
  const pose = Array.from({ length: 25 }, () => [0.5, 0.25, 0, 0.9]);
  pose[11] = [0.62, 0.4, 0, 0.99];
  pose[12] = [0.38, 0.4, 0, 0.99];
  pose[15] = [left[0], left[1], 0, 0.99];
  pose[16] = [right[0], right[1], 0, 0.99];
  return { t, pose, poseWorld: null, left: null, leftWorld: null, right: null, rightWorld: null };
}

/** Rest for restMs, then for each sign: move up for signMs, rest for gapMs; then rest for tailMs. */
function script(restMs: number, signs: number[], gapMs: number, tailMs = 0): Frame[] {
  const frames: Frame[] = [];
  let t = 0;
  const push = (until: number, right: [number, number]) => {
    for (; t < until; t += FRAME_MS) frames.push(frame(t, right));
  };
  push(restMs, REST_RIGHT);
  for (const signMs of signs) {
    push(t + signMs, [0.45, 0.4]);
    push(t + gapMs, REST_RIGHT);
  }
  push(t + tailMs, REST_RIGHT);
  return frames;
}

function run(frames: Frame[]) {
  const segments: Frame[][] = [];
  const events: string[] = [];
  const segmenter = new Segmenter({
    onSegment: (segment) => {
      segments.push(segment);
      events.push('sign');
    },
    onUtteranceEnd: () => events.push('end'),
  });
  frames.forEach((f) => segmenter.push(f));
  return { segments, events, segmenter };
}

describe('Segmenter', () => {
  it('cuts two signs separated by a short pause and then closes the sentence', () => {
    const { segments, events } = run(script(800, [900, 700], 600, 3000));
    expect(segments).toHaveLength(2);
    expect(events).toEqual(['sign', 'sign', 'end']);
  });

  it('gives two seconds to think of the next sign before closing the sentence', () => {
    const { events } = run(script(800, [900, 700], 2000, 3000));
    expect(events).toEqual(['sign', 'sign', 'end']);
  });

  it('keeps some rest before the movement, like a recorded take', () => {
    const { segments } = run(script(800, [900], 600));
    const first = segments[0];
    expect(first[0].pose![16][1]).toBeCloseTo(REST_RIGHT[1]);
    expect(first.some((f) => f.pose![16][1] < 0.5)).toBe(true);
  });

  it('does not close the sentence between signs separated by a short pause', () => {
    const { events } = run(script(800, [900, 700], 600));
    expect(events.slice(0, 2)).toEqual(['sign', 'sign']);
  });

  it('ignores a twitch shorter than a sign', () => {
    const { segments } = run(script(800, [120], 1000));
    expect(segments).toHaveLength(0);
  });

  it('waits for the hands at rest before detecting anything', () => {
    // Starts with the hand up: calibration must not take that as rest.
    const frames = [...script(0, [600], 0), ...script(800, [900], 1000).map((f) => ({ ...f, t: f.t + 600 }))];
    const { segments } = run(frames);
    expect(segments).toHaveLength(1);
  });

  it('cuts a movement that never returns to rest', () => {
    const { segments } = run(script(800, [6000], 0));
    expect(segments).toHaveLength(1);
  });
});
