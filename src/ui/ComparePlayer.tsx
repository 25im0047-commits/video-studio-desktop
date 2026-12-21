import { useEffect, useRef, useState } from 'react'
import { Play, Pause, StepBack, StepForward, Volume2, VolumeX } from 'lucide-react'
import type { timeline } from '../main/versions'
import { Engine } from '../render/engine'
import { active, duration, codeTime, type Project } from '../shared/model'
import { st, call } from './state'
import { Btn } from './common'
import './versions.css'
export type HistoryRow = ReturnType<typeof timeline>['rows'][number]
const frame = (d: Project, t: number) =>
  Math.max(0, Math.min(duration(active(d)) - 1, Math.floor(t * active(d).fps + 1e-6)))
function create(canvas: HTMLCanvasElement, d: Project, width: number) {
  const s = active(d),
    factor = width / Math.max(s.w, s.h)
  canvas.width = Math.round(factor * s.w)
  canvas.height = Math.round(factor * s.h)
  return new Engine(canvas)
}
// At most one extra renderer, even with thousands of saved versions.
let pending = Promise.resolve()
export function Poster({ item, project }: { item: HistoryRow; project: string }) {
  const el = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = el.current!
    let cancelled = false
    const watcher = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      watcher.disconnect()
      pending = pending
        .then(async () => {
          if (cancelled) return
          const d = await call<Project>('version', { key: project, id: item.id })
          if (cancelled) return
          const renderer = create(canvas, d, 216)
          const s = active(d)
          try {
            await renderer.draw(
              s,
              frame(d, Math.min(1.8, (duration(s) / s.fps) * 0.35)),
              st.assets,
              false,
              false,
              st.prefs.proxy,
            )
          } finally {
            renderer.dispose()
          }
        })
        .catch(() => {
          canvas.title = 'サムネイルを生成できません'
        })
    })
    watcher.observe(canvas)
    return () => {
      cancelled = true
      watcher.disconnect()
    }
  }, [item.id, project])
  return <canvas ref={el} aria-label={'v' + item.rev + ' のサムネイル'} />
}
export function ComparePlayer({ a, b }: { a: Project; b: Project }) {
  const left = useRef<HTMLCanvasElement>(null),
    right = useRef<HTMLCanvasElement>(null)
  const [time, set] = useState(0),
    [playing, play] = useState(false),
    [sound, hear] = useState(0),
    [error, fail] = useState('')
  const controls = useRef<{ seek: (t: number, p: boolean, index: number) => void }>(undefined)
  const end = Math.max(...[a, b].map(d => duration(active(d)) / active(d).fps))
  useEffect(() => {
    const pair = [create(left.current!, a, 680), create(right.current!, b, 680)]
    let cancelled = false,
      token = 0,
      pos = 0,
      start = 0,
      busy = false,
      moving = false,
      audio = 0,
      refresh = false
    async function paint() {
      if (cancelled) return
      if (busy) {
        refresh = true
        return
      }
      busy = true
      try {
        if (moving) pos = Math.min(end, (performance.now() - start) / 1000)
        if (pos >= end) {
          moving = false
          play(false)
        }
        const t = pos
        await Promise.all(
          pair.map(async (engine, i) => {
            const d = i === 0 ? a : b,
              s = active(d),
              f = frame(d, t)
            engine.muted = audio !== i
            await engine.draw(s, f, st.assets, moving && t < duration(s) / s.fps, false, st.prefs.proxy)
            engine.canvas.dataset.frame = String(f)
            if (!moving || cancelled) engine.pause()
          }),
        )
        if (!cancelled) set(t)
      } catch (e) {
        moving = false
        pair.forEach(v => v.pause())
        if (!cancelled) {
          fail(String(e))
          play(false)
        }
      } finally {
        busy = false
        if (!cancelled && (refresh || moving)) {
          refresh = false
          token = requestAnimationFrame(paint)
        }
      }
    }
    controls.current = {
      seek(t, p, index) {
        cancelAnimationFrame(token)
        moving = p
        audio = index
        pos = Math.min(end, Math.max(0, t))
        start = performance.now() - pos * 1000
        for (const v of pair) {
          if (p) v.unlock()
          else v.pause()
        }
        fail('')
        play(p)
        hear(index)
        set(pos)
        void paint()
      },
    }
    void paint()
    return () => {
      cancelled = true
      cancelAnimationFrame(token)
      pair.forEach(v => v.dispose())
      controls.current = undefined
    }
  }, [a, b, end])
  useEffect(() => {
    if (!playing) return
    st.comparing = true
    st.bump()
    return () => {
      st.comparing = false
      st.bump()
    }
  }, [playing])
  const go = (t: number, p = false, index = sound) => controls.current?.seek(t, p, index)
  return (
    <section className="vPlayer">
      <div className="vScreens">
        {[a, b].map((d, i) => (
          <div key={i}>
            <canvas ref={i ? right : left} />
            <div className="row">
              <b>
                {i ? 'B' : 'A'}　v{d.rev}
              </b>
              <small>{codeTime(frame(d, time), active(d).fps)}</small>
              <span className="spacer" />
              <Btn
                small
                icon={i === sound ? Volume2 : VolumeX}
                label={(i ? 'B' : 'A') + ' の音声'}
                active={sound === i}
                onClick={() => go(time, playing, sound === i ? -1 : i)}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="row vTransport">
        <Btn small icon={StepBack} label="前のコマ" onClick={() => go(time - 1 / active(a).fps)} />
        <Btn
          icon={playing ? Pause : Play}
          label={playing ? '比較を一時停止' : '同期再生'}
          onClick={() => go(time >= end ? 0 : time, !playing)}
        />
        <Btn small icon={StepForward} label="次のコマ" onClick={() => go(time + 1 / active(a).fps)} />
        <input
          aria-label="比較位置"
          type="range"
          min={0}
          max={end}
          step="any"
          value={time}
          onChange={e => go(+e.target.value)}
        />
        <small>
          {time.toFixed(2)} / {end.toFixed(2)} 秒
        </small>
      </div>
      {error && <p className="warn">{error}</p>}
    </section>
  )
}
export function CardEditor({ v, save }: { v: HistoryRow; save: (change: unknown) => void }) {
  const [title, name] = useState(v.title ?? ''),
    [memo, note] = useState(v.memo ?? '')
  return (
    <div className="vMeta">
      <div className="row">
        <input
          aria-label="バージョン名"
          placeholder={v.summary}
          value={title}
          maxLength={120}
          onChange={e => name(e.target.value)}
        />
        <Btn
          small
          disabled={title === (v.title || '') && memo === (v.memo || '')}
          onClick={() => save({ title, memo })}
        >
          名前・メモを保存
        </Btn>
        <Btn small active={v.final} onClick={() => save(!v.final)}>
          {v.final ? '完成版を解除' : '完成版に指定'}
        </Btn>
      </div>
      <textarea
        aria-label="版のメモ"
        placeholder="この版のメモ"
        rows={1}
        value={memo}
        maxLength={4000}
        onChange={e => note(e.target.value)}
      />
      {v.ai && (
        <details>
          <summary>
            {v.ai.provider === 'api' ? 'OpenAI API' : 'Codex'}　{v.ai.model}　制作指示
          </summary>
          <p>{v.ai.prompt}</p>
        </details>
      )}
    </div>
  )
}
