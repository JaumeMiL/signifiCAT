import { BODY, type Pose } from './pose';

const COLOURS = {
  cloth: '#22384f',
  sleeve: '#2b4763',
  edge: '#0a1119',
  skin: '#ffd3a1',
  skinShade: '#e8b785',
  skinEdge: '#8f5f36',
  hair: '#2a2019',
  face: '#3a2a20',
};

// Points of a hand: the palm outline and each finger from its base to its tip.
const PALM = [0, 1, 5, 9, 13, 17];
const FINGERS = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

/** Width and height of the scene in body units, and where the shoulder line sits. */
const VIEW = { width: 3.3, height: 3.25, shoulders: 0.42 };

export function drawAvatar(ctx: CanvasRenderingContext2D, width: number, height: number, pose: Pose): void {
  const scale = Math.min(width / VIEW.width, height / VIEW.height);
  const originX = width / 2;
  const originY = height * VIEW.shoulders;
  const X = (x: number) => originX + x * scale;
  const Y = (y: number) => originY + y * scale;
  const point = (index: number): [number, number] => [pose.body[index * 2], pose.body[index * 2 + 1]];

  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const [lsx, lsy] = point(BODY.leftShoulder);
  const [rsx, rsy] = point(BODY.rightShoulder);
  const [lex, ley] = point(BODY.leftEar);
  const [rex, rey] = point(BODY.rightEar);

  // Torso: a dark plain top, as interpreters wear, so that the hands stand out.
  ctx.beginPath();
  ctx.moveTo(X(lsx - 0.02), Y(lsy + 0.02));
  ctx.lineTo(X(rsx + 0.02), Y(rsy + 0.02));
  ctx.lineTo(X(-0.44), Y(2.4));
  ctx.lineTo(X(0.44), Y(2.4));
  ctx.closePath();
  ctx.fillStyle = COLOURS.cloth;
  ctx.strokeStyle = COLOURS.cloth;
  ctx.lineWidth = 0.26 * scale;
  ctx.stroke();
  ctx.fill();

  // Neck and head.
  // Halfway between the ears and the nose: when the signer turns the head the ears' midpoint
  // drifts away from the face, and the eyes would end up outside the outline.
  const headX = ((lex + rex) / 2 + point(BODY.nose)[0]) / 2;
  const headY = (ley + rey) / 2 - 0.04;
  // Within limits: the ears come closer together when the head turns, and the head must not shrink.
  const headRx = Math.min(0.3, Math.max(0.235, Math.abs(lex - rex) * 0.62));
  const headRy = headRx * 1.27;
  ctx.strokeStyle = COLOURS.skinShade;
  ctx.lineWidth = 0.2 * scale;
  ctx.beginPath();
  ctx.moveTo(X((lsx + rsx) / 2), Y((lsy + rsy) / 2 - 0.06));
  ctx.lineTo(X(headX), Y(headY + headRy * 0.6));
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(X(headX), Y(headY), headRx * scale, headRy * scale, 0, 0, Math.PI * 2);
  ctx.fillStyle = COLOURS.skin;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = COLOURS.hair;
  ctx.beginPath();
  ctx.ellipse(X(headX), Y(headY - headRy * 0.78), headRx * 1.25 * scale, headRy * 0.62 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(X(headX), Y(headY), headRx * scale, headRy * scale, 0, 0, Math.PI * 2);
  ctx.strokeStyle = COLOURS.skinEdge;
  ctx.lineWidth = Math.max(1.5, 0.012 * scale);
  ctx.stroke();

  // Face: eyes, brows and mouth follow the signer's own, and never leave the head.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(X(headX), Y(headY), headRx * scale, headRy * scale, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = COLOURS.face;
  ctx.strokeStyle = COLOURS.face;
  for (const eye of [BODY.leftEye, BODY.rightEye]) {
    const [ex, ey] = point(eye);
    ctx.beginPath();
    ctx.ellipse(X(ex), Y(ey), Math.max(1.5, 0.024 * scale), Math.max(2, 0.032 * scale), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 0.016 * scale);
    ctx.beginPath();
    ctx.moveTo(X(ex - 0.055), Y(ey - 0.075));
    ctx.lineTo(X(ex + 0.055), Y(ey - 0.075));
    ctx.stroke();
  }
  const [mlx, mly] = point(BODY.mouthLeft);
  const [mrx, mry] = point(BODY.mouthRight);
  ctx.lineWidth = Math.max(1.5, 0.018 * scale);
  ctx.beginPath();
  ctx.moveTo(X(mlx), Y(mly));
  ctx.quadraticCurveTo(X((mlx + mrx) / 2), Y((mly + mry) / 2 + 0.035), X(mrx), Y(mry));
  ctx.stroke();
  ctx.restore();

  // Arms and hands go last: they pass in front of the body and the face.
  const arms = [
    { shoulder: BODY.leftShoulder, elbow: BODY.leftElbow, hand: pose.left },
    { shoulder: BODY.rightShoulder, elbow: BODY.rightElbow, hand: pose.right },
  ];
  for (const arm of arms) {
    const [sx, sy] = point(arm.shoulder);
    const [ex, ey] = point(arm.elbow);
    const wx = arm.hand[0];
    const wy = arm.hand[1];
    for (const [colour, extra] of [
      [COLOURS.edge, 0.045],
      [COLOURS.sleeve, 0],
    ] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = (0.2 + extra) * scale;
      ctx.beginPath();
      ctx.moveTo(X(sx), Y(sy));
      ctx.lineTo(X(ex), Y(ey));
      ctx.stroke();
      ctx.lineWidth = (0.165 + extra) * scale;
      ctx.beginPath();
      ctx.moveTo(X(ex), Y(ey));
      ctx.lineTo(X(wx), Y(wy));
      ctx.stroke();
    }
    drawHand(ctx, arm.hand, X, Y, scale);
  }
}

function drawHand(ctx: CanvasRenderingContext2D, hand: Float32Array, X: (x: number) => number, Y: (y: number) => number, scale: number): void {
  const depth = (points: number[]) => points.reduce((sum, p) => sum + hand[p * 3 + 2], 0) / points.length;
  // Furthest from the viewer first, so that nearer fingers cover the ones behind.
  const pieces = [{ palm: true, points: PALM }, ...FINGERS.map((points) => ({ palm: false, points }))].sort((a, b) => depth(b.points) - depth(a.points));
  const edge = Math.max(2, 0.028 * scale);

  for (const piece of pieces) {
    ctx.beginPath();
    piece.points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(X(hand[p * 3]), Y(hand[p * 3 + 1]));
      else ctx.lineTo(X(hand[p * 3]), Y(hand[p * 3 + 1]));
    });
    if (piece.palm) {
      ctx.closePath();
      ctx.lineWidth = 0.07 * scale + edge;
      ctx.strokeStyle = COLOURS.skinEdge;
      ctx.stroke();
      ctx.lineWidth = 0.07 * scale;
      ctx.strokeStyle = COLOURS.skin;
      ctx.fillStyle = COLOURS.skin;
      ctx.stroke();
      ctx.fill();
    } else {
      const width = (piece.points[0] === 1 ? 0.078 : 0.068) * scale;
      ctx.lineWidth = width + edge;
      ctx.strokeStyle = COLOURS.skinEdge;
      ctx.stroke();
      ctx.lineWidth = width;
      ctx.strokeStyle = COLOURS.skin;
      ctx.stroke();
    }
  }
}
