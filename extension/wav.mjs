/** Mono signed 16-bit PCM in a RIFF/WAV container. */
export function encodeWav(samples, rate) {
  const block = new ArrayBuffer(44 + samples.length * 2);
  const bytes = new DataView(block);
  const marker = (offset, text) => {
    for (let i = 0; i < text.length; i++) bytes.setUint8(offset + i, text.charCodeAt(i));
  };
  marker(0, 'RIFF');
  bytes.setUint32(4, block.byteLength - 8, true);
  marker(8, 'WAVE');
  marker(12, 'fmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, rate, true);
  bytes.setUint32(28, rate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  marker(36, 'data');
  bytes.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => {
    const sample = Math.max(-1, Math.min(1, value));
    bytes.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  });
  return new Blob([block], { type: 'audio/wav' });
}
