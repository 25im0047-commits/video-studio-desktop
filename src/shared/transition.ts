import { clamp, clip, end, type Clip, type Seq } from './model'
import { visibleAt } from './edit'

export const pictureKinds = ['image', 'video', 'shape', 'text', 'subtitle', 'model', 'scene', 'code']
export interface Cut {
  a: Clip
  b: Clip
  at: number
  track: string
}
export function findCut(s: Seq, f: number, radius = Infinity, track?: string, selected?: string) {
  const byEnd = new Map<string, Clip>(),
    allowed = new Set(s.tracks.filter(t => !t.hidden).map(t => t.id))
  const items = s.clips.filter(
    c => (!track || c.track === track) && allowed.has(c.track) && pictureKinds.includes(c.kind),
  )
  for (const a of items) byEnd.set(a.track + '@' + end(a), a)
  let best: Cut | undefined,
    score = Infinity
  for (const b of items) {
    const a = byEnd.get(b.track + '@' + b.start)
    if (!a || (selected && selected !== a.id && selected !== b.id)) continue
    const d = Math.abs(f - b.start)
    if (d <= radius && d < score) {
      best = { a, b, at: b.start, track: b.track }
      score = d
    }
  }
  return best
}
export function cutFor(s: Seq, e: Clip) {
  if (!e.p.between || e.len < 2) return
  const pair = findCut(
    s,
    e.start + e.len / 2,
    e.len / 2,
    typeof e.p.transitionTrack === 'string' ? e.p.transitionTrack || undefined : undefined,
  )
  if (pair && pair.at > e.start && pair.at < end(e)) return pair
}
export function addCut(s: Seq, pair: Cut, fx: string) {
  const before = Math.min(pair.a.len, Math.max(1, Math.round(s.fps * 0.35)))
  const after = Math.min(pair.b.len, Math.max(1, Math.round(s.fps * 0.35)))
  const start = pair.at - before,
    len = before + after
  const existing = s.clips.find(
    c =>
      c.kind === 'transition' &&
      c.p.between &&
      c.p.transitionTrack === pair.track &&
      c.start < pair.at &&
      end(c) > pair.at,
  )
  if (existing) {
    if (existing.locked || s.tracks.find(t => t.id === existing.track)?.locked)
      throw Error('切り替えのロックを解除してください')
    existing.p.fx = fx
    return existing
  }
  const used = new Set(s.clips.filter(c => c.start < start + len && end(c) > start).map(c => c.track))
  const layer = s.tracks
    .slice(
      0,
      s.tracks.findIndex(t => t.id === pair.track),
    )
    .reverse()
    .find(t => !t.hidden && !t.locked && !used.has(t.id))
  let track = layer?.id
  if (!track) {
    if (s.tracks.length >= 256) throw Error('切り替えのレイヤーを空けてください')
    const at = s.tracks.findIndex(t => t.id === pair.track)
    track = crypto.randomUUID()
    s.tracks.splice(Math.max(0, at), 0, { name: '切り替え', id: track })
  }
  const result = clip(s, 'transition', track, start)
  result.len = len
  result.p.fx = fx
  result.p.between = true
  result.p.transitionTrack = pair.track
  s.clips.push(result)
  return result
}
export type Step = { clip: Clip; frame: number; join?: { side: 0 | 1; fx: string; progress: number } }
export function picturePlan(s: Seq, f: number, visible = visibleAt(s, f)): Step[] {
  const cuts = new Map<string, Step[]>()
  for (const e of visible) {
    if (e.kind !== 'transition' || !e.p.between) continue
    const pair = cutFor(s, e)
    if (!pair) continue
    const { a, b } = pair
    const lo = Math.max(e.start, a.start),
      hi = Math.min(end(e), end(b)) - 1
    const progress = clamp((f - lo) / Math.max(1, hi - lo), 0, 1),
      fx = String(e.p.fx || 'fade')
    const current = f < pair.at ? a : b
    if (f < lo || f > hi || !visible.includes(current)) continue
    // Hold handles that don't exist in the edit. Audio stays on the actual cut.
    cuts.set(current.id, [
      { clip: a, frame: Math.min(f, end(a) - 1), join: { side: 0, fx, progress } },
      { clip: b, frame: Math.max(f, b.start), join: { side: 1, fx, progress } },
    ])
  }
  return visible.flatMap<Step>(c =>
    c.kind === 'transition' && c.p.between ? [] : cuts.get(c.id) || [{ clip: c, frame: f }],
  )
}
