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

/** The words of a text, the same way the page's own text is cut (extension/content.js). */
export const WORD = /[\p{L}\p{N}]+(?:['’·-][\p{L}\p{N}]+)*/gu;

export function wordsOf(text) {
  return typeof text === 'string' ? text.match(WORD) ?? [] : [];
}

function plain(text) {
  return String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Verb forms that share nothing with the sign's name, and the words that stand for a person.
const FORMS = {
  anar: 'vaig vas va anem aneu van vagi vagis vagin anire aniras anira anava anaven ves',
  ser: 'soc ets es som sou son era eren sigui siguis',
  estar: 'estic estas esta estem esteu estan',
  tenir: 'tinc tens te tenim teniu tenen tingui tinguis',
  fer: 'faig fas fa fem feu fan faci facis',
  voler: 'vull vols vol volem voleu volen vulgui vulguis',
  poder: 'puc pots pot podem podeu poden pugui puguis',
  dir: 'dic dius diu diem dieu diuen digui diguis',
  venir: 'vinc vens ve venim veniu venen vingui vinguis vine',
  saber: 'se saps sap sabem sabeu saben',
  veure: 'veig veus veu veiem veieu veuen vegi vegis',
  haver: 'he has ha hem heu han',
  jo: 'em me m mi',
  tu: 'et te t',
  ell: 'el lo li',
  ella: 'la li',
  nosaltres: 'ens nos',
  vosaltres: 'us vos',
  meu: 'meva meus meves mon ma',
  teu: 'teva teus teves ton ta',
  no: 'cap',
};
const formsOf = new Map(Object.entries(FORMS).map(([sign, forms]) => [sign, new Set(forms.split(' '))]));

/** How well a word of the sentence fits one word of a sign's name: 0 not at all, 3 the same word. */
function fit(piece, sign) {
  if (!piece || !sign) return 0;
  if (piece === sign) return 3;
  if (formsOf.get(sign)?.has(piece)) return 2;
  if (piece.length < 4 || sign.length < 4) return 0;
  let shared = 0;
  while (shared < piece.length && shared < sign.length && piece[shared] === sign[shared]) shared++;
  return shared >= Math.max(3, Math.ceil(Math.min(piece.length, sign.length) * 0.6)) ? 1 : 0;
}

/**
 * For each sign, the words of the sentence it stands for, as indexes into wordsOf(text).
 * Signed sentences reorder and drop words, so the match is by the word itself, never by position alone;
 * a sign with no word of its own in the sentence gets none, rather than a wrong one.
 */
export function wordsForSigns(text, tokens) {
  const pieces = wordsOf(text).map(word => word.split(/['’-]/u).map(plain).filter(Boolean));
  const used = new Set();
  return (Array.isArray(tokens) ? tokens : []).map((token, at) => {
    const names = wordsOf(String(token?.for ?? token?.label ?? '').replace(/\([^)]*\)/g, ' ')).map(plain).filter(Boolean);
    const expected = tokens.length > 1 ? (at / (tokens.length - 1)) * (pieces.length - 1) : 0;
    const found = [];
    for (const name of names) {
      let best = -1;
      let bestScore = 0;
      pieces.forEach((parts, index) => {
        if (found.includes(index)) return;
        const score = Math.max(0, ...parts.map(part => fit(part, name)));
        if (!score) return;
        // The same word twice in a sentence: each sign takes the one nobody took, nearest to its turn.
        const rank = score * 100 + (used.has(index) ? 0 : 50) - Math.abs(index - expected);
        if (rank > bestScore) { bestScore = rank; best = index; }
      });
      if (best >= 0) found.push(best);
    }
    found.forEach(index => used.add(index));
    return found.sort((a, b) => a - b);
  });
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
