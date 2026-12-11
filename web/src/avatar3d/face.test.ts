import { describe, expect, it } from 'vitest';
import { EXPRESSIONS, guessKind } from './face';

describe('sentence face', () => {
  it('guesses the kind of sentence from the glosses', () => {
    expect(guessKind(['TU', 'NOM', 'QUÈ'])).toBe('wh');
    expect(guessKind(['TU', 'AL·LÈRGIA', 'TENIR?'])).toBe('yesno');
    expect(guessKind(['JO', 'MENJAR', 'NO'])).toBe('negation');
    expect(guessKind(['AVUI', 'PLOURE'])).toBe('statement');
  });
  it('raises the brows on yes/no questions and lowers them on wh- questions', () => {
    expect(EXPRESSIONS.yesno.shapes.AK_03_BrowInnerUp).toBeGreaterThan(0.5);
    expect(EXPRESSIONS.wh.shapes.AK_01_BrowDownLeft).toBeGreaterThan(0.5);
  });
});
