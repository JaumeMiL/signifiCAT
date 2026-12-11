import type { TakeKey, TakePayload } from '../api';
import type { Frame, LandmarkSource } from '../capture/types';
import type { Gloss, Purpose } from '../vocab';

export type Phase = 'idle' | 'intro' | 'rest' | 'sign' | 'saving' | 'paused' | 'done';

export interface RecorderConfig {
  setId: string;
  purpose: Purpose;
  signer: string;
  session: string;
  glosses: Gloss[];
  /** Takes wanted per gloss in this session. */
  reps: number;
  /** Takes this signer already has in this session, by gloss id. */
  existing: Record<string, number>;
  introMs: number;
  restMs: number;
  signMs: number;
  /** Rest captured before the cue, kept as the start of the take. */
  prerollMs: number;
  video: { width: number; height: number } | null;
}

export interface TakeResult {
  ok: boolean;
  message: string;
}

export interface RecorderState {
  phase: Phase;
  gloss: Gloss | null;
  glossIndex: number;
  rep: number;
  reps: number;
  /** 0 to 1 inside the current timed phase. */
  progress: number;
  last: TakeResult | null;
  savedTotal: number;
}

export interface RecorderDeps {
  save(take: TakePayload): Promise<TakeKey>;
  remove(key: TakeKey): Promise<void>;
  onState(state: RecorderState): void;
  signal?(kind: 'start' | 'end' | 'error'): void;
  now?(): number;
}

const MIN_FRAMES = 10;
const MIN_HAND_RATIO = 0.25;
const MIN_POSE_RATIO = 0.9;

/** Checks a finished take. Returns the reason it must be repeated, or null when it is usable. */
export function rejectReason(frames: Frame[], cueAt: number, purpose: Purpose): string | null {
  if (frames.length < MIN_FRAMES) return 'La càmera no ha donat prou fotogrames. Repeteix.';
  if (purpose === 'reject') return null;
  const signing = frames.filter((frame) => frame.t >= cueAt);
  if (signing.length === 0) return 'La càmera no ha donat prou fotogrames. Repeteix.';
  const withHands = signing.filter((frame) => frame.left || frame.right).length / signing.length;
  if (withHands < MIN_HAND_RATIO) return 'No s’han vist les mans. Repeteix.';
  if (purpose === 'avatar') {
    const withPose = signing.filter((frame) => frame.pose).length / signing.length;
    if (withPose < MIN_POSE_RATIO) return 'No s’ha vist bé el cos. Repeteix.';
  }
  return null;
}

export function buildTake(frames: Frame[], cueAt: number, config: RecorderConfig, gloss: Gloss, source: LandmarkSource): TakePayload {
  const start = frames[0].t;
  const seconds = (frames[frames.length - 1].t - start) / 1000;
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    version: 1,
    set: config.setId,
    gloss: gloss.id,
    signer: config.signer,
    session: config.session,
    source: source.kind,
    cueMs: round(Math.max(0, cueAt - start)),
    fps: seconds > 0 ? round((frames.length - 1) / seconds) : 30,
    video: config.video,
    frames: frames.map((frame) => ({ ...frame, t: round(frame.t - start) })),
  };
}

/**
 * Guides a signer through a list of signs: rest, cue, capture, save, repeat.
 * Time is driven by a clock rather than by frames, so a stalled camera cannot freeze it.
 */
export class Recorder {
  private phase: Phase = 'idle';
  private resumeTo: Phase = 'rest';
  private glossIndex = 0;
  /** Takes per gloss id in this session: earlier ones plus the ones saved now. */
  private readonly counts: Record<string, number>;
  private phaseStart = 0;
  private phaseEnd = 0;
  private ring: Frame[] = [];
  private captured: Frame[] = [];
  private cueAt = 0;
  private last: TakeResult | null = null;
  private savedTotal = 0;
  private readonly history: { key: TakeKey; glossIndex: number }[] = [];
  private unsubscribe: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Bumped whenever the user changes course, so a save that finishes late does not move the flow. */
  private generation = 0;
  private readonly now: () => number;

  constructor(
    private readonly source: LandmarkSource,
    private readonly config: RecorderConfig,
    private readonly deps: RecorderDeps,
  ) {
    this.now = deps.now ?? (() => performance.now());
    this.counts = { ...config.existing };
  }

  private get rep(): number {
    const gloss = this.config.glosses[this.glossIndex];
    return gloss ? (this.counts[gloss.id] ?? 0) : 0;
  }

  get state(): RecorderState {
    const span = this.phaseEnd - this.phaseStart;
    const timed = this.phase === 'intro' || this.phase === 'rest' || this.phase === 'sign';
    return {
      phase: this.phase,
      gloss: this.config.glosses[this.glossIndex] ?? null,
      glossIndex: this.glossIndex,
      rep: this.rep,
      reps: this.config.reps,
      progress: timed && span > 0 ? Math.min(1, Math.max(0, (this.now() - this.phaseStart) / span)) : 0,
      last: this.last,
      savedTotal: this.savedTotal,
    };
  }

  start(): void {
    if (this.phase !== 'idle') return;
    this.unsubscribe = this.source.onFrame((frame) => this.onFrame(frame));
    this.timer = setInterval(() => this.tick(), 40);
    this.glossIndex = -1;
    this.advanceGloss();
  }

  stop(): void {
    this.generation++;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.phase = 'idle';
    this.emit();
  }

  togglePause(): void {
    if (this.phase === 'paused') {
      this.enter(this.resumeTo);
    } else if (this.phase === 'intro' || this.phase === 'rest' || this.phase === 'sign') {
      this.generation++;
      this.resumeTo = this.phase === 'intro' ? 'intro' : 'rest';
      this.phase = 'paused';
      this.captured = [];
      this.emit();
    }
  }

  skip(): void {
    if (this.phase === 'idle' || this.phase === 'done' || this.phase === 'saving') return;
    this.generation++;
    this.advanceGloss();
  }

  async undo(): Promise<void> {
    if (this.phase === 'saving' || this.phase === 'idle') return;
    const entry = this.history.pop();
    if (!entry) return;
    this.generation++;
    try {
      await this.deps.remove(entry.key);
    } catch {
      this.history.push(entry);
      this.last = { ok: false, message: 'No s’ha pogut esborrar l’última presa.' };
      this.emit();
      return;
    }
    this.savedTotal--;
    this.glossIndex = entry.glossIndex;
    this.counts[entry.key.gloss] = Math.max(0, (this.counts[entry.key.gloss] ?? 0) - 1);
    this.last = { ok: true, message: 'Última presa esborrada.' };
    this.enter('rest');
  }

  private onFrame(frame: Frame): void {
    this.ring.push(frame);
    const oldest = frame.t - this.config.prerollMs;
    while (this.ring.length > 0 && this.ring[0].t < oldest) this.ring.shift();
    if (this.phase === 'sign') this.captured.push(frame);
  }

  private tick(): void {
    const timed = this.phase === 'intro' || this.phase === 'rest' || this.phase === 'sign';
    if (!timed) return;
    if (this.now() < this.phaseEnd) {
      this.emit();
      return;
    }
    if (this.phase === 'intro') this.enter('rest');
    else if (this.phase === 'rest') this.beginSign();
    else void this.finishSign();
  }

  private enter(phase: Phase): void {
    const duration = phase === 'intro' ? this.config.introMs : phase === 'rest' ? this.config.restMs : this.config.signMs;
    this.phase = phase;
    this.phaseStart = this.now();
    this.phaseEnd = this.phaseStart + duration;
    this.emit();
  }

  private beginSign(): void {
    const gloss = this.config.glosses[this.glossIndex];
    this.captured = [...this.ring];
    this.cueAt = this.now();
    this.deps.signal?.('start');
    this.source.cue?.(gloss.id);
    this.enter('sign');
  }

  private async finishSign(): Promise<void> {
    const gloss = this.config.glosses[this.glossIndex];
    const frames = this.captured;
    this.captured = [];
    this.phase = 'saving';
    this.deps.signal?.('end');
    this.emit();

    const reason = rejectReason(frames, this.cueAt, this.config.purpose);
    if (reason) {
      this.last = { ok: false, message: reason };
      this.deps.signal?.('error');
      this.enter('rest');
      return;
    }

    const generation = this.generation;
    const glossIndex = this.glossIndex;
    try {
      const key = await this.deps.save(buildTake(frames, this.cueAt, this.config, gloss, this.source));
      this.history.push({ key, glossIndex });
      this.savedTotal++;
      this.counts[gloss.id] = (this.counts[gloss.id] ?? 0) + 1;
      if (generation !== this.generation) {
        this.emit();
        return;
      }
      this.last = { ok: true, message: `Desada · ${frames.length} fotogrames` };
      if (this.rep >= this.config.reps) this.advanceGloss();
      else this.enter('rest');
    } catch (error) {
      if (generation !== this.generation) return;
      const detail = error instanceof Error ? error.message : String(error);
      this.last = { ok: false, message: `No s’ha pogut desar (${detail}). En pausa.` };
      this.deps.signal?.('error');
      this.resumeTo = 'rest';
      this.phase = 'paused';
      this.emit();
    }
  }

  /** Moves to the next gloss that still needs takes in this session. */
  private advanceGloss(): void {
    let index = this.glossIndex + 1;
    while (index < this.config.glosses.length) {
      const already = this.counts[this.config.glosses[index].id] ?? 0;
      if (already < this.config.reps) break;
      index++;
    }
    this.glossIndex = index;
    if (index >= this.config.glosses.length) {
      this.phase = 'done';
      this.emit();
      return;
    }
    this.enter('intro');
  }

  private emit(): void {
    this.deps.onState(this.state);
  }
}
