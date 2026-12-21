import { clip, newSeq, type Clip, type Asset, type Values, type Seq } from '../shared/model'
import { addCut, findCut } from '../shared/transition'
import { intro } from './effects'

export const textAnimations = ['type', 'letters', 'kinetic']
export interface Recipe {
  fx?: string
  asset?: Asset
  template?: Clip
  material?: Values
  layout?: Pick<Seq, 'w' | 'h' | 'fps'>
}
export interface Preview {
  scene: Seq
  frames: number
  poster: number
}
export function example({ fx = '', asset, material, template, layout }: Recipe): Preview {
  if (template) {
    const size = template.sourceLayout || layout
    const w = size?.w || 1920,
      h = size?.h || 1080,
      fps = size?.fps || 60
    if (template.kind === 'transition' && template.p.between) return example({ fx: String(template.p.fx) })
    const s = newSeq(w, h, fps),
      item = structuredClone(template)
    item.track = s.tracks[0].id
    item.start = 0
    s.bg = '#1e2026'
    s.clips.push(item)
    if (['adjust', 'transition', 'effect'].includes(item.kind)) {
      const title = clip(s, 'text', s.tracks[1].id, 0)
      title.len = item.len
      Object.assign(title.p, {
        size: h * 0.45,
        text: 'Aa',
        font: 'Avenir Next',
        color: '#f5ecdc',
        panel: true,
        panelColor: '#4047b3',
        w,
        h,
      })
      s.clips.push(title)
    }
    return { scene: s, frames: item.len, poster: Math.floor(item.len * 0.36) }
  }
  const s = newSeq(640, 360, 30)
  s.bg = '#171923'
  const place = (kind: Clip['kind'], layer: number, p: Values, start = 0, len = 72, a?: Asset) => {
    const c = clip(s, kind, s.tracks[layer].id, start, a)
    Object.assign(c.p, p)
    c.len = len
    s.clips.push(c)
    return c
  }
  if (material || asset) {
    const hdr = asset?.kind === 'texture'
    s.bg = '#24242e'
    const subject = asset && !hdr ? 'model' : 'scene'
    const p: Values = {
      geometry: 'sphere',
      turn: 23,
      light: 1.8,
      ambient: 0.45,
      shadow: false,
      azimuth: 24,
      elevation: 16,
      distance: 3.72,
      ...material,
    }
    if (hdr)
      Object.assign(p, {
        hdri: asset!.id,
        environment: true,
        roughness: 0.07,
        metalness: 1,
        color: '#dcdde5',
        orbit: 25,
      })
    place(subject, 1, p, 0, 450, subject === 'model' ? asset : undefined)
    return { scene: s, frames: 450, poster: 0 }
  }
  if (intro.includes(fx)) {
    const base = { font: 'Avenir Next', weight: 800, size: 226, panel: true, w: 644, h: 364 }
    const index = intro.indexOf(fx)
    const palette = [
      ['#3641a0', '#ed6949'],
      ['#233953', '#13a28a'],
      ['#a34c2b', '#e1ae51'],
      ['#485368', '#8d64c4'],
      ['#7c516a', '#d45565'],
      ['#2e6971', '#83ae58'],
      ['#835123', '#f68339'],
      ['#2c4a81', '#236dcb'],
      ['#405a51', '#4f996e'],
    ][index % 9]
    const split = ['slide', 'wipe', 'mask'].includes(fx)
    place('text', 2, { ...base, text: 'A', panelColor: palette[0], x: split ? 477 : 232 }, 0, 36)
    place('text', 2, { ...base, text: 'B', panelColor: palette[1], x: split ? 163 : 408 }, 36, 36)
    // The panel stays beyond the viewport when the letter is off-center.
    for (const item of s.clips) item.p.w = 980
    const trans = addCut(s, findCut(s, 36, 0)!, fx)
    trans.start = 9
    trans.len = 54
    return {
      scene: s,
      frames: 72,
      poster:
        split || fx === 'fade'
          ? 35
          : fx === 'particles'
            ? 38
            : fx === 'circle'
              ? 36
              : fx === 'zoom'
                ? 16
                : 22,
    }
  }
  if (textAnimations.includes(fx)) {
    const i = textAnimations.indexOf(fx)
    s.bg = ['#39305d', '#273242', '#31262a'][i]
    const c = place('text', 1, {
      text: ['Type', 'Letters', 'Motion'][i],
      font: ['Georgia', 'Avenir Next', 'Helvetica Neue'][i],
      size: [197, 158, 164][i],
      w: 552,
      h: 240,
      color: ['#e8dcff', '#cdf1de', '#ffc18d'][i],
      weight: 700,
      rate: 5.5,
      fx,
      tracking: i === 1 ? 1 : -3,
    })
    c.keys.y = [
      { f: 0, v: 206, e: 'out' },
      { f: 49, v: 184, e: 'linear' },
    ]
    return { scene: s, frames: 64, poster: [23, 35, 28][i] }
  }
  if (fx === 'bars') {
    const item = place('shape', 1, {
      x: 337,
      w: 422,
      h: 224,
      y: 192,
      gradient: true,
      color: '#f6d161',
      color2: '#ed7869',
      fx,
      values: '45,72,63,95,24,36,56',
      shape: 'rect',
    })
    item.keys.scale = [
      { f: 0, v: 0.84, e: 'out' },
      { f: 45, v: 1, e: 'linear' },
    ]
    return { scene: s, frames: 56, poster: 31 }
  }
  const c = place('shape', 2, {
    shape: 'ellipse',
    color: '#fcad78',
    color2: '#da4f58',
    gradient: true,
    x: 315,
    y: 185,
    w: 250,
    h: 250,
  })
  c.keys.x = [
    { f: 0, v: 158, e: 'smooth' },
    { f: 36, v: 478, e: 'smooth' },
    { f: 72, v: 158, e: 'smooth' },
  ]
  const title = place('text', 1, {
    font: 'Avenir Next',
    text: 'Aa',
    size: 197,
    weight: 800,
    color: '#fffbef',
    tracking: -9,
  })
  if (fx === 'float') {
    title.p.fx = 'float'
    c.p.fx = 'float'
  } else if (fx === 'chroma') {
    title.p.panel = true
    title.p.panelColor = '#00ff00'
    title.p.w = 342
    title.p.h = 234
    title.p.fx = 'chroma'
    title.keys.amount = [
      { f: 0, v: 0, e: 'smooth' },
      { f: 15, v: 0, e: 'linear' },
      { f: 42, v: 0.65, e: 'linear' },
    ]
    // Animate the key color into tolerance to show exactly what is removed.
    title.p.panelColor = '#28d521'
    title.p.keyColor = '#00ff00'
  } else {
    const fxClip = place('effect', 0, { fx, amount: 0.6 })
    fxClip.keys.amount = [
      { f: 0, v: 0, e: 'smooth' },
      { f: 28, v: 0.94, e: 'smooth' },
      { f: 56, v: 0.6, e: 'smooth' },
      { f: 71, v: 0, e: 'linear' },
    ]
    if (fx === 'grade') Object.assign(fxClip.p, { hue: 110, contrast: 1.1 })
  }
  return { scene: s, frames: 72, poster: fx === 'chroma' ? 19 : fx === 'glitch' ? 24 : 25 }
}
