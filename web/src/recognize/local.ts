import type { Frame } from '../capture/types';
import { extract, FEATURE_SIZE, FEATURE_VERSION } from './features';
import type { ClassifyResponse } from './index';

/**
 * Lane B: the sign model inside the page, for when there is no server to ask (the public site).
 *
 * ml/export_model.py writes it to public/sign-model/: model.json says what is in model.bin, which
 * holds the mean and scale of every feature as float32 and then each layer of each network as
 * float16. The answer has the same shape as POST /api/classify.
 */
export interface LocalModel {
  classes: string[];
  labels: Record<string, string>;
  threshold: number;
  mean: Float32Array;
  scale: Float32Array;
  /** One list of layers per network; the networks vote. */
  networks: { rows: number; cols: number; weights: Float32Array; bias: Float32Array }[][];
}

interface Manifest {
  featureVersion: number;
  classes: string[];
  labels?: Record<string, string>;
  threshold: number;
  inputs: number;
  networks: number;
  layers: [number, number][];
}

const REJECT = '_REBUIG';

function half(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

/** null when the file does not match this code: features of another version, or a cut download. */
export function parseModel(manifest: Manifest, buffer: ArrayBuffer): LocalModel | null {
  if (manifest.featureVersion !== FEATURE_VERSION || manifest.inputs !== FEATURE_SIZE) return null;
  const perNetwork = manifest.layers.reduce((sum, [rows, cols]) => sum + rows * cols + cols, 0);
  if (buffer.byteLength !== manifest.inputs * 8 + manifest.networks * perNetwork * 2) return null;
  const view = new DataView(buffer);
  let offset = 0;
  const floats = (count: number) => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++, offset += 4) out[i] = view.getFloat32(offset, true);
    return out;
  };
  const halves = (count: number) => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++, offset += 2) out[i] = half(view.getUint16(offset, true));
    return out;
  };
  const mean = floats(manifest.inputs);
  const scale = floats(manifest.inputs);
  const networks = Array.from({ length: manifest.networks }, () =>
    manifest.layers.map(([rows, cols]) => ({ rows, cols, weights: halves(rows * cols), bias: halves(cols) })));
  return { classes: manifest.classes, labels: manifest.labels ?? {}, threshold: manifest.threshold, mean, scale, networks };
}

/** The model that ships with the page, or null when the page was built without one. */
export async function loadLocalModel(base: string = import.meta.env.BASE_URL): Promise<LocalModel | null> {
  try {
    const [manifest, bin] = await Promise.all([fetch(`${base}sign-model/model.json`), fetch(`${base}sign-model/model.bin`)]);
    if (!manifest.ok || !bin.ok) return null;
    return parseModel((await manifest.json()) as Manifest, await bin.arrayBuffer());
  } catch {
    return null;
  }
}

/** How likely each class is: every network gives its opinion and they are averaged. */
export function probabilities(model: LocalModel, features: Float32Array): Float64Array {
  const input = new Float64Array(features.length);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.min(8, Math.max(-8, (features[i] - model.mean[i]) / model.scale[i]));
  }
  const total = new Float64Array(model.classes.length);
  for (const layers of model.networks) {
    let x = input;
    layers.forEach((layer, depth) => {
      const y = Float64Array.from(layer.bias);
      for (let i = 0; i < layer.rows; i++) {
        const value = x[i];
        if (value === 0) continue;
        const row = i * layer.cols;
        for (let j = 0; j < layer.cols; j++) y[j] += value * layer.weights[row + j];
      }
      if (depth < layers.length - 1) for (let j = 0; j < y.length; j++) y[j] = Math.max(y[j], 0);
      x = y;
    });
    const top = Math.max(...x);
    let sum = 0;
    const e = x.map((value) => Math.exp(value - top));
    for (const value of e) sum += value;
    for (let j = 0; j < total.length; j++) total[j] += e[j] / sum / model.networks.length;
  }
  return total;
}

/** The answer POST /api/classify would give, computed here. */
export function classifyLocal(model: LocalModel, frames: Frame[], video: { width: number; height: number } | null, alternatives = 3): ClassifyResponse {
  const p = probabilities(model, extract(frames, video));
  const order = Array.from(p.keys()).sort((a, b) => p[b] - p[a]);
  const best = model.classes[order[0]];
  const confidence = p[order[0]];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const label = (id: string) => model.labels[id] ?? id;
  return {
    gloss: best !== REJECT && confidence >= model.threshold ? best : null,
    label: label(best),
    confidence: round(confidence),
    top: best,
    threshold: model.threshold,
    alternatives: order.slice(1, alternatives + 1)
      .filter((i) => model.classes[i] !== REJECT)
      .map((i) => ({ gloss: model.classes[i], label: label(model.classes[i]), confidence: round(p[i]) })),
  };
}
