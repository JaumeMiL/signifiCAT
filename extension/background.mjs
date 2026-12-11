import { captionsWaitMs, cleanText, createCaptionReader, supportedPage } from './core.mjs';

const sessions = new Map();
let offscreenOpening;
let audioOwner;

function badge(id, text) {
  chrome.action.setBadgeText({ tabId: id, text }).catch(() => {});
}

function panel(session, message) {
  if (message.kind === 'status') session.status = message;
  session.panel?.postMessage(message);
}

function status(session, text, mode = '') {
  panel(session, { kind: 'status', text, mode });
}

function cue(session, text, source, timestamp = Date.now()) {
  if (!sessions.has(session.id) || !cleanText(text)) return;
  const message = { kind: 'cue', text, source, timestamp };
  if (session.panel) panel(session, message);
  else session.pending = message;
}

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')],
  });
  if (contexts.length) return;
  offscreenOpening ??= chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Transcripció de l’àudio de la pestanya a PONT.',
  }).finally(() => { offscreenOpening = undefined; });
  await offscreenOpening;
}

function stopAudio(session) {
  if (audioOwner !== session.id) return;
  audioOwner = undefined;
  chrome.runtime.sendMessage({ target: 'audio', kind: 'stop', tabId: session.id }).catch(() => {});
}

function stop(session) {
  sessions.delete(session.id);
  session.reader.reset();
  stopAudio(session);
  badge(session.id, '');
  chrome.tabs.sendMessage(session.id, { kind: 'pont-stop' }).catch(() => {});
}

async function startAudio(session) {
  session.audioTried = true;
  if (audioOwner !== undefined && audioOwner !== session.id) {
    status(session, 'Una altra pestanya ja està enviant àudio a PONT.');
    return;
  }
  audioOwner = session.id;
  status(session, 'Connectant amb l’àudio de la pestanya…', 'audio');
  try {
    await ensureOffscreen();
    if (sessions.get(session.id) !== session || audioOwner !== session.id) return;
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: session.id });
    if (sessions.get(session.id) !== session || audioOwner !== session.id) return;
    const result = await chrome.runtime.sendMessage({ target: 'audio', kind: 'start', tabId: session.id, streamId });
    if (!result?.ok) throw new Error(result?.error ?? 'No s’ha pogut obrir l’àudio de la pestanya.');
    if (audioOwner === session.id && sessions.get(session.id) === session) {
      status(session, 'Escoltant l’àudio de la pestanya…', 'audio');
    }
  } catch {
    if (audioOwner !== session.id) return;
    stopAudio(session);
    status(session, 'No s’ha pogut capturar l’àudio. Atura PONT i torna a activar-lo des de la pestanya del vídeo.');
  }
}

export async function activate(tab) {
  if (!tab?.id || !supportedPage(tab.url)) return false;
  const existing = sessions.get(tab.id);
  if (existing) { stop(existing); return false; }
  const session = {
    id: tab.id, playingSince: 0, captionsAt: 0, audioTried: false, panel: null, pending: null,
    status: { kind: 'status', text: 'Buscant el vídeo i els subtítols…', mode: '' },
  };
  session.reader = createCaptionReader(text => cue(session, text, 'captions'));
  sessions.set(tab.id, session);
  badge(tab.id, 'LSC');
  try {
    const command = { kind: 'pont-start' };
    try {
      await chrome.tabs.sendMessage(tab.id, command);
    } catch {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      if (sessions.get(tab.id) === session) await chrome.tabs.sendMessage(tab.id, command);
    }
    return sessions.get(tab.id) === session;
  } catch {
    stop(session);
    throw new Error('No s’ha pogut obrir PONT a la pestanya. Recarrega el vídeo i torna-ho a provar.');
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'pont-panel' || port.sender?.url !== chrome.runtime.getURL('panel.html')) return;
  const session = sessions.get(port.sender.tab?.id);
  if (!session) { port.disconnect(); return; }
  session.panel = port;
  port.postMessage(session.status);
  if (session.pending) {
    port.postMessage(session.pending);
    session.pending = null;
  }
  port.onDisconnect.addListener(() => { if (session.panel === port) session.panel = null; });
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || typeof message !== 'object') return;
  if (sender.url === chrome.runtime.getURL('popup.html')) {
    if (message.kind === 'pont-state') {
      respond({ active: sessions.has(message.tabId) });
    } else if (message.kind === 'pont-toggle') {
      activate(message.tab).then(active => respond({ active }), error => respond({ error: error.message }));
      return true;
    }
    return;
  }
  if (sender.url === chrome.runtime.getURL('offscreen.html') && message.kind === 'audio-result') {
    const session = sessions.get(message.tabId);
    if (!session || audioOwner !== session.id) return;
    if (message.error) {
      stopAudio(session);
      status(session, message.error, 'audio');
    } else {
      cue(session, message.text, 'audio', message.timestamp);
    }
    return;
  }
  if (sender.frameId !== 0 || !supportedPage(sender.url)) return;
  const session = sessions.get(sender.tab?.id);
  if (!session) return;
  if (message.kind === 'pont-close') { stop(session); return; }
  if (message.kind !== 'pont-video') return;
  const now = Date.now();
  if (message.reset) {
    session.reader.reset();
    session.pending = null;
    session.playingSince = 0;
    session.captionsAt = 0;
    session.audioTried = false;
    stopAudio(session);
    panel(session, { kind: 'reset' });
    status(session, 'Buscant subtítols…');
  }
  if (!message.playing) {
    session.playingSince = 0;
    if (audioOwner === session.id) {
      session.audioTried = false;
      stopAudio(session);
      status(session, 'Reproducció en pausa.');
    }
    return;
  }
  session.playingSince ||= now;
  const caption = cleanText(message.caption);
  if (caption) {
    session.captionsAt = now;
    if (audioOwner === session.id) {
      session.audioTried = false;
      stopAudio(session);
    }
    if (session.status.mode !== 'captions') status(session, 'Llegint els subtítols…', 'captions');
    session.reader.add(caption);
  } else if (!session.audioTried && !message.captionTrack
    && now - Math.max(session.playingSince, session.captionsAt) >= captionsWaitMs) {
    void startAudio(session);
  }
});

chrome.tabs.onRemoved.addListener(id => { const session = sessions.get(id); if (session) stop(session); });
chrome.tabs.onUpdated.addListener((id, change) => {
  const session = sessions.get(id);
  if (session && change.status === 'loading') stop(session);
});
