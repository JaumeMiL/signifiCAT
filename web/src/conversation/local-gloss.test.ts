import { describe, expect, it } from 'vitest';
import { localGlosses } from './local-gloss';

const lookup = { HOLA: 'a', MALDECAP: 'b', CAP: 'c', HOSPITAL: 'd', ALESQUERRA: 'e', METGEMETGESSA: 'f' };

describe('localGlosses', () => {
  it('takes the longest phrase first and skips words with no sign', () => {
    expect(localGlosses('Hola, tinc mal de cap. On és l’hospital?', lookup).map((t) => t.id))
      .toEqual(['HOLA', 'MALDECAP', 'HOSPITAL']);
  });
  it('maps spoken forms to the bundled labels', () => {
    expect(localGlosses('El metge és a l’esquerra', lookup).map((t) => t.id)).toEqual(['METGEMETGESSA', 'ALESQUERRA']);
  });
  it('gives nothing for a sentence with no known sign', () => {
    expect(localGlosses('Demà plourà molt', lookup)).toEqual([]);
  });
});
