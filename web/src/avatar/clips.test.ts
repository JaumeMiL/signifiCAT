import { describe, expect, it } from 'vitest';
import { BODY_VALUES, HAND_VALUES, decodeClip, lettersOf, plain, resolve, straighten, type ClipIndex } from './clips';

const index: ClipIndex = {
  clips: [],
  lookup: { ALLERGIA: 'commons/AL_LERGIA', METGE: 'commons/METGE_METGESSA', MALDEPANXA: 'commons/MAL_DE_PANXA' },
  letters: { A: 'w/A', C: 'w/C', E: 'w/E', I: 'w/I', L: 'w/L', N: 'w/N', P: 'w/P', 'L·L': 'w/L_L', Ç: 'w/C__2' },
};

describe('plain', () => {
  it('drops accents, punctuation and case', () => {
    expect(plain('Al·lèrgia')).toBe('ALLERGIA');
    expect(plain('mal de panxa')).toBe('MALDEPANXA');
    expect(plain('AQUÍ')).toBe('AQUI');
  });
});

describe('resolve', () => {
  it('finds a sign by its id or by its label', () => {
    expect(resolve({ id: 'ALLERGIA', label: 'AL·LÈRGIA' }, index)).toEqual({ kind: 'sign', ref: 'commons/AL_LERGIA' });
    expect(resolve({ id: 'X1', label: 'Mal de panxa' }, index)).toEqual({ kind: 'sign', ref: 'commons/MAL_DE_PANXA' });
  });

  it('fingerspells a word without a sign', () => {
    const found = resolve({ id: 'PENICILLINA', label: 'PENICIL·LINA' }, index);
    expect(found.kind).toBe('spell');
    if (found.kind === 'spell') {
      expect(found.letters).toEqual(['P', 'E', 'N', 'I', 'C', 'I', 'L·L', 'I', 'N', 'A']);
      expect(found.refs[6]).toBe('w/L_L');
    }
  });

  it('spells digits by name and says so only when nothing can be shown', () => {
    expect(resolve({ id: '1', label: '1' }, index)).toMatchObject({ kind: 'spell', letters: ['N'] });
    expect(resolve({ id: '?!', label: '?!' }, index)).toEqual({ kind: 'none' });
  });
});

describe('lettersOf', () => {
  it('keeps letters with their own handshape and falls back to the plain letter', () => {
    expect(lettersOf('plaça', index.letters)).toEqual(['P', 'L', 'A', 'Ç', 'A']);
    expect(lettersOf('nèn', index.letters)).toEqual(['N', 'E', 'N']);
  });
});

describe('decodeClip', () => {
  const raw = {
    v: 2, label: 'X', fps: 25, count: 2, scale: 1000, hold: [0, 1] as [number, number], steady: null, still: true,
    pose: new Array(52).fill(500), right: new Array(126).fill(-250), left: null, attribution: 'Somebody', licence: 'CC BY 3.0',
  };

  it('turns integers into body units and keeps the credit', () => {
    const clip = decodeClip(raw, 'test/X');
    expect(clip.body[0]).toBeCloseTo(0.5);
    expect(clip.right[10]).toBeCloseTo(-0.25);
    expect(clip.left).toBeNull();
    expect(clip.credit).toBe('Somebody · CC BY 3.0');
  });

  it('reads the 3D block in metres and ignores one that does not fit', () => {
    const world = { v: 3, scale: 1000, pose: new Array(90).fill(180), right: new Array(126).fill(-40), left: null };
    const clip = decodeClip({ ...raw, world }, 'test/X');
    expect(clip.world?.body[0]).toBeCloseTo(0.18);
    expect(clip.world?.right[5]).toBeCloseTo(-0.04);
    expect(clip.world?.left).toBeNull();
    expect(decodeClip(raw, 'test/X').world).toBeNull();
    expect(decodeClip({ ...raw, world: { ...world, pose: [1, 2, 3] } }, 'test/X').world).toBeNull();
  });

  it('rejects tracks that do not match the frame count', () => {
    expect(() => decodeClip({ ...raw, count: 3 }, 'test/X')).toThrow();
  });
});

describe('straighten', () => {
  // One frame: nose leaning 0.2 to the left at head height, shoulders level at ±0.5.
  const frame = () => {
    const body = new Float32Array(BODY_VALUES);
    body.set([-0.2, -0.6], 0); // nose
    body.set([0.5, 0, -0.5, 0], 14); // shoulders
    body.set([-0.3, 0.9], 22); // a wrist hanging below the shoulders
    return body;
  };
  const hand = (x: number, y: number) => {
    const points = new Float32Array(HAND_VALUES);
    for (let i = 0; i < HAND_VALUES; i += 3) points.set([x + i * 0.001, y, 0], i);
    return points;
  };

  it('brings the head over the shoulders and leaves the shoulders alone', () => {
    const body = frame();
    straighten(body, [null, null], 1);
    expect(body[0]).toBeCloseTo(0);
    expect([body[14], body[16]]).toEqual([0.5, -0.5]);
    expect(body[22]).toBeCloseTo(-0.3);
  });

  it('moves a hand at the face with the face and keeps a hand on the chest', () => {
    const atFace = hand(-0.25, -0.6);
    const onChest = hand(0.1, 0.3);
    straighten(frame(), [atFace, onChest], 1);
    expect(atFace[0]).toBeCloseTo(-0.05);
    expect(atFace[3] - atFace[0]).toBeCloseTo(0.003); // the hand keeps its shape
    expect(onChest[0]).toBeCloseTo(0.1);
  });

  it('does nothing to a signer who stands straight', () => {
    const body = frame();
    body[0] = 0.02;
    straighten(body, [null, null], 1);
    expect(body[0]).toBeCloseTo(0.02);
  });
});
