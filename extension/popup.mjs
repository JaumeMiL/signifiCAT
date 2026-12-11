import { preferenceKey, preferences, supportedPage } from './core.mjs';
import './popup.css';

const toggle = document.querySelector('#toggle');
const status = document.querySelector('#status');
const speed = document.querySelector('#speed');
const display = document.querySelector('#display');
let tab;
let active = false;
let supported = false;

function update(next) {
  active = next;
  toggle.disabled = !supported;
  toggle.textContent = active ? 'Atura PONT' : 'Inicia PONT';
  status.textContent = supported
    ? active ? 'PONT actiu en aquesta pestanya.' : 'Preparat per signar en LSC.'
    : 'Obre un vídeo a YouTube o TikTok.';
}

const stored = await chrome.storage.local.get(preferenceKey);
const saved = preferences(stored[preferenceKey]);
speed.value = String(saved.speed);
display.value = saved.display;
for (const select of [speed, display]) {
  select.addEventListener('change', () => {
    chrome.storage.local.set({ [preferenceKey]: preferences({ speed: Number(speed.value), display: display.value }) });
  });
}

[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
supported = Boolean(tab?.id && supportedPage(tab.url));
const state = supported ? await chrome.runtime.sendMessage({ kind: 'pont-state', tabId: tab.id }) : undefined;
update(state?.active === true);

toggle.addEventListener('click', async () => {
  toggle.disabled = true;
  try {
    const { active: next, error } = await chrome.runtime.sendMessage({ kind: 'pont-toggle', tab });
    if (error) throw new Error(error);
    update(next === true);
  } catch (error) {
    update(false);
    status.textContent = error.message || 'No s’ha pogut iniciar PONT.';
  }
});
