import raw from '../../shared/vocab.json';

export type Purpose = 'recognition' | 'reject' | 'avatar';

export interface Gloss {
  id: string;
  label: string;
  hint?: string;
}

export interface VocabSet {
  id: string;
  label: string;
  purpose: Purpose;
  restMs: number;
  signMs: number;
  glosses: Gloss[];
}

export const vocabSets = raw.sets as VocabSet[];
export const targetRepsPerSigner: number = raw.targetRepsPerSigner;

export function findSet(id: string): VocabSet {
  return vocabSets.find((set) => set.id === id) ?? vocabSets[0];
}

/** Takes needed per signer for a set: avatar clips only need a few good ones. */
export function targetFor(set: VocabSet): number {
  return set.purpose === 'avatar' ? 3 : targetRepsPerSigner;
}
