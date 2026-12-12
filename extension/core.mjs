export const server = 'http://127.0.0.1:8000';
export const captionsWaitMs = 1300;
export const nativeTrackWaitMs = 2700;
export const captionGapMs = 4200;
export const signingSpeeds = [0.7, 1, 1.3, 1.7, 2.2];
export const preferenceKey = 'pontPreferences';

export function preferences(value) {
  return {
    speed: signingSpeeds.includes(value?.speed) ? value.speed : 'auto',
    source: ['captions', 'audio'].includes(value?.source) ? value.source : 'auto',
    sync: value?.sync === 'pause' ? 'pause' : 'live',
    display: value?.display === '2d' ? '2d' : '3d',
  };
}

export function rateForCue(speed, glosses, cadence, videoRate, sync = 'live') {
  if (speed !== 'auto') return speed;
  if (sync === 'pause') return 1;
  const planned = 280 + glosses * 850;
  return Math.max(1, Math.min(1.25, Math.max(videoRate, planned / Math.max(850, cadence))));
}

/** Keep the live queue short by dropping whole waiting phrases, never a phrase already signing. */
export function trimLiveQueue(queue, now = Date.now()) {
  let skipped = 0;
  while (queue.length > 1 && (queue.length > 4 || now - queue[0].receivedAt > 4000)) {
    queue.shift();
    skipped++;
  }
  return skipped;
}

/** Any ordinary web page: the extension works on every site with a video, and on any text you select. */
export function supportedPage(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return ['https:', 'http:'].includes(protocol) && Boolean(hostname) && hostname !== 'chrome.google.com'
      && hostname !== 'chromewebstore.google.com';
  } catch {
    return false;
  }
}

/** Selected text, cut into sentences the interpreter can sign one after another. */
export function sentences(value) {
  const text = typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, 4000) : '';
  return (text.match(/[^.!?;:]+[.!?;:]*/gu) ?? []).map(part => part.trim()).filter(part => /\p{L}/u.test(part));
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
    add(text, timestamp = Date.now()) {
      const current = cleanText(text);
      if (!current || current === pending) return;
      pending = current;
      timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        const delta = captionDelta(previous, pending);
        previous = pending;
        if (delta) emit(delta, timestamp);
      }, 160);
    },
    reset() {
      timers.clearTimeout(timer);
      previous = '';
      pending = '';
    },
  };
}

export async function serverRequest(path, options = {}) {
  const timeout = AbortSignal.timeout(path === '/api/stt' ? 10000 : 6000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let response;
  try {
    response = await fetch(server + path, { ...options, signal });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (error.name === 'TimeoutError') throw new Error('El servidor signifiCAT triga massa a respondre.');
    throw new Error('No es pot connectar al servidor signifiCAT (127.0.0.1:8000).');
  }
  if (!response.ok) {
    if (path === '/api/stt' && response.status === 503) {
      const error = new Error('signifiCAT rep l’àudio, però AINA Kit no està configurat al servidor. Activa AINA Kit al servidor de signifiCAT.');
      error.code = 'aina-unavailable';
      throw error;
    }
    throw new Error(`El servidor signifiCAT ha retornat un error (${response.status}).`);
  }
  return response.json();
}
