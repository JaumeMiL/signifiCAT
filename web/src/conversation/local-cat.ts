import { plain } from './local-gloss';

/**
 * Lane C: signs → Catalan with no server (signifi.cat has no ALIA). A small grammar for the signs
 * lane B's model reads (assets/model/model.json): articles and gender, verbs in the present
 * (or the perfect with PASSAT), plural with DOS, negation, "voler/agradar + verb", "perquè".
 * LSC often puts the verb last (GOS GRANOTA BUSCAR): the first noun is the subject either way.
 * Signs it does not know are kept as lower-case words, so nothing the reader signed is lost.
 */

interface Noun { kind: 'noun'; sg: string; pl: string; fem: boolean }
interface Verb { kind: 'verb'; inf: string; s3: string; p3: string; part: string; /** The order to "tu", if it differs from s3. */ imp?: string; pron?: boolean; after?: string; /** Intransitive of place: the noun after it takes "a". */ at?: boolean }
interface Adj { kind: 'adj'; m: string; f: string }
interface Word { kind: 'word'; text: string }
type Entry = Noun | Verb | Adj | Word | { kind: 'mark'; mark: 'neg' | 'yes' | 'past' | 'one' | 'two' | 'in' | 'until' | 'because' | 'also' | 'end' | 'well' };

const n = (sg: string, pl: string, fem = false): Noun => ({ kind: 'noun', sg, pl, fem });
const v = (inf: string, s3: string, p3: string, part: string, extra: Partial<Verb> = {}): Verb =>
  ({ kind: 'verb', inf, s3, p3, part, ...extra });

const LEXICON: Record<string, Entry> = {
  ARBRE: n('arbre', 'arbres'), ASSOCIACIO: n('associació', 'associacions', true), BITLLES: n('bitlles', 'bitlles', true),
  CASA: n('casa', 'cases', true), CERVOL: n('cérvol', 'cérvols'), DONA: n('dona', 'dones', true),
  FINESTRA: n('finestra', 'finestres', true), GAT: n('gat', 'gats'), GOS: n('gos', 'gossos'),
  GRANOTA: n('granota', 'granotes', true), HOME: n('home', 'homes'), NIT: n('nit', 'nits', true),
  OCELL: n('ocell', 'ocells'), PEDRA: n('pedra', 'pedres', true), PORTA: n('porta', 'portes', true),
  VIDRE: n('vidre', 'vidres'), SORD: n('persona sorda', 'persones sordes', true),
  AGRADAR: v('agradar', 'agrada', 'agraden', 'agradat'), BUSCAR: v('buscar', 'busca', 'busquen', 'buscat'),
  CORRER: v('córrer', 'corre', 'corren', 'corregut'), DESAPAREIXER: v('desaparèixer', 'desapareix', 'desapareixen', 'desaparegut'),
  DORMIR: v('dormir', 'dorm', 'dormen', 'dormit'), ESCAPAR: v('escapar', 'escapa', 'escapen', 'escapat', { pron: true, imp: 'escapa’t' }),
  ESCRIURE: v('escriure', 'escriu', 'escriuen', 'escrit'), ESPERAR: v('esperar', 'espera', 'esperen', 'esperat'),
  JUGAR: v('jugar', 'juga', 'juguen', 'jugat'), LLEVARSE: v('llevar', 'lleva', 'lleven', 'llevat', { pron: true, imp: 'lleva’t' }),
  MIRARPRISMATICS: v('mirar', 'mira', 'miren', 'mirat', { after: 'amb els prismàtics' }),
  PENSAR: v('pensar', 'pensa', 'pensen', 'pensat'), PERSEGUIR: v('perseguir', 'persegueix', 'persegueixen', 'perseguit'),
  SEURE: v('seure', 'seu', 'seuen', 'segut', { at: true }), TRENCAR: v('trencar', 'trenca', 'trenquen', 'trencat'),
  TROBAR: v('trobar', 'troba', 'troben', 'trobat'), VEURE: v('veure', 'veu', 'veuen', 'vist', { imp: 'mira' }),
  VOLAR: v('volar', 'vola', 'volen', 'volat'), VOLER: v('voler', 'vol', 'volen', 'volgut'),
  BLAU: { kind: 'adj', m: 'blau', f: 'blava' }, TRANQUIL: { kind: 'adj', m: 'tranquil', f: 'tranquil·la' },
  NO: { kind: 'mark', mark: 'neg' }, SI: { kind: 'mark', mark: 'yes' }, PASSAT: { kind: 'mark', mark: 'past' },
  UN: { kind: 'mark', mark: 'one' }, DOS: { kind: 'mark', mark: 'two' }, DINS: { kind: 'mark', mark: 'in' },
  FINS: { kind: 'mark', mark: 'until' }, PERQUE: { kind: 'mark', mark: 'because' }, TAMBE: { kind: 'mark', mark: 'also' },
  FI: { kind: 'mark', mark: 'end' }, BE: { kind: 'mark', mark: 'well' },
};

const VOWEL = /^[aeiouàèéíòóúh]/i;

function article(noun: Noun, plural: boolean, det: 'def' | 'one' | 'two'): string {
  if (det === 'two') return `${noun.fem ? 'dues' : 'dos'} ${noun.pl}`;
  if (det === 'one') return `${noun.fem ? 'una' : 'un'} ${noun.sg}`;
  if (plural || noun.sg === noun.pl) return `${noun.fem ? 'les' : 'els'} ${noun.pl}`;
  if (VOWEL.test(noun.sg)) return `l'${noun.sg}`;
  return `${noun.fem ? 'la' : 'el'} ${noun.sg}`;
}

/** "a + el" → "al", "de + el" → "del". */
const contract = (prep: 'a' | 'de', phrase: string): string =>
  phrase.startsWith('el ') ? `${prep === 'a' ? 'al' : 'del'} ${phrase.slice(3)}`
    : phrase.startsWith('els ') ? `${prep === 'a' ? 'als' : 'dels'} ${phrase.slice(4)}`
      : prep === 'de' && VOWEL.test(phrase) ? `d'${phrase}` : `${prep} ${phrase}`;

interface Phrase { text: string; noun: Noun; plural: boolean }

/**
 * Only verbs and no one doing them (NO DORMIR ESPERAR): an order to "tu".
 * "No vagis a dormir, espera." NO goes with the verb right after it; NIT opens the sentence.
 */
function order(keys: string[]): string | null {
  const entries = keys.map((key) => LEXICON[key]);
  if (entries.some((e) => !e || (e.kind === 'noun' && e !== LEXICON.NIT) || e.kind === 'adj' || e.kind === 'word')) return null;
  if (entries.some((e) => e.kind === 'mark' && e.mark !== 'neg' && e.mark !== 'also')) return null;
  if (!entries.some((e) => e.kind === 'verb')) return null;
  const parts: string[] = [];
  let neg = false;
  let also = false;
  let night = false;
  for (const entry of entries) {
    if (entry === LEXICON.NIT) night = true;
    else if (entry.kind === 'mark') { if (entry.mark === 'neg') neg = true; else also = true; }
    else if (entry.kind === 'verb') {
      const infinitive = entry.pron ? `${entry.inf}-se` : entry.inf;
      const said = neg ? `no vagis a ${infinitive}` : (entry.imp ?? entry.s3);
      parts.push(`${said}${entry.after ? ` ${entry.after}` : ''}${also ? ' també' : ''}`);
      neg = false;
      also = false;
    }
  }
  return `${night ? 'a la nit, ' : ''}${parts.join(', ')}`;
}

function clause(keys: string[]): string {
  const imperative = order(keys);
  if (imperative !== null) return imperative;
  const verbs: Verb[] = [];
  const phrases: Phrase[] = [];
  const places: string[] = [];
  const extras: string[] = [];
  let neg = false;
  let past = false;
  let det: 'def' | 'one' | 'two' = 'def';
  let prep: 'in' | 'until' | null = null;
  let onlyYes = false;
  for (const key of keys) {
    const entry = LEXICON[key] ?? { kind: 'word', text: key.toLowerCase() };
    if (entry.kind === 'noun') {
      const plural = det === 'two';
      const text = article(entry, plural, det);
      det = 'def';
      if (entry === LEXICON.NIT) { extras.push(`a ${text}`); continue; }
      if (prep) { places.push(prep === 'in' ? `dins ${contract('de', text)}` : `fins ${contract('a', text)}`); prep = null; continue; }
      phrases.push({ text, noun: entry, plural });
    } else if (entry.kind === 'verb') verbs.push(entry);
    else if (entry.kind === 'adj') {
      const last = phrases[phrases.length - 1];
      const form = last?.noun.fem ? entry.f : entry.m;
      if (last) last.text += ` ${last.plural ? (last.noun.fem ? form.replace(/a$/, 'es').replace('·la', '·les') : `${form}s`) : form}`;
      else extras.push(`està ${entry.m}`);
    } else if (entry.kind === 'word') extras.push(entry.text);
    else switch (entry.mark) {
      case 'neg': neg = true; break;
      case 'yes': onlyYes = true; break;
      case 'past': past = true; break;
      case 'one': det = 'one'; break;
      case 'two': det = 'two'; break;
      case 'in': prep = 'in'; break;
      case 'until': prep = 'until'; break;
      case 'also': extras.unshift('també'); break;
      case 'well': extras.push('bé'); break;
      case 'end': extras.push('i s’ha acabat'); break;
      default: break;
    }
  }
  if (prep) places.push(prep === 'in' ? 'dins' : 'fins aquí');

  if (verbs.length === 0) {
    if (phrases.length === 0 && extras.length === 0) return onlyYes ? 'sí' : neg ? 'no' : '';
    const head = [onlyYes ? 'sí,' : '', neg ? 'no' : '', ...phrases.map((p) => p.text), ...places, ...extras].filter(Boolean);
    return head.join(' ');
  }

  const subject = phrases[0];
  const objects = phrases.slice(1);
  const plural = subject?.plural ?? false;
  const [main, second] = verbs;
  const words: string[] = [];
  if (onlyYes) words.push('sí,');

  if (main === LEXICON.AGRADAR) {
    // "A X li agrada Y": the first noun is who likes it.
    const liker = subject ? contract('a', subject.text) : '';
    const liked = second ? second.inf : objects.map((o) => o.text).join(' i ');
    const likedPlural = !second && objects.some((o) => o.plural);
    const form = past ? `${likedPlural ? 'han' : 'ha'} agradat` : likedPlural ? 'agraden' : 'agrada';
    words.push(liker, neg ? 'no' : '', subject?.plural ? 'els' : 'li', form, liked);
  } else {
    if (subject) words.push(subject.text);
    if (neg) words.push('no');
    const conj = (verb: Verb): string => {
      const reflexive = verb.pron ? (past || /^[aeiouh]/.test(verb.s3) ? "s'" : 'es ') : '';
      if (past) return `${verb.pron ? "s'" : ''}${plural ? 'han' : 'ha'} ${verb.part}`;
      return `${reflexive}${plural ? verb.p3 : verb.s3}`;
    };
    if (second && main === LEXICON.VOLER) {
      words.push(past ? `${plural ? 'han' : 'ha'} volgut` : plural ? 'volen' : 'vol', second.inf + (second.pron ? '-se' : ''));
      if (second.after) extras.unshift(second.after);
    } else {
      words.push(conj(main));
      if (main.after) extras.unshift(main.after);
      if (second) words.push(`i ${conj(second)}`);
    }
    const placeVerb = verbs.some((verb) => verb.at);
    words.push(...objects.map((o) => (placeVerb ? contract('a', o.text) : o.text)));
  }
  return [...words, ...places, ...extras].filter(Boolean).join(' ');
}

/** "GOS BUSCAR GRANOTA" → "El gos busca la granota." */
export function glossesToCatalanLocal(glosses: string[]): string {
  const keys = glosses.map(plain).filter(Boolean);
  if (keys.length === 0) return '';
  const parts: string[][] = [[]];
  for (const key of keys) {
    if (key === 'PERQUE') parts.push([]);
    else parts[parts.length - 1].push(key);
  }
  const text = parts.map(clause).filter(Boolean).join(', perquè ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const sentence = `${text[0].toUpperCase()}${text.slice(1)}`;
  return /[.?!]$/.test(sentence) ? sentence : `${sentence}.`;
}
