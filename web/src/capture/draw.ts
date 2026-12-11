import { HAND_BONES, POSE, POSE_BONES } from './landmarks';
import type { Frame } from './types';

export interface DrawOptions {
  /** Flip horizontally so the signer sees themselves as in a mirror. */
  mirror: boolean;
  /** Clear the canvas first. Off when another layer has already been painted. */
  clear?: boolean;
}

const COLOR_BODY = 'rgba(232, 237, 242, 0.85)';
const COLOR_LEFT = '#5ec8ff';
const COLOR_RIGHT = '#ffb547';

export function drawFrame(ctx: CanvasRenderingContext2D, frame: Frame | null, options: DrawOptions): void {
  const { width, height } = ctx.canvas;
  if (options.clear !== false) ctx.clearRect(0, 0, width, height);
  if (!frame) return;

  const px = (point: number[]): [number, number] => [
    (options.mirror ? 1 - point[0] : point[0]) * width,
    point[1] * height,
  ];
  const unit = Math.max(2, width / 320);

  const bones = (points: number[][], pairs: ReadonlyArray<readonly [number, number]>, color: string, thickness: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const [a, b] of pairs) {
      if (!points[a] || !points[b]) continue;
      const [ax, ay] = px(points[a]);
      const [bx, by] = px(points[b]);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
  };

  if (frame.pose) {
    bones(frame.pose, POSE_BONES, COLOR_BODY, unit * 1.5);
    const [nx, ny] = px(frame.pose[POSE.nose]);
    const [lx] = px(frame.pose[POSE.leftEar]);
    const [rx] = px(frame.pose[POSE.rightEar]);
    const radius = Math.max(unit * 4, Math.abs(lx - rx) * 0.75);
    ctx.strokeStyle = COLOR_BODY;
    ctx.lineWidth = unit * 1.5;
    ctx.beginPath();
    ctx.arc(nx, ny, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  const hand = (points: number[][] | null, color: string) => {
    if (!points) return;
    bones(points, HAND_BONES, color, unit);
    ctx.fillStyle = color;
    for (const point of points) {
      const [x, y] = px(point);
      ctx.beginPath();
      ctx.arc(x, y, unit * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  hand(frame.left, COLOR_LEFT);
  hand(frame.right, COLOR_RIGHT);
}
