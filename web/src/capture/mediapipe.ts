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
  /** A video file to read instead of the camera, in a loop. It is read frame by frame: see readFile(). */
  videoUrl?: string;
}

// Next to the page, wherever it is served from: the site root or a folder of it (GitHub Pages).
const BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${BASE}wasm`;
const POSE_MODEL = `${BASE}models/pose_landmarker_full.task`;
const HAND_MODEL = `${BASE}models/hand_landmarker.task`;

const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** A video file is read at this rate, whatever its own: the rate the signs were learned at. */
const FILE_FPS = 25;

/** Shows the frame at `time` and resolves once the video element really holds it. */
function showFrame(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const off = () => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
    };
    const done = () => { off(); resolve(); };
    const failed = () => { off(); reject(new Error('video')); };
    video.addEventListener('seeked', done);
    video.addEventListener('error', failed);
    video.currentTime = time;
  });
}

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
  readonly recorded: boolean;
  /** Delegate actually in use once started. */
  delegate: Delegate = 'GPU';

  private readonly listeners = new Set<(frame: Frame) => void>();
  private stream: MediaStream | null = null;
  private pose: PoseLandmarker | null = null;
  private hands: HandLandmarker | null = null;
  private running = false;
  private lastTimestamp = -1;
  private fileUrl: string | null = null;

  constructor(private readonly options: CameraOptions = {}) {
    this.video = document.createElement('video');
    this.recorded = Boolean(options.videoUrl);
    this.video.playsInline = true;
    this.video.muted = true;
  }

  async start(): Promise<void> {
    if (this.options.videoUrl) {
      await Promise.all([this.openFile(this.options.videoUrl), this.loadModels()]);
      this.running = true;
      void this.readFile();
      return;
    }
    const [stream] = await Promise.all([this.openCamera(), this.loadModels()]);
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    this.running = true;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    if (this.fileUrl) {
      this.video.removeAttribute('src');
      this.video.load();
      URL.revokeObjectURL(this.fileUrl);
      this.fileUrl = null;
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

  /** The whole file goes into memory first: any frame can then be shown, even from a host without byte ranges. */
  private async openFile(url: string): Promise<void> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`video ${url}: ${response.status}`);
    this.fileUrl = URL.createObjectURL(await response.blob());
    const video = this.video;
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error(`video ${url}`)), { once: true });
      video.preload = 'auto';
      video.src = this.fileUrl!;
    });
  }

  /**
   * Reads a video file frame by frame instead of playing it: each frame is shown, MediaPipe sees it,
   * and only then comes the next. The clock is the film's own (40 ms a frame), so a slow computer
   * or a tab in the background reads exactly the same frames as a fast one, only later. Nothing here
   * waits on animation frames or timers when the tab is hidden, where the browser holds them back.
   */
  private async readFile(): Promise<void> {
    const video = this.video;
    const frames = Math.max(1, Math.floor(video.duration * FILE_FPS));
    const started = performance.now();
    for (let index = 0; this.running; index++) {
      try {
        // The middle of the frame, so that rounding never lands on its neighbour.
        await showFrame(video, ((index % frames) + 0.5) / FILE_FPS);
      } catch {
        return;
      }
      if (!this.running || !this.pose || !this.hands) return;
      const t = (index * 1000) / FILE_FPS;
      const pose = this.pose.detectForVideo(video, t);
      const hands = this.hands.detectForVideo(video, t);
      const frame = toFrame(t, pose, hands);
      this.listeners.forEach((listener) => listener(frame));
      // Never faster than the film itself.
      const early = t + 1000 / FILE_FPS - (performance.now() - started);
      if (early > 2 && document.visibilityState === 'visible') await new Promise((next) => setTimeout(next, early));
    }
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
