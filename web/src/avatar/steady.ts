/**
 * Lane B: a 3D hand that turns as a hand does.
 *
 * A figure with bones needs the hand's orientation, and the 21 points of a clip give it only
 * through three of them. Two things made the figure's hand whip round:
 * - one frame where the tracker read the palm the other way round, or flat;
 * - going from one sign to the next point by point in straight lines, which squeezes a hand
 *   that turns over into nothing halfway and leaves no orientation at all.
 * Here the hand is taken as what it is, a shape that turns about the wrist: stray frames are
 * dropped, the turning is evened out, and between two hands the shape and the turn are blended
 * apart.
 */
const HAND_VALUES = 63;
const INDEX = 5 * 3;
const MIDDLE = 9 * 3;
const LITTLE = 17 * 3;

/** A rotation as x, y, z, w. */
type Quat = [number, number, number, number];
type Vec = [number, number, number];

function sub(track: ArrayLike<number>, a: number, b: number): Vec {
  return [track[a] - track[b], track[a + 1] - track[b + 1], track[a + 2] - track[b + 2]];
}

function unit(v: Vec): Vec | null {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 1e-6 ? [v[0] / n, v[1] / n, v[2] / n] : null;
}

function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The rotation whose axes are the three given ones (unit and at right angles). */
function fromAxes(x: Vec, y: Vec, z: Vec): Quat {
  const trace = x[0] + y[1] + z[2];
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  return q;
}

function rotate(q: Quat, v: Vec): Vec {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

function conjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

function dot(a: Quat, b: Quat): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

/** The angle between two orientations, in radians. */
export function turnBetween(a: Quat, b: Quat): number {
  return 2 * Math.acos(Math.min(1, Math.abs(dot(a, b))));
}

function slerp(a: Quat, b: Quat, k: number): Quat {
  let d = dot(a, b);
  const sign = d < 0 ? -1 : 1;
  d = Math.abs(d);
  let wa = 1 - k;
  let wb = k;
  if (d < 0.9995) {
    const angle = Math.acos(d);
    wa = Math.sin((1 - k) * angle) / Math.sin(angle);
    wb = Math.sin(k * angle) / Math.sin(angle);
  }
  const q: Quat = [0, 1, 2, 3].map((i) => wa * a[i] + sign * wb * b[i]) as Quat;
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/**
 * How the hand is turned: the palm from the wrist to the middle knuckle, and the knuckles
 * across it. null when there is no hand in these points or they lie in one line.
 */
export function handFrame(track: ArrayLike<number>, at = 0): Quat | null {
  const along = unit(sub(track, at + MIDDLE, at));
  if (!along) return null;
  const knuckles = sub(track, at + LITTLE, at + INDEX);
  const lean = knuckles[0] * along[0] + knuckles[1] * along[1] + knuckles[2] * along[2];
  const across = unit([knuckles[0] - along[0] * lean, knuckles[1] - along[1] * lean, knuckles[2] - along[2] * lean]);
  if (!across || Math.hypot(...knuckles) < 1e-6) return null;
  return fromAxes(along, across, cross(along, across));
}

/**
 * Blends two 3D hands (21 points each, measured from the wrist): the shape goes in straight
 * lines in the hand's own frame, and the hand turns from one orientation to the other.
 */
export function blendHand3d(a: ArrayLike<number>, b: ArrayLike<number>, k: number, out: Float32Array): void {
  const fa = handFrame(a);
  const fb = handFrame(b);
  if (!fa || !fb) {
    for (let i = 0; i < HAND_VALUES; i++) out[i] = a[i] + (b[i] - a[i]) * k;
    return;
  }
  const [ia, ib, turn] = [conjugate(fa), conjugate(fb), slerp(fa, fb, k)];
  for (let i = 0; i < HAND_VALUES; i += 3) {
    const la = rotate(ia, [a[i] - a[0], a[i + 1] - a[1], a[i + 2] - a[2]]);
    const lb = rotate(ib, [b[i] - b[0], b[i + 1] - b[1], b[i + 2] - b[2]]);
    const p = rotate(turn, [la[0] + (lb[0] - la[0]) * k, la[1] + (lb[1] - la[1]) * k, la[2] + (lb[2] - la[2]) * k]);
    out[i] = a[0] + (b[0] - a[0]) * k + p[0];
    out[i + 1] = a[1] + (b[1] - a[1]) * k + p[1];
    out[i + 2] = a[2] + (b[2] - a[2]) * k + p[2];
  }
}

// Frames looked at on each side to tell a stray reading from a turn that stays.
const REACH = 2;
// Weights of the neighbours when the turning is evened out.
const EVEN = [1, 2, 3, 2, 1];
// The fastest a wrist turns, in radians a second: quicker than that is the tracker changing its mind.
const FASTEST = (900 * Math.PI) / 180;

/**
 * Steadies how a hand turns along a clip, in place. A frame that turns away from its
 * neighbours and comes back is a misreading: it takes the orientation that agrees best with
 * the frames around it. Then the turning is evened out over a fifth of a second and held to
 * the speed of a wrist. The shape of the hand in each frame, fingers included, is kept.
 */
export function steadyHand(track: Float32Array, count: number, fps = 25): void {
  const read: (Quat | null)[] = [];
  for (let i = 0; i < count; i++) read.push(handFrame(track, i * HAND_VALUES));

  // The orientation its neighbours agree on most.
  const agreed: (Quat | null)[] = read.map((own, i) => {
    if (!own) return null;
    let best = own;
    let least = Infinity;
    for (let c = Math.max(0, i - REACH); c <= Math.min(count - 1, i + REACH); c++) {
      const candidate = read[c];
      if (!candidate) continue;
      let apart = 0;
      for (let o = Math.max(0, i - REACH); o <= Math.min(count - 1, i + REACH); o++) {
        const other = read[o];
        if (other) apart += turnBetween(candidate, other);
      }
      // Its own reading wins a tie: a steady turn is left as it was.
      if (apart < least - 1e-9 || (c === i && apart <= least + 1e-9)) {
        least = apart;
        best = candidate;
      }
    }
    return best;
  });

  const most = FASTEST / Math.max(1, fps);
  let shown: Quat | null = null;
  for (let i = 0; i < count; i++) {
    const own = read[i];
    const centre = agreed[i];
    if (!own || !centre) {
      shown = null;
      continue;
    }
    const sum: Quat = [0, 0, 0, 0];
    for (let o = -REACH; o <= REACH; o++) {
      const other = agreed[Math.min(count - 1, Math.max(0, i + o))];
      if (!other) continue;
      const sign = dot(other, centre) < 0 ? -1 : 1;
      for (let c = 0; c < 4; c++) sum[c] += sign * EVEN[o + REACH] * other[c];
    }
    const n = Math.hypot(...sum);
    if (n < 1e-6) continue;
    let even: Quat = [sum[0] / n, sum[1] / n, sum[2] / n, sum[3] / n];
    if (shown) {
      const turn = turnBetween(shown, even);
      if (turn > most) even = slerp(shown, even, most / turn);
    }
    shown = even;
    const back = conjugate(own);
    const at = i * HAND_VALUES;
    for (let p = 3; p < HAND_VALUES; p += 3) {
      const local = rotate(back, [track[at + p] - track[at], track[at + p + 1] - track[at + 1], track[at + p + 2] - track[at + 2]]);
      const turned = rotate(even, local);
      track[at + p] = track[at] + turned[0];
      track[at + p + 1] = track[at + 1] + turned[1];
      track[at + p + 2] = track[at + 2] + turned[2];
    }
  }
}
