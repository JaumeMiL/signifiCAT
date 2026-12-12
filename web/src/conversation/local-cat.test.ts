import { describe, expect, it } from 'vitest';
import { glossesToCatalanLocal as cat } from './local-cat';

describe('glossesToCatalanLocal (signifi.cat, no ALIA)', () => {
  it.each([
    [['GOS', 'BUSCAR', 'GRANOTA'], 'El gos busca la granota.'],
    [['GOS', 'GRANOTA', 'BUSCAR'], 'El gos busca la granota.'],
    [['GAT', 'SEURE', 'FINESTRA'], 'El gat seu a la finestra.'],
    [['HOME', 'NO', 'DORMIR'], "L'home no dorm."],
    [['PASSAT', 'OCELL', 'VOLAR'], "L'ocell ha volat."],
    [['DOS', 'GOS', 'CORRER'], 'Dos gossos corren.'],
    [['GOS', 'VOLER', 'JUGAR'], 'El gos vol jugar.'],
    [['GAT', 'AGRADAR', 'DORMIR'], 'Al gat li agrada dormir.'],
    [['GRANOTA', 'ESCAPAR'], "La granota s'escapa."],
    [['PASSAT', 'GRANOTA', 'ESCAPAR'], "La granota s'ha escapat."],
    [['HOME', 'MIRAR-PRISMÀTICS', 'CÉRVOL'], "L'home mira el cérvol amb els prismàtics."],
    [['GAT', 'DINS', 'CASA', 'DORMIR'], 'El gat dorm dins de la casa.'],
    [['DONA', 'TRENCAR', 'VIDRE', 'PERQUÈ', 'PEDRA'], 'La dona trenca el vidre, perquè la pedra.'],
    [['NO', 'DORMIR', 'ESPERAR'], 'No vagis a dormir, espera.'],
    [['NIT', 'NO', 'DORMIR', 'PENSAR'], 'A la nit, no vagis a dormir, pensa.'],
    [['ESPERAR'], 'Espera.'],
    [['ESCAPAR'], 'Escapa’t.'],
    [['HOME', 'JUGAR', 'BITLLES'], "L'home juga les bitlles."],
    [['SÍ'], 'Sí.'],
    [['NO'], 'No.'],
    [['PORTA', 'BLAU'], 'La porta blava.'],
  ])('%j → %s', (glosses, expected) => {
    expect(cat(glosses)).toBe(expected);
  });
  it('keeps unknown signs as words', () => {
    expect(cat(['GOS', 'MENJAR'])).toBe('El gos menjar.');
  });
});
