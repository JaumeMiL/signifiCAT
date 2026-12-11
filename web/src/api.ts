import type { Frame, SourceKind } from './capture/types';

export interface TakeKey {
  set: string;
  gloss: string;
  signer: string;
  session: string;
  id: string;
}

export interface TakePayload {
  version: 1;
  set: string;
  gloss: string;
  signer: string;
  session: string;
  source: SourceKind;
  /** Offset inside the take at which the signer was told to sign. */
  cueMs: number;
  fps: number;
  video: { width: number; height: number } | null;
  frames: Frame[];
}

export interface SummaryRow {
  set: string;
  gloss: string;
  signer: string;
  session: string;
  count: number;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let detail = `${response.status}`;
    try {
      const body = await response.json();
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // Keep the status code as the message.
    }
    throw new Error(detail);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

const takeUrl = (key: TakeKey) =>
  `/api/takes/${[key.set, key.gloss, key.signer, key.session, key.id].map(encodeURIComponent).join('/')}`;

export function saveTake(take: TakePayload): Promise<TakeKey> {
  return request<TakeKey>('/api/takes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(take),
  });
}

export function deleteTake(key: TakeKey): Promise<void> {
  return request<void>(takeUrl(key), { method: 'DELETE' });
}

export function loadTake(key: TakeKey): Promise<TakePayload> {
  return request<TakePayload>(takeUrl(key));
}

export function listTakes(filter: Partial<Pick<TakeKey, 'set' | 'gloss' | 'signer'>>): Promise<TakeKey[]> {
  const query = new URLSearchParams(Object.entries(filter).filter(([, value]) => value) as [string, string][]);
  return request<TakeKey[]>(`/api/takes?${query}`);
}

export function takesSummary(): Promise<SummaryRow[]> {
  return request<SummaryRow[]>('/api/takes/summary');
}
