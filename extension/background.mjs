import { captionGapMs, captionsWaitMs, nativeTrackWaitMs, cleanText, createCaptionReader, preferences, sentences, supportedPage, wordsOf } from './core.mjs';

const MENU_ID = 'significat-interpret';

const sessions = new Map();
let offscreenOpening;
let audioOwner;
let captureIndex = 0;

function badge(id, text) {
  chrome.action.setBadgeText({ tabId: id, text }).catch(() => {});
}

function panel(session, message) {
  if (message.kind === 'status') session.status = message;
  session.panel?.postMessage(message);
}

function status(session, text, mode = '') {
  if (session.status?.text === text && session.status.mode === mode) return;
  panel(session, { kind: 'status', text, mode });
}

function cue(session, text, source, timestamp) {
  if (sessions.get(session.id) !== session || !cleanText(text)) return;
  const elapsed = timestamp - session.lastCueAt;
  const cadence = elapsed >= 350 && elapsed < 7500 ? elapsed : session.cadence;
  session.lastCueAt = timestamp;
  session.cadence = cadence;
  const message = { kind: 'cue', text, source, timestamp, cadence, videoRate: session.rate };
  if (session.panel) panel(session, message);
  else session.pending.push(message);
}

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });
  if (contexts.length) return;
  offscreenOpening ??= chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Transcripció de l’àudio de la pestanya a signifiCAT.',
  }).finally(() => { offscreenOpening = undefined; });
  await offscreenOpening;
}

function stopAudio(session) {
  const lease = audioOwner;
  if (lease?.session !== session) return;
  audioOwner = undefined;
  chrome.runtime.sendMessage({ target: 'audio', kind: 'stop', tabId: session.id, capture: lease.id }).catch(() => {});
}

function stop(session) {
  sessions.delete(session.id);
  session.reader.reset();
  stopAudio(session);
  badge(session.id, '');
  chrome.tabs.sendMessage(session.id, { kind: 'pont-stop' }).catch(() => {});
}

async function startAudio(session) {
  if (audioOwner?.session === session) return;
  if (audioOwner) {
    status(session, 'Una altra pestanya ja envia àudio a signifiCAT.');
    return;
  }
  session.audioTried = true;
  const lease = { session, id: ++captureIndex };
  audioOwner = lease;
  status(session, 'Connectant amb l’àudio del vídeo…', 'audio');
  try {
    await ensureOffscreen();
    if (audioOwner !== lease) return;
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: session.id });
    if (audioOwner !== lease) return;
    const result = await chrome.runtime.sendMessage({
      target: 'audio', kind: 'start', tabId: session.id, capture: lease.id, streamId,
    });
    if (!result?.ok) throw new Error(result?.error ?? 'No s’ha pogut obrir l’àudio del vídeo.');
    if (audioOwner === lease) status(session, 'Escoltant l’àudio del vídeo…', 'audio');
  } catch (error) {
    if (audioOwner !== lease) return;
    stopAudio(session);
    const description = String(error?.message ?? '');
    status(session, /active|invoked|permission|grant/i.test(description)
      ? 'Chrome no ha autoritzat la captura. Obre el menú de signifiCAT i tria «Àudio del vídeo» a Font.'
      : 'No s’ha pogut obrir l’àudio. Tria «Àudio del vídeo» a Font per tornar-ho a provar.', 'audio');
  }
}

function videoUpdate(session, message) {
  if (session.source === 'text') return;
  const now = Date.now();
  if (message.reset) {
    session.reader.reset();
    session.pending = [];
    session.playingSince = 0;
    session.captionsAt = 0;
    session.lastCueAt = 0;
    session.cadence = 2300;
    session.audioTried = false;
    stopAudio(session);
    panel(session, { kind: 'reset' });
    status(session, session.source === 'audio' ? 'Esperant l’àudio del vídeo…' : 'Buscant subtítols…');
  }
  session.rate = Number.isFinite(message.rate) ? Math.min(3, Math.max(.25, message.rate)) : 1;
  if (!message.playing) {
    // A pause owned by the extension must not tear down the tab's audio capture.
    if (message.held && session.hold) return;
    const wasPlaying = session.playingSince > 0;
    session.playingSince = 0;
    if (wasPlaying) session.audioTried = false;
    if (audioOwner?.session === session) {
      stopAudio(session);
      status(session, 'Reproducció en pausa.');
    }
    return;
  }

  session.playingSince ||= now;
  const caption = session.source === 'audio' ? '' : cleanText(message.caption);
  if (caption) {
    session.captionsAt = now;
    session.audioTried = false;
    stopAudio(session);
    status(session, 'Llegint els subtítols…', 'captions');
    session.reader.add(caption, now);
    return;
  }
  if (session.source === 'captions' || session.audioTried) return;
  const grace = session.captionsAt ? captionGapMs : message.captionTrack ? nativeTrackWaitMs : captionsWaitMs;
  if (session.source === 'audio' || now - Math.max(session.playingSince, session.captionsAt) >= grace) {
    void startAudio(session);
  }
}

export async function activate(tab, input) {
  if (!tab?.id || !supportedPage(tab.url)) return false;
  const existing = sessions.get(tab.id);
  if (existing) { stop(existing); return false; }
  const session = {
    id: tab.id, source: input === 'text' ? 'text' : preferences({ source: input }).source, playingSince: 0, captionsAt: 0,
    lastCueAt: 0, cadence: 2300, rate: 1, audioTried: false, panel: null, pending: [],
    hold: false, status: { kind: 'status', text: '', mode: '' },
  };
  session.reader = createCaptionReader((text, timestamp) => cue(session, text, 'captions', timestamp));
  sessions.set(tab.id, session);
  badge(tab.id, 'LSC');
  try {
    const command = { kind: 'pont-start', source: session.source };
    try {
      await chrome.tabs.sendMessage(tab.id, command);
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      if (sessions.get(tab.id) === session) await chrome.tabs.sendMessage(tab.id, command);
    }
    return sessions.get(tab.id) === session;
  } catch {
    stop(session);
    throw new Error('No s’ha pogut obrir signifiCAT a la pestanya. Recarrega el vídeo i torna-ho a provar.');
  }
}

async function changeSource(id, input) {
  const session = sessions.get(id);
  if (!session) return;
  session.source = preferences({ source: input }).source;
  const keepCapture = session.source === 'audio' && audioOwner?.session === session;
  const state = await chrome.tabs.sendMessage(id, { kind: 'pont-source', source: session.source });
  if (state && sessions.get(id) === session) videoUpdate(session, { ...state, reset: !keepCapture });
}

function holdVideo(session, hold) {
  if (session.hold === hold) return;
  session.hold = hold;
  chrome.tabs.sendMessage(session.id, { kind: 'pont-hold', hold }).catch(() => {});
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'pont-panel' || port.sender?.url !== chrome.runtime.getURL('panel.html')) return;
  const session = sessions.get(port.sender.tab?.id);
  if (!session) { port.disconnect(); return; }
  session.panel = port;
  port.postMessage(session.status);
  for (const message of session.pending.splice(0)) port.postMessage(message);
  port.onMessage.addListener(message => {
    if (session.panel !== port) return;
    if (message?.kind === 'hold' && typeof message.hold === 'boolean') holdVideo(session, message.hold);
    // Selected text: the page marks the words of the sign the interpreter is making.
    if (message?.kind === 'sign' && session.source === 'text') {
      const words = Array.isArray(message.words) ? message.words.filter(Number.isInteger).slice(0, 8) : null;
      chrome.tabs.sendMessage(session.id, { kind: 'pont-word', id: Number(message.id) || 0, words }).catch(() => {});
    }
  });
  port.onDisconnect.addListener(() => {
    if (session.panel !== port) return;
    session.panel = null;
    holdVideo(session, false);
  });
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || typeof message !== 'object') return;
  if (sender.url === chrome.runtime.getURL('popup.html')) {
    if (message.kind === 'pont-state') respond({ active: sessions.has(message.tabId) });
    else if (message.kind === 'pont-toggle') {
      activate(message.tab, message.source).then(active => respond({ active }), error => respond({ error: error.message }));
      return true;
    } else if (message.kind === 'pont-write') {
      // Escriu amb signes: write.js remembers the focused field and opens the camera panel.
      chrome.scripting.executeScript({ target: { tabId: message.tab.id }, files: ['write.js'] })
        .then(() => respond({ ok: true }), () => respond({ error: 'Aquesta pàgina no permet escriure-hi des de l’extensió.' }));
      return true;
    } else if (message.kind === 'pont-source') {
      changeSource(message.tabId, message.source).then(() => respond({ ok: true }), () => respond({ ok: false }));
      return true;
    }
    return;
  }
  if (sender.url === chrome.runtime.getURL('offscreen.html') && message.kind === 'audio-result') {
    const lease = audioOwner;
    if (!lease || lease.id !== message.capture || lease.session.id !== message.tabId) return;
    if (message.error) {
      status(lease.session, message.error, 'audio');
      if (message.fatal) stopAudio(lease.session);
    } else {
      status(lease.session, 'Escoltant l’àudio del vídeo…', 'audio');
      cue(lease.session, message.text, 'audio', message.timestamp);
    }
    return;
  }
  if (sender.frameId !== 0 || !supportedPage(sender.url)) return;
  const session = sessions.get(sender.tab?.id);
  if (!session) return;
  if (message.kind === 'pont-close') { stop(session); return; }
  if (message.kind === 'pont-video') videoUpdate(session, message);
});

// Mode Accessibilitat Web: select any text, right-click, «Interpreta en LSC».
chrome.runtime.onInstalled?.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Interpreta en LSC', contexts: ['selection'] }, () => void chrome.runtime.lastError);
});

// The sentence being signed gets a faint tint, its current word a soft yellow: quiet, and readable on any page.
const READING_CSS = `::highlight(significat-sentence) { background-color: rgba(252, 221, 9, 0.16); }
::highlight(significat-word) { background-color: #fde468; color: #16161c; }`;

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID && tab?.id) void interpretSelection(tab, info.selectionText);
});

async function interpretSelection(tab, selectionText) {
  const parts = sentences(selectionText);
  if (!parts.length) return;
  let session = sessions.get(tab.id);
  if (session && session.source !== 'text') { stop(session); session = undefined; }
  if (!session) {
    try {
      if (!await activate(tab, 'text')) return;
    } catch {
      return;
    }
    session = sessions.get(tab.id);
  }
  if (!session) return;
  session.lastCueAt = 0;
  const now = Date.now();
  // The page finds the selected words now, while the selection is still there.
  try {
    if (!session.readingStyled) {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, css: READING_CSS });
      session.readingStyled = true;
    }
    await chrome.tabs.sendMessage(tab.id, {
      kind: 'pont-selection', sentences: parts.map((text, i) => ({ id: now + i, words: wordsOf(text) })),
    });
  } catch { /* without the marks the interpreter still signs */ }
  if (sessions.get(tab.id) !== session) return;
  parts.forEach((text, i) => cue(session, text, 'text', now + i));
}

chrome.tabs.onRemoved.addListener(id => { const session = sessions.get(id); if (session) stop(session); });
chrome.tabs.onUpdated.addListener((id, change) => {
  const session = sessions.get(id);
  if (session && change.status === 'loading') stop(session);
});
