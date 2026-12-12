(() => {
  if (globalThis.pontContentLoaded) return;
  globalThis.pontContentLoaded = true;
  let overlay;
  let interval;
  let video;
  let position = NaN;
  let locationAtStart;
  let restoreSiteCaptions;
  let heldVideo;
  let attemptedButton;
  let lastMessage;
  let lastSent = 0;
  let lastSample;

  function dock() {
    const full = document.fullscreenElement;
    const container = full && full.tagName !== 'VIDEO' ? full : document.documentElement;
    if (overlay && overlay.parentNode !== container) container?.append(overlay);
  }

  function show() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'pont-video-overlay';
    // Keep the host in the viewport even on pages that reset positioning on injected elements.
    overlay.style.setProperty('position', 'fixed', 'important');
    overlay.style.setProperty('z-index', '2147483647', 'important');
    overlay.style.setProperty('display', 'block', 'important');
    Object.assign(overlay.style, {
      right: '22px', bottom: '70px', width: 'min(340px, calc(100vw - 20px))',
      color: '#f7f7f2', font: '500 14px system-ui',
    });
    const shadow = overlay.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        section { background:#1d1d21; border:1px solid #38383d; border-radius:14px; overflow:hidden;
          box-shadow:0 12px 40px #0008; }
        header { padding:5px 8px 5px 12px; display:flex; align-items:center; justify-content:space-between;
          cursor:move; touch-action:none; user-select:none; background:#1d1d21; }
        header span { display:flex; align-items:center; gap:9px; font-weight:600; font-size:13px; }
        header img { width:20px; height:20px; border-radius:5px; }
        button { color:inherit; border:0; border-radius:6px; background:transparent; min-width:32px;
          min-height:32px; cursor:pointer; font:inherit; font-size:21px; }
        button:hover, button:focus-visible { background:#2d2d31; }
        iframe { display:block; width:100%; height:min(365px,55vh); border:0; }
        footer { display:flex; justify-content:flex-end; background:#1d1d21; }
        footer button { display:grid; place-items:center; min-height:26px; cursor:nwse-resize; touch-action:none; }
      </style>
      <section>
        <header><span><img alt="">signifiCAT · Intèrpret</span><button aria-label="Atura signifiCAT" type="button">×</button></header>
        <iframe title="Avatar de llengua de signes catalana"></iframe>
        <footer><button aria-label="Canvia la mida del panell" type="button"><svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 14 14 2m-8 12 8-8m-4 8 4-4"/></svg></button></footer>
      </section>`;
    const frame = shadow.querySelector('iframe');
    frame.src = chrome.runtime.getURL('panel.html');
    shadow.querySelector('img')?.setAttribute('src', chrome.runtime.getURL('icons/32.png'));
    shadow.querySelector('header button').addEventListener('click', () => {
      chrome.runtime.sendMessage({ kind: 'pont-close' }).catch(() => {});
      hide();
    });

    function place(left, top) {
      const { width, height } = overlay.getBoundingClientRect();
      overlay.style.left = `${Math.max(0, Math.min(innerWidth - width, left))}px`;
      overlay.style.top = `${Math.max(0, Math.min(innerHeight - height, top))}px`;
      overlay.style.right = 'auto';
      overlay.style.bottom = 'auto';
    }

    function resize(width, height) {
      const bounds = overlay.getBoundingClientRect();
      overlay.style.width = `${Math.min(innerWidth - 10, Math.max(220, width))}px`;
      frame.style.height = `${Math.min(innerHeight - 80, Math.max(145, height))}px`;
      place(bounds.left, bounds.top);
    }

    function drag(element, action, ignoreButton = false) {
      element.addEventListener('pointerdown', event => {
        if (event.button !== 0 || (ignoreButton && event.target instanceof HTMLButtonElement)) return;
        const bounds = overlay.getBoundingClientRect();
        const height = frame.clientHeight;
        element.setPointerCapture(event.pointerId);
        element.onpointermove = move => action(bounds, height, move.clientX - event.clientX, move.clientY - event.clientY);
      });
      element.onlostpointercapture = () => { element.onpointermove = null; };
    }

    drag(shadow.querySelector('header'), (bounds, _, x, y) => place(bounds.left + x, bounds.top + y), true);
    const resizeHandle = shadow.querySelector('footer button');
    drag(resizeHandle, (bounds, height, x, y) => resize(bounds.width + x, height + y));
    resizeHandle.addEventListener('keydown', event => {
      const deltas = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
      const change = deltas[event.key];
      if (!change) return;
      event.preventDefault();
      resize(overlay.getBoundingClientRect().width + change[0], frame.clientHeight + change[1]);
    });
    document.addEventListener('fullscreenchange', dock);
    dock();
  }

  // --- Selected text: mark in the page the words the interpreter is signing -----------
  // Drawn with the CSS Custom Highlight API: the page's own elements are never touched.
  const WORD = /[\p{L}\p{N}]+(?:['’·-][\p{L}\p{N}]+)*/gu;
  const SENTENCE_MARK = 'significat-sentence';
  const WORD_MARK = 'significat-word';
  const reading = new Map(); // sentence id -> one Range per word, null where the page has no such word

  const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  function wordsInPage(range) {
    const found = [];
    const top = range.commonAncestorContainer;
    const walker = document.createTreeWalker(top.nodeType === Node.TEXT_NODE ? top.parentNode : top, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node) || node.parentElement?.closest('script, style, noscript, template')) continue;
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.data.length;
      for (const match of node.data.slice(from, to).matchAll(WORD)) {
        const key = plain(match[0]);
        if (key) found.push({ node, start: from + match.index, end: from + match.index + match[0].length, key });
      }
    }
    return found;
  }

  /** Finds each word of the sentences in the selected part of the page, in order. */
  function remember(sentences) {
    const selection = getSelection();
    if (!globalThis.Highlight || !globalThis.CSS?.highlights || !selection || selection.isCollapsed) return;
    const pool = [];
    for (let i = 0; i < selection.rangeCount; i++) pool.push(...wordsInPage(selection.getRangeAt(i)));
    let at = 0;
    for (const sentence of sentences) {
      reading.set(sentence.id, sentence.words.map(word => {
        const key = plain(word);
        // A word may be split by markup (<b>al</b>gú), and the page may hold text the selection skipped.
        for (let from = at; key && from < Math.min(pool.length, at + 12); from++) {
          let joined = '';
          for (let to = from; to < Math.min(pool.length, from + 4); to++) {
            joined += pool[to].key;
            if (!key.startsWith(joined)) break;
            if (joined !== key) continue;
            const range = new Range();
            range.setStart(pool[from].node, pool[from].start);
            range.setEnd(pool[to].node, pool[to].end);
            at = to + 1;
            return range;
          }
        }
        return null;
      }));
    }
    // The marks take the place of the selection, which would otherwise be painted over them.
    if (sentences.some(sentence => reading.get(sentence.id)?.some(Boolean))) selection.removeAllRanges();
  }

  function unmark() {
    globalThis.CSS?.highlights?.delete(SENTENCE_MARK);
    globalThis.CSS?.highlights?.delete(WORD_MARK);
  }

  /** words: indexes of the sentence's words being signed; [] the sentence only; null the sentence is over. */
  function mark(id, words) {
    unmark();
    const ranges = reading.get(id);
    if (words === null) reading.delete(id);
    if (!ranges || words === null) return;
    const inPage = ranges.filter(range => range?.startContainer.isConnected && !range.collapsed);
    if (!inPage.length) return;
    const whole = new Range();
    whole.setStart(inPage[0].startContainer, inPage[0].startOffset);
    whole.setEnd(inPage.at(-1).endContainer, inPage.at(-1).endOffset);
    CSS.highlights.set(SENTENCE_MARK, new Highlight(whole));
    const current = words.map(index => ranges[index]).filter(range => inPage.includes(range));
    if (!current.length) return;
    const highlight = new Highlight(...current);
    highlight.priority = 1;
    CSS.highlights.set(WORD_MARK, highlight);
    // Long texts: keep the word in view, without moving a page that already shows it.
    const box = current[0].getBoundingClientRect();
    if (box.height && (box.top < 0 || box.bottom > innerHeight)) {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      current[0].startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    }
  }

  function restoreCaptions() {
    restoreSiteCaptions?.();
    restoreSiteCaptions = undefined;
    attemptedButton = undefined;
  }

  function forgetHold() {
    heldVideo?.removeEventListener('play', forgetHold);
    heldVideo = undefined;
  }

  function holdVideo(hold) {
    if (hold) {
      if (!heldVideo && video?.isConnected && !video.paused && !video.ended) {
        heldVideo = video;
        heldVideo.addEventListener('play', forgetHold, { once: true });
        heldVideo.pause();
      }
      return;
    }
    const owned = heldVideo;
    forgetHold();
    if (owned?.isConnected && owned.paused && !owned.ended) void owned.play().catch(() => {});
  }

  function hide() {
    clearInterval(interval);
    interval = undefined;
    restoreCaptions();
    holdVideo(false);
    overlay?.remove();
    overlay = undefined;
    document.removeEventListener('fullscreenchange', dock);
    video = undefined;
    position = NaN;
    lastMessage = undefined;
    lastSample = undefined;
    unmark();
    reading.clear();
  }

  function activeVideo() {
    let best;
    let score = 0;
    for (const candidate of document.querySelectorAll('video')) {
      const r = candidate.getBoundingClientRect();
      const width = Math.min(innerWidth, r.right) - Math.max(0, r.left);
      const height = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
      if (width <= 0 || height <= 0) continue;
      const weight = width * height * (candidate.paused ? 1 : 2);
      if (weight > score) { score = weight; best = candidate; }
    }
    return best;
  }

  function captions(player, source) {
    if (!player || source === 'audio') return { text: '', hasTrack: false };
    let hasTrack = false;
    for (const track of Array.from(player.textTracks)) {
      if (track.mode !== 'showing' || !['subtitles', 'captions'].includes(track.kind)) continue;
      hasTrack = true;
      const text = Array.from(track.activeCues ?? [], cue => cue.getCueAsHTML?.().textContent ?? cue.text).join(' ');
      if (text.trim()) return { text, hasTrack };
    }
    const youtube = /(?:^|\.)youtube\.com$/.test(location.hostname);
    if (youtube) {
      const root = player.closest('.html5-video-player') ?? document;
      const button = root.querySelector('.ytp-subtitles-button');
      if (button && attemptedButton !== button && !button.disabled && button.getAttribute('aria-pressed') === 'false') {
        attemptedButton = button;
        button.click();
        if (button.getAttribute('aria-pressed') === 'true') {
          restoreSiteCaptions = () => {
            if (button.isConnected && button.getAttribute('aria-pressed') === 'true') button.click();
          };
        }
      }
      return {
        text: Array.from(root.querySelectorAll('.ytp-caption-segment'), el => el.textContent).join(' '),
        hasTrack,
      };
    }
    const threeCat = /(?:^|\.)3cat\.cat$/.test(location.hostname);
    if (threeCat) {
      const root = player.closest('.bitmovinplayer-container');
      if (!root) return { text: '', hasTrack };
      const options = Array.from(root.querySelectorAll('button.bmpui-ui-listbox-button'));
      const label = button => (button.getAttribute('aria-label') || button.textContent).trim();
      const catalan = options.find(button => /^català(?:\s|$)/i.test(label(button)));
      const off = options.find(button => /^sense subtítols$/i.test(label(button)));
      const selected = button => button?.classList.contains('bmpui-selected');
      if (catalan && selected(off) && attemptedButton !== catalan && !catalan.disabled) {
        attemptedButton = catalan;
        catalan.click();
        restoreSiteCaptions = () => { if (off?.isConnected && selected(catalan)) off.click(); };
      }
      return {
        text: Array.from(root.querySelectorAll('.bmpui-ui-subtitle-label'), el => el.textContent).join(' '),
        hasTrack: hasTrack || options.some(button => button !== off && selected(button)),
      };
    }
    const holder = player.closest('[data-e2e="feed-video"], [data-e2e="browse-video"], [data-e2e="search-video-item"]')
      ?? player.parentElement;
    const rendered = holder?.querySelector('[data-e2e="video-captions"], [data-e2e="caption-content"]');
    return { text: rendered?.textContent ?? '', hasTrack };
  }

  function tick(source, report = true) {
    const current = activeVideo();
    const moved = location.href !== locationAtStart;
    const jump = current && Math.abs(current.currentTime - position) > 2;
    const reset = moved || current !== video || Boolean(jump);
    if (moved || current !== video) {
      restoreCaptions();
      holdVideo(false);
    }
    locationAtStart = location.href;
    video = current;
    position = current?.currentTime ?? NaN;
    const { text, hasTrack } = captions(current, source);
    const message = {
      kind: 'pont-video', playing: Boolean(current && !current.paused && !current.ended),
      caption: text.trim().slice(0, 1000), captionTrack: hasTrack, held: Boolean(current && current === heldVideo),
      reset, rate: current?.playbackRate ?? 1,
    };
    const encoded = JSON.stringify(message);
    lastSample = message;
    if (report && (encoded !== lastMessage || Date.now() - lastSent >= 500)) {
      lastMessage = encoded;
      lastSent = Date.now();
      chrome.runtime.sendMessage(message).catch(() => {});
    }
  }

  let source = 'auto';
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.kind === 'pont-stop') hide();
    if (message.kind === 'pont-hold' && interval !== undefined) holdVideo(message.hold);
    if (message.kind === 'pont-selection' && source === 'text' && overlay) remember(message.sentences);
    if (message.kind === 'pont-word' && source === 'text') mark(message.id, message.words);
    if (message.kind === 'pont-start') {
      if (interval !== undefined) hide();
      source = message.source ?? 'auto';
      show();
      if (source === 'text') { respond(undefined); return; }
      tick(source);
      interval = setInterval(() => tick(source), 120);
      respond(lastSample);
    }
    if (message.kind === 'pont-source') {
      source = message.source;
      if (source === 'audio') restoreCaptions();
      tick(source, false);
      respond(lastSample);
    }
  });
})();
