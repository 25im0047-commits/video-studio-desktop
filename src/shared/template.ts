import { type Asset, type Assets, type Clip, type Project, type Seq, parseProject, clamp } from './model'

export type SlotType = 'text' | 'color' | 'asset'
export type Changes = Record<string, string>
export interface Slot {
  id: string
  type: SlotType
  source: string
  kind?: Asset['kind']
  label: string
  count: number
  duration: number
}
export function swapMedia(s: Seq, c: Clip, a: Asset, loop = true) {
  if (a.kind !== c.kind) throw Error('同じ種類の素材を選んでください')
  if (a.id === c.asset) return
  c.asset = a.id
  if (c.kind === 'image' || c.kind === 'video') c.p.fit ||= 'cover'
  if (c.kind === 'model') {
    // Part IDs and triangles are local to a mesh. Never paint another model by index.
    delete c.parts
    delete c.faces
    for (const key of Object.keys(c.keys)) if (key.startsWith('part.')) delete c.keys[key]
    for (const key of Object.keys(c.p)) if (key.startsWith('part.')) delete c.p[key]
  }
  if (a.duration && (c.kind === 'audio' || c.kind === 'video')) {
    if (c.offset >= a.duration) c.offset = 0
    if (c.offset + (c.len * c.speed) / s.fps > a.duration + 1e-6) {
      if (loop) c.p.loop = true
      else {
        c.p.loop = false
        c.len = Math.max(1, Math.ceil(((a.duration - c.offset) * s.fps) / c.speed - 1e-6))
      }
    }
  }
}
// Replacements are looked up against the original values. Swapping two items never cascades.
function walk(doc: Project, assets: Assets, changes?: Changes, loop = true) {
  const slots = new Map<string, Slot>()
  const visit = (
    type: SlotType,
    source: unknown,
    label: string,
    change: (v: string) => void,
    kind?: Asset['kind'],
    duration = 0,
  ) => {
    if (typeof source !== 'string' || (type === 'color' && !/^#[0-9A-Fa-f]{6}$/.test(source))) return
    const id = type + '|' + (kind || '') + '|' + (type === 'color' ? source.toLowerCase() : source)
    const slot = slots.get(id) || { id, type, source, kind, label, count: 0, duration }
    slot.count++
    slot.duration = Math.max(slot.duration, duration)
    slots.set(id, slot)
    const next = changes?.[id]
    if (next === undefined || next === source) return
    if (type === 'asset' && (!assets[next] || assets[next].kind !== kind || assets[next].playback))
      throw Error('素材を確認してください（' + label + '）')
    if (type === 'color' && !/^#[0-9a-f]{6}$/i.test(next))
      throw Error('色を確認してください（' + label + '）')
    change(next)
  }
  for (const s of doc.sequences) {
    visit('color', s.bg, '背景 · ' + s.name, v => (s.bg = v))
    for (const c of s.clips) {
      const label = c.name,
        desc = (name: string) => label + ' · ' + name
      const fields = c.p,
        params = new Map(c.params?.map(p => [p.key, p]))
      const model = c.kind === 'model' || c.kind === 'scene'
      const text = c.kind === 'text' || c.kind === 'subtitle'
      for (const [key, value] of Object.entries(fields)) {
        const def = params.get(key)
        if (def?.type === 'text' || (text && key === 'text'))
          visit('text', value, def ? desc(def.label) : label, v => (fields[key] = v))
        else if (def?.type === 'asset' || ['texture', 'hdri', 'fontAsset'].includes(key)) {
          const kind = key === 'hdri' ? 'texture' : key === 'fontAsset' ? 'font' : 'image'
          if (value || def)
            visit(
              'asset',
              value,
              desc(
                def?.label ||
                  (
                    { texture: 'テクスチャ', hdri: 'HDRI', fontAsset: 'フォント' } as Record<string, string>
                  )[key],
              ),
              v => (fields[key] = v),
              kind,
            )
        } else if (
          def?.type === 'color' ||
          (key === 'color' &&
            (text || (model && fields.paint) || c.kind === 'shape' || c.kind === 'transition')) ||
          (key === 'stroke' && fields.outline) ||
          (key === 'color2' && fields.gradient) ||
          (key === 'panelColor' && fields.panel) ||
          (key === 'lightColor' && (model || c.kind === 'light')) ||
          (key === 'floorColor' && fields.floor) ||
          (key === 'shadowColor' && fields.shadow) ||
          (key === 'keyColor' && fields.fx === 'chroma') ||
          (key === 'emissive' && model)
        ) {
          visit('color', value, def ? desc(def.label) : label, v => (fields[key] = v))
        }
      }
      for (const [index, part] of Object.entries(c.parts || {})) {
        const name = desc('部品 ' + (Number(index) + 1))
        for (const k of ['color', 'emissive']) visit('color', part[k], name, v => (part[k] = v))
        if (part.texture) visit('asset', part.texture, name, v => (part.texture = v), 'image')
      }
      for (const [idx, color] of Object.entries(c.faces || {}))
        visit('color', color, desc('面'), v => (c.faces![idx] = v))
      if (c.asset && ['image', 'video', 'audio', 'model'].includes(c.kind))
        visit(
          'asset',
          c.asset,
          label,
          v => swapMedia(s, c, assets[v], loop),
          c.kind as Asset['kind'],
          c.offset + (c.len * c.speed) / s.fps,
        )
    }
  }
  return [...slots.values()]
}
export const templateSlots = (doc: Project, assets: Assets) => walk(doc, assets)
export function fillTemplate(source: Project, assets: Assets, changes: Changes, loop = true) {
  const doc = structuredClone(source)
  walk(doc, assets, changes, loop)
  return parseProject(doc, new Set(Object.keys(assets)))
}

export function fitRect(
  sw: number,
  sh: number,
  w: number,
  h: number,
  fit: string,
  x = 0.5,
  y = 0.5,
): [number, number, number, number, number, number, number, number] {
  if (sw <= 0 || sh <= 0) throw Error('元画像のサイズが不正です')
  if (fit === 'cover') {
    const scale = Math.max(w / sw, h / sh)
    const cw = w / scale,
      ch = h / scale
    return [(sw - cw) * clamp(x, 0, 1), (sh - ch) * clamp(y, 0, 1), cw, ch, -w / 2, -h / 2, w, h]
  }
  const ratio = Math.min(w / sw, h / sh),
    dw = ratio * sw,
    dh = ratio * sh
  return [0, 0, sw, sh, -dw / 2, -dh / 2, dw, dh]
}
