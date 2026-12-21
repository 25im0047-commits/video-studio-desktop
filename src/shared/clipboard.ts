import { copyInto, reframe } from './edit'
import { newTrack, type Seq, type Clip } from './model'
import { tr } from './locale'

export interface SelectionCopy {
  source: Seq
  anchor: string
}
export function captureClips(source: Seq, clips: Clip[], anchor?: string): SelectionCopy | undefined {
  if (!clips.length) return
  const first = Math.min(...clips.map(c => c.start))
  const seq = structuredClone({ ...source, clips, markers: [], range: undefined })
  for (const c of seq.clips) c.start -= first
  return { source: seq, anchor: clips.find(c => c.track === anchor)?.track || clips[0].track }
}
export function pasteClips(s: Seq, copy: SelectionCopy, target: string, at: number) {
  const { source, anchor } = copy
  const origin = source.tracks.findIndex(t => t.id === anchor)
  const dest = s.tracks.findIndex(t => t.id === target)
  if (origin < 0 || dest < 0 || !source.clips.length) throw Error(tr('貼り付け先を選択してください'))
  const layerIds = new Set(source.clips.map(c => c.track))
  const from = source.tracks.filter(t => layerIds.has(t.id))
  const selectedRows = from.map(t => source.tracks.indexOf(t))
  const shift = Math.max(dest - origin, -Math.min(...selectedRows))
  const mapped = new Map<string, string>(),
    more: Seq['tracks'] = []
  for (const row of selectedRows) {
    const src = source.tracks[row],
      idx = row + shift
    if (idx >= 256) throw Error(tr('レイヤーは256段までです'))
    const layer = s.tracks[idx]
    if (layer?.locked) throw Error(tr('貼り付け先のロックを解除してください'))
    while (idx >= s.tracks.length + more.length) {
      const index = s.tracks.length + more.length
      more.push(newTrack(source.tracks[index - shift]?.name || tr('レイヤー ') + (index + 1)))
    }
    mapped.set(src.id, (layer || more[idx - s.tracks.length]).id)
  }
  if (s.clips.length + source.clips.length > 50000) throw Error(tr('クリップは50000個までです'))
  const { clips } =
    source.w === s.w && source.h === s.h && source.fps === s.fps
      ? structuredClone(source)
      : reframe(source, s.w, s.h, s.fps)
  for (const c of clips) {
    c.track = mapped.get(c.track)!
    if (c.kind === 'transition' && typeof c.p.transitionTrack === 'string') {
      const key = c.p.transitionTrack
      c.p.transitionTrack = mapped.get(key) || (s.tracks.some(t => t.id === key) ? key : '')
    }
  }
  s.tracks.push(...more)
  return copyInto(s, clips, at)
}
