import { activity } from './history.mjs';

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('ca');
const seconds = new Intl.NumberFormat('ca', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('ca', { style: 'percent', maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('ca', { dateStyle: 'short', timeStyle: 'short' });
const time = ms => Number.isFinite(ms) ? seconds.format(ms / 1000) + ' s' : '—';

const { total, ratio, median, entries } = activity();
$('total').textContent = number.format(total);
$('latency').textContent = time(median);
$('spelled').textContent = ratio === null ? '—' : percent.format(ratio);
$('table').hidden = !entries.length;
$('empty').hidden = Boolean(entries.length);
for (const entry of entries) {
  if (typeof entry.phrase !== 'string' || !Number.isFinite(entry.at)) continue;
  const row = $('history').insertRow();
  for (const value of [entry.phrase, entry.kind === 'mic' ? 'Micròfon' : 'Mostra', time(entry.delay), date.format(entry.at)]) {
    row.insertCell().textContent = value;
  }
}

async function catalog() {
  if (!import.meta.env.VITE_PONT_STATIC && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    try {
      const result = await fetch('/api/language/status', { signal: AbortSignal.timeout(1500) });
      if (result.ok) {
        const { clips } = await result.json();
        if (Number.isFinite(clips)) return { clips, source: 'Catàleg del servidor signifiCAT' };
      }
    } catch { /* Local static previews use the packaged catalog. */ }
  }
  const response = await fetch(new URL('./catalog.json', document.baseURI));
  if (!response.ok) throw new Error('No s’ha pogut llegir el catàleg.');
  return { ...await response.json(), source: 'Catàleg inclòs amb la demostració' };
}

catalog().then(({ clips, source }) => {
  $('available').textContent = number.format(clips);
  $('catalog-source').textContent = source;
}).catch(() => { $('catalog-source').textContent = 'Catàleg temporalment no disponible.'; });
