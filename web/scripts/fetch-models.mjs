// Downloads the MediaPipe landmark models from Google's model storage into public/models.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  'pose_landmarker_full.task': `${BASE}/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`,
  'hand_landmarker.task': `${BASE}/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task`,
};

const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'models');
mkdirSync(target, { recursive: true });

for (const [name, url] of Object.entries(MODELS)) {
  const path = join(target, name);
  if (existsSync(path)) {
    console.log(`${name}: already present`);
    continue;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(path, bytes);
  console.log(`${name}: ${(bytes.length / 1e6).toFixed(1)} MB`);
}
