import { FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { HandLandmarkerResult, PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import { assignHands } from './assign';
import { POSE, POSE_COUNT } from './landmarks';
import type { Frame, LandmarkSource } from './types';

export type Delegate = 'GPU' | 'CPU';

export interface CameraOptions {
  deviceId?: string;
  /** Preferred delegate. Falls back to CPU when the GPU one cannot be created. */
  delegate?: Delegate;
  /** A video file to read instead of the camera. It plays in a loop, as if it were being filmed. */
  videoUrl?: string;
}

// Next to the page, wherever it is served from: the site root or a folder of it (GitHub Pages).
const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}wasm`;
const POSE_MODEL = `${BASE}models/pose_landmarker_full.task`;
const HAND_MODEL = `${BASE}models/hand_landmarker.task`;

const round = (value: number) => Math.round(value * 1e4) / 1e4;

export function toFrame(t: number, pose: PoseLandmarkerResult, hands: HandLandmarkerResult): Frame {
  const poseImage = pose.landmarks[0] ?? null;
  const poseWorld = pose.worldLandmarks[0] ?? null;

  const labels = hands.handedness ?? hands.handednesses ?? [];
  const detected = hands.landmarks.map((landmarks, index) => ({
    wrist: { x: landmarks[0].x, y: landmarks[0].y },
    label: labels[index]?.[0]?.categoryName ?? '',
  }));
  const slots = assignHands(
    detected,
    poseImage ? poseImage[POSE.leftWrist] : null,
    poseImage ? poseImage[POSE.rightWrist] : null,
  );

  const hand = (index: number | null) =>
    index === null ? null : hands.landmarks[index].map((l) => [round(l.x), round(l.y), round(l.z)]);
  const handWorld = (index: number | null) =>
    index === null ? null : hands.worldLandmarks[index].map((l) => [round(l.x), round(l.y), round(l.z)]);

  return {
    t,
    pose: poseImage
      ? poseImage.slice(0, POSE_COUNT).map((l) => [round(l.x), round(l.y), round(l.z), round(l.visibility ?? 0)])
      : null,
    poseWorld: poseWorld ? poseWorld.slice(0, POSE_COUNT).map((l) => [round(l.x), round(l.y), round(l.z)]) : null,
    left: hand(slots.left),
    leftWorld: handWorld(slots.left),
    right: hand(slots.right),
    rightWorld: handWorld(slots.right),
  };
}

export class CameraSource implements LandmarkSource {
  readonly kind = 'camera' as const;
  readonly video: HTMLVideoElement;
  /** Delegate actually in use once started. */
  delegate: Delegate = 'GPU';

  private readonly listeners = new Set<(frame: Frame) => void>();
  private stream: MediaStream | null = null;
  private pose: PoseLandmarker | null = null;
  private hands: HandLandmarker | null = null;
  private running = false;
  private lastTimestamp = -1;

  constructor(private readonly options: CameraOptions = {}) {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
  }

  async start(): Promise<void> {
    if (this.options.videoUrl) {
      await this.loadModels();
      this.video.loop = true;
      this.video.src = this.options.videoUrl;
    } else {
      const [stream] = await Promise.all([this.openCamera(), this.loadModels()]);
      this.stream = stream;
      this.video.srcObject = stream;
    }
    await this.video.play();
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    if (this.options.videoUrl) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    }
    this.pose?.close();
    this.hands?.close();
    this.pose = null;
    this.hands = null;
  }

  onFrame(listener: (frame: Frame) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private openCamera(): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: this.options.deviceId ? { exact: this.options.deviceId } : undefined,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    });
  }

  private async loadModels(): Promise<void> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    const create = async (delegate: Delegate) => {
      const pose = await PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: POSE_MODEL, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      const hands = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: HAND_MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
      });
      return { pose, hands };
    };

    const preferred = this.options.delegate ?? 'GPU';
    try {
      ({ pose: this.pose, hands: this.hands } = await create(preferred));
      this.delegate = preferred;
    } catch (error) {
      if (preferred === 'CPU') throw error;
      ({ pose: this.pose, hands: this.hands } = await create('CPU'));
      this.delegate = 'CPU';
    }
  }

  private schedule(): void {
    if (!this.running) return;
    if ('requestVideoFrameCallback' in this.video) {
      this.video.requestVideoFrameCallback(() => this.process());
    } else {
      requestAnimationFrame(() => this.process());
    }
  }

  private process(): void {
    if (!this.running || !this.pose || !this.hands) return;
    const now = performance.now();
    if (this.video.readyState >= 2 && now > this.lastTimestamp) {
      this.lastTimestamp = now;
      const pose = this.pose.detectForVideo(this.video, now);
      const hands = this.hands.detectForVideo(this.video, now);
      const frame = toFrame(now, pose, hands);
      this.listeners.forEach((listener) => listener(frame));
    }
    this.schedule();
  }
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === 'videoinput');
}
