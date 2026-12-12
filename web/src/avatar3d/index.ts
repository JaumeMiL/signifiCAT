/**
 * Lane A: the realistic 3D signing avatar. Same contract as lane B's createAvatar() (AvatarPlayer):
 * it reuses lane B's clip library and player, which chain signs and fingerspell the rest, and only
 * replaces the flat drawing with a lit, skinned 3D person.
 *
 * The container gets data-avatar="loading" | "idle" | "playing" | "error" and data-token, like the 2D one.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { AvatarPlayer, GlossToken } from '../contracts';
import { clipLibrary } from '../avatar';
import { resolve, type Clip } from '../avatar/clips';
import { letterPart, plan, poseAt, signPart, totalMs, type Part, type Step } from '../avatar/player';
import { clonePose, restPose, type Pose } from '../avatar/pose';
import { mouthAt, visemes } from './mouth';
import { EXPRESSIONS, guessKind, type SentenceKind } from './face';
import { applyExpression, applyMouth, applyTargets, loadRig, type Rig } from './rig';
import { targets } from './targets';
import './styles.css';

export function createAvatar3d(container: HTMLElement): AvatarPlayer {
  const library = clipLibrary();
  container.classList.add('avatar3d-host');
  container.dataset.avatar = 'loading';
  const credit = document.createElement('div');
  credit.className = 'avatar-credit';
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  // Soft shadows: the hands shade the chest and the face, which is most of what makes a render read as a photo.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'avatar3d-canvas';
  container.append(renderer.domElement, credit);

  const scene = new THREE.Scene();
  // A portrait lens, as a camera filming an interpreter would use: flatters and flattens like a photo.
  const camera = new THREE.PerspectiveCamera(16, 1, 1, 4000);
  scene.background = studioBackdrop(container);
  // Soft studio light: a warm key, a cool fill, a rim to separate the hands from the background.
  // A soft studio around her: reflections and light from every side, as in a photo studio.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xf4f1ec, 0x4a4f5a, 0.25));
  const key = new THREE.DirectionalLight(0xfff3e6, 1.7);
  key.position.set(120, 380, 260);
  key.target.position.set(0, 120, 0);
  scene.add(key.target);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  // Units are centimetres; the box covers the upper body and the raised hands.
  Object.assign(key.shadow.camera, { left: -70, right: 70, top: 80, bottom: -80, near: 100, far: 700 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.9;
  key.shadow.radius = 4;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.35);
  fill.position.set(-220, 120, 160);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffffff, 1.0);
  rim.position.set(0, 220, -260);
  scene.add(rim);

  const finishing = cameraFinish(renderer, scene, camera);
  let rig: Rig | null = null;
  let pose: Pose = restPose();
  let run = 0;
  let request = 0;
  let frame = 0;
  let timer = 0;
  let finish: (() => void) | null = null;
  let destroyed = false;
  /** Kind of the sentence being signed, for the face (eyebrows, head). */
  let sentence: SentenceKind = 'statement';
  /** The word being mouthed: its visemes, when it started and how long its sign lasts. */
  let word: { visemes: string[]; start: number; duration: number } | null = null;
  const credits = new Set<string>(['Avatar: Microsoft Rocketbox (MIT)']);

  const ready = loadRig()
    .then((loaded) => {
      if (destroyed) return;
      rig = loaded;
      scene.add(loaded.root);
      // For tests and debugging, like the recognizer's window hooks.
      (window as unknown as { __pontAvatar3d?: unknown }).__pontAvatar3d = { rig: loaded, scene, camera, container };
      frameCamera();
      container.dataset.avatar = 'idle';
      paint();
    })
    .catch((error) => {
      console.error(error);
      container.dataset.avatar = 'error';
    });

  function frameCamera(): void {
    if (!rig) return;
    // Head to waist, as sign language needs: the signing space in front of the chest.
    const top = rig.eyeY * 1.09;
    const bottom = rig.chestY - (rig.eyeY - rig.chestY) * 0.7;
    const middle = (top + bottom) / 2;
    const height = top - bottom;
    const distance = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // A slight three-quarter view: the depth of the hands reads better than straight on.
    const angle = THREE.MathUtils.degToRad(9);
    camera.position.set(Math.sin(angle) * distance * 1.05, middle + height * 0.04, Math.cos(angle) * distance * 1.05);
    camera.lookAt(0, middle, 0);
  }

  function paint(): void {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    const canvas = renderer.domElement;
    if (canvas.width !== Math.round(width * renderer.getPixelRatio()) || canvas.height !== Math.round(height * renderer.getPixelRatio())) {
      renderer.setSize(width, height, false);
      finishing?.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    if (rig) {
      const now = performance.now();
      const face = EXPRESSIONS[sentence];
      const on = container.dataset.avatar === 'playing' ? 1 : 0;
      const shake = face.shake * on * Math.sin((now / 1000) * Math.PI * 2 * face.shakeHz);
      applyTargets(rig, targets(pose), now / 1000, { nod: face.nod * on, shake });
      applyExpression(rig, face.shapes, on);
      applyMouth(rig, word ? mouthAt(word.visemes, (now - word.start) / word.duration) : new Map());
    }
    if (finishing) finishing.render();
    else renderer.render(scene, camera);
  }

  // One render loop for everything: the player only changes `pose`. It also keeps the person breathing and
  // blinking while idle, and repaints when the textures arrive.
  let loopFrame = 0;
  const loop = () => {
    if (destroyed) return;
    paint();
    loopFrame = requestAnimationFrame(loop);
  };
  loopFrame = requestAnimationFrame(loop);

  const observer = new ResizeObserver(paint);
  observer.observe(container);

  function halt(): void {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    const done = finish;
    finish = null;
    done?.();
  }

  /** Per token: the visemes of its word and how long its sign lasts, filled by play(). */
  let mouthing = new Map<number, { visemes: string[]; start: number; duration: number }>();

  function animate(steps: Step[], onToken?: (index: number) => void, speed = 1): Promise<void> {
    halt();
    const mine = ++run;
    const started = performance.now();
    // Same rule as the shared player: 0.25x to 3x, anything else is 1x.
    const pace = Math.min(3, Math.max(0.25, Number.isFinite(speed) ? speed : 1));
    const length = totalMs(steps);
    let shown = -2;
    container.dataset.avatar = 'playing';
    return new Promise<void>((resolveDone) => {
      let settled = false;
      const end = () => {
        if (settled) return;
        settled = true;
        if (finish === end) finish = null;
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        if (mine === run) {
          container.dataset.avatar = 'idle';
          delete container.dataset.token;
        }
        resolveDone();
      };
      finish = end;
      const tick = () => {
        if (mine !== run) return;
        const at = poseAt(steps, (performance.now() - started) * pace);
        pose = at.pose;
        if (at.token !== shown) {
          shown = at.token;
          if (at.token >= 0) {
            container.dataset.token = String(at.token);
            onToken?.(at.token);
          }
          word = at.token >= 0 ? mouthing.get(at.token) ?? null : null;
          if (word) word = { ...word, start: performance.now(), duration: word.duration / pace };
        }
        if (at.done) end();
        else frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      timer = window.setTimeout(() => {
        if (mine !== run) return;
        pose = restPose();
        paint();
        end();
      }, length / pace + 400);
    });
  }

  return {
    async play(tokens: GlossToken[], options) {
      const mine = ++request;
      // Lane C may say what kind of sentence this is; otherwise guess it from the glosses.
      const said = (options as { sentence?: SentenceKind } | undefined)?.sentence;
      sentence = said && said in EXPRESSIONS ? said : guessKind(tokens.map((t) => t.label || t.id));
      await Promise.all([library.ready, ready]);
      const parts: Part[] = [];
      const gaps: number[] = [];
      const loaded = await Promise.all(
        tokens.map(async (token) => {
          const found = resolve(token, library.index);
          const refs = found.kind === 'sign' ? [found.ref] : found.kind === 'spell' ? found.refs : [];
          const clips = await Promise.all(refs.map((ref) => library.clip(ref).catch(() => null)));
          return { letter: found.kind === 'spell', clips: clips.filter((clip): clip is Clip => clip !== null) };
        }),
      );
      if (mine !== request) return;
      mouthing = new Map();
      loaded.forEach((entry, index) => {
        // Signs are mouthed; fingerspelled words are not (each letter is its own handshape).
        if (!entry.letter && entry.clips.length > 0) {
          const duration = entry.clips.reduce((sum, clip) => sum + (clip.count / clip.fps) * 1000, 0);
          mouthing.set(index, { visemes: visemes(tokens[index].label || tokens[index].id), start: 0, duration: Math.max(400, duration) });
        }
        if (entry.clips.length === 0) gaps.push(index);
        for (const clip of entry.clips) {
          parts.push(entry.letter ? letterPart(clip, index) : signPart(clip, index));
          if (clip.credit) credits.add(clip.credit);
        }
      });
      credit.textContent = [...credits].join(' / ');
      await animate(plan(clonePose(pose), parts, gaps), options?.onToken, options?.speed);
    },
    stop() {
      request++;
      void animate(plan(clonePose(pose), []));
    },
    has(glossId: string) {
      return resolve({ id: glossId, label: '' }, library.index).kind === 'sign';
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(loopFrame);
      request++;
      run++;
      halt();
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
      credit.remove();
      container.classList.remove('avatar3d-host');
      delete container.dataset.avatar;
      delete container.dataset.token;
    },
  };
}

/** A photographer's backdrop: dark grey-blue, lighter behind the head, so the hands stand out. */
function studioBackdrop(container: HTMLElement): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  if (g) {
    const palette = getComputedStyle(container);
    const r = g.createRadialGradient(256, 170, 20, 256, 230, 380);
    r.addColorStop(0, palette.getPropertyValue('--avatar-light').trim() || '#5a6270');
    r.addColorStop(0.55, palette.getPropertyValue('--avatar-mid').trim() || '#333a46');
    r.addColorStop(1, palette.getPropertyValue('--avatar-dark').trim() || '#1b1f27');
    g.fillStyle = r;
    g.fillRect(0, 0, 512, 512);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const GRAIN = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - dot(d, d) * 0.55;            // lens vignette
      c.rgb += (hash(vUv * 1000.0) - 0.5) * 0.022; // film grain: kills the clean CG look
      gl_FragColor = c;
    }`,
};

/**
 * Ambient occlusion (the dark where fingers touch, under the arms, at the neck), then tone mapping, then
 * vignette and grain. Null when the GPU cannot do it: the plain render still works.
 */
function cameraFinish(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  try {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 6, distanceExponent: 1.5, thickness: 4, scale: 1.2, samples: 12 });
    ao.blendIntensity = 0.85;
    composer.addPass(ao);
    composer.addPass(new OutputPass());
    const grain = new ShaderPass(GRAIN);
    composer.addPass(grain);
    return {
      setSize: (w: number, h: number) => composer.setSize(w, h),
      render: () => {
        grain.uniforms.time.value = (performance.now() / 1000) % 100;
        composer.render();
      },
    };
  } catch {
    return null;
  }
}
