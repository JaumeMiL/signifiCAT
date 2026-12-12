import { describe, expect, it } from 'vitest';
import { localSentence } from './signs';

describe('localSentence (no server)', () => {
  it('joins the signs in order as one sentence', () => {
    expect(localSentence(['GOS', 'BUSCAR', 'GRANOTA'])).toBe('El gos busca la granota.');
  });
  it('turns compound glosses into words', () => {
    expect(localSentence(['MIRAR-PRISMÀTICS'])).toBe('Mira amb els prismàtics.');
  });
  it('says nothing without signs', () => {
    expect(localSentence([])).toBe('');
  });
});
