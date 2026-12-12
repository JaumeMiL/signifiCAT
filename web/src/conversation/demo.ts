import { languageStatus } from './api';
import { samples } from '../../../site/samples.mjs';

/**
 * Demo mode for the published site (https://signifi.cat/, GitHub Pages): there is no Python server,
 * so no Whisper and no ALIA. The build (site/build.mjs, Codex) bundles the clips of a few sentences
 * as demo-clips/index.json and demo-clips/<ref>.json; the avatar reads them as if they came from /api/clips.
 */

export const DEMO_SAMPLES = samples;

let demo = false;

/** True once detectDemo() found no server but the bundled clips. */
export function isDemo(): boolean {
  return demo;
}

/**
 * Call before the first avatar is created (its clip library fetches /api/clips straight away).
 * With a server, nothing changes. Without one, and with demo-clips/ next to the page, /api/clips
 * is served from the bundle and the translator shows the sample sentences instead of the microphone.
 */
export async function detectDemo(): Promise<boolean> {
  if (new URLSearchParams(location.search).has('server')) return false;
  if (!import.meta.env.VITE_PONT_STATIC && await languageStatus()) return false;
  const base = new URL('demo-clips/', document.baseURI);
  try {
    const probe = await fetch(new URL('index.json', base));
    if (!probe.ok) return false;
  } catch {
    return false;
  }
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (input === '/api/clips') return nativeFetch(new URL('index.json', base), init);
    if (typeof input === 'string' && input.startsWith('/api/clips/')) {
      return nativeFetch(new URL(`${input.slice('/api/clips/'.length)}.json`, base), init);
    }
    return nativeFetch(input, init);
  };
  demo = true;
  document.documentElement.dataset.demo = '';
  return true;
}
