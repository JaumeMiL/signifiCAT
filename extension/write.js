// signifiCAT · Escriu amb signes. Injected into the tab when the popup asks for it.
// Remembers the text field the cursor was in, shows a small camera panel (signs.html, an extension
// page) and writes into that field the Catalan sentences the panel sends.
(() => {
  if (window.__significatWrite) { window.__significatWrite.show(); return; }

  const origin = new URL(chrome.runtime.getURL('')).origin;
  // Google Docs and other editors type into a field inside a same-origin iframe: follow focus into it.
  function focused(doc = document) {
    let element = doc.activeElement;
    while (element && element.tagName === 'IFRAME') {
      let inner = null;
      try { inner = element.contentDocument; } catch { inner = null; }
      if (!inner || !inner.activeElement) break;
      if (inner.activeElement === inner.body && !inner.body.isContentEditable) break;
      element = inner.activeElement;
    }
    return element;
  }
  let target = editable(focused()) ? focused() : null;
  let overlay = null;
  let frame = null;

  function editable(element) {
    if (!element || (element === element.ownerDocument.body && !element.isContentEditable)) return false;
    if (element.isContentEditable) return true;
    const win = element.ownerDocument.defaultView || window;
    if (element instanceof win.HTMLTextAreaElement) return !element.readOnly && !element.disabled;
    if (element instanceof win.HTMLInputElement) {
      return !element.readOnly && !element.disabled && /^(text|search|email|url|tel|)$/i.test(element.type);
    }
    return false;
  }

  // The field the visitor last chose: clicking into the panel must not lose it.
  document.addEventListener('focusin', (event) => {
    let element = event.composedPath?.()[0] ?? event.target;
    if (element.tagName === 'IFRAME' && element !== frame) element = focused();
    if (editable(element)) { target = element; tell({ kind: 'field', ready: true }); }
  }, true);

  function tell(message) {
    frame?.contentWindow?.postMessage({ source: 'significat-page', ...message }, origin);
  }

  function write(text) {
    if (!target || !target.isConnected) { tell({ kind: 'field', ready: false }); return false; }
    target.focus();
    const spaced = text.trim();
    const win = target.ownerDocument.defaultView || window;
    if (target instanceof win.HTMLInputElement || target instanceof win.HTMLTextAreaElement) {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      const before = target.value.slice(0, start);
      const piece = (before && !/\s$/.test(before) ? ' ' : '') + spaced;
      target.setRangeText(piece, start, end, 'end');
      target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: piece }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const selection = win.getSelection();
      const before = selection?.anchorNode?.textContent?.slice(0, selection.anchorOffset) ?? '';
      target.ownerDocument.execCommand('insertText', false, (before && !/\s$/.test(before) ? ' ' : '') + spaced);
    }
    return true;
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== origin || event.source !== frame?.contentWindow) return;
    const message = event.data;
    if (message?.source !== 'significat-signs') return;
    if (message.kind === 'hello') tell({ kind: 'field', ready: Boolean(target && target.isConnected) });
    else if (message.kind === 'write' && typeof message.text === 'string') tell({ kind: 'written', ok: write(message.text) });
    else if (message.kind === 'close') hide();
  });

  function hide() {
    overlay?.remove();
    overlay = null;
    frame = null;
  }

  function show() {
    if (overlay) return;
    overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed', zIndex: '2147483647', right: '22px', bottom: '22px',
      width: 'min(340px, calc(100vw - 20px))', color: '#f7f7f2', font: '500 14px system-ui',
    });
    const shadow = overlay.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        section { background:#1d1d21; border:1px solid #38383d; border-radius:14px; overflow:hidden; box-shadow:0 12px 40px #0008; }
        header { padding:5px 8px 5px 12px; display:flex; align-items:center; justify-content:space-between;
          cursor:move; touch-action:none; user-select:none; background:#1d1d21; }
        header span { display:flex; align-items:center; gap:9px; font-weight:600; font-size:13px; }
        header img { width:20px; height:20px; border-radius:5px; }
        button { color:inherit; border:0; border-radius:6px; background:transparent; min-width:32px; min-height:32px;
          cursor:pointer; font:inherit; font-size:21px; }
        button:hover, button:focus-visible { background:#2d2d31; }
        iframe { display:block; width:100%; height:min(430px,70vh); border:0; }
      </style>
      <section>
        <header><span><img alt="">signifiCAT · Escriu amb signes</span><button aria-label="Tanca" type="button">×</button></header>
        <iframe title="Escriu amb signes: càmera" allow="camera"></iframe>
      </section>`;
    frame = shadow.querySelector('iframe');
    frame.src = chrome.runtime.getURL('signs.html');
    shadow.querySelector('img').setAttribute('src', chrome.runtime.getURL('icons/32.png'));
    shadow.querySelector('header button').addEventListener('click', hide);

    // Drag by the header, like the interpreter panel.
    const header = shadow.querySelector('header');
    header.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      const box = overlay.getBoundingClientRect();
      const dx = event.clientX - box.left;
      const dy = event.clientY - box.top;
      header.setPointerCapture(event.pointerId);
      const move = (e) => {
        overlay.style.left = `${Math.max(0, Math.min(innerWidth - box.width, e.clientX - dx))}px`;
        overlay.style.top = `${Math.max(0, Math.min(innerHeight - box.height, e.clientY - dy))}px`;
        overlay.style.right = 'auto';
        overlay.style.bottom = 'auto';
      };
      header.addEventListener('pointermove', move);
      header.addEventListener('pointerup', () => header.removeEventListener('pointermove', move), { once: true });
    });
    document.documentElement.append(overlay);
  }

  window.__significatWrite = { show };
  show();
})();
