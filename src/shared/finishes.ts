import { clip, id, newSeq, clamp, type Clip, type Seq, type Values } from './model'
import { paintMaterial } from './edit'
import { tr } from './locale'

const slots = new Set([
  'paint',
  'color',
  'roughness',
  'metalness',
  'alpha',
  'texture',
  'pattern',
  'emission',
  'coat',
  'sheen',
  'anisotropy',
  'transmission',
])
function copy(dst: Values, src: Values = {}) {
  for (const key of slots) {
    if (src[key] !== undefined) dst[key] = src[key]
    else delete dst[key]
  }
}
export function sameMesh(a: Clip, b: Clip) {
  return (
    a.kind === b.kind &&
    (a.kind === 'model'
      ? !!a.asset && a.asset === b.asset
      : a.kind === 'scene' && a.p.geometry === b.p.geometry)
  )
}
export function applyFinish(dst: Clip, src: Clip, part = -1) {
  if (!sameMesh(dst, src)) throw Error(tr('異なるモデルです'))
  if (part >= 0) {
    dst.parts ??= {}
    const resolved = { ...src.p, ...src.parts?.[part] }
    copy((dst.parts[part] ??= {}), resolved)
    // A missing local field would otherwise inherit the previous global coat.
    Object.assign(dst.parts[part], {
      texture: resolved.texture ?? '',
      pattern: resolved.pattern ?? '',
      emission: resolved.emission ?? 0,
      coat: resolved.coat ?? 0,
      transmission: resolved.transmission ?? 0,
      sheen: resolved.sheen ?? 0,
      anisotropy: resolved.anisotropy ?? 0,
      alpha: resolved.alpha ?? 1,
      paint: resolved.paint ?? !!resolved.texture,
    })
    const match = (key: string) => key.startsWith(part + ':')
    for (const key of Object.keys(dst.faces || {})) if (match(key)) delete dst.faces![key]
    for (const [key, color] of Object.entries(src.faces || {}))
      if (match(key)) {
        dst.faces ??= {}
        dst.faces[key] = color
      }
    return
  }
  copy(dst.p, src.p)
  for (const k of new Set([...Object.keys(dst.parts || {}), ...Object.keys(src.parts || {})])) {
    dst.parts ??= {}
    const values = (dst.parts[k] ??= {})
    copy(values, src.parts?.[k])
    if (!Object.keys(values).length) delete dst.parts[k]
  }
  dst.faces = structuredClone(src.faces)
}
export type Finish = { name: string; data: Clip }
export type Choice = { id: string; name: string; material?: Values; clip?: Clip }
export function makeFinish(base: Clip, choice: Choice, part = -1, color = '') {
  const data = structuredClone(base)
  if (choice.material) paintMaterial(data, part, choice.material, true)
  else if (choice.clip && choice.clip !== base) applyFinish(data, choice.clip, part)
  if (color) paintMaterial(data, part, { color })
  return data
}
export function studioShot(src: Clip, w = 1280, h = 720, fps = 60) {
  const data = structuredClone(src)
  data.sourceLayout = { w, h, fps }
  data.phase = 0
  data.start = 0
  data.offset = 0
  data.speed = 1
  data.keys = {}
  data.len = Math.round(fps * 5)
  delete data.group
  delete data.locked
  // Keep authored mesh orientation and part positions, and use the same lighting and camera for every finish.
  for (const k of [
    'effect',
    'fx',
    'enter',
    'exit',
    'mask',
    'hdri',
    'environment',
    'gradient',
    'patternOverlay',
    'flipX',
    'repeat',
    'assemble',
    'aperture',
    'brightness',
    'hue',
    'contrast',
    'saturation',
    'blur',
    'anchorX',
    'anchorY',
    'crop',
    'float',
    'orbit',
  ])
    delete data.p[k]
  Object.assign(data.p, {
    x: w / 2,
    y: h / 2,
    w,
    h,
    opacity: 1,
    rotation: 0,
    scale: 1,
    turn: 36,
    azimuth: 20,
    elevation: 22,
    distance: 3.98 * Math.max(1, h / w),
    fov: 36,
    panX: 0,
    panY: 0,
    explode: 0,
    floor: false,
    shadow: false,
    light: 1.6,
    lightColor: '#fff8ee',
    lightX: -3,
    lightY: 3,
    lightZ: 2,
    exposure: 0.82,
    ambient: 0.36,
    rim: 1.3,
    reflection: 0.72,
    blend: 'source-over',
  })
  return data
}
export function finishSequence(
  src: Pick<Seq, 'w' | 'h' | 'fps'>,
  items: Finish[],
  seconds: number,
  caption: boolean,
) {
  if (items.length < 2 || items.some(v => !sameMesh(items[0].data, v.data)))
    throw Error(tr('同じモデルの仕上げを2つ以上選んでください'))
  const { w, h, fps } = src
  const s = newSeq(w, h, fps, tr('バリエーション'))
  s.bg = '#18191e'
  const length = Math.max(1, Math.round(clamp(seconds, 0.5, 60) * fps))
  s.tracks[1].name = tr('商品')
  for (const [i, { name, data }] of items.entries()) {
    const c = studioShot(data, w, h, fps)
    c.track = s.tracks[1].id
    c.start = i * length
    c.len = length
    c.id = id()
    c.name = name.slice(0, 145)
    const turn = clamp((72 * fps) / length, 6, 50)
    c.p.turn = turn
    c.p.yaw = Number(c.p.yaw || 0) + (i * length * turn) / fps
    delete c.sourceLayout
    s.clips.push(c)
    s.markers.push({ f: c.start, name: c.name })
    if (caption) {
      const label = clip(s, 'text', s.tracks[0].id, c.start)
      label.len = length
      label.name = c.name
      const size = Math.min(w, h) * 0.046
      Object.assign(label.p, {
        text: c.name,
        size: Math.max(4, Math.round(Math.min(size, (w * 0.76) / Math.max(1, Array.from(c.name).length)))),
        color: '#f6f6f7',
        weight: 600,
        y: h * 0.895,
        x: w / 2,
        w: w * 0.85,
        h: h * 0.1,
      })
      label.p.fadeIn = label.p.fadeOut = Math.min(0.15, (length / fps) * 0.18)
      s.clips.push(label)
    }
  }
  return s
}
