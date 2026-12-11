let context: AudioContext | null = null;

const TONES = {
  start: { frequency: 880, ms: 120 },
  end: { frequency: 520, ms: 90 },
  error: { frequency: 220, ms: 260 },
} as const;

/** Short cue so the signer does not have to keep reading the screen. */
export function beep(kind: keyof typeof TONES): void {
  try {
    context ??= new AudioContext();
    const { frequency, ms } = TONES[kind];
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.15, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + ms / 1000);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + ms / 1000);
  } catch {
    // No audio device: the visual cue is enough.
  }
}
