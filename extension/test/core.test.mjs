import assert from 'node:assert/strict';
import test from 'node:test';
import { captionDelta, createCaptionReader, preferences, rateForCue, sentences, supportedPage, trimLiveQueue, wordsForSigns, wordsOf } from '../core.mjs';
import { encodeWav } from '../wav.mjs';

test('allows only the three supported HTTPS sites', () => {
  assert(supportedPage('https://www.youtube.com/watch?v=123'));
  assert(supportedPage('https://www.tiktok.com/@pont/video/123'));
  assert(supportedPage('https://www.3cat.cat/3cat/t1xc1-qui-soc/video/6400206/'));
  assert(supportedPage('https://www.ccma.cat/video/123'));
  assert(supportedPage('https://web.gencat.cat/ca/tramits'));
  assert(!supportedPage('https://chromewebstore.google.com/detail/x'));
  assert(!supportedPage('file:///tmp/a.html'));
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

test('limits automatic speed, keeps the natural pace in pause mode and honors manual speed', () => {
  assert.deepEqual(preferences(undefined), { speed: 'auto', display: '3d', source: 'auto', sync: 'live' });
  assert.equal(preferences({ sync: 'pause' }).sync, 'pause');
  assert.equal(rateForCue(0.7, 9, 800, 2, 'pause'), 0.7);
  assert.equal(rateForCue('auto', 1, 2000, 1, 'live'), 1);
  assert.equal(rateForCue('auto', 1, 2000, 1.5, 'live'), 1.25);
  assert.equal(rateForCue('auto', 12, 400, 2, 'live'), 1.25);
  assert.equal(rateForCue('auto', 12, 400, 2, 'pause'), 1);
});

test('bounds live latency and discards whole waiting fragments in order', () => {
  const queue = [900, 1100, 2200, 3000, 4000, 4500].map(receivedAt => ({ receivedAt }));
  assert.equal(trimLiveQueue(queue, 5500), 2);
  assert.deepEqual(queue.map(x => x.receivedAt), [2200, 3000, 4000, 4500]);
  assert.equal(trimLiveQueue(queue, 9000), 3);
  assert.deepEqual(queue.map(x => x.receivedAt), [4500]);
});

test('selected text is cut into sentences to interpret one by one', () => {
  assert.deepEqual(sentences('Per demanar-lo, cal presentar el contracte.  I l’últim rebut!  123.'),
    ['Per demanar-lo, cal presentar el contracte.', 'I l’últim rebut!']);
  assert.deepEqual(sentences(''), []);
});

test('each sign points at its own word of the sentence, whatever the signed order', () => {
  const text = 'Demà el gos busca la granota al jardí.';
  assert.deepEqual(wordsOf(text), ['Demà', 'el', 'gos', 'busca', 'la', 'granota', 'al', 'jardí']);
  const signs = ['DEMÀ', 'JARDÍ', 'GOS', 'GRANOTA', 'BUSCAR'].map(label => ({ id: label, label }));
  assert.deepEqual(wordsForSigns(text, signs), [[0], [7], [2], [5], [3]]);
});

test('verb forms, pronouns stuck to the verb and signs of two words find their words', () => {
  assert.deepEqual(wordsForSigns('No vagis a dormir, espera’m.', [
    { id: 'NO', label: 'NO' }, { id: 'ANAR', label: 'ANAR' }, { id: 'DORMIR', label: 'DORMIR' },
    { id: 'ESPERAR', label: 'ESPERAR' }, { id: 'JO', label: 'JO' },
  ]), [[0], [1], [3], [4], [4]]);
  assert.deepEqual(wordsForSigns('Bon dia, tens al·lèrgia?', [
    { id: 'BONDIA', label: 'BON DIA' }, { id: 'TU', label: 'TU' }, { id: 'ALLERGIA', label: 'AL·LÈRGIA' },
    { id: 'TENIR', label: 'TENIR' },
  ]), [[0, 1], [], [3], [2]]);
});

test('a sign with no word of its own marks none, and a repeated word is taken once each', () => {
  assert.deepEqual(wordsForSigns('La casa és gran, la casa és vella.', [
    { id: 'CASA', label: 'CASA' }, { id: 'GRAN', label: 'GRAN' }, { id: 'PASSAT', label: 'PASSAT' },
    { id: 'CASA', label: 'CASA' }, { id: 'VELL', label: 'VELL' },
  ]), [[1], [3], [], [5], [7]]);
  // A sign chosen as a synonym still points at the word it replaces.
  assert.deepEqual(wordsForSigns('Pren un ibuprofèn.', [
    { id: 'PRENDRE', label: 'PRENDRE' }, { id: 'MEDICAMENT', label: 'MEDICAMENT', for: 'IBUPROFÈN' },
  ]), [[0], [2]]);
  assert.deepEqual(wordsForSigns('', [{ id: 'HOLA', label: 'HOLA' }]), [[]]);
});
