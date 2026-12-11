import type { GlossToken } from '../contracts';

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return (await response.json()) as T;
}

export function glossesToCatalan(glosses: string[]): Promise<{ text: string; engine: string }> {
  return post('/api/gloss2cat', { glosses });
}

export function catalanToGlosses(text: string): Promise<{ glosses: GlossToken[]; unknown: string[]; engine: string }> {
  return post('/api/cat2gloss', { text });
}
