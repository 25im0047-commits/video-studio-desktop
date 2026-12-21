import { type Values, clamp } from '../shared/model'
export const fxLabels: Record<string, string> = {
  fade: 'フェード',
  slide: 'スライド',
  zoom: 'ズーム',
  type: 'タイプライター',
  letters: '文字送り',
  kinetic: 'キネティック',
  wipe: 'ワイプ',
  spin: '回転',
  circle: '円形マスク',
  liquid: '液体',
  particles: '粒子',
  blur: 'ぼかし',
  glow: '発光',
  rgb: '色収差',
  glitch: 'グリッチ',
  noise: 'ノイズ',
  mosaic: 'モザイク',
  grade: '色調補正',
  mask: 'マスク',
  chroma: 'クロマキー',
  trail: '残像',
  vignette: 'ビネット',
  float: '浮遊',
  bars: 'データグラフ',
}
export const intro = ['fade', 'slide', 'zoom', 'wipe', 'spin', 'circle', 'liquid', 'particles', 'mask']
export function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function entrance(
  ctx: CanvasRenderingContext2D,
  fx: string,
  u: number,
  w: number,
  h: number,
  reverse = false,
) {
  const r = 1 - (1 - clamp(u, 0, 1)) ** 3
  switch (fx) {
    case 'fade':
      ctx.globalAlpha *= u
      return
    case 'slide':
      ctx.translate((reverse ? -1 : 1) * (r - 1) * w, 0)
      ctx.globalAlpha *= r
      return
    case 'zoom':
      ctx.scale(0.63 + 0.37 * r, 0.63 + 0.37 * r)
      ctx.globalAlpha *= r
      return
    case 'spin':
      ctx.rotate((1 - r) * Math.PI)
      ctx.scale(r, r)
      return
    case 'wipe':
      ctx.beginPath()
      ctx.rect(-w / 2, -h / 2, w * u, h)
      ctx.clip()
      return
    case 'mask':
      ctx.beginPath()
      ctx.moveTo(-w / 2, -h / 2)
      ctx.lineTo(-w / 2 + w * (1.3 * u - 0.3), -h / 2)
      ctx.lineTo(-w / 2 + w * 1.3 * u, h / 2)
      ctx.lineTo(-w / 2, h / 2)
      ctx.clip()
      return
    case 'circle':
      ctx.beginPath()
      ctx.arc(0, 0, Math.hypot(w, h) * 0.5 * u, 0, Math.PI * 2)
      ctx.clip()
      return
    case 'liquid':
      ctx.beginPath()
      ctx.moveTo(-w / 2, h / 2)
      for (let i = 0; i <= 100; i++)
        ctx.lineTo(
          w * (i / 100 - 0.5),
          h * (0.5 - u + 0.09 * Math.sin(i * 0.13 + u * 7) * Math.sin(Math.PI * u)),
        )
      ctx.lineTo(w / 2, h / 2)
      ctx.clip()
      return
    case 'particles': {
      const rng = random(222)
      ctx.beginPath()
      for (let i = 0; i < 40; i++)
        for (let j = 0; j < 22; j++)
          if (rng() <= u) ctx.rect(w * (i / 40 - 0.5), h * (j / 22 - 0.5), w / 40 + 0.4, h / 22 + 0.4)
      ctx.clip()
      return
    }
  }
}
export function wrapLines(text: string, max: number, measure: (s: string) => number) {
  const result: string[] = []
  for (const original of text.split('\n')) {
    if (!original || measure(original) <= max) {
      result.push(original)
      continue
    }
    const words =
      original.match(
        /[（「『【〈《“‘(]?(?:[a-zA-Z0-9À-ÿ_./'’\-]+|.)[。、！？」』】〉》”’…：；，．、！？,.!?）)]*/gu,
      ) || []
    let line = '',
      width = 0
    for (const word of words) {
      const wordWidth = measure(word)
      // Avoid splitting a western word or separating a Japanese closing mark from its word.
      const units = wordWidth > max && /^[a-zA-Z0-9]/.test(word) ? Array.from(word) : [word]
      for (const unit of units) {
        const n = units.length === 1 ? wordWidth : measure(unit)
        if (line && width + n > max) {
          const end = line.search(/[。！？、，；][^。！？、，；]*$/u) + 1
          const rest = end ? line.slice(end) : ''
          const split = end && end >= line.length * 0.58 && measure(rest) + n <= max ? end : line.length
          result.push(line.slice(0, split).trimEnd())
          line = line.slice(split)
          width = measure(line)
        }
        if (!line && !unit.trim()) continue
        line += unit
        width += n
      }
    }
    result.push(line)
  }
  return result
}
export function caption(ctx: CanvasRenderingContext2D, p: Values, w: number, h: number, t: number) {
  const sz = Math.max(1, Number(p.size || 60)),
    lineHeight = sz * Number(p.lineHeight || 1.23),
    fx = p.fx || p.enter
  ctx.textBaseline = 'middle'
  ctx.font =
    String(p.weight || 700) +
    ' ' +
    sz +
    'px "' +
    String(p.font || 'Hiragino Sans').replaceAll('"', '') +
    '",sans-serif'
  ctx.letterSpacing = Number(p.tracking || 0) + 'px'
  ctx.lineJoin = 'round'
  const align = (p.align || 'center') as CanvasTextAlign
  ctx.textAlign = align
  const text = String(p.text ?? '')
  const lines = p.wrap ? wrapLines(text, w, s => ctx.measureText(s).width) : text.split('\n')
  if (p.wrap) {
    const fit = Math.min(1, h / Math.max(sz, sz + (lines.length - 1) * lineHeight))
    if (fit < 1) {
      ctx.scale(fit, fit)
      w /= fit
      h /= fit
    }
  }
  if (p.panel) {
    ctx.fillStyle = String(p.panelColor || '#080812')
    ctx.beginPath()
    ctx.roundRect(-w / 2, -h / 2, w, h, Number(p.radius || 12))
    ctx.fill()
  }
  if (p.shadow) {
    ctx.shadowBlur = Number(p.shadowBlur || 12)
    ctx.shadowOffsetY = sz * 0.06
    ctx.shadowColor = String(p.shadowColor || '#000000a0')
  }
  const paint = (txt: string, x: number, y: number) => {
    if (p.outline) {
      ctx.lineWidth = Number(p.outline)
      ctx.strokeStyle = String(p.stroke || '#000000')
      ctx.strokeText(txt, x, y, w)
    }
    if (p.gradient) {
      const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0)
      g.addColorStop(0, String(p.color))
      g.addColorStop(1, String(p.color2 || '#70cdff'))
      ctx.fillStyle = g
    } else ctx.fillStyle = String(p.color)
    ctx.fillText(txt, x, y, w)
  }
  let count = 0
  lines.forEach((line, i) => {
    const x = align === 'left' ? -w / 2 : align === 'right' ? w / 2 : 0,
      y = lineHeight * (i - (lines.length - 1) / 2)
    const letters = Array.from(line),
      speed = Number(p.rate || 17)
    if (fx === 'type') paint(letters.slice(0, Math.max(0, Math.floor(t * speed) - count)).join(''), x, y)
    else if (fx === 'letters' || fx === 'kinetic') {
      ctx.save()
      const total = ctx.measureText(line).width
      ctx.textAlign = 'left'
      ctx.translate(x, y)
      ctx.scale(Math.min(1, w / Math.max(total, 1)), 1)
      let dx = align === 'center' ? -total / 2 : align === 'right' ? -total : 0
      for (const ch of letters) {
        const u = clamp((t - count++ / speed) * 3.6, 0, 1),
          r = (1 - u) ** 3
        ctx.save()
        ctx.translate(dx, r * sz * 0.72)
        ctx.globalAlpha *= 1 - r
        if (fx === 'kinetic') {
          ctx.rotate(-0.32 * r)
          ctx.scale(1 + 0.18 * Math.sin(u * Math.PI), 1 - 0.45 * r)
        }
        paint(ch, 0, 0)
        ctx.restore()
        dx += ctx.measureText(ch).width
      }
      ctx.restore()
      return
    } else paint(line, x, y)
    count += letters.length
  })
}
export function filter(p: Values, scale: number) {
  const a = Number(p.amount ?? 0.5)
  return [
    'brightness(' + Number(p.brightness ?? 1) + ')',
    'saturate(' + Number(p.saturation ?? (p.fx === 'grade' ? 1 + a : 1)) + ')',
    'contrast(' + Number(p.contrast ?? 1) + ')',
    'hue-rotate(' + Number(p.hue ?? 0) + 'deg)',
    'blur(' + Math.max(0, Number(p.blur ?? (p.fx === 'blur' ? a * 24 : 0)) * scale) + 'px)',
  ].join(' ')
}
export function effect(ctx: CanvasRenderingContext2D, p: Values, t: number, seed: number) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height,
    a = Number(p.amount ?? 0.5),
    fx = p.fx,
    rng = random(seed)
  if (fx === 'chroma' || fx === 'rgb' || fx === 'noise') {
    const img = ctx.getImageData(0, 0, w, h),
      d = img.data,
      n = 4 * Math.round(w * 0.014 * a),
      color = String(p.keyColor || '#00ff00'),
      [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
    const src = fx === 'rgb' ? d.slice() : d
    for (let i = 0; i < d.length; i += 4) {
      if (fx === 'chroma') {
        const dist = Math.hypot(d[i] - r, d[i + 1] - g, d[i + 2] - b)
        d[i + 3] *= clamp((dist - a * 260) / 32, 0, 1)
      }
      if (fx === 'rgb') {
        d[i] = src[i + n] ?? d[i]
        d[i + 2] = src[i + 2 - n] ?? d[i + 2]
      }
      if (fx === 'noise') {
        const v = (rng() - 0.5) * a * 115
        for (let k = 0; k < 3; k++) d[i + k] += v
      }
    }
    ctx.putImageData(img, 0, 0)
  }
  ctx.save()
  if (fx === 'vignette') {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2)
    g.addColorStop(0.3, '#0000')
    g.addColorStop(1, 'rgba(0,0,0,' + a + ')')
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
  if (fx === 'mosaic') {
    const r = 1 / (1 + a * 44),
      temp = document.createElement('canvas')
    temp.width = Math.max(1, Math.round(w * r))
    temp.height = Math.max(1, Math.round(h * r))
    temp.getContext('2d')!.drawImage(ctx.canvas, 0, 0, temp.width, temp.height)
    ctx.clearRect(0, 0, w, h)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(temp, 0, 0, w, h)
  }
  if (fx === 'glitch')
    for (let i = 0; i < 12; i++) {
      const y = rng() * h,
        height = rng() * h * 0.07
      ctx.drawImage(ctx.canvas, 0, y, w, height, (rng() - 0.5) * w * a * 0.32, y, w, height)
    }
  if (fx === 'trail' || fx === 'glow') {
    ctx.globalAlpha = clamp(a, 0, 1) * 0.55
    ctx.globalCompositeOperation = 'screen'
    if (fx === 'glow') {
      ctx.filter = 'blur(' + w * 0.018 + 'px)'
      ctx.drawImage(ctx.canvas, 0, 0)
    } else
      for (let k = 1; k <= 3; k++) {
        ctx.globalAlpha *= 0.7
        ctx.drawImage(ctx.canvas, w * 0.017 * k * Math.sin(t * 4), 0)
      }
  }
  ctx.restore()
}
