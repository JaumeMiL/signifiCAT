/**
 * Lane A: the non-manual part of a sentence. In LSC the face and the head are grammar: eyebrows up on a yes/no
 * question, down and drawn together on a wh- question, a head shake on a negation. Values are blend-shape weights
 * of the Rocketbox face (ARKit-style names) and head angles in radians.
 */

export type SentenceKind = 'statement' | 'yesno' | 'wh' | 'negation' | 'exclamation';

export interface Expression {
  shapes: Record<string, number>;
  /** Head pitch (down +), applied on top of the signing. */
  nod: number;
  /** Head shake amplitude (radians) and speed (Hz); 0 = none. */
  shake: number;
  shakeHz: number;
}

const NEUTRAL: Expression = { shapes: {}, nod: 0, shake: 0, shakeHz: 0 };

export const EXPRESSIONS: Record<SentenceKind, Expression> = {
  statement: NEUTRAL,
  yesno: {
    shapes: { AK_03_BrowInnerUp: 0.75, AK_04_BrowOuterUpLeft: 0.7, AK_05_BrowOuterUpRight: 0.7, AK_21_EyeWideLeft: 0.3, AK_22_EyeWideRight: 0.3 },
    nod: 0.12,
    shake: 0,
    shakeHz: 0,
  },
  wh: {
    shapes: { AK_01_BrowDownLeft: 0.7, AK_02_BrowDownRight: 0.7, AK_19_EyeSquintLeft: 0.35, AK_20_EyeSquintRight: 0.35 },
    nod: -0.05,
    shake: 0,
    shakeHz: 0,
  },
  negation: {
    shapes: { AK_01_BrowDownLeft: 0.35, AK_02_BrowDownRight: 0.35, AK_30_MouthFrownLeft: 0.35, AK_31_MouthFrownRight: 0.35 },
    nod: 0,
    shake: 0.12,
    shakeHz: 1.6,
  },
  exclamation: {
    shapes: { AK_21_EyeWideLeft: 0.45, AK_22_EyeWideRight: 0.45, AK_03_BrowInnerUp: 0.4 },
    nod: -0.04,
    shake: 0,
    shakeHz: 0,
  },
};

/** Guess the kind of sentence from its glosses when the language lane does not say it. */
export function guessKind(labels: string[]): SentenceKind {
  const words = labels.map((l) => l.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const wh = ['QUE', 'QUI', 'ON', 'QUAN', 'COM', 'PER QUE', 'PERQUE', 'QUANT', 'QUANTS', 'QUIN', 'QUINA'];
  if (words.some((w) => wh.includes(w))) return 'wh';
  if (labels.some((l) => l.includes('?'))) return 'yesno';
  if (words.some((w) => w === 'NO' || w === 'RES' || w === 'MAI' || w === 'CAP')) return 'negation';
  return 'statement';
}
