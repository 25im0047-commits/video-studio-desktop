import { tr } from '../shared/locale'
import React, { useRef, useEffect, useState, useLayoutEffect } from 'react'
import {
  Play,
  Pause,
  StepBack,
  StepForward,
  SkipBack,
  SkipForward,
  Repeat2,
  Fullscreen,
  Shrink,
  Grid3x3,
  Scan,
  SquareDashed,
  Orbit,
  Move,
  Box,
  Hand,
  Focus,
  ChevronDown,
  RotateCw,
} from 'lucide-react'
import { call, st, useStudio, useFrame } from './state'
import { Btn, drag, cx, drop, Select } from './common'
import { active, clamp, codeTime, end, type Clip } from '../shared/model'
import { sample, visibleAt, available, setKey } from '../shared/edit'
import { toggleFace, region, surfaceMask } from '../render/surface'
import { Engine } from '../render/engine'
function savePoster(canvas: HTMLCanvasElement) {
  const snap = document.createElement('canvas')
  snap.width = 480
  snap.height = Math.round((480 * canvas.height) / canvas.width)
  snap.getContext('2d')!.drawImage(canvas, 0, 0, snap.width, snap.height)
  return new Promise<Uint8Array | undefined>(r =>
    snap.toBlob(async b => r(b ? new Uint8Array(await b.arrayBuffer()) : undefined), 'image/jpeg', 0.82),
  )
}
export function Viewer() {
  const u = useStudio(),
    s = u.seq,
    canvas = useRef<HTMLCanvasElement>(null),
    container = useRef<HTMLDivElement>(null),
    engine = useRef<Engine | null>(null)
  const faceMask = useRef<HTMLCanvasElement>(null)
  const [bounds, setBounds] = useState([640, 360]),
    [error, setError] = useState('')
  const w = Math.max(20, Math.min(bounds[0] - 32, ((bounds[1] - 24) * s.w) / s.h) * u.zoom),
    h = (w * s.h) / s.w
  const selected = u.first,
    isModel = selected && ['model', 'scene'].includes(selected.kind)
  useLayoutEffect(() => {
    const wrap = container.current!,
      ro = new ResizeObserver(() => setBounds([wrap.clientWidth, wrap.clientHeight]))
    ro.observe(wrap)
    const view = (engine.current = new Engine(canvas.current!))
    const mesh = () =>
      u.first && view.last3D === u.first.id ? view.stage?.live?.parts[u.part]?.mesh : undefined
    const showSelection = () => {
      const overlay = faceMask.current
      if (!overlay) return
      overlay.style.visibility = 'hidden'
      if (!u.showFaces || u.playing || u.fullscreen || u.pick !== '面' || u.face < 0) return
      const part = mesh(),
        stage = view.stage,
        transform = view.modelView
      if (!part || !stage || !transform) return
      const { w, h, matrix, mask } = transform
      const bitmap = surfaceMask(stage.renderer, stage.cam, stage.scene, part, u.faces)
      const limit = Math.min(1, 1920 / Math.max(view.canvas.width, view.canvas.height))
      overlay.width = Math.round(view.canvas.width * limit)
      overlay.height = Math.round(view.canvas.height * limit)
      const cx = overlay.getContext('2d')!
      cx.setTransform(new DOMMatrix().scale(limit).multiply(matrix))
      if (mask) {
        cx.beginPath()
        cx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
        cx.clip()
      }
      cx.drawImage(bitmap, -w / 2, -h / 2, w, h)
      overlay.style.visibility = 'visible'
    }
    u.renderer = {
      expandFaces: () => {
        const part = mesh()
        if (!part) throw Error(tr('対象の3Dモデルを単独表示してください'))
        return region(part.geometry, u.face, u.faceAngle)
      },
      unlock: () => view.unlock(),
      pause: () => view.pause(),
      poster: () => savePoster(view.canvas),
    }
    let busy = false,
      pending = false,
      disposed = false,
      prev = '',
      prevQuality = 0
    type Part = { key: string; start: number; end: number }
    let cache: { seq: typeof u.seq; rev: number; parts: Part[] } | undefined
    let timer: number,
      adaptive = 0.5,
      idle = performance.now(),
      lastHead = -1,
      lastRev = -1
    const poll = async () => {
      if (disposed) return
      let delay = 1600
      try {
        if (!u.doc || u.history.dirty || u.history.saving || u.playing) return
        const seq = u.seq,
          rev = u.doc.rev,
          frame = u.head
        if (!seq.clips.some(c => ['code', 'scene', 'model'].includes(c.kind))) return
        if (frame !== lastHead || rev !== lastRev) {
          idle = performance.now()
          lastRev = rev
          lastHead = frame
        }
        const parts = await call<Part[]>('sceneCache', {
          project: u.doc.id,
          rev,
          seq: seq.id,
          frame,
          build: performance.now() - idle > 1200,
        })
        if (!disposed && seq === u.seq && rev === u.doc?.rev && !u.history.dirty)
          cache = { seq, rev, parts }
      } catch {
        delay = 30000
      } finally {
        if (!disposed) timer = window.setTimeout(poll, delay)
      }
    }
    timer = window.setTimeout(poll, 350)
    const paint = async () => {
      if (disposed || !u.doc) return
      if (busy) {
        pending = true
        return
      }
      const seq = u.seq,
        f = u.head
      if (!u.playing) idle = performance.now()
      view.cached =
        u.playing && !u.history.dirty && !u.history.saving && cache?.seq === seq && cache.rev === u.doc.rev
          ? cache.parts.find(p => p.start <= f && f < p.end && !view.broken.has(p.key))
          : undefined
      const heavy =
        u.playing &&
        !view.cached &&
        visibleAt(seq, f).some(
          c => c.kind === 'scene' || c.kind === 'model' || (c.kind === 'code' && c.p.language === 'glsl'),
        )
      const q = heavy ? Math.min(u.quality, adaptive) : u.quality
      const wi = Math.round(seq.w * q),
        hi = Math.round(seq.h * q),
        before = performance.now()
      busy = true
      try {
        if (view.canvas.width !== wi || view.canvas.height !== hi) {
          view.canvas.width = wi
          view.canvas.height = hi
        }
        await view.draw(seq, f, u.assets, u.playing, false, u.prefs.proxy)
        if (disposed) return
        if (heavy && performance.now() - before > 1400 / seq.fps)
          adaptive = Math.max(0.25, adaptive - 0.125)
        if (!u.playing) adaptive = 0.5
        showSelection()
        view.canvas.dataset.frame = String(f)
        if (prev) {
          prev = ''
          setError('')
        }
        const parts = view.modelParts.get(u.first?.id || '') || []
        if (parts.join('|') !== u.parts.join('|')) {
          u.parts = parts
          u.bump()
        }
        if (!u.playing) view.pause()
      } catch (e) {
        if (!disposed && prev !== String(e)) {
          prev = String(e)
          setError(prev)
          if (u.playing) u.stop()
        }
      } finally {
        busy = false
        if (pending && !disposed) {
          pending = false
          void paint()
        }
      }
    }
    let doc = u.doc,
      lastBook = u.library,
      playing = u.playing,
      sel = u.first?.id,
      faces = u.faces,
      overlay = u.showFaces,
      full = u.fullscreen
    const unsub = u.on(() => {
      if (
        u.doc !== doc ||
        lastBook !== u.library ||
        u.quality !== prevQuality ||
        playing !== u.playing ||
        sel !== u.first?.id ||
        faces !== u.faces ||
        overlay !== u.showFaces ||
        full !== u.fullscreen
      ) {
        faces = u.faces
        overlay = u.showFaces
        full = u.fullscreen
        doc = u.doc
        lastBook = u.library
        prevQuality = u.quality
        playing = u.playing
        sel = u.first?.id
        void paint()
      }
    })
    const off = u.onTime(() => void paint())
    void paint()
    return () => {
      disposed = true
      clearTimeout(timer)
      ro.disconnect()
      unsub()
      off()
      view.dispose()
      delete u.renderer
    }
  }, [])
  useEffect(() => {
    if (!u.playing) return
    let raf = 0,
      base = performance.now(),
      offset = u.head
    const play = (t: number) => {
      if (!u.doc || !u.playing) return
      const range = (u.range && u.seq.range) || [0, u.total]
      let f = Math.floor(((t - base) * u.seq.fps) / 1000) + offset
      if (f >= range[1]) {
        if (!u.loop) {
          u.stop()
          u.seek(Math.max(0, range[1] - 1))
          return
        }
        base = t
        offset = range[0]
        f = offset
      }
      if (f !== u.head) u.seek(f)
      raf = requestAnimationFrame(play)
    }
    raf = requestAnimationFrame(play)
    return () => cancelAnimationFrame(raf)
  }, [u.playing, u.current])
  function manipulate(e: React.PointerEvent, mode: string) {
    if (u.playing || e.button > 1) return
    const r = canvas.current!.getBoundingClientRect(),
      ox = e.clientX,
      oy = e.clientY,
      x = ((ox - r.left) * s.w) / r.width,
      y = ((oy - r.top) * s.h) / r.height
    const box = (c: Clip) => {
      const p = sample(c, u.head),
        a = (-Number(p.rotation) * Math.PI) / 180,
        dx = x - Number(p.x),
        dy = y - Number(p.y)
      return [
        (dx * Math.cos(a) - dy * Math.sin(a)) / Number(p.w) / Number(p.scale) + 0.5,
        (dy * Math.cos(a) + dx * Math.sin(a)) / Number(p.h) / Number(p.scale) + 0.5,
      ]
    }
    const inside = (c: Clip) => box(c).every(n => n >= 0 && n <= 1)
    const all = visibleAt(s, u.head)
      .reverse()
      .filter(x => !['camera', 'light', 'effect', 'adjust', 'transition', 'audio'].includes(x.kind))
    const target =
      selected && all.includes(selected) && (inside(selected) || mode !== 'move')
        ? selected
        : all.find(inside)
    if (!target) {
      u.select()
      return
    }
    if (selected !== target) u.select(target)
    if (!available(s, target)) return
    const base = u.doc,
      p = sample(target, u.head)
    const three = ['model', 'scene'].includes(target.kind)
    if (three && (mode === 'move' || mode === 'orbit')) {
      if (['部品', '面'].includes(u.pick) && !e.altKey && e.button !== 1) {
        const b = box(target),
          stage = engine.current!
        if (stage.last3D !== target.id) {
          u.notice(tr('対象の3Dモデルを単独表示してください'))
          return
        }
        const geometry = stage.modelView
        if (geometry) {
          const pt = new DOMPoint(
            (x * stage.canvas.width) / s.w,
            (y * stage.canvas.height) / s.h,
          ).matrixTransform(geometry.matrix.inverse())
          b[0] = pt.x / geometry.w + 0.5
          b[1] = pt.y / geometry.h + 0.5
        }
        const hit = stage.stage?.pick(b[0], b[1])
        if (hit) {
          u.faces = u.pick === '面' ? toggleFace(u.faces, hit.face, e.shiftKey && hit.part === u.part) : []
          u.part = hit.part
          u.showFaces = true
          u.bump()
        } else u.notice(tr('モデルの表面を選んでください'))
        return
      }
      if (u.pick === '周回' || e.altKey) mode = 'orbit'
      if (u.pick === 'パン' || e.button === 1) mode = 'pan'
    }
    const cx = r.left + (Number(p.x) * r.width) / s.w,
      cy = r.top + (Number(p.y) * r.height) / s.h
    drag(
      e,
      (mx, my, ev) => {
        const dx = ((mx - ox) * s.w) / r.width,
          dy = ((my - oy) * s.h) / r.height
        const d = structuredClone(base),
          c = active(d).clips.find(x => x.id === target.id)!
        const set = (k: string, v: number) => {
          if (c.keys[k]?.length) setKey(c, k, u.head, v)
          else c.p[k] = +v.toFixed(4)
        }
        if (mode === 'move' || mode === 'x' || mode === 'y') {
          if (mode !== 'y') set('x', Number(p.x) + dx)
          if (mode !== 'x') set('y', Number(p.y) + dy)
        }
        if (mode === 'scale')
          set(
            'scale',
            clamp(
              (Number(p.scale) * Math.hypot(mx - cx, my - cy)) / Math.max(1, Math.hypot(ox - cx, oy - cy)),
              0.01,
              30,
            ),
          )
        if (mode === 'rotate') {
          const a =
            Number(p.rotation) +
            ((Math.atan2(my - cy, mx - cx) - Math.atan2(oy - cy, ox - cx)) * 180) / Math.PI
          set('rotation', ev.shiftKey ? Math.round(a / 15) * 15 : a)
        }
        if (mode === 'orbit') {
          set('azimuth', Number(p.azimuth) - (mx - ox) * 0.55)
          set('elevation', clamp(Number(p.elevation) + (my - oy) * 0.5, -89, 89))
        }
        if (mode === 'pan') {
          set('panX', Number(p.panX || 0) - (dx * 3) / s.w)
          set('panY', Number(p.panY || 0) + (dy * 3) / s.h)
        }
        if (mode === 'z') set('distance', clamp(Number(p.distance) + dy * 0.01, 0.5, 20))
        u.draft = d
        u.bump()
      },
      cancel => {
        const next = u.draft
        u.draft = undefined
        if (next && !cancel) u.commit(base, next, 'プレビュー操作')
        else u.bump()
      },
    )
  }
  return (
    <div className={cx('viewer', u.fullscreen && 'fullscreen')}>
      <div className="viewerTop">
        <Btn className="subtle" label={tr('シーケンス設定')} onClick={() => u.show('project')}>
          {s.w} × {s.h}　{s.fps} fps <ChevronDown size={12} />
        </Btn>
        <div className="spacer" />
        <Btn
          small
          active={u.safe}
          icon={Scan}
          label={tr('セーフエリア')}
          onClick={() => {
            u.safe = !u.safe
            u.bump()
          }}
        />
        <Btn
          small
          active={u.grid}
          icon={Grid3x3}
          label={tr('三分割ガイド')}
          onClick={() => {
            u.grid = !u.grid
            u.bump()
          }}
        />
        <Select
          value={String(u.quality)}
          label={tr('プレビュー解像度')}
          options={{ '1': tr('フル'), '0.5': '1/2', '0.25': '1/4', '0.75': '3/4' }}
          onChange={v => {
            u.quality = Number(v)
            u.bump()
          }}
        />
        <Select
          value={String(u.zoom)}
          label={tr('プレビュー倍率')}
          options={{
            '1': u.prefs.language === 'en' ? 'Fit' : '全体',
            '0.5': '50%',
            '1.5': '150%',
            '2': '200%',
            '3': '300%',
          }}
          onChange={v => {
            u.zoom = Number(v)
            u.bump()
          }}
        />
      </div>
      <div
        className="monitor"
        ref={container}
        onDragOver={e => e.preventDefault()}
        onDrop={e => void drop(e, u.track.id)}
      >
        <div
          className="stage"
          style={{ width: w, height: h }}
          onPointerDown={e => manipulate(e, 'move')}
          onWheel={e => {
            if (isModel) u.prop('distance', clamp(Number(selected.p.distance) + e.deltaY * 0.004, 0.4, 25))
          }}
        >
          <canvas ref={canvas} aria-label={tr('動画プレビュー')} />
          <canvas className="surfaceMask" width="1" height="1" aria-hidden="true" ref={faceMask} />
          {u.safe && (
            <div className="safety">
              <i />
            </div>
          )}
          {u.grid && (
            <div className="guides">
              <i />
            </div>
          )}
          {!u.playing && selected && !u.fullscreen && <Selection w={w} h={h} dragger={manipulate} />}
        </div>
        {isModel && !u.playing && !u.fullscreen && (
          <div className="modelTools">
            {(['移動', '周回', 'パン', '部品', '面'] as const).map((item, i) => (
              <Btn
                key={item}
                label={tr(item)}
                small
                icon={[Move, Orbit, Hand, Box, Focus][i]}
                active={u.pick === item}
                onClick={() => {
                  u.pick = item
                  u.face = -1
                  u.bump()
                }}
              >
                {tr(item)}
              </Btn>
            ))}
          </div>
        )}
        {error && (
          <button
            className="previewError"
            onClick={() => {
              if (u.first?.kind === 'code') u.show('code')
            }}
          >
            {error}
          </button>
        )}
      </div>
      <div className="transport">
        <Readout />
        <div className="transportBtns">
          <Btn
            small
            label={tr('先頭')}
            icon={SkipBack}
            onClick={() => {
              u.stop()
              u.seek(0)
            }}
          />
          <Btn
            small
            label={tr('1フレーム前')}
            icon={StepBack}
            onClick={() => {
              u.stop()
              u.seek(u.head - 1)
            }}
          />
          <Btn
            className="play"
            icon={u.playing ? Pause : Play}
            label={u.playing ? tr('一時停止') : tr('再生')}
            onClick={() => u.play()}
          />
          <Btn
            small
            label={tr('1フレーム後')}
            icon={StepForward}
            onClick={() => {
              u.stop()
              u.seek(u.head + 1)
            }}
          />
          <Btn
            small
            label={tr('末尾')}
            icon={SkipForward}
            onClick={() => {
              u.stop()
              u.seek(u.total - 1)
            }}
          />
        </div>
        <div className="right">
          <Btn
            small
            label={tr('ループ')}
            active={u.loop}
            icon={Repeat2}
            onClick={() => {
              u.loop = !u.loop
              u.bump()
            }}
          />
          {s.range && (
            <Btn
              small
              label={tr('範囲再生')}
              active={u.range}
              icon={SquareDashed}
              onClick={() => {
                u.range = !u.range
                u.bump()
              }}
            />
          )}
          <Btn
            label={tr('プレビューを拡大')}
            icon={u.fullscreen ? Shrink : Fullscreen}
            onClick={() => {
              u.fullscreen = !u.fullscreen
              u.bump()
            }}
          />
        </div>
      </div>
    </div>
  )
}
function Readout() {
  const f = useFrame()
  return (
    <div className="readout">
      <code>{codeTime(f, st.seq.fps)}</code>
      <small> / {codeTime(st.total, st.seq.fps)}</small>
    </div>
  )
}
function Selection({
  w,
  h,
  dragger,
}: {
  w: number
  h: number
  dragger: (e: React.PointerEvent, m: string) => void
}) {
  const f = useFrame(),
    s = st.seq,
    c = st.first
  if (
    !c ||
    f < c.start ||
    f >= end(c) ||
    !available(s, c) ||
    !visibleAt(s, f).includes(c) ||
    ['audio', 'adjust', 'light', 'camera', 'effect', 'transition'].includes(c.kind)
  )
    return null
  const p = sample(c, f)
  return (
    <div
      className="selection"
      style={{
        left: (Number(p.x) * w) / s.w,
        top: (Number(p.y) * h) / s.h,
        width: ((Number(p.w) * w) / s.w) * Number(p.scale),
        height: ((Number(p.h) * h) / s.h) * Number(p.scale),
        transform: 'translate(-50%,-50%) rotate(' + p.rotation + 'deg)',
      }}
    >
      {['tl', 'tr', 'bl', 'br'].map(k => (
        <b className={k} key={k} onPointerDown={e => dragger(e, 'scale')} />
      ))}
      <b className="turn" onPointerDown={e => dragger(e, 'rotate')}>
        <RotateCw size={12} />
      </b>
      {['model', 'scene'].includes(c.kind) && st.pick === '移動' && (
        <svg viewBox="0 0 120 120" className="gizmo">
          {[
            ['x', 'M60 60 H113', '#ff616d'],
            ['y', 'M60 60 V7', '#4edba2'],
            ['z', 'M60 60 L27 96', '#609eff'],
          ].map(([k, d, col]) => (
            <path
              key={k}
              d={d}
              strokeWidth={5}
              strokeLinecap="round"
              stroke={col}
              onPointerDown={e => dragger(e, k)}
            />
          ))}
        </svg>
      )}
    </div>
  )
}
