import { createAvatar } from '../avatar/index';
import { createAvatar3d } from '../avatar3d/index';
import { drawFrame } from '../capture/draw';
import type { AvatarPlayer, RecognizedGloss } from '../contracts';
import { createRecognizer, type RecognizerStatus } from '../recognize/index';
import { beep } from '../ui/audio';
import { el, readStored, writeStored } from '../ui/dom';
import { vocabSets } from '../vocab';
import { catalanToGlosses, glossesToCatalan, languageStatus, synthesize, transcribe, type SentenceKind, type SignToken } from './api';
import { createPushToTalk, MIC_MESSAGES, MicError } from './mic';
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
  const stage = el('div', { class: 'avatar-stage', id: 'avatar-stage' });
  const speeds = [0.7, 1, 1.3];
  let speed = readStored<number>('pont.speed', 1);
  if (!speeds.includes(speed)) speed = 1;
  const speedButtons = speeds.map((value) => el('button', {
    type: 'button', class: `ghost small${value === speed ? ' on' : ''}`, 'data-speed': value, title: `Velocitat ${value}×`,
  }, `${String(value).replace('.', ',')}×`));
  const speedControl = el('div', { class: 'speed', id: 'speed', role: 'group', 'aria-label': 'Velocitat de signat' }, ...speedButtons);
  let mode: '3d' | '2d' = readStored<'3d' | '2d'>('pont.avatar', '3d') === '2d' ? '2d' : '3d';
  const modeButton = el('button', { type: 'button', class: 'ghost small', id: 'avatar-mode', title: 'Canvia entre l’avatar 3D i el 2D' });
  const total = el('div', { class: 'total', id: 'total-time' });

  root.replaceChildren(
    el('main', { class: 'conversation' },
      el('section', { class: 'nurse' },
        el('header', {}, el('h2', {}, 'Infermera · català → LSC'), total, status),
        el('div', { class: 'nurse-body' },
          el('div', { class: 'nurse-controls' },
            el('div', { class: 'talk-row' }, talk, meter),
            form,
            nurseSentence,
            nurseGlosses,
            el('div', { class: 'row' }, speedControl, el('span', { class: 'grow' }), modeButton, replay),
          ),
          stage,
        ),
      ),
      el('section', { class: 'patient' },
        el('header', {}, el('h2', {}, 'Pacient · LSC → català'), recStatus, paletteToggle),
        el('div', { class: 'patient-body' },
          cam,
          el('div', { class: 'patient-main' },
            patientGlosses,
            confirmBox,
            sentence,
            el('div', { class: 'row' }, undoButton, clearButton, el('span', { class: 'grow' }), speakAgain, sendButton),
          ),
        ),
        palette,
      ),
      timings,
    ),
  );

  // The realistic 3D signer (lane A) when WebGL works; lane B's 2D signer otherwise or on request.
  let avatar: AvatarPlayer = mode === '3d' ? createAvatar3d(stage) : createAvatar(stage);
  function useAvatar(next: '3d' | '2d'): void {
    fallback.disconnect();
    avatar.destroy();
    stage.replaceChildren();
    stage.className = 'avatar-stage';
    delete stage.dataset.avatar;
    delete stage.dataset.token;
    mode = next;
    avatar = next === '3d' ? createAvatar3d(stage) : createAvatar(stage);
    modeButton.textContent = next === '3d' ? '2D' : '3D';
  }
  modeButton.textContent = mode === '3d' ? '2D' : '3D';
  modeButton.addEventListener('click', () => {
    writeStored('pont.avatar', mode === '3d' ? '2d' : '3d');
    useAvatar(mode === '3d' ? '2d' : '3d');
  });
  const fallback = new MutationObserver(() => {
    if (mode === '3d' && stage.dataset.avatar === 'error') useAvatar('2d');
  });
  fallback.observe(stage, { attributes: true, attributeFilter: ['data-avatar'] });
  speedControl.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button) return;
    speed = Number(button.dataset.speed);
    writeStored('pont.speed', speed);
    speedButtons.forEach((b) => b.classList.toggle('on', b === button));
  });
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
  let lastKind: SentenceKind = 'statement';

  /** started: when the nurse let go of the microphone (or pressed Signa), to measure voice -> avatar. */
  async function signSentence(text: string, sttMs: number | null = null, sttEngine?: string, started = performance.now()): Promise<void> {
    nurseSentence.textContent = text;
    nurseGlosses.textContent = '…';
    total.textContent = '';
    try {
      const { value, ms } = await catalanToGlosses(text);
      if (!alive) return;
      lastSigned = value.glosses;
      lastKind = value.sentence ?? 'statement';
      replay.disabled = value.glosses.length === 0;
      showTimings([['Veu → text', sttMs, sttEngine], ['Català → gloses', ms, value.engine]]);
      await play(value.glosses, started);
    } catch {
      nurseGlosses.textContent = 'No s’ha pogut traduir.';
      beep('error');
    }
  }

  async function play(tokens: SignToken[], started: number | null = null): Promise<void> {
    const chips = tokens.map((t) => el('span', {
      class: `gloss${t.fingerspell ? ' spelled' : ''}`,
      title: t.fingerspell ? 'Es lletreja' : t.for ? `En lloc de ${t.for}` : '',
    }, t.label));
    nurseGlosses.replaceChildren(...chips);
    let first = true;
    const options = {
      speed,
      // Lane A's 3D signer reads it for the face: eyebrows up for yes/no questions, down for wh-questions.
      sentence: lastKind,
      onToken: (index: number) => {
        if (first && started !== null) {
          const seconds = (performance.now() - started) / 1000;
          total.textContent = `Veu → avatar ${seconds.toFixed(1).replace('.', ',')} s`;
          total.dataset.slow = String(seconds > 3);
        }
        first = false;
        chips.forEach((chip, i) => chip.classList.toggle('current', i === index));
      },
    };
    await avatar.play(tokens, options);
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

  const talkLabel = talk.lastElementChild as HTMLElement;
  const IDLE_LABEL = 'Mantén premut per parlar';
  function talkState(state: '' | 'listening' | 'working' | 'error', label: string): void {
    talk.dataset.state = state;
    talkLabel.textContent = label;
  }

  async function startTalking(): Promise<void> {
    if (mic.recording) return;
    avatar.stop();
    audio?.pause();
    // start() creates the audio context right away, inside the gesture (Safari needs it).
    const opening = mic.start();
    talkState('listening', 'Escoltant… deixa anar per acabar');
    beep('start');
    drawMeter();
    try {
      await opening;
    } catch (error) {
      cancelAnimationFrame(meterFrame);
      talkState('error', error instanceof MicError ? MIC_MESSAGES[error.problem] : 'No s’ha pogut obrir el micròfon');
      beep('error');
    }
  }

  async function stopTalking(): Promise<void> {
    if (!mic.recording) return;
    const released = performance.now();
    const wav = await mic.stop();
    cancelAnimationFrame(meterFrame);
    meterFill.style.width = '0%';
    if (!wav) {
      if (talk.dataset.state !== 'error') talkState('', 'Massa curt. Mantén premut mentre parles');
      return;
    }
    beep('end');
    talkState('working', 'Transcrivint…');
    try {
      const { value, ms } = await transcribe(wav);
      if (!alive) return;
      if (!value.text.trim()) {
        talkState('error', 'No s’ha entès res. Torna-ho a provar, més a prop del micròfon');
        return;
      }
      talkState('', IDLE_LABEL);
      nurseInput.value = value.text;
      await signSentence(value.text, ms, value.engine, released);
    } catch (error) {
      talkState('error', error instanceof Error ? error.message : 'La transcripció ha fallat. Escriu la frase');
      beep('error');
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
