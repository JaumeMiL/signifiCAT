import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Frame } from '../capture/types';
import { extract, FEATURE_SIZE, FEATURE_VERSION } from './features';
import manifest from '../../public/sign-model/model.json';
import fixture from './fixtures/takes.json';
import type { ClassifyResponse } from './index';
import { classifyLocal, parseModel, probabilities } from './local';

/** What ml/features.py and the exported model give for a few takes (ml/export_model.py --fixture). */
interface Case {
  name: string;
  video: { width: number; height: number } | null;
  frames: Frame[];
  features: number[];
  answer: ClassifyResponse;
}
const cases = (fixture as unknown as { featureVersion: number; cases: Case[] }).cases;

/** The exported model, read from where the page fetches it. */
function modelFile(): ArrayBuffer {
  const bytes = readFileSync(new URL('../../public/sign-model/model.bin', import.meta.url));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}
const bin = modelFile();
const model = parseModel(manifest as never, bin)!;

describe('features in the browser', () => {
  it('is the version the fixture and the model were made with', () => {
    expect((fixture as { featureVersion: number }).featureVersion).toBe(FEATURE_VERSION);
    expect(manifest.featureVersion).toBe(FEATURE_VERSION);
    expect(manifest.inputs).toBe(FEATURE_SIZE);
  });

  for (const sample of cases) {
    it(`gives the numbers of ml/features.py: ${sample.name}`, () => {
      const mine = extract(sample.frames, sample.video);
      expect(mine).toHaveLength(sample.features.length);
      let worst = 0;
      mine.forEach((value, i) => (worst = Math.max(worst, Math.abs(value - sample.features[i]))));
      expect(worst).toBeLessThan(2e-4);
    });
  }
});

describe('the model in the browser', () => {
  it('loads every network', () => {
    expect(model).not.toBeNull();
    expect(model.networks).toHaveLength(manifest.networks);
    expect(model.classes).toHaveLength(manifest.classes.length);
  });

  it('refuses a model made for other features or a cut download', () => {
    expect(parseModel({ ...manifest, featureVersion: FEATURE_VERSION + 1 } as never, bin)).toBeNull();
    expect(parseModel(manifest as never, bin.slice(0, bin.byteLength - 2))).toBeNull();
  });

  it('gives probabilities that add up to one', () => {
    const p = probabilities(model, extract(cases[0].frames, cases[0].video));
    expect(p.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
  });

  for (const sample of cases) {
    it(`answers like /api/classify: ${sample.name}`, () => {
      const mine = classifyLocal(model, sample.frames, sample.video);
      expect(mine.top).toBe(sample.answer.top);
      expect(mine.gloss).toBe(sample.answer.gloss);
      expect(mine.label).toBe(sample.answer.label);
      expect(mine.threshold).toBe(sample.answer.threshold);
      expect(mine.confidence).toBeCloseTo(sample.answer.confidence, 2);
      expect(mine.alternatives.map((other) => other.gloss)).toEqual(sample.answer.alternatives.map((other) => other.gloss));
    });
  }
});
