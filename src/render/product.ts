import { type Values } from '../shared/model'
type Ctx = CanvasRenderingContext2D
// The light moves independently of the product. No mesh / perspective warp of the image.
export function cyclorama(c: Ctx, p: Values, w: number, h: number) {
  const k = Number(p.sweep || 0),
    x = Number(p.spotX) * w,
    y = Number(p.spotY) * h
  c.save()
  c.translate(-w / 2, -h / 2)
  if (studio(c, p, w, h, k, x, y)) {
    c.restore()
    return
  }
  c.fillStyle = String(p.color)
  c.fillRect(0, 0, w, h)
  const r = Math.max(w, h)
  const g = c.createRadialGradient(x, y, 0, x, y, r * 0.78)
  g.addColorStop(0, String(p.glow))
  g.addColorStop(0.42, String(p.glow) + '88')
  g.addColorStop(1, String(p.glow) + '00')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  if (p.art === 'window') {
    const floor = h * 0.56
    const wall = c.createLinearGradient(0, 0, w, h * 0.6)
    wall.addColorStop(0, p.evening ? '#bb855b' : '#d6c7b2')
    wall.addColorStop(1, p.evening ? '#f1cc99' : '#fff6e9')
    c.fillStyle = wall
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#63412720'
    c.fillRect(0, floor, w, h - floor)
    c.fillStyle = '#68533255'
    c.fillRect(0, floor, w, h * 0.003)
    c.save()
    c.filter = 'blur(' + Math.max(2, r * 0.009) + 'px)'
    for (let i = -1; i < 5; i++) {
      const left = w * (0.18 * i + 0.12 * k)
      c.fillStyle = p.evening ? '#fff3bb52' : '#ffffff70'
      c.beginPath()
      c.moveTo(left - w * 0.31, 0)
      c.lineTo(left - w * 0.16, 0)
      c.lineTo(left + w * 0.15, floor)
      c.lineTo(left + w * 0.66, h)
      c.lineTo(left + w * 0.51, h)
      c.lineTo(left, floor)
      c.fill()
    }
    c.restore()
    c.restore()
    return
  }
  if (p.art === 'wave') {
    c.strokeStyle = p.dark ? '#ffd77888' : '#39291b82'
    const cx = w * (w / h < 1.14 ? 0.5 : p.evening ? 0.69 : 0.31)
    c.lineWidth = Math.max(0.7, r * 0.001)
    for (let i = 0; i < 38; i++) {
      c.beginPath()
      const size = (0.17 + i * 0.011 + 0.035 * Math.sin(k * 8 - i * 0.21)) * Math.min(w, h)
      c.ellipse(cx, h * 0.43, size * 1.38, size * 0.83, k * 1.3 + i * 0.015, 0, Math.PI * 2)
      c.stroke()
    }
    c.restore()
    return
  }
  if (p.art === 'track') {
    c.save()
    c.translate(w * (0.56 - k * 0.18), h * 0.52)
    c.rotate(-0.38)
    c.fillStyle = p.dark ? String(p.accent) : '#ffffffb0'
    c.fillRect(-r, -h * 0.235, r * 2, h * 0.47)
    for (let i = 1; i <= 5; i++) c.fillRect(-r, h * (0.24 + 0.014 * i), r * 2, h * 0.003)
    c.restore()
    c.restore()
    return
  }
  if (p.art === 'studioLine') {
    c.fillStyle = p.dark ? '#070913' : '#e2e4ea'
    c.fillRect(0, 0, w, h)
    const halo = c.createRadialGradient(w * (0.3 + 0.4 * k), h * 0.58, 0, w * 0.5, h * 0.52, r * 0.59)
    halo.addColorStop(0, p.dark ? String(p.glow) : '#ffffff')
    halo.addColorStop(1, '#9098ee00')
    c.fillStyle = halo
    c.fillRect(0, 0, w, h)
    c.restore()
    return
  }

  c.translate(x, y)
  c.rotate(p.art === 'linen' ? 0.39 : p.art === 'pulse' ? 0.78 : -0.51)
  const light = c.createLinearGradient(-r * 0.72, 0, r * 0.72, 0)
  const high = p.dark ? '#fff9e9' : '#ffffff'
  for (const [f, a] of [
    [0, '00'],
    [0.24, '00'],
    [0.39, '0c'],
    [0.401, '00'],
    [0.51, '00'],
    [0.59, p.dark ? '19' : '5a'],
    [0.62, '02'],
    [0.82, '00'],
    [1, '00'],
  ] as const) {
    light.addColorStop(f + (f === 0 || f === 1 ? 0 : (k - 0.5) * 0.25), high + a)
  }
  c.fillStyle = light
  c.fillRect(-r * 2, -r * 2, r * 4, r * 4)
  c.restore()
}
export function pedestal(c: Ctx, src: HTMLImageElement, w: number, h: number, p: Values) {
  c.save()
  const foot =
    typeof p.foot === 'string' && /^[0-9a-f]{96}$/.test(p.foot)
      ? p.foot.match(/../g)!.map(x => parseInt(x, 16) / 255)
      : undefined
  const contact = foot && foot.filter(f => f > 0.59).length >= 12
  if (contact) {
    // A receding furniture edge touches the ground along its silhouette. Paint
    // progressively lighter bands under that edge, instead of a floating oval.
    const pitch = w / foot.length
    for (let k = 11; k >= 0; k--) {
      const depth = Math.min(w, h) * (0.012 + 0.014 * k)
      const alpha = 0.026 + 0.16 * (1 - k / 11) ** 5
      c.fillStyle = 'rgba(37,21,10,' + alpha + ')'
      c.beginPath()
      for (let j = 0; j < foot.length; j++) {
        if (foot[j] < 0.57) continue
        const x = -w / 2 + pitch * (j + 0.5),
          y = h * (foot[j] - 0.5)
        const prev = foot[j - 1] || foot[j],
          next = foot[j + 1] || foot[j]
        const angle = Math.atan2(Math.max(-0.1, Math.min(0.1, next - prev)) * h, 2 * pitch)
        c.moveTo(x + pitch * 1.8 + depth, y)
        c.ellipse(x + depth * 0.14, y, pitch * 1.48 + depth, depth * 0.73, angle, 0, Math.PI * 2)
      }
      c.fill()
    }
    if (!p.mirror) {
      c.restore()
      return
    }
  }
  c.translate(0, h * (p.grounded ? 0.433 : 0.49))
  if (p.grounded) {
    c.save()
    c.scale(w * 0.58, h * 0.17)
    const shadow = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    shadow.addColorStop(0, '#22140888')
    shadow.addColorStop(1, '#33180000')
    c.fillStyle = shadow
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
  if (p.mirror) {
    c.save()
    c.scale(1, -0.74)
    c.globalAlpha = 0.125
    c.drawImage(src, -w / 2, -h, w, h)
    c.globalCompositeOperation = 'destination-in'
    c.globalAlpha = 1
    const g = c.createLinearGradient(0, 0, 0, -h * 0.27)
    g.addColorStop(0, '#000')
    g.addColorStop(1, '#0000')
    c.fillStyle = g
    c.fillRect(-w / 2, -h, w, h)
    c.restore()
  }
  if (!contact)
    for (const [width, height, alpha] of [
      [0.6, 0.084, 0.27],
      [0.39, 0.026, 0.42],
    ]) {
      c.save()
      c.scale(w * width, Math.min(w, h) * height)
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
      g.addColorStop(0, 'rgba(12,6,12,' + alpha + ')')
      g.addColorStop(1, 'rgba(10,4,9,0)')
      c.fillStyle = g
      c.fillRect(-1, -1, 2, 2)
      c.restore()
    }
  c.restore()
}

// These sets are opt-in so locked projects made with the previous lights still render identically.
function studio(c: Ctx, p: Values, w: number, h: number, k: number, x: number, y: number) {
  const r = Math.max(w, h),
    unit = Math.min(w, h),
    portrait = w / h < 1.14,
    take = Number(p.take || 0)
  function wash(x1: number, y1: number, x2: number, y2: number, colors: string[]) {
    const g = c.createLinearGradient(x1, y1, x2, y2)
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
    c.fillStyle = g
    c.fillRect(0, 0, w, h)
  }
  function pool(cx: number, cy: number, rx: number, ry: number, color: string) {
    c.save()
    c.translate(cx, cy)
    c.scale(rx, ry)
    const grad = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    grad.addColorStop(0, color)
    grad.addColorStop(1, color.slice(0, 7) + '00')
    c.fillStyle = grad
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
  if (p.art === 'daylight') {
    const dusk = p.evening
    const floor = h * (portrait ? 0.6 : 0.69)
    wash(0, 0, w, h * 0.17, dusk ? ['#905940', '#e4b28b', '#f6cd9f'] : ['#bdb2a1', '#e9ddcd', '#fff7eb'])
    pool(w * 0.42, floor, w * 0.7, h * 0.32, dusk ? '#76331472' : '#73604c46')
    c.fillStyle = dusk ? '#7e5946' : '#ab9a87'
    c.fillRect(0, floor, w, h - floor)
    pool(w * 0.52, h * 0.9, w * 0.89, h * 0.35, dusk ? '#f4c498f0' : '#fff2d8f0')
    c.save()
    c.beginPath()
    c.rect(0, 0, w, floor)
    c.clip()
    for (const v of [0, 0.23, 0.51]) {
      c.save()
      c.translate((0.27 + k * 0.1 + v) * w, floor)
      c.transform(1, 0, 0.37, 1, 0, 0)
      const g = c.createLinearGradient(0, 0, w * 0.23, 0)
      for (const [pos, a] of [
        [0, '00'],
        [0.09, '47'],
        [0.85, '56'],
        [1, '00'],
      ] as const)
        g.addColorStop(pos, (dusk ? '#ffde99' : '#fffef8') + a)
      c.fillStyle = g
      c.fillRect(0, -floor, w * 0.23, floor)
      c.restore()
    }
    c.restore()
    c.fillStyle = '#3829112a'
    c.fillRect(0, floor, w, Math.max(1, h * 0.0017))
    pool(w * 0.52, floor + 0.01 * h, w * 0.42, h * 0.05, '#3923172c')
    return true
  }
  if (p.art === 'resonance') {
    // Keep the light and linework behind the ear cups, well clear of the headline.
    const cx = portrait ? w * 0.5 : p.cover ? w * 0.76 : x,
      cy = portrait ? h * 0.44 : h * 0.5
    if (p.dark) wash(0, 0, w, h, ['#1c120b', '#211500', '#130e09'])
    else wash(0, 0, w, h, ['#ebab12', '#ffce45', '#d89200'])
    pool(cx, cy, unit * 0.75, unit * 0.73, p.dark ? '#ec9b17db' : '#fff6acbf')
    c.save()
    c.beginPath()
    c.rect(
      portrait ? 0 : cx - unit * 0.52,
      portrait ? cy - h * 0.32 : 0,
      portrait ? w : unit * 1.04,
      portrait ? h * 0.64 : h,
    )
    c.clip()
    const beat = Number(p.pulseStart || 0) + Number(p.pulseCount || 0) * k
    const response = Math.pow(1 - (beat % 1), 4)
    for (let j = 0; j < 32; j++) {
      const phase = (j / 32 + k * 0.12) % 1
      const radius = unit * (0.21 + phase * 0.36 + response * (1 - phase) * 0.028)
      const intensity = (0.43 + 0.19 * response) * Math.sin(Math.PI * phase) ** 2
      c.strokeStyle = p.dark ? 'rgba(255,209,102,' + intensity + ')' : 'rgba(255,252,217,' + intensity + ')'
      c.lineWidth = Math.max(0.6, unit * 0.0014)
      c.beginPath()
      c.ellipse(
        cx,
        cy,
        radius * (0.84 + 0.09 * Math.sin(k * 6 + j * 0.3)),
        radius,
        Math.PI * (k * 0.65 + j * 0.014),
        0,
        Math.PI * 2,
      )
      c.stroke()
    }
    c.restore()
    return true
  }
  if (p.art === 'race') {
    const dark = !!p.dark,
      primary = String(p.accent)
    if (!dark) wash(0, 0, w, h, ['#eeeae0', '#f7f4f1', '#d2ceca'])
    else wash(0, h, w, 0, ['#110d10', '#1d171b', '#0d0c0d'])
    pool(x, y, w * 0.65, h * 0.31, primary + '99')
    c.save()
    c.translate(w * (0.57 - 0.14 * k), h * (take % 2 === 0 ? 0.51 : 0.46))
    c.rotate(take % 3 === 2 ? 0.22 : -0.32)
    const g = c.createLinearGradient(-w * 0.58, 0, w * 0.65, 0)
    g.addColorStop(0, primary + '00')
    g.addColorStop(0.33, dark ? primary + 'cd' : '#ffffffef')
    g.addColorStop(1, primary + '0c')
    c.fillStyle = g
    const sign = take % 2 === 0 ? 1 : -1
    const base = portrait ? h * 0.19 : h * 0.24
    c.fillRect(-r, -base, 2 * r, 2 * base)
    for (let j = 0; j < 6; j++) {
      c.fillStyle = dark ? '#fff6e8a5' : '#301a1968'
      c.fillRect(
        w * (k * 0.8 - 0.97 + (j % 3) * 0.15),
        sign * (base + h * (0.007 + j * 0.0075)),
        w * (0.42 + j * 0.1),
        h * (0.001 + j * 0.00035),
      )
    }
    c.restore()
    return true
  }
  if (p.art === 'precision') {
    if (p.dark) {
      wash(0, 0, 0, h, ['#07080c', '#13151d', '#202636', '#07090f'])
      pool(x, h * 0.59, w * 0.49, h * 0.55, '#879acb88')
      pool(w * (0.22 + 0.48 * k), h * 0.69, w * 0.43, h * 0.09, '#adc7ff54')
    } else wash(0, h, w * 0.66, 0, ['#bbbcc5', '#f8f8fa', '#e2e5ec'])
    if (p.turntable) pool(w * 0.5, h * 0.78, w * 0.33, h * 0.04, '#080c2099')
    return true
  }
  if (p.art === 'glass') {
    if (p.dark) {
      wash(0, 0, w, h, ['#1d120c', '#0f0909', '#271a11', '#130b0a'])
      pool(x, y, unit * 0.67, unit * 0.72, '#b17a44b0')
      pool(x, h * 0.85, unit * 0.69, h * 0.12, '#ffc5743b')
      if (p.turntable) pool(x, h * 0.88, unit * 0.38, h * 0.043, '#0a0404cc')
    } else wash(0, 0, w, h, ['#cdb294', '#fff1d9', '#d7b999'])
    c.save()
    c.translate(x + unit * (k - 0.5) * 0.26, y)
    c.rotate(-0.44)
    const high = p.dark ? '#ffdeab' : '#fffdf6'
    for (const d of [-0.52, -0.4, 0.23, 0.268, 0.42]) {
      const left = d * unit,
        width = unit * (d < 0 ? 0.13 : 0.044)
      const brush = c.createLinearGradient(left, 0, left + width, 0)
      brush.addColorStop(0, high + '00')
      brush.addColorStop(0.77, high + (p.dark ? '19' : '33'))
      brush.addColorStop(1, high + '00')
      c.fillStyle = brush
      c.fillRect(left, -r, width, 2 * r)
    }
    c.restore()
    return true
  }
  return false
}
