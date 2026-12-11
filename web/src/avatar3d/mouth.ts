/**
 * Lane A: mouthing. Signers of LSC often mouth the Catalan word while they sign it; the avatar does the same
 * with the model's viseme blend shapes (Rocketbox AA_VI_*), one viseme per sound, spread over the sign.
 */

const VISEME: Record<string, string> = {
  a: 'AA_VI_10_aa', à: 'AA_VI_10_aa',
  e: 'AA_VI_11_E', è: 'AA_VI_11_E', é: 'AA_VI_11_E',
  i: 'AA_VI_12_I', í: 'AA_VI_12_I', ï: 'AA_VI_12_I', y: 'AA_VI_12_I',
  o: 'AA_VI_13_O', ò: 'AA_VI_13_O', ó: 'AA_VI_13_O',
  u: 'AA_VI_14_U', ú: 'AA_VI_14_U', ü: 'AA_VI_14_U',
  p: 'AA_VI_01_PP', b: 'AA_VI_01_PP', m: 'AA_VI_01_PP',
  f: 'AA_VI_02_FF', v: 'AA_VI_02_FF',
  t: 'AA_VI_04_DD', d: 'AA_VI_04_DD',
  k: 'AA_VI_05_KK', g: 'AA_VI_05_KK', c: 'AA_VI_05_KK', q: 'AA_VI_05_KK',
  x: 'AA_VI_06_CH', j: 'AA_VI_06_CH', ç: 'AA_VI_07_SS',
  s: 'AA_VI_07_SS', z: 'AA_VI_07_SS',
  n: 'AA_VI_08_nn', l: 'AA_VI_08_nn', ñ: 'AA_VI_08_nn',
  r: 'AA_VI_09_RR',
};

/** The visemes of a word, in order, with repeated ones merged ("PANXA" -> PP aa nn CH aa). */
export function visemes(word: string): string[] {
  const out: string[] = [];
  for (const ch of word.toLowerCase().replace(/l·l/g, 'l')) {
    const v = VISEME[ch];
    if (v && out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

/** Weight of each viseme at `progress` (0..1) through the word: smooth crossfades between sounds. */
export function mouthAt(seq: string[], progress: number, strength = 0.55): Map<string, number> {
  const weights = new Map<string, number>();
  if (seq.length === 0 || progress < 0 || progress > 1) return weights;
  const pos = progress * seq.length - 0.5;
  for (let i = 0; i < seq.length; i++) {
    const w = Math.max(0, 1 - Math.abs(pos - i)) * strength;
    if (w > 0) weights.set(seq[i], Math.max(weights.get(seq[i]) ?? 0, w));
  }
  // Open and close softly at the ends of the word.
  const edge = Math.min(1, progress * 6, (1 - progress) * 6);
  for (const [k, w] of weights) weights.set(k, w * edge);
  return weights;
}
