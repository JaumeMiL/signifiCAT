const key = 'pont-demo-history';

function read() {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '{}');
    return {
      total: Number.isSafeInteger(data.total) ? data.total : 0,
      glosses: Number.isSafeInteger(data.glosses) ? data.glosses : 0,
      spelled: Number.isSafeInteger(data.spelled) ? data.spelled : 0,
      entries: Array.isArray(data.entries) ? data.entries : [],
    };
  } catch {
    return { total: 0, glosses: 0, spelled: 0, entries: [] };
  }
}

export function record(entry) {
  const data = read();
  data.total++;
  data.glosses += entry.glosses;
  data.spelled += entry.spelled;
  data.entries.unshift({ ...entry, at: Date.now() });
  data.entries.length = Math.min(24, data.entries.length);
  try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* Storage is optional in private sessions. */ }
}

export function activity() {
  const data = read();
  const voice = data.entries.flatMap(entry =>
    entry.kind === 'mic' && Number.isFinite(entry.delay) ? [entry.delay] : [],
  ).sort((a, b) => a - b);
  const mid = Math.floor(voice.length / 2);
  return {
    ...data,
    ratio: data.glosses ? data.spelled / data.glosses : null,
    median: voice.length ? (voice[mid] + voice[Math.floor((voice.length - 1) / 2)]) / 2 : null,
  };
}
