import type { Frame } from '../capture/types';

/**
 * Cuts a live stream of frames into signs, using the pause with the hands at rest
 * between them. Mirrors the active-window rule of ml/features.py so a live segment
 * looks like a recorded take: some rest, the movement, the way back.
 *
 * Distances are in shoulder widths, from the wrists' rest position, so they do not
 * depend on how far the signer sits from the camera.
 */

export interface SegmenterOptions {
  /** A wrist this far from rest starts a sign. */
  enter: number;
  /** Both wrists closer than this count as back at rest. */
  exit: number;
  /** Rest this long closes the sign. */
  restToCloseMs: number;
  /** Rest this long after at least one sign closes the sentence. */
  restToEndUtteranceMs: number;
  /** Shorter movements are ignored (a twitch, a detector glitch). */
  minSignMs: number;
  /** Longer movements are cut here so a sign never waits forever. */
  maxSignMs: number;
  /** Rest kept before the movement, like the recording tool's preroll. */
  prerollMs: number;
  /** Rest needed at the start before anything is detected. */
  calibrateMs: number;
}

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  enter: 0.4,
  exit: 0.3,
  restToCloseMs: 350,
  // Long enough to think of the next sign: at 1500 a sentence closed between two of its signs.
  restToEndUtteranceMs: 2500,
  minSignMs: 300,
  maxSignMs: 4000,
  prerollMs: 400,
  calibrateMs: 500,
};

export type SegmenterState = 'calibrating' | 'rest' | 'signing';

export interface SegmenterEvents {
  onSegment(frames: Frame[]): void;
  onUtteranceEnd(): void;
  onState?(state: SegmenterState): void;
}

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;

type Point = [number, number];

interface BodyPoints {
  wrists: [Point | null, Point | null];
}

/** Wrists in shoulder widths from the shoulder centre, or null without a usable body. */
export function bodyPoints(frame: Frame, aspect = 1): BodyPoints | null {
  const pose = frame.pose;
  if (!pose) return null;
  const ls = pose[L_SHOULDER];
  const rs = pose[R_SHOULDER];
  if (!ls || !rs) return null;
  const cx = ((ls[0] + rs[0]) / 2) * aspect;
  const cy = (ls[1] + rs[1]) / 2;
  const width = Math.hypot((ls[0] - rs[0]) * aspect, ls[1] - rs[1]);
  if (width < 1e-3) return null;
  const wrist = (poseIndex: number, hand: number[][] | null): Point | null => {
    const p = pose[poseIndex] ?? hand?.[0];
    if (!p) return null;
    return [(p[0] * aspect - cx) / width, (p[1] - cy) / width];
  };
  return { wrists: [wrist(L_WRIST, frame.left), wrist(R_WRIST, frame.right)] };
}

const distance = (a: Point | null, b: Point | null) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0);

export class Segmenter {
  private readonly options: SegmenterOptions;
  private state: SegmenterState = 'calibrating';
  private rest: [Point | null, Point | null] = [null, null];
  private calibration: BodyPoints[] = [];
  private calibrationStart = -1;
  private history: Frame[] = [];
  private current: Frame[] = [];
  private signStart = 0;
  private restSince = -1;
  private signsInUtterance = 0;
  private utteranceRestSince = -1;

  constructor(
    private readonly events: SegmenterEvents,
    options: Partial<SegmenterOptions> = {},
    /** Video width / height: image x and y are fractions of different lengths. */
    public aspect = 1,
  ) {
    this.options = { ...DEFAULT_SEGMENTER, ...options };
  }

  get currentState(): SegmenterState {
    return this.state;
  }

  reset(): void {
    this.setState('calibrating');
    this.rest = [null, null];
    this.calibration = [];
    this.calibrationStart = -1;
    this.history = [];
    this.current = [];
    this.restSince = -1;
    this.signsInUtterance = 0;
    this.utteranceRestSince = -1;
  }

  push(frame: Frame): void {
    const points = bodyPoints(frame, this.aspect);
    if (this.state === 'calibrating') {
      this.calibrate(frame, points);
      return;
    }
    const away = points ? Math.max(distance(points.wrists[0], this.rest[0]), distance(points.wrists[1], this.rest[1])) : 0;

    if (this.state === 'rest') {
      this.keepHistory(frame);
      if (points && away > this.options.enter) {
        this.setState('signing');
        this.signStart = frame.t;
        this.restSince = -1;
        this.current = this.history.filter((f) => f.t >= frame.t - this.options.prerollMs);
        return;
      }
      if (points && away < this.options.exit) this.adaptRest(points);
      if (this.signsInUtterance > 0) {
        if (this.utteranceRestSince < 0) this.utteranceRestSince = frame.t;
        if (frame.t - this.utteranceRestSince >= this.options.restToEndUtteranceMs) {
          this.signsInUtterance = 0;
          this.utteranceRestSince = -1;
          this.events.onUtteranceEnd();
        }
      }
      return;
    }

    // signing
    this.current.push(frame);
    const atRest = points !== null && away < this.options.exit;
    if (atRest) {
      if (this.restSince < 0) this.restSince = frame.t;
    } else {
      this.restSince = -1;
    }
    const closed = atRest && frame.t - this.restSince >= this.options.restToCloseMs;
    const tooLong = frame.t - this.signStart >= this.options.maxSignMs;
    if (closed || tooLong) this.close(frame);
  }

  private close(frame: Frame): void {
    const end = this.restSince >= 0 ? this.restSince : frame.t;
    const segment = this.current;
    this.current = [];
    this.history = [frame];
    this.restSince = -1;
    this.utteranceRestSince = frame.t;
    this.setState('rest');
    if (end - this.signStart < this.options.minSignMs || segment.length < 5) return;
    this.signsInUtterance++;
    this.events.onSegment(segment);
  }

  private calibrate(frame: Frame, points: BodyPoints | null): void {
    if (!points) return;
    if (this.calibrationStart < 0) this.calibrationStart = frame.t;
    this.calibration.push(points);
    this.keepHistory(frame);
    if (frame.t - this.calibrationStart < this.options.calibrateMs) return;
    for (const side of [0, 1] as const) {
      const seen = this.calibration.map((p) => p.wrists[side]).filter((p): p is Point => p !== null);
      if (seen.length === 0) continue;
      const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
      this.rest[side] = [median(seen.map((p) => p[0])), median(seen.map((p) => p[1]))];
    }
    // A wrist moving during calibration means the signer was not at rest: start again.
    const moving = this.calibration.some((p) => Math.max(distance(p.wrists[0], this.rest[0]), distance(p.wrists[1], this.rest[1])) > this.options.exit);
    if (moving) {
      this.calibration = [];
      this.calibrationStart = -1;
      return;
    }
    this.setState('rest');
  }

  /** Follows a signer who settles into a slightly different rest position. */
  private adaptRest(points: BodyPoints): void {
    for (const side of [0, 1] as const) {
      const now = points.wrists[side];
      const rest = this.rest[side];
      if (!now) continue;
      this.rest[side] = rest ? [rest[0] * 0.98 + now[0] * 0.02, rest[1] * 0.98 + now[1] * 0.02] : now;
    }
  }

  private keepHistory(frame: Frame): void {
    this.history.push(frame);
    const since = frame.t - this.options.prerollMs - 200;
    while (this.history.length > 0 && this.history[0].t < since) this.history.shift();
  }

  private setState(state: SegmenterState): void {
    if (state === this.state) return;
    this.state = state;
    this.events.onState?.(state);
  }
}
