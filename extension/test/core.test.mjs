import assert from 'node:assert/strict';
import test from 'node:test';
import { captionDelta, createCaptionReader, preferences, rateForCue, supportedPage } from '../core.mjs';
import { encodeWav } from '../wav.mjs';

test('limits capture to the two requested HTTPS sites', () => {
  assert(supportedPage('https://www.youtube.com/watch?v=123'));
  assert(supportedPage('https://www.tiktok.com/@pont/video/123'));
  assert(!supportedPage('https://youtube.com.invalid/watch'));
  assert(!supportedPage('http://www.youtube.com/watch'));
  assert(!supportedPage('chrome://extensions'));
});

test('only translates the new part of rolling captions', () => {
  assert.equal(captionDelta('Bon dia a tothom.', 'A tothom, com esteu?'), 'com esteu?');
  assert.equal(captionDelta('Bon dia', 'Bon dia'), '');
  assert.equal(captionDelta('Bon dia', 'Avui plou.'), 'Avui plou.');
});

test('collects a complete caption before translation and clears it on a seek', () => {
  const values = [];
  let next;
  const reader = createCaptionReader((text, timestamp) => values.push([text, timestamp]), {
    setTimeout(callback) { next = callback; },
    clearTimeout() { next = undefined; },
  });
  reader.add('Bon', 100);
  reader.add('Bon dia', 200);
  next();
  reader.add('Bon dia a tothom', 300);
  next();
  reader.add('No m’has de veure');
  reader.reset();
  assert.equal(next, undefined);
  reader.add('Bon dia', 400);
  next();
  assert.deepEqual(values, [['Bon dia', 200], ['a tothom', 300], ['Bon dia', 400]]);
});

test('sends a mono PCM WAV with the rate and sample count the server expects', async () => {
  const audio = encodeWav(Float32Array.from([-2, 0, 2]), 48000);
  const bytes = Buffer.from(await audio.arrayBuffer());
  assert.equal(audio.type, 'audio/wav');
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  assert.equal(bytes.subarray(8, 12).toString(), 'WAVE');
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 48000);
  assert.equal(bytes.readUInt32LE(40), 6);
  assert.deepEqual([44, 46, 48].map(offset => bytes.readInt16LE(offset)), [-32768, 0, 32767]);
});

test('adjusts automatic signing speed and preserves an explicitly chosen speed', () => {
  assert.deepEqual(preferences(undefined), { speed: 'auto', display: '3d', source: 'auto' });
  assert.equal(rateForCue(0.7, 9, 800, 2, 4000), 0.7);
  assert.equal(rateForCue('auto', 1, 2000, 1, 0), 1);
  assert.equal(rateForCue('auto', 1, 2000, 1.5, 0), 1.5);
  assert(rateForCue('auto', 4, 2500, 1, 1300) > rateForCue('auto', 4, 2500, 1, 0));
  assert.equal(rateForCue('auto', 12, 400, 2, 5800), 2.4);
});
