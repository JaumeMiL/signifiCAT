import { preferenceKey, preferences, supportedPage } from './core.mjs';
import './popup.css';

const toggle = document.querySelector('#toggle');
const status = document.querySelector('#status');
const sync = document.querySelector('#sync');
const speed = document.querySelector('#speed');
const display = document.querySelector('#display');
const source = document.querySelector('#source');
let tab;
let active = false;
let supported = false;

function update(next) {
  active = next;
  toggle.disabled = !supported;
  toggle.textContent = active ? 'Atura signifiCAT' : 'Inicia signifiCAT';
  status.textContent = supported
    ? active ? 'signifiCAT actiu en aquesta pestanya.' : 'Preparat per interpretar en LSC.'
    : 'Obre una pàgina amb un vídeo, o selecciona un text i fes clic dret.';
}

const stored = await chrome.storage.local.get(preferenceKey);
const saved = preferences(stored[preferenceKey]);
sync.value = saved.sync;
speed.value = String(saved.speed);
display.value = saved.display;
source.value = saved.source;
for (const select of [sync, speed, display, source]) {
  select.addEventListener('change', async () => {
    const next = preferences({ speed: Number(speed.value), display: display.value, source: source.value, sync: sync.value });
    await chrome.storage.local.set({ [preferenceKey]: next });
    if (select === source && active) {
      await chrome.runtime.sendMessage({ kind: 'pont-source', tabId: tab.id, source: next.source });
    }
  });
}

[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
supported = Boolean(tab?.id && supportedPage(tab.url));
const state = supported ? await chrome.runtime.sendMessage({ kind: 'pont-state', tabId: tab.id }) : undefined;
update(state?.active === true);

// Escriu amb signes: any web page, a camera panel that writes Catalan in the field the cursor is in.
const writeButton = document.querySelector('#write');
writeButton.disabled = !/^https?:/.test(tab?.url ?? '');
writeButton.addEventListener('click', async () => {
  writeButton.disabled = true;
  const { error } = await chrome.runtime.sendMessage({ kind: 'pont-write', tab }) ?? {};
  if (error) { status.textContent = error; writeButton.disabled = false; return; }
  window.close();
});

toggle.addEventListener('click', async () => {
  toggle.disabled = true;
  try {
    const { active: next, error } = await chrome.runtime.sendMessage({ kind: 'pont-toggle', tab, source: source.value });
    if (error) throw new Error(error);
    update(next === true);
  } catch (error) {
    update(false);
    status.textContent = error.message || 'No s’ha pogut iniciar signifiCAT.';
  }
});
