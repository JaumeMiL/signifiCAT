import type { SignToken } from './api';

/** Same rule as the clip lookup (avatar/clips.ts): no accents, no punctuation, capitals. */
export const plain = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/gu, '');

/** Spoken forms that name a sign the public bundle has under another label. */
const ALIASES: Record<string, string> = {
  ESQUERRA: 'ALESQUERRA', DRETA: 'ALADRETA', BAIX: 'ABAIXAVALL', AVALL: 'ABAIXAVALL', APROP: 'APROP', PROP: 'APROP',
  ESPERA: 'ESPERAR', ESPERI: 'ESPERAR', ESPERO: 'ESPERAR', ESPEREU: 'ESPERAR',
  METGE: 'METGEMETGESSA', METGESSA: 'METGEMETGESSA', DOCTOR: 'METGEMETGESSA', DOCTORA: 'METGEMETGESSA',
  INFERMER: 'INFERMERINFERMERA', INFERMERA: 'INFERMERINFERMERA',
  MALALT: 'MALALTMALALTA', MALALTA: 'MALALTMALALTA',
  URGENCIA: 'EMERGENCIAURGENCIA', URGENCIES: 'EMERGENCIAURGENCIA', EMERGENCIA: 'EMERGENCIAURGENCIA',
  MAREJAT: 'MAREIG', MAREJADA: 'MAREIG', VOMITAR: 'VOMIT', VOMITS: 'VOMIT',
  ALLERGIC: 'ALLERGIA', ALLERGICA: 'ALLERGIA',
  TRANQUIL: 'TRANQUILLITAT', TRANQUILA: 'TRANQUILLITAT', TRANQUILLA: 'TRANQUILLITAT', CALMA: 'TRANQUILLITAT',
  MERCES: 'GRACIES', BONDIA: 'HOLA', BONES: 'HOLA', ADEU: 'HOLA',
  QUANTVA: 'QUANTVAL', QUANTCOSTA: 'QUANTVAL', CAP: 'CAP', PANXA: 'MALDEPANXA', QUEIXAL: 'MALDEQUEIXAL',
  NO: 'NO1', DOLORS: 'DOLOR', FEBRES: 'FEBRE', AMBULANCIES: 'AMBULANCIA', HOSPITALS: 'HOSPITAL',
};

/**
 * Public site, no server: Catalan words to the signs the page carries, longest phrase first
 * ("mal de cap" before "cap"). Words with no sign are left out, never spelled or shown.
 */
export function localGlosses(text: string, lookup: Record<string, string>): SignToken[] {
  const words = text.replace(/[’']/g, ' ').split(/[^\p{L}\p{N}·]+/u).filter(Boolean).map(plain).filter(Boolean);
  const tokens: SignToken[] = [];
  for (let i = 0; i < words.length;) {
    let matched = 0;
    for (let n = Math.min(4, words.length - i); n >= 1 && !matched; n--) {
      const joined = words.slice(i, i + n).join('');
      const key = lookup[joined] ? joined : lookup[ALIASES[joined] ?? ''] ? ALIASES[joined] : '';
      if (key) {
        if (tokens.at(-1)?.id !== key) tokens.push({ id: key, label: key });
        matched = n;
      }
    }
    i += matched || 1;
  }
  return tokens;
}
