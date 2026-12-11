import { describe, expect, it } from 'vitest';
import { mouthAt, visemes } from './mouth';

describe('mouthing', () => {
  it('turns a Catalan word into visemes, merging repeats', () => {
    expect(visemes('PANXA')).toEqual(['AA_VI_01_PP', 'AA_VI_10_aa', 'AA_VI_08_nn', 'AA_VI_06_CH', 'AA_VI_10_aa']);
    expect(visemes('AL·LÈRGIA')[0]).toBe('AA_VI_10_aa');
    expect(visemes('123')).toEqual([]);
  });
  it('closes the mouth at both ends and opens it in the middle', () => {
    const seq = visemes('MAL');
    const total = (p: number) => [...mouthAt(seq, p).values()].reduce((a, b) => a + b, 0);
    expect(total(0)).toBe(0);
    expect(total(1)).toBe(0);
    expect(total(0.5)).toBeGreaterThan(0.3);
  });
});
