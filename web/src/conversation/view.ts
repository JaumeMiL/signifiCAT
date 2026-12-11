import { createAvatar } from '../avatar/index';
import { drawFrame } from '../capture/draw';
import type { RecognizedGloss } from '../contracts';
import { createRecognizer, type RecognizerStatus } from '../recognize/index';
import { beep } from '../ui/audio';
import { el } from '../ui/dom';
import { vocabSets } from '../vocab';
import { catalanToGlosses, glossesToCatalan, languageStatus, synthesize, transcribe, type SignToken } from './api';
import { createPushToTalk } from './mic';
import './styles.css';

/** Below this, PONT shows the glosses and asks "ho he entès bé?" instead of speaking. */
export const CONFIRM_THRESHOLD = 0.6;

/**
 * Lane C: the two-way conversation.
 *
 *   patient signs  -> recognizer (lane A) -> glosses -> ALIA-40B -> Catalan sentence -> Matxa voice
 *   nurse speaks   -> Whisper ca -> text -> ALIA-40B -> glosses -> avatar (lane B)
 *
 * Without camera, the "Signes" palette (or window.__pontSign) stands in for the recognizer.
 */
export function mountConversation(root: HTMLElement): () => void {
  const params = new URLSearchParams(location.search);
  let showPalette = params.has('demo') || params.get('source') === 'mock';
  const timings = el('div', { class: 'timings', id: 'timings' });
  const status = el('span', { class: 'status-pill', id: 'language-status' }, '…');

  // --- Patient half ------------------------------------------------------------------------
  const patientGlosses = el('div', { class: 'gloss-row', id: 'patient-glosses' });
  const sentence = el('div', { class: 'sentence', id: 'patient-sentence' });
  const confirmBox = el('div', { class: 'confirm', id: 'patient-confirm', hidden: true });
  const speakAgain = el('button', { type: 'button', class: 'ghost', disabled: true, title: 'Torna-ho a dir' }, '🔊 Repeteix');
  const undoButton = el('button', { type: 'button', class: 'ghost' }, '↶ Desfés');
  const clearButton = el('button', { type: 'button', class: 'ghost' }, 'Esborra');
  const sendButton = el('button', { type: 'button', class: 'primary' }, 'Tradueix');
  const palette = el('div', { class: 'palette', hidden: !showPalette });
  const paletteToggle = el('button', { type: 'button', class: 'ghost small' }, 'Signes');
  const camCanvas = el('canvas', { class: 'cam-overlay' });
  const cam = el('div', { class: 'cam', id: 'patient-camera' }, camCanvas);
  const recStatus = el('span', { class: 'rec-status', id: 'recognizer-status' }, '');

  // --- Nurse half --------------------------------------------------------------------------
  const talk = el('button', { type: 'button', class: 'talk', id: 'talk' }, el('span', { class: 'talk-icon' }, '🎙'), el('span', { class: 'talk-label' }, 'Mantén premut per parlar'));
  const meter = el('div', { class: 'meter' }, el('div', { class: 'meter-fill' }));
  const nurseInput = el('input', { type: 'text', id: 'nurse-text', placeholder: 'O escriu el que diu la infermera', autocomplete: 'off' });
  const form = el('form', { class: 'nurse-form' }, nurseInput, el('button', { class: 'primary', type: 'submit' }, 'Signa'));
  const nurseGlosses = el('div', { class: 'gloss-row', id: 'nurse-glosses' });
  const nurseSentence = el('div', { class: 'nurse-sentence', id: 'nurse-sentence' });
  const replay = el('button', { type: 'button', class: 'ghost', disabled: true }, '↻ Torna a signar');
  const stage = el('div', { class: 'avatar-stage' });

  root.replaceChildren(
    el('main', { class: 'conversation' },
      el('section', { class: 'patient' },
        el('header', {}, el('h2', {}, 'Pacient · LSC → català'), recStatus, paletteToggle),
        cam,
        patientGlosses,
        confirmBox,
        sentence,
        el('div', { class: 'row' }, undoButton, clearButton, el('span', { class: 'grow' }), speakAgain, sendButton),
        palette,
      ),
      el('section', { class: 'nurse' },
        el('header', {}, el('h2', {}, 'Infermera · català → LSC'), status),
        el('div', { class: 'talk-row' }, talk, meter),
        form,
        nurseSentence,
        nurseGlosses,
        stage,
        el('div', { class: 'row' }, el('span', { class: 'grow' }), replay),
      ),
      timings,
    ),
  );

  const avatar = createAvatar(stage);
  const recognizer = createRecognizer(null);
  const mic = createPushToTalk();
  let pending: RecognizedGloss[] = [];
  let lastSentence = '';
  let lastSigned: SignToken[] = [];
  let audio: HTMLAudioElement | null = null;
  let alive = true;

  // --- Status and timings ------------------------------------------------------------------
  void languageStatus().then((s) => {
    if (!alive) return;
    status.textContent = s ? (s.online ? `Aina Kit · ${s.chatModel}` : 'Mode sense xarxa') : 'Servidor no disponible';
    status.dataset.state = s?.online ? 'online' : 'offline';
  });

  function showTimings(parts: [string, number | null, string?][]): void {
    timings.replaceChildren(
      ...parts.filter(([, ms]) => ms !== null).map(([name, ms, engine]) =>
        el('span', {}, el('b', {}, name), ` ${(ms! / 1000).toFixed(1)} s`, engine ? el('small', {}, ` ${engine}`) : null)),
    );
  }

  // --- Voice output --------------------------------------------------------------------------
  async function speak(text: string): Promise<number | null> {
    audio?.pause();
    try {
      const { value, ms } = await synthesize(text);
      if (!value || !alive) return null;
      audio = new Audio(URL.createObjectURL(value));
      void audio.play().catch(() => undefined);
      return ms;
    } catch {
      return null;
    }
  }

  // --- Patient flow --------------------------------------------------------------------------
  function renderPending(): void {
    patientGlosses.replaceChildren(
      ...pending.map((g) => el('span', {
        class: `gloss${g.confidence < CONFIRM_THRESHOLD ? ' unsure' : ''}`,
        title: `confiança ${(g.confidence * 100).toFixed(0)} %`,
      }, g.label)),
    );
  }

  function addGloss(gloss: RecognizedGloss): void {
    confirmBox.hidden = true;
    pending.push(gloss);
    renderPending();
  }

  async function translatePending(): Promise<void> {
    if (pending.length === 0) return;
    // Labels keep the accents (BÉ, not BE): the language model reads them better than the ids.
    const glosses = pending.map((g) => g.label || g.id);
    sentence.classList.add('working');
    sentence.textContent = '…';
    try {
      const { value, ms } = await glossesToCatalan(glosses);
      if (!alive) return;
      lastSentence = value.text;
      sentence.textContent = value.text;
      speakAgain.disabled = false;
      pending = [];
      const ttsMs = await speak(value.text);
      showTimings([['Gloses → català', ms, value.engine], ['Veu', ttsMs, 'matxa']]);
    } catch {
      sentence.textContent = 'No s’ha pogut traduir.';
      beep('error');
    } finally {
      sentence.classList.remove('working');
    }
  }

  function endUtterance(): void {
    if (pending.length === 0) return;
    const unsure = pending.some((g) => g.confidence < CONFIRM_THRESHOLD);
    if (!unsure) {
      void translatePending();
      return;
    }
    confirmBox.hidden = false;
    confirmBox.replaceChildren(
      el('span', { class: 'question' }, 'Ho he entès bé?'),
      el('button', { type: 'button', class: 'primary big', onclick: () => { confirmBox.hidden = true; void translatePending(); } }, 'Sí'),
      el('button', { type: 'button', class: 'big', onclick: () => { confirmBox.hidden = true; pending = []; renderPending(); } }, 'No, torna-hi'),
    );
  }

  const offGloss = recognizer.onGloss(addGloss);
  const offEnd = recognizer.onUtteranceEnd(endUtterance);

  // Camera and landmarks from lane A's recognizer, with what it is doing right now.
  const STATUS_TEXT: Partial<Record<RecognizerStatus, string>> = {
    starting: 'Engegant càmera…', 'no-camera': 'Sense càmera', 'no-model': 'Sense model', error: 'Error de reconeixement',
    classifying: 'Reconeixent…', calibrating: 'Calibrant: mans en repòs', signing: 'Signant…', rest: 'Mans en repòs',
  };
  let offFrame: (() => void) | null = null;
  function attachCamera(): void {
    const source = recognizer.source;
    if (!source || offFrame) return;
    if (source.video && !cam.contains(source.video)) cam.prepend(source.video);
    const ctx = camCanvas.getContext('2d');
    offFrame = source.onFrame((frame) => {
      if (!ctx) return;
      const video = source.video;
      if (video?.videoWidth && camCanvas.width !== video.videoWidth) {
        camCanvas.width = video.videoWidth;
        camCanvas.height = video.videoHeight;
      }
      drawFrame(ctx, frame, { mirror: true });
    });
  }
  const offStatus = recognizer.onStatus((state, detail) => {
    recStatus.textContent = STATUS_TEXT[state] ?? (state === 'idle' ? '' : 'Signa quan vulguis');
    recStatus.title = detail ?? state;
    recStatus.dataset.state = state;
    cam.hidden = state === 'no-camera';
    if (state !== 'starting' && state !== 'no-camera') attachCamera();
  });
  recognizer.start();

  undoButton.addEventListener('click', () => { pending.pop(); renderPending(); confirmBox.hidden = true; });
  clearButton.addEventListener('click', () => { pending = []; renderPending(); confirmBox.hidden = true; sentence.textContent = ''; });
  sendButton.addEventListener('click', () => void translatePending());
  speakAgain.addEventListener('click', () => { if (lastSentence) void speak(lastSentence); });
  paletteToggle.addEventListener('click', () => { showPalette = !showPalette; palette.hidden = !showPalette; });

  // Manual signs for the demo without camera. Shift+click marks the sign as unsure.
  const seen = new Set<string>();
  for (const set of vocabSets.filter((s) => s.purpose === 'recognition')) {
    for (const gloss of set.glosses) {
      if (seen.has(gloss.id)) continue;
      seen.add(gloss.id);
      palette.append(el('button', {
        type: 'button',
        class: 'sign-key',
        onclick: (event: Event) => addGloss({ id: gloss.id, label: gloss.label, confidence: (event as MouseEvent).shiftKey ? 0.4 : 0.95 }),
      }, gloss.label));
    }
  }
  palette.append(el('button', { type: 'button', class: 'sign-key end', onclick: endUtterance }, 'Fi de frase ⏎'));

  // --- Nurse flow ------------------------------------------------------------------------------
  async function signSentence(text: string, sttMs: number | null = null, sttEngine?: string): Promise<void> {
    nurseSentence.textContent = text;
    nurseGlosses.textContent = '…';
    try {
      const { value, ms } = await catalanToGlosses(text);
      if (!alive) return;
      lastSigned = value.glosses;
      replay.disabled = value.glosses.length === 0;
      showTimings([['Veu → text', sttMs, sttEngine], ['Català → gloses', ms, value.engine]]);
      await play(value.glosses);
    } catch {
      nurseGlosses.textContent = 'No s’ha pogut traduir.';
      beep('error');
    }
  }

  async function play(tokens: SignToken[]): Promise<void> {
    const chips = tokens.map((t) => el('span', { class: `gloss${t.fingerspell ? ' spelled' : ''}`, title: t.fingerspell ? 'Es lletreja' : '' }, t.label));
    nurseGlosses.replaceChildren(...chips);
    await avatar.play(tokens, { onToken: (index) => chips.forEach((chip, i) => chip.classList.toggle('current', i === index)) });
    chips.forEach((chip) => chip.classList.remove('current'));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = nurseInput.value.trim();
    if (text) void signSentence(text);
  });
  replay.addEventListener('click', () => void play(lastSigned));

  let meterFrame = 0;
  const meterFill = meter.firstElementChild as HTMLElement;
  function drawMeter(): void {
    meterFill.style.width = `${Math.round(mic.level() * 100)}%`;
    if (mic.recording) meterFrame = requestAnimationFrame(drawMeter);
    else meterFill.style.width = '0%';
  }

  async function startTalking(): Promise<void> {
    if (mic.recording) return;
    try {
      await mic.start();
    } catch {
      talk.dataset.state = 'error';
      (talk.lastElementChild as HTMLElement).textContent = 'No hi ha permís per al micròfon';
      return;
    }
    avatar.stop();
    audio?.pause();
    beep('start');
    talk.dataset.state = 'listening';
    (talk.lastElementChild as HTMLElement).textContent = 'Escoltant… deixa anar per acabar';
    drawMeter();
  }

  async function stopTalking(): Promise<void> {
    if (!mic.recording) return;
    const wav = await mic.stop();
    cancelAnimationFrame(meterFrame);
    beep('end');
    if (!wav) {
      talk.dataset.state = '';
      (talk.lastElementChild as HTMLElement).textContent = 'Massa curt. Mantén premut mentre parles';
      return;
    }
    talk.dataset.state = 'working';
    (talk.lastElementChild as HTMLElement).textContent = 'Transcrivint…';
    try {
      const { value, ms } = await transcribe(wav);
      if (!alive) return;
      talk.dataset.state = '';
      (talk.lastElementChild as HTMLElement).textContent = 'Mantén premut per parlar';
      if (!value.text) {
        nurseSentence.textContent = 'No s’ha entès res. Torna-ho a provar.';
        return;
      }
      nurseInput.value = value.text;
      await signSentence(value.text, ms, value.engine);
    } catch {
      talk.dataset.state = 'error';
      (talk.lastElementChild as HTMLElement).textContent = 'Transcripció no disponible: escriu la frase';
      nurseInput.focus();
    }
  }

  talk.addEventListener('pointerdown', (event) => { event.preventDefault(); talk.setPointerCapture(event.pointerId); void startTalking(); });
  talk.addEventListener('pointerup', () => void stopTalking());
  talk.addEventListener('pointercancel', () => void stopTalking());

  // Space bar is push-to-talk too, unless the nurse is typing.
  const typing = () => document.activeElement instanceof HTMLInputElement;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code === 'Space' && !event.repeat && !typing()) { event.preventDefault(); void startTalking(); }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code === 'Space' && !typing()) { event.preventDefault(); void stopTalking(); }
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  return () => {
    alive = false;
    offGloss();
    offEnd();
    offStatus();
    offFrame?.();
    recognizer.stop();
    avatar.destroy();
    mic.destroy();
    audio?.pause();
    cancelAnimationFrame(meterFrame);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  };
}
