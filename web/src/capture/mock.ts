import { HAND_COUNT, POSE, POSE_COUNT } from './landmarks';
import type { Frame, LandmarkSource } from './types';

/**
 * Synthetic signer for tests and for working without a camera.
 * Stays at rest and performs a gesture, different for each gloss, every time it is cued.
 */

const FRAME_MS = 1000 / 30;
const GESTURE_MS = 1700;

interface Gesture {
  startedAt: number;
  targetRight: [number, number];
  targetLeft: [number, number] | null;
  wobble: number;
  curl: number;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

const REST_LEFT: [number, number] = [0.64, 0.88];
const REST_RIGHT: [number, number] = [0.36, 0.88];
const SHOULDER_LEFT: [number, number] = [0.62, 0.4];
const SHOULDER_RIGHT: [number, number] = [0.38, 0.4];

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => k * k * (3 - 2 * k);

function handAt(wrist: [number, number], curl: number, side: 1 | -1): number[][] {
  const points: number[][] = [[wrist[0], wrist[1], 0]];
  for (let finger = 0; finger < 5; finger++) {
    const spread = (finger - 2) * 0.012 * side;
    for (let joint = 1; joint <= 4; joint++) {
      const reach = joint * 0.018 * (1 - curl * (joint / 4) * 0.7);
      points.push([wrist[0] + spread * joint * 0.6, wrist[1] - reach, -0.01 * joint]);
    }
  }
  return points.slice(0, HAND_COUNT);
}

export class MockSource implements LandmarkSource {
  readonly kind = 'mock' as const;
  readonly video = null;

  private readonly listeners = new Set<(frame: Frame) => void>();
  private timer: number | null = null;
  private gesture: Gesture | null = null;

  async start(): Promise<void> {
    this.timer = window.setInterval(() => this.emit(), FRAME_MS);
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  onFrame(listener: (frame: Frame) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  cue(glossId: string): void {
    const seed = hash(glossId);
    const unit = (shift: number) => ((seed >>> shift) & 0xff) / 255;
    this.gesture = {
      startedAt: performance.now() + 250,
      targetRight: [mix(0.3, 0.55, unit(0)), mix(0.18, 0.7, unit(8))],
      targetLeft: seed & 1 ? [mix(0.45, 0.7, unit(16)), mix(0.18, 0.7, unit(24))] : null,
      wobble: mix(0.005, 0.04, unit(4)),
      curl: unit(12),
    };
  }

  private emit(): void {
    const now = performance.now();
    let right = REST_RIGHT;
    let left = REST_LEFT;
    let curl = 0.2;

    const gesture = this.gesture;
    if (gesture && now >= gesture.startedAt) {
      const k = (now - gesture.startedAt) / GESTURE_MS;
      if (k >= 1) {
        this.gesture = null;
      } else {
        const lift = k < 0.3 ? ease(k / 0.3) : k > 0.7 ? ease((1 - k) / 0.3) : 1;
        const wobble = Math.sin(k * Math.PI * 8) * gesture.wobble * lift;
        right = [mix(REST_RIGHT[0], gesture.targetRight[0], lift) + wobble, mix(REST_RIGHT[1], gesture.targetRight[1], lift)];
        if (gesture.targetLeft) {
          left = [mix(REST_LEFT[0], gesture.targetLeft[0], lift) - wobble, mix(REST_LEFT[1], gesture.targetLeft[1], lift)];
        }
        curl = mix(0.2, gesture.curl, lift);
      }
    }

    const jitter = () => (Math.random() - 0.5) * 0.002;
    const pose: number[][] = Array.from({ length: POSE_COUNT }, () => [0.5, 0.25, 0, 0.9]);
    const set = (index: number, point: [number, number]) => {
      pose[index] = [point[0] + jitter(), point[1] + jitter(), 0, 0.99];
    };
    set(POSE.nose, [0.5, 0.22]);
    set(POSE.leftEar, [0.55, 0.22]);
    set(POSE.rightEar, [0.45, 0.22]);
    set(POSE.leftShoulder, SHOULDER_LEFT);
    set(POSE.rightShoulder, SHOULDER_RIGHT);
    set(POSE.leftElbow, [mix(SHOULDER_LEFT[0], left[0], 0.5) + 0.04, mix(SHOULDER_LEFT[1], left[1], 0.5) + 0.06]);
    set(POSE.rightElbow, [mix(SHOULDER_RIGHT[0], right[0], 0.5) - 0.04, mix(SHOULDER_RIGHT[1], right[1], 0.5) + 0.06]);
    set(POSE.leftWrist, left);
    set(POSE.rightWrist, right);
    set(POSE.leftHip, [0.58, 0.9]);
    set(POSE.rightHip, [0.42, 0.9]);

    const world = (points: number[][]) => points.map((p) => [(p[0] - 0.5) * 1.2, (p[1] - 0.5) * 1.2, p[2]]);
    const leftHand = handAt(left, curl, 1);
    const rightHand = handAt(right, curl, -1);

    const frame: Frame = {
      t: now,
      pose,
      poseWorld: world(pose),
      left: leftHand,
      leftWorld: world(leftHand),
      right: rightHand,
      rightWorld: world(rightHand),
    };
    this.listeners.forEach((listener) => listener(frame));
  }
}
