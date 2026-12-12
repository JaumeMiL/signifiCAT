import type { GlossToken } from '../contracts';

export interface SignToken extends GlossToken {
  /** No clip for this sign: the avatar spells the label. */
  fingerspell?: boolean;
  /** The word of the sentence this sign stands for, when a synonym was chosen because the word has no sign. */
  for?: string;
}

/** What /api/cat2gloss says about the sentence, for the avatar's face. */
export type SentenceKind = 'statement' | 'yesno' | 'wh' | 'negation' | 'exclamation';

export interface Timed<T> {
  value: T;
  ms: number;
}

async function timed<T>(work: () => Promise<T>): Promise<Timed<T>> {
  const start = performance.now();
  const value = await work();
  return { value, ms: Math.round(performance.now() - start) };
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

export function glossesToCatalan(glosses: string[]): Promise<Timed<{ text: string; engine: string }>> {
  return timed(() => post('/api/gloss2cat', { glosses }));
}

export function catalanToGlosses(
  text: string,
): Promise<Timed<{ glosses: SignToken[]; unknown: string[]; engine: string; sentence?: SentenceKind }>> {
  return timed(() => post('/api/cat2gloss', { text }));
}

/** Why a transcription failed, in words for the person at the screen. */
export class SttError extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(sttMessage(status, detail));
  }
}

function sttMessage(status: number, detail: string): string {
  if (status === 0) return 'No arribo al servidor de signifiCAT: està engegat?';
  if (status === 408) return 'La transcripció ha trigat massa. Torna-ho a provar o escriu la frase';
  if (status === 422) return 'No s’ha enregistrat àudio. Mantén premut mentre parles';
  if (status === 503) {
    return /offline/i.test(detail)
      ? 'Sense xarxa: el servidor és en mode sense xarxa. Escriu la frase'
      : 'Falta la clau de l’API al servidor (server/.env). Escriu la frase';
  }
  if (status === 502) return 'L’API de transcripció no ha respost. Torna-ho a provar o escriu la frase';
  return `Error de transcripció (${status}). Escriu la frase`;
}

/** Whisper (Catalan) through the local server. The key never reaches the browser. */
export function transcribe(audio: Blob, timeoutMs = 20000): Promise<Timed<{ text: string; engine: string }>> {
  return timed(async () => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch('/api/stt', {
        method: 'POST',
        headers: { 'Content-Type': audio.type || 'audio/wav' },
        body: audio,
        signal: abort.signal,
      });
    } catch (error) {
      throw new SttError((error as Error).name === 'AbortError' ? 408 : 0, String(error));
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      let detail = '';
      try {
        detail = String((await response.json()).detail ?? '');
      } catch {
        // No JSON body: the status says enough.
      }
      throw new SttError(response.status, detail);
    }
    return response.json();
  });
}

/** Matxa voice. Resolves to null when there is no voice (offline): the text is always on screen. */
export async function synthesize(text: string, voice?: string): Promise<Timed<Blob | null>> {
  return timed(async () => {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(voice ? { text, voice } : { text }),
    });
    return response.ok ? response.blob() : null;
  });
}

export interface LanguageStatus {
  online: boolean;
  chatModel: string;
  voice: string;
}

export async function languageStatus(): Promise<LanguageStatus | null> {
  try {
    const response = await fetch('/api/language/status');
    return response.ok ? ((await response.json()) as LanguageStatus) : null;
  } catch {
    return null;
  }
}
