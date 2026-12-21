import type { Step } from '../shared/transition'
import { entrance } from './effects'
// Cross-dissolve in premultiplied alpha or replace only the revealed shape.
// Compositing the pair separately protects every unrelated track.
export function joinMask(
  ctx: CanvasRenderingContext2D,
  join: NonNullable<Step['join']>,
  w: number,
  h: number,
) {
  const { side, progress: t, fx } = join
  if (fx === 'fade') {
    ctx.globalAlpha *= side ? t : 1 - t
    if (side) ctx.globalCompositeOperation = 'lighter'
    return
  }
  if (fx === 'slide') {
    const r = t * t * (3 - 2 * t)
    ctx.translate((side - r) * w, 0)
    return
  }
  if (!side) return
  if (t === 0) {
    ctx.globalAlpha = 0
    return
  }
  if (t < 1) {
    ctx.translate(w / 2, h / 2)
    entrance(ctx, fx, t, w, h)
    ctx.translate(-w / 2, -h / 2)
  }
  ctx.clearRect(0, 0, w, h)
}
