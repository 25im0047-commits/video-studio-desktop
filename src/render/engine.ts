import { cyclorama, pedestal } from './product'
import { type Assets, type Seq, type Clip, type Values, clamp, end, media } from '../shared/model'
import { audible, visibleAt, sample, localTime, isMedia } from '../shared/edit'
import { fitRect } from '../shared/template'
import { joinMask } from './transition'
import { picturePlan } from '../shared/transition'
import { Stage } from './stage'
import { caption, effect, entrance, filter } from './effects'
import { CodePlayer } from './code'
import { createBus } from './mix'
type Sound = { el: HTMLMediaElement; bus?: ReturnType<typeof createBus>; url: string }
function releaseSound(s: Sound) {
  s.el.pause()
  s.el.removeAttribute('src')
  s.el.load()
  s.bus?.disconnect()
}
function event(el: HTMLMediaElement | HTMLImageElement, name: string, ms = 10000) {
  return new Promise<void>((res, rej) => {
    function clear() {
      clearTimeout(timer)
      el.removeEventListener(name, done)
      el.removeEventListener('error', fail)
    }
    function done() {
      clear()
      res()
    }
    function fail() {
      clear()
      rej(
        Error(
          '素材をデコードできません ' + (el instanceof HTMLMediaElement ? el.error?.message || '' : ''),
        ),
      )
    }
    const timer = setTimeout(fail, ms)
    el.addEventListener(name, done)
    el.addEventListener('error', fail)
  })
}
export function getSource(assets: Assets, c: Clip, proxy: boolean) {
  const a = assets[c.asset!]
  if (!a) throw Error('素材が見つかりません ／ ' + c.name)
  if (a.proxy && proxy) return media(a.id, 'proxy')
  if (a.derived) return media(a.derived)
  return media(a.id)
}
function box(ctx: CanvasRenderingContext2D, p: Values, w: number, h: number, t: number) {
  ctx.fillStyle = String(p.color)
  if (p.gradient) {
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2)
    g.addColorStop(0, String(p.color))
    g.addColorStop(1, String(p.color2 || '#15205c'))
    ctx.fillStyle = g
  }
  if (p.fx === 'bars') {
    const vs = String(p.values || '43,86,60,95,71')
      .split(',')
      .map(Number)
    vs.forEach((v, i) =>
      ctx.fillRect(
        -w / 2 + (w * i) / vs.length,
        h / 2,
        (w * 0.78) / vs.length,
        ((-h * v) / 100) * clamp((t - i * 0.05) * 2, 0, 1),
      ),
    )
    return
  }
  ctx.beginPath()
  if (p.shape === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
  else if (p.shape === 'triangle') {
    ctx.moveTo(0, -h / 2)
    ctx.lineTo(w / 2, h / 2)
    ctx.lineTo(-w / 2, h / 2)
    ctx.closePath()
  } else ctx.roundRect(-w / 2, -h / 2, w, h, Number(p.radius || 0))
  if (p.line) {
    ctx.strokeStyle = ctx.fillStyle
    ctx.lineWidth = Number(p.line)
    ctx.stroke()
  } else ctx.fill()
}
export class Engine {
  stage?: Stage
  code?: CodePlayer
  shader?: CodePlayer
  images = new Map<string, HTMLImageElement>()
  sounds = new Map<string, Sound>()
  fonts = new Map<string, FontFace>()
  muted = false
  audio?: AudioContext
  pair?: HTMLCanvasElement
  layer = document.createElement('canvas')
  buffer = document.createElement('canvas')
  modelParts = new Map<string, string[]>()
  disposed = false
  last3D = ''
  private slow = false
  modelView?: { matrix: DOMMatrix; w: number; h: number; mask: boolean }
  constructor(
    public canvas: HTMLCanvasElement,
    public offline = false,
  ) {}
  unlock() {
    if (!this.offline) {
      this.audio ??= new AudioContext()
      void this.audio.resume()
    }
  }
  pause() {
    for (const { el } of this.sounds.values()) el.pause()
  }
  async image(url: string) {
    let img = this.images.get(url)
    if (!img) {
      img = new Image()
      img.src = url
      this.images.set(url, img)
    }
    if (!img.complete) await event(img, 'load')
    if (!img.naturalWidth) throw Error('画像の読み込みに失敗しました')
    return img
  }
  async prepareFont(p: Values) {
    if (!p.fontAsset) return
    const k = String(p.fontAsset)
    if (!this.fonts.has(k)) {
      const font = await new FontFace('vs' + k, 'url("' + media(k) + '")').load()
      document.fonts.add(font)
      this.fonts.set(k, font)
    }
    p.font = 'vs' + k
  }
  cached?: { key: string; start: number; end: number }
  readonly broken = new Set<string>()
  async mediaEl(
    s: Seq,
    c: Clip,
    p: Values,
    f: number,
    a: Assets,
    playing: boolean,
    proxy: boolean,
    previewUrl?: string,
  ) {
    const url = previewUrl || getSource(a, c, proxy)
    let obj = this.sounds.get(c.id)
    if (obj?.url !== url) {
      if (obj) releaseSound(obj)
      const el = document.createElement(c.kind === 'video' ? 'video' : 'audio')
      el.preload = 'auto'
      el.muted = true
      el.src = url
      obj = { el, url }
      this.sounds.set(c.id, obj)
    }
    const { el } = obj
    if (el.readyState < 2) await event(el, 'loadeddata')
    const raw = localTime(s, c, f),
      t = c.p.loop ? raw % el.duration : raw
    // A 30 fps boundary can round down to the previous microsecond in Chromium.
    // Sample just inside the intended frame, including at the start of a trim.
    const target = clamp(
      t + (c.kind === 'video' && !playing ? 0.00015 : 0),
      0,
      Math.max(0, el.duration - 0.001),
    )
    if (Math.abs(el.currentTime - target) > (playing && !el.paused ? 0.075 : 0.0001) || el.seeking) {
      el.currentTime = target
      if (el.seeking) await event(el, 'seeked')
    }
    if (this.offline) return el
    if (!playing || this.disposed) {
      el.pause()
      return el
    }
    if (previewUrl) {
      if (el.paused) await el.play()
      return el
    }
    if (this.audio && !obj.bus) {
      const asset = a[c.asset!]
      const source = asset?.derived && !(proxy && asset.proxy) ? a[asset.derived] : asset
      obj.bus = createBus(this.audio, this.audio.createMediaElementSource(el), source?.channels === 1)
    }
    const fade =
      (p.fadeIn ? clamp((f - c.start) / (Number(p.fadeIn) * s.fps), 0, 1) : 1) *
      (p.fadeOut ? clamp((end(c) - f) / (Number(p.fadeOut) * s.fps), 0, 1) : 1)
    const amp = clamp(Number(p.volume ?? 1), 0, 16) * fade
    obj.bus?.set(this.muted ? 0 : amp, Number(p.pan || 0))
    el.muted = this.muted || !audible(s, c) || t >= el.duration
    el.preservesPitch = false
    el.playbackRate = c.speed
    el.loop = !!c.p.loop
    if (el.paused && t < el.duration) void el.play().catch(() => {})
    return el
  }
  async draw(s: Seq, f: number, a: Assets, playing = false, transparent = false, proxy = false) {
    if (this.slow) throw Error('描画中です')
    this.slow = true
    try {
      await this.compose(s, f, a, playing, transparent, proxy)
    } finally {
      this.slow = false
    }
  }
  private async compose(
    s: Seq,
    f: number,
    a: Assets,
    playing: boolean,
    transparent: boolean,
    proxy: boolean,
  ) {
    if (this.disposed) return
    const W = this.canvas.width,
      H = this.canvas.height,
      sx = W / s.w,
      sy = H / s.h
    if (this.buffer.width !== W || this.buffer.height !== H) {
      this.buffer.width = this.layer.width = W
      this.buffer.height = this.layer.height = H
    }
    const main = this.buffer.getContext('2d')!,
      ctx = this.layer.getContext('2d')!
    main.reset()
    if (!transparent) {
      main.fillStyle = s.bg
      main.fillRect(0, 0, W, H)
    }
    const visible = visibleAt(s, f),
      plan = picturePlan(s, f, visible),
      activeMedia = new Set(plan.map(v => v.clip.id)),
      playhead = f
    let cached = false
    const part = this.cached
    if (!this.offline && playing && part && f >= part.start && f < part.end && !this.broken.has(part.key)) {
      const id = 'preview-' + part.key
      try {
        const clip = { id, kind: 'video', start: part.start, offset: 0, speed: 1, p: {} } as Clip
        const el = await this.mediaEl(s, clip, {}, f, a, true, false, 'studio://app/preview/' + part.key)
        main.drawImage(el as HTMLVideoElement, 0, 0, W, H)
        activeMedia.add(id)
        cached = true
      } catch {
        this.broken.add(part.key)
      }
    }
    this.canvas.dataset.cached = String(cached)
    for (const [k, snd] of this.sounds)
      if (!activeMedia.has(k)) {
        snd.el.pause()
        if (this.sounds.size > 6) {
          releaseSound(snd)
          this.sounds.delete(k)
        }
      }
    const globals: Values = {}
    for (const c of visible)
      if (c.kind === 'light' || c.kind === 'camera') {
        const v = sample(c, f)
        for (const key of c.kind === 'light'
          ? [
              'light',
              'lightX',
              'lightY',
              'lightZ',
              'ambient',
              'rim',
              'lightColor',
              'exposure',
              'reflection',
            ]
          : ['azimuth', 'elevation', 'distance', 'fov', 'orbit', 'panX', 'panY', 'aperture', 'focus'])
          if (v[key] != null) globals[key] = v[key]
      }
    this.last3D = ''
    this.modelView = undefined
    for (const { clip: c, frame: f, join } of plan) {
      if (c.kind === 'camera' || c.kind === 'light' || (c.kind === 'audio' && (this.offline || !playing)))
        continue
      const p = sample(c, f),
        t = (f - c.start + c.phase) / s.fps,
        remaining = (end(c) - f) / s.fps
      const source = isMedia(c) ? await this.mediaEl(s, c, p, f, a, playing && f === playhead, proxy) : null
      if (cached || c.kind === 'audio') continue
      ctx.reset()
      ctx.imageSmoothingQuality = 'high'
      const w = clamp(Number(p.w || s.w), 1, s.w * 20),
        h = clamp(Number(p.h || s.h), 1, s.h * 20)
      const full = c.kind === 'adjust' || c.kind === 'effect' || c.kind === 'transition'
      const fadeIn = clamp(t / Number(p.inTime || 0.45), 0, 1),
        fadeOut = clamp(remaining / Number(p.outTime || 0.45), 0, 1)
      ctx.save()
      if (full) {
        ctx.drawImage(this.buffer, 0, 0)
        if (c.kind === 'transition') {
          ctx.translate(W / 2, H / 2)
          const z = (f - c.start) / c.len
          entrance(ctx, String(p.fx), 1 - Math.abs(z * 2 - 1), W, H, z > 0.5)
          ctx.fillStyle = String(p.color)
          ctx.fillRect(-W / 2, -H / 2, W, H)
        }
      } else {
        ctx.scale(sx, sy)
        ctx.translate(Number(p.x), Number(p.y) + (p.fx === 'float' ? Math.sin(t * 3) * s.h * 0.04 : 0))
        ctx.rotate((Number(p.rotation || 0) * Math.PI) / 180)
        const scale = Number(p.scale ?? 1)
        ctx.scale(scale * (p.flipX ? -1 : 1), scale * (p.flipY ? -1 : 1))
        if (p.enter && join?.side !== 1) entrance(ctx, String(p.enter), fadeIn, w, h)
        if (p.exit && join?.side !== 0) entrance(ctx, String(p.exit), fadeOut, w, h, true)
        if (p.mask) {
          ctx.beginPath()
          ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
          ctx.clip()
        }
        if (c.kind === 'image' || c.kind === 'video') {
          const src =
            c.kind === 'image' ? await this.image(getSource(a, c, proxy)) : (source as HTMLVideoElement)
          if (p.pedestal && src instanceof HTMLImageElement) pedestal(ctx, src, w, h, p)
          if (p.detail && src instanceof HTMLImageElement) {
            const sw = src.naturalWidth,
              sh = src.naturalHeight
            const z = Math.max(w / sw, h / sh) * clamp(Number(p.magnification || 1), 1, 4)
            const x = clamp(
              sw * (Number(p.focusX ?? 0.5) + Number(p.drift ?? 0)) - w / (2 * z),
              0,
              Math.max(0, sw - w / z),
            )
            const y = clamp(sh * Number(p.focusY ?? 0.5) - h / (2 * z), 0, Math.max(0, sh - h / z))
            ctx.drawImage(src, x, y, w / z, h / z, -w / 2, -h / 2, w, h)
          } else if (p.fit === 'cover' || p.fit === 'contain') {
            const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth
            const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight
            ctx.drawImage(
              src,
              ...fitRect(sw, sh, w, h, p.fit, Number(p.anchorX ?? 0.5), Number(p.anchorY ?? 0.5)),
            )
          } else ctx.drawImage(src, -w / 2, -h / 2, w, h)
        } else if (c.kind === 'text' || c.kind === 'subtitle') {
          await this.prepareFont(p)
          caption(ctx, p, w, h, t)
        } else if (c.kind === 'shape' && p.cyclorama) cyclorama(ctx, p, w, h)
        else if (c.kind === 'shape') box(ctx, p, w, h, t)
        else if (c.kind === 'model' || c.kind === 'scene') {
          this.stage ??= new Stage()
          const canvas = await this.stage.draw(
            c,
            { ...p, ...globals },
            a,
            t,
            clamp(Math.round(w * sx), 2, Math.min(8192, W * 2)),
            clamp(Math.round(h * sy), 2, Math.min(8192, H * 2)),
          )
          if (!this.offline) this.modelView = { matrix: ctx.getTransform(), w, h, mask: !!p.mask }
          this.last3D = c.id
          this.modelParts.set(c.id, this.stage.live?.parts.map(v => v.label) || [])
          ctx.drawImage(canvas, -w / 2, -h / 2, w, h)
        } else if (c.kind === 'code') {
          const gpu = p.language === 'glsl',
            player = gpu ? (this.shader ??= new CodePlayer()) : (this.code ??= new CodePlayer())
          const images: Record<string, ImageBitmap> = {}
          for (const param of c.params || [])
            if (param.type === 'asset' && p[param.key])
              images[param.key] = await createImageBitmap(
                await this.image(getSource(a, { ...c, asset: String(p[param.key]) }, false)),
                gpu ? { imageOrientation: 'flipY' } : {},
              )
          const codeFrame = Math.round(t * (c.codeSpace?.fps || s.fps))
          const scale = gpu && !this.offline ? Math.min(1, sx, sy) : 1
          const bitmap = await player.render({
            w: clamp(Math.round((c.codeSpace?.w || w) * scale), 1, 4096),
            h: clamp(Math.round((c.codeSpace?.h || h) * scale), 1, 4096),
            code: c.code,
            p,
            t,
            f: codeFrame,
            duration: c.len / s.fps,
            seed: codeFrame + 1,
            images,
          })
          ctx.drawImage(bitmap, -w / 2, -h / 2, w, h)
          bitmap.close()
        }
      }
      ctx.restore()
      if (p.fx) effect(ctx, p, t, Math.floor(f))
      const opacity = clamp(Number(p.opacity ?? 1), 0, 1)
      let dest = main
      if (join) {
        const pair = (this.pair ??= document.createElement('canvas'))
        if (pair.width !== W || pair.height !== H) {
          pair.width = W
          pair.height = H
        }
        dest = pair.getContext('2d')!
        if (!join.side) dest.reset()
      }
      dest.save()
      if (full && opacity === 1) dest.clearRect(0, 0, W, H)
      dest.globalAlpha = opacity
      dest.globalCompositeOperation = (p.blend || 'source-over') as GlobalCompositeOperation
      if (join) joinMask(dest, join, W, H)
      if (
        p.blur ||
        p.fx === 'blur' ||
        p.fx === 'grade' ||
        p.saturation !== undefined ||
        p.hue ||
        p.contrast ||
        p.brightness
      )
        dest.filter = filter(p, sx)
      dest.drawImage(this.layer, 0, 0)
      dest.restore()
      if (join?.side) main.drawImage(this.pair!, 0, 0)
    }
    if (this.disposed) return
    const dest = this.canvas.getContext('2d')!
    dest.globalCompositeOperation = 'copy'
    dest.drawImage(this.buffer, 0, 0)
    dest.globalCompositeOperation = 'source-over'
    if (this.images.size > 28) this.images.delete(this.images.keys().next().value!)
  }
  dispose() {
    this.disposed = true
    this.pause()
    for (const snd of this.sounds.values()) releaseSound(snd)
    this.sounds.clear()
    this.stage?.dispose()
    this.code?.dispose()
    this.shader?.dispose()
    for (const f of this.fonts.values()) document.fonts.delete(f)
    void this.audio?.close()
  }
}
