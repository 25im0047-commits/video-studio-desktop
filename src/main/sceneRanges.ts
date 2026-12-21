import { createHash } from 'node:crypto'
import { end, duration, type Seq } from '../shared/model'
export function sceneRanges(s: Seq, frame: number) {
  const size = Math.max(1, Math.round(s.fps * 5)),
    out: { key: string; start: number; end: number }[] = [],
    last = duration(s)
  const transition = s.clips.some(c => c.kind === 'transition')
  const count = Math.ceil(last / size)
  for (let i = 0; i < Math.min(36, count); i++) {
    const start = ((Math.max(0, Math.floor(frame / size)) + i) % count) * size
    const stop = Math.min(last, start + size)
    const clips = s.clips.filter(c => c.kind !== 'audio' && c.start < stop && end(c) > start)
    if (!clips.some(c => ['code', 'scene', 'model'].includes(c.kind))) continue
    const key = createHash('sha256')
      .update(JSON.stringify(['scene-v1', start, stop, { ...s, clips: transition ? s.clips : clips }]))
      .digest('hex')
    out.push({ start, end: stop, key })
  }
  return out
}
