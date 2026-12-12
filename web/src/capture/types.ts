/**
 * One captured instant. Landmarks are stored raw so features can be recomputed later.
 *
 * `left` and `right` are the signer's own left and right hands.
 * Image coordinates are normalised to [0, 1] on the unmirrored camera frame.
 * World coordinates are metres: pose relative to the hip centre, hands relative to the hand centre.
 */
export interface Frame {
  /** Milliseconds on the performance.now() clock. */
  t: number;
  /** 25 upper-body landmarks: [x, y, z, visibility]. */
  pose: number[][] | null;
  poseWorld: number[][] | null;
  /** 21 hand landmarks: [x, y, z]. */
  left: number[][] | null;
  leftWorld: number[][] | null;
  right: number[][] | null;
  rightWorld: number[][] | null;
}

export type SourceKind = 'camera' | 'mock';

export interface LandmarkSource {
  readonly kind: SourceKind;
  /** Live video to show behind the landmarks, when there is one. */
  readonly video: HTMLVideoElement | null;
  /** True when the frames come from a recorded video, with nobody in front of the camera to ask. */
  readonly recorded?: boolean;
  start(): Promise<void>;
  stop(): void;
  onFrame(listener: (frame: Frame) => void): () => void;
  /** Tells the source that the signer has just been asked to sign. Real cameras ignore it. */
  cue?(glossId: string): void;
}
