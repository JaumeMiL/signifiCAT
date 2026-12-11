export const server = 'http://127.0.0.1:8000';
export const captionsWaitMs = 1800;
export const signingSpeeds = [0.7, 1, 1.3];
export const preferenceKey = 'pontPreferences';

export function preferences(value) {
  return {
    speed: signingSpeeds.includes(value?.speed) ? value.speed : 1,
    display: value?.display === '2d' ? '2d' : '3d',
  };
}

export function supportedPage(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && ['youtube.com', 'tiktok.com'].some(domain =>
      hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, 600) : '';
}

/** Sliding captions repeat the end of one cue at the start of the next. */
export function captionDelta(previous, current) {
  const prior = cleanText(previous).split(' ').filter(Boolean);
  const next = cleanText(current).split(' ').filter(Boolean);
  const key = value => value.toLocaleLowerCase('ca').replace(/[^\p{L}\p{N}]+/gu, '');
  for (let count = Math.min(prior.length, next.length); count > 0; count--) {
    if (prior.slice(-count).every((word, i) => key(word) === key(next[i]))) {
      return next.slice(count).join(' ');
    }
  }
  return next.join(' ');
}

/** Each subtitle cue waits briefly for the player to finish updating the current line. */
export function createCaptionReader(emit, timers = globalThis) {
  let previous = '';
  let pending = '';
  let timer;
  return {
    add(text) {
      const current = cleanText(text);
      if (!current || current === pending) return;
      pending = current;
      timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        const delta = captionDelta(previous, pending);
        previous = pending;
        if (delta) emit(delta);
      }, 240);
    },
    reset() {
      timers.clearTimeout(timer);
      previous = '';
      pending = '';
    },
  };
}

export async function serverRequest(path, options = {}) {
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
  let response;
  try {
    response = await fetch(server + path, { ...options, signal });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error.name === 'TimeoutError') throw new Error('El servidor PONT triga massa a respondre.');
    throw new Error('No es pot connectar al servidor PONT (127.0.0.1:8000).');
  }
  if (!response.ok) {
    if (path === '/api/stt' && response.status === 503) {
      throw new Error('La transcripció no està disponible al servidor PONT.');
    }
    throw new Error(`El servidor PONT ha retornat un error (${response.status}).`);
  }
  return response.json();
}
