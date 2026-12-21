import {
  type Seq,
  type Clip,
  type Key,
  type Scope,
  type Values,
  type Project,
  type Assets,
  active,
  clamp,
  end,
  id,
  clip,
  newTrack,
  parseProject,
  checkClipAssets,
  newSeq,
} from './model'

export function ease(t: number, k: Key) {
  t = clamp(t, 0, 1)
  if (t === 1 || t === 0) return t
  switch (k.e) {
    case 'hold':
      return 0
    case 'in':
      return t * t * t
    case 'out':
      return 1 - (1 - t) ** 3
    case 'smooth':
      return t * t * (3 - 2 * t)
    case 'spring':
      return 1 - Math.exp(-6 * t) * Math.cos(t * 11)
    case 'bounce':
      return 1 - Math.abs(Math.cos(10 * t)) * (1 - t) ** 2
    case 'bezier': {
      const [a, b, c, d] = k.curve || [0.25, 0.1, 0.25, 1],
        cubic = (u: number, v: number, r: number) => 3 * r * (1 - r) * ((1 - r) * u + r * v) + r * r * r
      let l = 0,
        r = 1
      for (let i = 0; i < 16; i++) {
        const m = (l + r) * 0.5
        if (cubic(clamp(a, 0, 1), clamp(c, 0, 1), m) < t) l = m
        else r = m
      }
      return cubic(b, d, (l + r) * 0.5)
    }
    default:
      return t
  }
}
export function evalKeys(a: Key[], f: number, loop = false) {
  const last = a[a.length - 1]
  if (loop && last.f > 0 && f > last.f) f %= last.f
  if (f <= a[0].f) return a[0].v
  if (f >= last.f) return last.v
  let l = 0,
    r = a.length - 1
  while (l + 1 < r) {
    const m = (l + r) >> 1
    if (a[m].f > f) r = m
    else l = m
  }
  const x = a[l],
    y = a[r]
  return x.v + (y.v - x.v) * ease((f - x.f) / (y.f - x.f), x)
}
export function sample(c: Clip, f: number) {
  const p = { ...c.p }
  for (const [k, a] of Object.entries(c.keys))
    if (a.length) p[k] = evalKeys(a, f - c.start + c.phase, !!p.repeat)
  return p
}
export function setKey(c: Clip, prop: string, f: number, v: number, e?: Key['e']) {
  const a = (c.keys[prop] ??= []),
    frame = Math.max(0, Math.round(f - c.start + c.phase)),
    k = a.find(x => x.f === frame)
  if (k) {
    k.v = v
    if (e) k.e = e
  } else a.push({ v, f: frame, e: e || 'smooth' })
  a.sort((x, y) => x.f - y.f)
}
export const available = (s: Seq, c: Clip) => !c.locked && !s.tracks.find(t => t.id === c.track)?.locked
export function audible(s: Seq, c: Clip) {
  const t = s.tracks.find(t => t.id === c.track)
  return !!t && !t.hidden && !t.mute && !c.p.mute && (!s.tracks.some(v => v.solo) || t.solo)
}
export function visibleAt(s: Seq, f: number) {
  const solo = s.tracks.some(x => x.solo),
    map = new Map<string, Clip[]>()
  for (const c of s.clips)
    if (c.start <= f && end(c) > f) {
      let layer = map.get(c.track)
      if (!layer) map.set(c.track, (layer = []))
      layer.push(c)
    }
  return s.tracks
    .filter(t => !t.hidden && (!solo || t.solo))
    .reverse()
    .flatMap(t => map.get(t.id) || [])
}
export function paintMaterial(c: Clip, part: number, values: Values, replace = false) {
  if (!['model', 'scene'].includes(c.kind)) return
  const coat = {
    paint: true,
    ...(replace
      ? {
          transmission: 0,
          sheen: 0,
          coat: 0,
          emission: 0,
          pattern: '',
          texture: '',
          anisotropy: 0,
          alpha: 1,
        }
      : {}),
    ...values,
  }
  if (part >= 0) {
    c.parts ??= {}
    c.parts[part] = { ...c.parts[part], ...coat }
    return
  }
  Object.assign(c.p, coat)
  // Remove only overlapping fields. Keep individual transforms and unrelated material channels.
  for (const p of Object.values(c.parts || {})) for (const key of Object.keys(coat)) delete p[key]
}
export const localTime = (s: Seq, c: Clip, f: number) => c.offset + ((f - c.start) * c.speed) / s.fps
export const isMedia = (c: Clip) => c.kind === 'video' || c.kind === 'audio'
export function maxLen(c: Clip, s: Seq, assets: Assets) {
  const n = assets[c.asset || '']?.duration
  return n && !c.p.loop ? Math.max(1, Math.ceil(((n - c.offset) * s.fps) / c.speed - 1e-5)) : 1e8
}
export function trim(c: Clip, s: Seq, side: 'left' | 'right', delta: number, assets: Assets) {
  if (side === 'right') {
    c.len = clamp(c.len + delta, 1, maxLen(c, s, assets))
    return
  }
  const d = clamp(
    delta,
    isMedia(c) ? -Math.min(c.start, Math.floor((c.offset * s.fps) / c.speed + 1e-6)) : -c.start,
    c.len - 1,
  )
  c.start += d
  c.len -= d
  c.phase += d
  if (isMedia(c)) c.offset = Math.max(0, c.offset + (d * c.speed) / s.fps)
}
export function split(s: Seq, ids: string[], f: number, assets: Assets) {
  const made: string[] = [],
    groups = new Map<string, string>()
  for (const c of [...s.clips])
    if ((!ids.length || ids.includes(c.id)) && available(s, c) && c.start < f && f < end(c)) {
      const b = structuredClone(c)
      b.id = id()
      trim(b, s, 'left', f - c.start, assets)
      c.len = f - c.start
      if (c.group) {
        if (!groups.has(c.group)) groups.set(c.group, id())
        b.group = groups.get(c.group)
      }
      if (isMedia(c)) {
        c.p.fadeOut = 0
        b.p.fadeIn = 0
      }
      s.clips.splice(s.clips.indexOf(c) + 1, 0, b)
      made.push(b.id)
    }
  return made
}
export function erase(s: Seq, ids: string[], ripple = false) {
  const del = s.clips.filter(c => ids.includes(c.id) && available(s, c))
  s.clips = s.clips.filter(c => !del.includes(c))
  if (ripple)
    for (const t of s.tracks) {
      let hi = -1
      const spans = del
        .filter(c => c.track === t.id)
        .sort((a, b) => a.start - b.start)
        .map(c => {
          const a = Math.max(c.start, hi)
          hi = Math.max(hi, end(c))
          return { a, b: hi }
        })
      for (const c of s.clips.filter(c => c.track === t.id && available(s, c)))
        c.start -= spans.reduce((d, k) => d + (k.b <= c.start ? k.b - k.a : 0), 0)
    }
}
export function copyInto(s: Seq, clips: Clip[], at: number, ids?: string[]) {
  const first = Math.min(...clips.map(c => c.start)),
    groups = new Map<string, string>(),
    added: string[] = []
  for (const [i, x] of clips.entries()) {
    const c = structuredClone(x)
    c.id = ids?.[i] || id()
    c.start += at - first
    c.locked = false
    if (!s.tracks.find(t => t.id === c.track && !t.locked)) {
      let t = s.tracks.find(t => !t.locked)
      if (!t) {
        t = newTrack('コピー')
        s.tracks.unshift(t)
      }
      c.track = t.id
    }
    if (c.group) {
      if (!groups.has(c.group)) groups.set(c.group, id())
      c.group = groups.get(c.group)
    }
    s.clips.push(c)
    added.push(c.id)
  }
  return added
}
export function snap(s: Seq, ignore: string[], edges: number[], head: number, radius: number) {
  const points = [
    head,
    0,
    ...s.markers.map(x => x.f),
    ...s.clips.filter(c => !ignore.includes(c.id)).flatMap(c => [c.start, end(c)]),
  ]
  let d = Infinity,
    guide: number | undefined
  for (const pt of points)
    for (const edge of edges)
      if (Math.abs(pt - edge) <= radius && Math.abs(pt - edge) < Math.abs(d)) {
        d = pt - edge
        guide = pt
      }
  return { delta: Number.isFinite(d) ? d : 0, guide }
}
export function reframe(s: Seq, w: number, h: number, fps = s.fps) {
  const t = structuredClone(s),
    k = fps / s.fps,
    rr = (v: number) => Math.round(v * k),
    sx = w / s.w,
    sy = h / s.h,
    m = Math.min(sx, sy)
  t.id = id()
  t.name = s.name.slice(0, 110) + ' · ' + w + '×' + h
  t.w = w
  t.h = h
  t.fps = fps
  for (const c of t.clips) {
    const full = Number(c.p.w) >= s.w * 0.98 && Number(c.p.h) >= s.h * 0.98
    const text = c.kind === 'text' || c.kind === 'subtitle',
      framing = s.w * h !== s.h * w
    if (c.kind === 'code' && (framing || sx !== 1 || sy !== 1 || k !== 1)) {
      c.codeSpace ??= {
        w: Math.max(1, Number(c.p.w) || s.w),
        h: Math.max(1, Number(c.p.h) || s.h),
        fps: s.fps,
      }
    }
    const viewport = full || c.kind === 'camera'
    const lens =
      viewport && ['camera', 'model', 'scene'].includes(c.kind)
        ? Math.min(1, s.w / s.h) / Math.min(1, w / h)
        : 1
    if (framing && full && (c.kind === 'image' || c.kind === 'video')) c.p.fit ||= 'cover'
    if (framing && text && sx < sy && c.p.wrap == null) c.p.wrap = true
    const factor = (p: string) =>
      p === 'x'
        ? sx
        : p === 'y'
          ? sy
          : p === 'w' && ((full && c.kind !== 'code') || text)
            ? sx
            : p === 'h' && full && c.kind !== 'code'
              ? sy
              : ['distance', 'focus'].includes(p)
                ? lens
                : ['size', 'w', 'h', 'radius', 'tracking', 'outline'].includes(p)
                  ? m
                  : 1
    for (const [p, v] of Object.entries(c.p)) if (typeof v === 'number') c.p[p] = v * factor(p)
    for (const [p, keys] of Object.entries(c.keys)) {
      const unique = new Map<number, Key>()
      for (const key of keys) {
        key.f = rr(key.f)
        key.v *= factor(p)
        unique.set(key.f, key)
      }
      c.keys[p] = Array.from(unique.values())
    }
    c.len = Math.max(1, rr(end(c)) - rr(c.start))
    c.start = rr(c.start)
    c.phase = rr(c.phase)
  }
  t.markers.forEach(v => (v.f = rr(v.f)))
  if (t.range) t.range = [rr(t.range[0]), Math.max(rr(t.range[0]) + 1, rr(t.range[1]))]
  return t
}
// The first release of library entries did not store their original canvas. Recover only
// from an identical, still present clip. Avoid guessing a frame rate for edited content.
export function resolvePreset(item: Clip, projects: Project[]) {
  for (const d of projects)
    for (const s of d.sequences) {
      const match = s.clips.find(
        c =>
          c.id === item.id &&
          c.kind === item.kind &&
          c.code === item.code &&
          c.asset === item.asset &&
          c.len === item.len &&
          c.p.w === item.p.w &&
          c.p.h === item.p.h,
      )
      if (match)
        return {
          template: item.sourceLayout ? item : { ...item, sourceLayout: { w: s.w, h: s.h, fps: s.fps } },
          known: true,
        }
    }
  return { template: item, known: false }
}
export function adaptPreset(source: Clip, s: Seq) {
  const item = structuredClone(source)
  const layout = item.sourceLayout
  delete item.sourceLayout
  if (!layout || (layout.w === s.w && layout.h === s.h && layout.fps === s.fps)) return item
  const temp = newSeq(layout.w, layout.h, layout.fps)
  item.start = 0
  temp.clips = [item]
  return reframe(temp, s.w, s.h, s.fps).clips[0]
}
export { subtitles, srt } from './captions'
export function allowed(s: Seq, scope: Scope, c: Clip) {
  if (!available(s, c)) return false
  switch (scope.type) {
    case 'all':
    case 'scene':
      return true
    case 'track':
      return c.track === scope.track
    case 'range':
      return !!scope.range && c.start >= scope.range[0] && end(c) <= scope.range[1]
    case 'model':
      return ['model', 'scene'].includes(c.kind) && !!scope.ids?.includes(c.id)
    case 'property':
    case 'selection':
      return !!scope.ids?.includes(c.id)
    default:
      return false
  }
}
export function applyOps(base: Project, ops: any[], assets: Assets, scope: Scope) {
  const d = structuredClone(base)
  if (!Array.isArray(ops) || ops.length > 5000) throw Error('編集リストを確認してください')
  const sequences = new Map<string, string>(),
    cuts = new Map<string, string>()
  let copies = 0
  for (let o of ops) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw Error('編集操作の形式を確認してください')
    if (o.sequence && sequences.has(o.sequence)) o = { ...o, sequence: sequences.get(o.sequence) }
    if (o.id && cuts.has(o.id)) o = { ...o, id: cuts.get(o.id) }
    if (o.sequence && o.sequence !== d.active && scope.type !== 'all')
      throw Error('別シーケンスは修正範囲外です')
    const s = o.sequence ? d.sequences.find(x => x.id === o.sequence) : active(d)
    if (!s) throw Error('対象のシーケンスがありません')
    const requireScope = (c: Clip) => {
      if (!allowed(s, scope, c))
        throw Error('ロック中または修正範囲外です。範囲を変更する場合は対象を選び直してください。')
    }
    if (o.op === 'sequence' && scope.type === 'all') {
      const { w = s.w, h = s.h, fps = s.fps, alias } = o
      if (
        ![w, h].every(v => Number.isInteger(v) && v >= 16 && v <= 8192) ||
        !Number.isFinite(fps) ||
        fps < 1 ||
        fps > 240
      )
        throw Error('シーケンスのサイズとFPSを確認してください')
      if (
        alias &&
        (!/^[a-zA-Z0-9_-]{1,80}$/.test(alias) ||
          sequences.has(alias) ||
          d.sequences.some(q => q.id === alias))
      )
        throw Error('シーケンスの別名が不正です')
      if (o.copy === true && (copies += s.clips.length) > 50000)
        throw Error('複製するシーンを分けてください')
      const next =
        o.copy === true
          ? reframe(s, w, h, fps)
          : newSeq(w, h, fps, 'シーケンス ' + (d.sequences.length + 1))
      if (o.name) next.name = o.name
      d.sequences.push(next)
      if (alias) sequences.set(alias, next.id)
      if (o.activate) d.active = next.id
      continue
    }
    if (o.op === 'add') {
      if (!['all', 'scene', 'range', 'track'].includes(scope.type)) throw Error('追加は修正範囲外です')
      const a = o.asset ? assets[o.asset] : undefined
      const track = s.tracks.find(t => t.id === o.track) || s.tracks[Number(o.track ?? 0)]
      if (!track || track.locked) throw Error('レイヤーを確認してください')
      if (o.asset && !a) throw Error('指定された素材がありません')
      const c = clip(s, o.kind, track.id, Number(o.start ?? 0), a)
      for (const k of [
        'len',
        'name',
        'code',
        'params',
        'keys',
        'offset',
        'speed',
        'parts',
        'faces',
      ] as const)
        if (o[k] != null) (c as any)[k] = o[k]
      c.p = { ...c.p, ...o.p }
      requireScope(c)
      s.clips.push(c)
      continue
    }
    if (['all', 'scene'].includes(scope.type)) {
      if (o.op === 'background') {
        s.bg = o.color
        continue
      }
      if (o.op === 'layer') {
        s.tracks.push(newTrack(o.name))
        continue
      }
      if (o.op === 'marker') {
        s.markers.push({ f: o.f, name: o.name })
        continue
      }
    }
    if (!['set', 'remove', 'split', 'trim'].includes(o.op)) {
      if (['background', 'marker', 'layer', 'sequence'].includes(o.op))
        throw Error('この操作は修正範囲外です')
      throw Error('未対応の編集操作 ' + String(o.op).slice(0, 70) + '。タイムラインに反映していません。')
    }
    const c = s.clips.find(c => c.id === o.id)
    if (!c) throw Error('クリップを特定できません')
    requireScope(c)
    if (scope.type === 'property') {
      if (
        o.op !== 'set' ||
        !scope.key ||
        Object.keys(o).some(k => !['op', 'id', 'p', 'keys', 'sequence'].includes(k)) ||
        [...Object.keys(o.p || {}), ...Object.keys(o.keys || {})].some(k => k !== scope.key)
      )
        throw Error('指定プロパティ以外は変更できません')
    }
    if (o.op === 'split') {
      if (!Number.isInteger(o.f) || o.f <= c.start || o.f >= end(c))
        throw Error('分割位置はクリップの途中に指定してください')
      const [made] = split(s, [c.id], o.f, assets)
      if (o.alias) {
        if (
          !/^[a-zA-Z0-9_-]{1,80}$/.test(o.alias) ||
          cuts.has(o.alias) ||
          s.clips.some(q => q.id === o.alias)
        )
          throw Error('分割の別名が不正です')
        cuts.set(o.alias, made)
      }
      continue
    }
    if (o.op === 'trim') {
      if (!['left', 'right'].includes(o.side) || !Number.isInteger(o.delta))
        throw Error('トリミングの指定を確認してください')
      trim(c, s, o.side, o.delta, assets)
      requireScope(c)
      continue
    }
    if (o.op === 'remove') {
      s.clips = s.clips.filter(x => x.id !== c.id)
      continue
    }
    if (o.op !== 'set') throw Error('未対応の編集操作 ' + o.op)
    if (Number.isInteger(o.track)) o = { ...o, track: s.tracks[o.track]?.id || 'invalid' }
    for (const k of [
      'track',
      'start',
      'len',
      'name',
      'asset',
      'code',
      'params',
      'offset',
      'speed',
      'parts',
      'faces',
    ] as const)
      if (o[k] != null) (c as any)[k] = o[k]
    c.p = { ...c.p, ...o.p }
    c.keys = { ...c.keys, ...o.keys }
    requireScope(c)
  }
  const checked = parseProject(d, new Set(Object.keys(assets)))
  for (const seq of checked.sequences) for (const c of seq.clips) checkClipAssets(c, assets)
  return checked
}
