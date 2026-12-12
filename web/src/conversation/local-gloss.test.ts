import { describe, expect, it } from 'vitest';
import { localGlosses } from './local-gloss';

const lookup = { HOLA: 'a', MALDECAP: 'b', CAP: 'c', HOSPITAL: 'd', ALESQUERRA: 'e', METGEMETGESSA: 'f' };

describe('localGlosses', () => {
  it('takes the longest phrase first and spells words with no sign', () => {
    const tokens = localGlosses('Hola, tinc mal de cap. On és l’hospital?', lookup);
    expect(tokens.map((t) => t.id)).toEqual(['HOLA', 'TINC', 'MALDECAP', 'ON', 'HOSPITAL']);
    expect(tokens.filter((t) => t.fingerspell).map((t) => t.label)).toEqual(['TINC', 'ON']);
  });
  it('maps spoken forms to the bundled labels', () => {
    expect(localGlosses('El metge és a l’esquerra', lookup).map((t) => t.id)).toEqual(['METGEMETGESSA', 'ALESQUERRA']);
  });
  it('spells a sentence with no known sign, keeping its accents', () => {
    expect(localGlosses('Demà plourà molt', lookup).map((t) => [t.label, t.fingerspell])).toEqual([['DEMÀ', true], ['PLOURÀ', true], ['MOLT', true]]);
  });
  it('spells even a sentence made only of words LSC leaves out', () => {
    expect(localGlosses('de la', lookup).map((t) => t.label)).toEqual(['DE', 'LA']);
  });
});
