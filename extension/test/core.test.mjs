import assert from 'node:assert/strict';
import test from 'node:test';
import { captionDelta, createCaptionReader, supportedPage } from '../core.mjs';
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
  const reader = createCaptionReader(text => values.push(text), {
    setTimeout(callback) { next = callback; },
    clearTimeout() { next = undefined; },
  });
  reader.add('Bon');
  reader.add('Bon dia');
  next();
  reader.add('Bon dia a tothom');
  next();
  reader.add('No m’has de veure');
  reader.reset();
  assert.equal(next, undefined);
  reader.add('Bon dia');
  next();
  assert.deepEqual(values, ['Bon dia', 'a tothom', 'Bon dia']);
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
