/**
 * Lane A: the realistic 3D signer (Microsoft Rocketbox Male_Adult_08, MIT) and how to pose its bones.
 *
 * Bones are aimed: each bone is turned so that the direction to its child matches the target direction.
 * That works with any rest pose (Rocketbox rests in an A pose) and any bone axes.
 */
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { solveArm, type Side, type Targets, type Vec } from './targets';

const BASE = `${import.meta.env.BASE_URL ?? '/'}avatar3d/`;

/** Rocketbox (3ds Max Biped) bone names. Finger0 is the thumb; FingerN, FingerN1, FingerN2 its 3 bones. */
const SIDE_LETTER: Record<Side, string> = { left: 'L', right: 'R' };

interface Chain {
  bone: THREE.Bone;
  child: THREE.Object3D;
}

interface SideRig {
  upperArm: Chain;
  lowerArm: Chain;
  hand: THREE.Bone;
  /** [finger][segment] */
  fingers: Chain[][];
  /** Rest knuckles of the middle, index and little finger, for the palm frame. */
  middle: THREE.Bone;
  index: THREE.Bone;
  little: THREE.Bone;
  contactPoints: THREE.Object3D[];
}

export interface Rig {
  root: THREE.Object3D;
  head: THREE.Bone | null;
  neck: THREE.Bone | null;
  sides: Record<Side, SideRig>;
  rest: Map<THREE.Bone, THREE.Quaternion>;
  /** Mesh with facial blend shapes, if any. */
  face: THREE.Mesh | null;
  chest: THREE.Bone | null;
  pelvis: THREE.Bone | null;
  /** Last pose shown, per bone, for smoothing; and when it was shown. */
  shown: Map<THREE.Bone, THREE.Quaternion>;
  shownAt: number;
  /** How fast each bone may follow its goal (1/s), and how far it may turn from rest (radians). */
  speed: Map<THREE.Bone, number>;
  limit: Map<THREE.Bone, number>;
  /** Height of the eyes and of the chest, for the camera. */
  eyeY: number;
  chestY: number;
}

function findBone(root: THREE.Object3D, ...names: string[]): THREE.Bone | null {
  const wanted = names.map((n) => n.toLowerCase().replace(/[\s_]/g, ''));
  let found: THREE.Bone | null = null;
  root.traverse((o) => {
    if (found || !(o as THREE.Bone).isBone) return;
    const n = o.name.toLowerCase().replace(/[\s_]/g, '');
    if (wanted.some((w) => n.endsWith(w))) found = o as THREE.Bone;
  });
  return found;
}

function need(root: THREE.Object3D, ...names: string[]): THREE.Bone {
  const b = findBone(root, ...names);
  if (!b) throw new Error(`avatar3d: bone ${names[0]} not found`);
  return b;
}

function sideRig(root: THREE.Object3D, side: Side): SideRig {
  const s = SIDE_LETTER[side];
  const upper = need(root, `Bip01 ${s} UpperArm`);
  const fore = need(root, `Bip01 ${s} Forearm`);
  const hand = need(root, `Bip01 ${s} Hand`);
  const finger = (f: number, k: number) => need(root, `Bip01 ${s} Finger${f}${k === 0 ? '' : k}`);
  const fingers = [0, 1, 2, 3, 4].map((f) =>
    [0, 1, 2].map((k) => {
      const bone = finger(f, k);
      // The last bone has a "Nub" child in Biped rigs; otherwise make a virtual tip along the bone.
      const child = bone.children.find((c) => (c as THREE.Bone).isBone) ?? virtualTip(bone);
      return { bone, child };
    }),
  );
  const middle = finger(2, 0);
  const index = finger(1, 0);
  const little = finger(4, 0);
  return {
    upperArm: { bone: upper, child: fore },
    lowerArm: { bone: fore, child: hand },
    hand,
    fingers,
    middle,
    index,
    little,
    contactPoints: [hand, index, middle, little, ...fingers.map(chain => chain[2].child)],
  };
}

function virtualTip(bone: THREE.Bone): THREE.Object3D {
  const tip = new THREE.Object3D();
  const parent = bone.parent as THREE.Object3D;
  const offset = bone.position.clone();
  tip.position.copy(offset.lengthSq() > 0 ? offset.multiplyScalar(0.7) : new THREE.Vector3(1, 0, 0));
  // Same offset as the bone has from its parent, applied from the bone: a phalanx about as long as the previous one.
  if (parent) tip.position.applyQuaternion(new THREE.Quaternion().copy(bone.quaternion).invert());
  bone.add(tip);
  return tip;
}

function texture(loader: THREE.TextureLoader, name: string, color = false): THREE.Texture {
  const t = loader.load(BASE + name);
  t.flipY = true;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Skin lets light through: where a surface turns away from the light, real skin glows red instead of going
 * grey. This wraps the diffuse light past the terminator and tints it, only on skin-coloured texels.
 */
function skinShading(material: THREE.MeshPhysicalMaterial, hair = false): void {
  material.onBeforeCompile = (shader) => {
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `float nlRaw = dot( geometryNormal, directLight.direction );
	float wrapNL = saturate( ( nlRaw + 0.45 ) / 1.45 );
	vec3 dc = material.diffuseColor;
	float skin = smoothstep( 0.04, 0.14, dc.r - dc.b ) * smoothstep( 0.08, 0.2, dc.r );
	vec3 scatter = vec3( 1.0, 0.38, 0.25 ) * ( wrapNL - dotNL ) * 0.55;
	vec3 irradiance = ( dotNL + skin * scatter ) * directLight.color;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', chunk);
    if (hair) {
      // Hair is painted on the head texture: dark texels. Keep it matte, without the skin's oil sheen and
      // clear coat, or it reads as a plastic helmet.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
	float texLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	float hairMask = 1.0 - smoothstep( 0.05, 0.14, texLum );
	material.roughness = mix( material.roughness, 0.82, hairMask );
	#ifdef USE_CLEARCOAT
		material.clearcoat *= 1.0 - hairMask;
	#endif
	#ifdef USE_SHEEN
		material.sheenColor *= 1.0 - hairMask;
	#endif`,
      );
    }
  };
  material.customProgramCacheKey = () => (hair ? 'pont-skin-hair' : 'pont-skin');
}

/**
 * The body texture with the Aina Hack logo printed on the chest of the T-shirt. The logo is vector (SVG), so
 * it is drawn sharp at the texture's full resolution. Until it is ready the plain texture is shown.
 */
function shirtWithLogo(): THREE.Texture {
  // One texture, written once: the body texture with the logo already on it. (Loading the plain image with
  // TextureLoader and swapping in the canvas raced: when the image arrived last it wiped the logo.)
  const printed = new THREE.Texture();
  printed.colorSpace = THREE.SRGBColorSpace;
  printed.anisotropy = 8;
  const load = (src: string) =>
    new Promise<HTMLImageElement | null>((ok) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => ok(img);
      img.onerror = () => ok(null);
      img.src = src;
    });
  void Promise.all([load(BASE + 'body_color.jpg'), load(BASE + 'aina-hack.svg')]).then(async ([body, logo]) => {
    if (!body) return;
    const canvas = document.createElement('canvas');
    canvas.width = body.naturalWidth;
    canvas.height = body.naturalHeight;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.drawImage(body, 0, 0);
    if (logo) {
      await logo.decode().catch(() => undefined);
      // Left side of the chest, beside the zip (Female_Adult_12's UV layout), upright, as on the real jacket.
      const w = canvas.width * 0.062;
      const h = (w * (logo.naturalHeight || 660)) / (logo.naturalWidth || 1280);
      g.drawImage(logo, canvas.width * 0.562 - w / 2, canvas.height * 0.598 - h / 2, w, h);
    }
    printed.image = canvas;
    printed.needsUpdate = true;
  });
  return printed;
}

/** Height (model cm) under which the body model's own skin is kept, at the base of the neck. */
const NECK_CUT = 143;

function dress(root: THREE.Object3D, keep: 'all' | 'body' | 'head' = 'all'): THREE.Mesh | null {
  const loader = new THREE.TextureLoader();
  // Relief from the normal maps, kept gentle: strong values read as plastic. Skin has a faint velvet sheen
  // and a soft sheen of oil on the face; cloth has none.
  const relief = new THREE.Vector2(0.55, 0.55);
  // The body texture is mostly clothes: no sheen there (it would turn black cloth brown); the skin of the
  // arms and hands gets its warmth from skinShading().
  const body = new THREE.MeshPhysicalMaterial({
    map: shirtWithLogo(),
    normalMap: texture(loader, 'body_normal.jpg'),
    normalScale: relief,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.18,
    // The inside of the hoodie shows at the open neck: draw it as the lining instead of a hole.
    side: THREE.DoubleSide,
  });
  const head = new THREE.MeshPhysicalMaterial({
    map: texture(loader, 'head_color.jpg', true),
    normalMap: texture(loader, 'head_normal.jpg'),
    normalScale: relief,
    roughness: 0.5,
    metalness: 0,
    sheen: 0.45,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xffcfc0),
    clearcoat: 0.08,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.5,
  });
  skinShading(body);
  skinShading(head, true);
  // Eyelashes, eyebrows and hair strands: colour and alpha come from the same RGBA texture.
  const opacity = new THREE.MeshStandardMaterial({
    map: texture(loader, 'opacity.png', true),
    transparent: true,
    alphaTest: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
    roughness: 0.7,
  });
  let face: THREE.Mesh | null = null;
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Rocketbox materials are named <id>_body, <id>_head and <id>_opacity.
    const pick = (m: THREE.Material) => {
      const n = m.name.toLowerCase();
      if (n.endsWith('opacity')) return opacity;
      if (n.endsWith('head')) return head;
      return body;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(pick) : pick(mesh.material);
    // The body model keeps its clothes and hands, plus its own skin inside the hoodie's V neck (its head
    // triangles below the neck), which fits the neckline exactly. The head model keeps its head and hair.
    if (keep !== 'all' && Array.isArray(mesh.material)) {
      const materials = mesh.material;
      const g = mesh.geometry as THREE.BufferGeometry;
      if (keep === 'head') {
        g.groups = g.groups.filter((gr) => materials[gr.materialIndex ?? 0] !== body);
      } else {
        const chest = new THREE.MeshPhysicalMaterial({
          map: texture(loader, 'chest_color.jpg', true),
          roughness: 0.55,
          metalness: 0,
          sheen: 0.3,
          sheenRoughness: 0.6,
          sheenColor: new THREE.Color(0xffcfc0),
          envMapIntensity: 0.5,
        });
        skinShading(chest);
        const chestIndex = materials.length;
        mesh.material = [...materials, chest];
        const z = g.getAttribute('position');
        const kept: { start: number; count: number; materialIndex: number }[] = [];
        for (const gr of g.groups) {
          if (materials[gr.materialIndex ?? 0] === body) {
            kept.push({ start: gr.start, count: gr.count, materialIndex: gr.materialIndex ?? 0 });
          } else if (materials[gr.materialIndex ?? 0] === head) {
            // Non-indexed: every 3 vertices are a triangle. Keep runs of triangles below the neck.
            for (let t = gr.start; t < gr.start + gr.count; t += 3) {
              const low = Math.max(z.getZ(t), z.getZ(t + 1), z.getZ(t + 2)) < NECK_CUT;
              const last = kept[kept.length - 1];
              if (!low) continue;
              if (last && last.materialIndex === chestIndex && last.start + last.count === t) last.count += 3;
              else kept.push({ start: t, count: 3, materialIndex: chestIndex });
            }
          }
        }
        g.clearGroups();
        for (const k of kept) g.addGroup(k.start, k.count, k.materialIndex);
      }
    }
    if (mesh.morphTargetDictionary && Object.keys(mesh.morphTargetDictionary).length > 0) face = mesh;
  });
  return face;
}

function skinnedMesh(root: THREE.Object3D): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  root.traverse((o) => {
    if (!found && (o as THREE.SkinnedMesh).isSkinnedMesh) found = o as THREE.SkinnedMesh;
  });
  return found;
}

/**
 * The person is two Rocketbox characters on one skeleton: the body (clothes, arms, hands) of avatar.fbx and
 * the head (face, hair, facial blend shapes) of head.fbx. Both use the same Biped skeleton, so the head mesh
 * is simply bound to the body's bones by name.
 */
async function assemble(): Promise<{ root: THREE.Object3D; face: THREE.Mesh | null }> {
  // The FBX files reference the original TGA textures. dress() applies the bundled JPEG/PNG materials.
  const manager = new THREE.LoadingManager();
  const placeholder = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  manager.setURLModifier((url) => /\.tga$/i.test(url) ? placeholder : url);
  const loader = new FBXLoader(manager);
  const [root, headRoot] = await Promise.all([
    loader.loadAsync(BASE + 'avatar.fbx'),
    loader.loadAsync(BASE + 'head.fbx').catch(() => null),
  ]);
  if (!headRoot) return { root, face: dress(root) };
  dress(root, 'body');
  const face = dress(headRoot, 'head');
  const body = skinnedMesh(root);
  const head = skinnedMesh(headRoot);
  if (!body || !head || !body.parent) return { root, face: dress(root) };
  const byName = new Map<string, THREE.Bone>();
  for (const bone of body.skeleton.bones) byName.set(bone.name, bone);
  const bones = head.skeleton.bones.map((b) => byName.get(b.name) ?? b);
  head.bind(new THREE.Skeleton(bones, head.skeleton.boneInverses), head.bindMatrix);
  body.parent.add(head);
  return { root, face: face ?? head };
}

export async function loadRig(): Promise<Rig> {
  const { root, face } = await assemble();
  root.updateMatrixWorld(true);
  const rest = new Map<THREE.Bone, THREE.Quaternion>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) rest.set(o as THREE.Bone, o.quaternion.clone());
  });
  const head = findBone(root, 'Bip01 Head');
  const neck = findBone(root, 'Bip01 Neck');
  const chest = findBone(root, 'Bip01 Spine2', 'Bip01 Spine1');
  const pelvis = findBone(root, 'Bip01 Pelvis');
  const y = (o: THREE.Object3D | null, fallback: number) =>
    o ? o.getWorldPosition(new THREE.Vector3()).y : fallback;
  const headY = y(head, 160);
  const sides = { left: sideRig(root, 'left'), right: sideRig(root, 'right') };
  // Bigger bones move slower: arms like a body, fingers quick but never instant.
  const speed = new Map<THREE.Bone, number>();
  const limit = new Map<THREE.Bone, number>();
  const deg = THREE.MathUtils.degToRad;
  for (const s of Object.values(sides)) {
    speed.set(s.upperArm.bone, 18);
    speed.set(s.lowerArm.bone, 20);
    speed.set(s.hand, 22);
    limit.set(s.hand, deg(100));
    s.fingers.forEach((chain, f) =>
      chain.forEach((link, k) => {
        speed.set(link.bone, 26);
        // A finger joint bends up to ~95°; the thumb base and the knuckles a bit less.
        limit.set(link.bone, deg(f === 0 ? (k === 0 ? 60 : 75) : k === 0 ? 90 : 100));
      }),
    );
  }
  return {
    root,
    head,
    neck,
    sides,
    rest,
    face,
    chest,
    pelvis,
    shown: new Map(),
    shownAt: -1,
    speed,
    limit,
    eyeY: headY + 0.06 * headY,
    chestY: y(chest, headY * 0.8),
  };
}

// --- Posing ---------------------------------------------------------------------------------

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pw = new THREE.Quaternion();
const _bw = new THREE.Quaternion();

/** Turns bone so that the direction bone -> child points along target (world space). */
function aim(bone: THREE.Bone, child: THREE.Object3D, target: Vec, weight = 1): void {
  bone.updateWorldMatrix(true, false);
  child.updateWorldMatrix(false, false);
  const from = bone.getWorldPosition(_a);
  const to = child.getWorldPosition(_b).sub(from).normalize();
  const goal = new THREE.Vector3(target[0], target[1], target[2]).normalize();
  if (!Number.isFinite(goal.x) || to.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(to, goal);
  if (weight < 1) _q.slerp(new THREE.Quaternion(), 1 - weight);
  // world rotation of the bone -> rotate -> back to the parent's space
  bone.getWorldQuaternion(_bw);
  (bone.parent as THREE.Object3D).getWorldQuaternion(_pw);
  bone.quaternion.copy(_pw.invert().multiply(_q).multiply(_bw));
  bone.updateMatrixWorld(true);
}

/** Turns the hand so that its rest palm frame matches forward/across. */
function orientHand(rig: SideRig, forward: Vec, across: Vec): void {
  const hand = rig.hand;
  hand.updateMatrixWorld(true);
  const w = hand.getWorldPosition(new THREE.Vector3());
  const mid = rig.middle.getWorldPosition(new THREE.Vector3()).sub(w).normalize();
  const acr = rig.little.getWorldPosition(new THREE.Vector3()).sub(rig.index.getWorldPosition(new THREE.Vector3()));
  const basis = (f: THREE.Vector3, a: THREE.Vector3) => {
    const n = new THREE.Vector3().crossVectors(f, a).normalize();
    const a2 = new THREE.Vector3().crossVectors(n, f).normalize();
    return new THREE.Matrix4().makeBasis(f, a2, n);
  };
  const now = basis(mid, acr.normalize());
  const goal = basis(new THREE.Vector3(...forward).normalize(), new THREE.Vector3(...across).normalize());
  const delta = new THREE.Quaternion().setFromRotationMatrix(goal.multiply(now.invert()));
  if (!Number.isFinite(delta.w)) return;
  hand.getWorldQuaternion(_bw);
  (hand.parent as THREE.Object3D).getWorldQuaternion(_pw);
  hand.quaternion.copy(_pw.invert().multiply(delta).multiply(_bw));
  hand.updateMatrixWorld(true);
}

/** Small movements of someone alive: breathing, blinking, the head never quite still. */
function idle(rig: Rig, seconds: number): void {
  const breath = Math.sin((seconds * Math.PI * 2) / 4.2);
  if (rig.chest) rig.chest.quaternion.multiply(_q.setFromEuler(new THREE.Euler(breath * 0.012, 0, 0)));
  if (rig.neck) {
    const sway = new THREE.Euler(Math.sin(seconds * 0.7) * 0.01, Math.sin(seconds * 0.43) * 0.015, 0);
    rig.neck.quaternion.multiply(_q.setFromEuler(sway));
  }
  const face = rig.face;
  if (!face?.morphTargetDictionary || !face.morphTargetInfluences) return;
  // A blink about every 3.5 s, 140 ms long, at slightly irregular times.
  const cycle = 3.5 + Math.sin(Math.floor(seconds / 3.5) * 12.9898) * 0.8;
  const phase = seconds % cycle;
  const blink = phase < 0.14 ? Math.sin((phase / 0.14) * Math.PI) : 0;
  for (const name of ['AK_09_EyeBlinkLeft', 'AK_10_EyeBlinkRight']) {
    const i = face.morphTargetDictionary[`blendShape1.${name}`];
    if (i !== undefined) face.morphTargetInfluences[i] = blink;
  }
}

/** Sets the face of the sentence (brows, eyes) and eases every other expression shape back to 0. */
export function applyExpression(rig: Rig, shapes: Record<string, number>, amount: number): void {
  const face = rig.face;
  if (!face?.morphTargetDictionary || !face.morphTargetInfluences) return;
  for (const [name, i] of Object.entries(face.morphTargetDictionary)) {
    const short = name.slice(name.indexOf('.') + 1);
    if (!short.startsWith('AK_') || short.startsWith('AK_09') || short.startsWith('AK_10')) continue;
    const goal = (shapes[short] ?? 0) * amount;
    face.morphTargetInfluences[i] += (goal - face.morphTargetInfluences[i]) * 0.15;
  }
}

/** Sets the mouth blend shapes; every viseme not given goes back to 0. */
export function applyMouth(rig: Rig, weights: Map<string, number>): void {
  const face = rig.face;
  if (!face?.morphTargetDictionary || !face.morphTargetInfluences) return;
  for (const [name, i] of Object.entries(face.morphTargetDictionary)) {
    if (!name.includes('AA_VI_')) continue;
    const short = name.slice(name.indexOf('AA_VI_'));
    const goal = weights.get(short) ?? 0;
    // Ease towards the goal so the lips never jump.
    face.morphTargetInfluences[i] += (goal - face.morphTargetInfluences[i]) * 0.35;
  }
}

/** Points the rig: arms, then hands, then fingers, each after its parent has moved. */
export function applyTargets(rig: Rig, t: Targets, seconds = 0, headExtra = { nod: 0, shake: 0 }): void {
  for (const [bone, q] of rig.rest) bone.quaternion.copy(q);
  idle(rig, seconds);
  if (rig.neck && (headExtra.nod || headExtra.shake)) {
    rig.neck.quaternion.multiply(_q.setFromEuler(new THREE.Euler(headExtra.nod, headExtra.shake, 0)));
  }
  rig.root.updateMatrixWorld(true);
  if (rig.head) {
    const e = new THREE.Euler(t.head.pitch, t.head.yaw, -t.head.roll, 'YXZ');
    rig.head.quaternion.multiply(new THREE.Quaternion().setFromEuler(e));
  }
  for (const side of ['left', 'right'] as const) {
    const s = rig.sides[side];
    aim(s.upperArm.bone, s.upperArm.child, t.upperArm[side]);
    aim(s.lowerArm.bone, s.lowerArm.child, t.lowerArm[side]);
    const hand = t.hand[side];
    if (!hand) continue;
    orientHand(s, hand.forward, hand.across);
    s.fingers.forEach((chain, f) =>
      chain.forEach((link, k) => aim(link.bone, link.child, hand.fingers[f][k], f === 0 && k === 0 ? 0.6 : 1)),
    );
  }
  settle(rig, seconds);
  rig.root.updateMatrixWorld(true);
  keepHandsInFront(rig);
}

const _center = new THREE.Vector3();
const _point = new THREE.Vector3();
const _wrist = new THREE.Vector3();
const _elbow = new THREE.Vector3();
const _shoulder = new THREE.Vector3();
const _palm = new THREE.Quaternion();

/** Check the displayed bones again after smoothing using the avatar's own torso and arm lengths. */
function keepHandsInFront(rig: Rig): void {
  if (!rig.chest || !rig.pelvis) return;
  _center.setFromMatrixPosition(rig.sides.left.upperArm.bone.matrixWorld);
  _point.setFromMatrixPosition(rig.sides.right.upperArm.bone.matrixWorld);
  const width = _center.distanceTo(_point);
  if (width < 1e-6) return;
  _center.lerp(_point, 0.5);
  const top = _center.y - 0.04 * width;
  const bottom = _point.setFromMatrixPosition(rig.pelvis.matrixWorld).y + 0.04 * width;
  const frontCenter = _point.setFromMatrixPosition(rig.chest.matrixWorld).z;
  for (const side of ['left', 'right'] as const) {
    const s = rig.sides[side];
    let lift = 0;
    for (const joint of s.contactPoints) {
      _point.setFromMatrixPosition(joint.matrixWorld);
      const x = (_point.x - _center.x) / (0.48 * width);
      const y = Math.max(bottom - _point.y, _point.y - top, 0) / (0.17 * width);
      const radiusSq = x * x + y * y;
      if (radiusSq < 1) {
        const front = frontCenter + 0.39 * width * Math.sqrt(1 - radiusSq);
        lift = Math.max(lift, front - _point.z);
      }
    }
    if (lift < 1e-4 * width) continue;

    _shoulder.setFromMatrixPosition(s.upperArm.bone.matrixWorld);
    _elbow.setFromMatrixPosition(s.lowerArm.bone.matrixWorld);
    _wrist.setFromMatrixPosition(s.hand.matrixWorld);
    const upper = _shoulder.distanceTo(_elbow);
    const fore = _elbow.distanceTo(_wrist);
    _elbow.sub(_shoulder).normalize();
    _wrist.z += lift;
    const goal = solveArm(_shoulder.toArray(), _wrist.toArray(), _elbow.toArray(), true, upper, fore);

    // Keep the displayed palm orientation and finger shape when moving the arm.
    s.hand.getWorldQuaternion(_palm);
    aim(s.upperArm.bone, s.upperArm.child, goal.upper);
    aim(s.lowerArm.bone, s.lowerArm.child, goal.fore);
    s.hand.parent!.getWorldQuaternion(_pw).invert();
    s.hand.quaternion.copy(_pw.multiply(_palm));
    s.hand.updateMatrixWorld(true);
    for (const bone of [s.upperArm.bone, s.lowerArm.bone, s.hand]) {
      rig.shown.get(bone)?.copy(bone.quaternion);
    }
  }
}

const _r = new THREE.Quaternion();

/**
 * Anatomy and inertia. Each joint stays within how far it can turn from rest, then moves towards its goal
 * like a damped muscle: no jumps when a hand appears or a clip ends, no trembling from noisy tracking.
 */
function settle(rig: Rig, seconds: number): void {
  const dt = rig.shownAt < 0 ? 1 : Math.min(0.1, Math.max(0, seconds - rig.shownAt));
  rig.shownAt = seconds;
  for (const [bone, rest] of rig.rest) {
    const max = rig.limit.get(bone);
    if (max !== undefined) {
      const angle = rest.angleTo(bone.quaternion);
      if (angle > max) bone.quaternion.copy(_r.copy(rest).slerp(bone.quaternion, max / angle));
    }
    const rate = rig.speed.get(bone);
    const last = rig.shown.get(bone);
    if (rate !== undefined && last && dt < 1) {
      bone.quaternion.copy(last.slerp(bone.quaternion, 1 - Math.exp(-rate * dt)));
    }
    if (rate !== undefined) rig.shown.set(bone, bone.quaternion.clone());
  }
}
