import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Engine } from '../render/engine'
import { example, type Recipe } from '../render/library'
import { st } from './state'

// Generate small, visible posters sequentially. No background worker or persistent asset change.
const images = new Map<string, string>()
type Work = { recipe: Recipe; key: string; live: boolean; update: (src: string) => void }
const queue: Work[] = []
let player: Engine | undefined,
  busy = false,
  timer: number
async function pump() {
  if (busy) return
  busy = true
  clearTimeout(timer)
  while (queue.length) {
    const item = queue.shift()!
    if (!item.live) continue
    if (images.has(item.key)) {
      item.update(images.get(item.key)!)
      continue
    }
    await new Promise<void>(done => requestIdleCallback(() => done(), { timeout: 120 }))
    if (!item.live) continue
    try {
      const view = example(item.recipe)
      if (!player) {
        const canvas = document.createElement('canvas')
        canvas.width = 312
        canvas.height = 176
        player = new Engine(canvas, true)
      }
      await player.draw(view.scene, view.poster, st.assets)
      const data = player.canvas.toDataURL('image/jpeg', 0.92)
      if (images.size >= 120) images.delete(images.keys().next().value!)
      images.set(item.key, data)
      if (item.live) item.update(data)
    } catch {
      player?.dispose()
      player = undefined
    }
  }
  busy = false
  timer = window.setTimeout(() => {
    player?.dispose()
    player = undefined
  }, 1800)
}
export function Sample({
  children,
  cacheKey,
  ...recipe
}: Recipe & { children?: ReactNode; cacheKey?: string }) {
  const key = cacheKey || recipe.fx || recipe.asset?.id || JSON.stringify(recipe.material)
  const [src, set] = useState(images.get(key)),
    ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    set(images.get(key))
    if (images.has(key) || (recipe.asset && recipe.asset.bytes > 96 * 1024 ** 2)) return
    const item: Work = { recipe, key, live: true, update: set }
    const io = new IntersectionObserver(
      entries => {
        if (!entries[0].isIntersecting) return
        io.disconnect()
        queue.push(item)
        void pump()
      },
      { rootMargin: '80px' },
    )
    io.observe(ref.current!)
    return () => {
      io.disconnect()
      item.live = false
    }
  }, [key])
  return (
    <div ref={ref} className="samplePoster">
      {src ? <img src={src} alt="" draggable={false} /> : children}
    </div>
  )
}
export function MotionDemo({
  large = false,
  paired = false,
  ...recipe
}: Recipe & { large?: boolean; paired?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null),
    [error, setError] = useState('')
  const { fx, asset, material, template } = recipe
  const layout = st.doc ? st.seq : undefined
  useEffect(() => {
    setError('')
    const canvas = ref.current!
    const { scene, frames } = example({ ...recipe, layout })
    const width = large ? 768 : 300,
      aspect = scene.w / scene.h
    canvas.width = Math.max(1, Math.round(Math.min(width, ((width * 9) / 16) * aspect)))
    canvas.height = Math.max(1, Math.round(canvas.width / aspect))
    const eng = new Engine(canvas, true)
    let running = true,
      drawing = false,
      raf = 0,
      start = paired ? 0 : performance.now(),
      last = -100
    const loop = async (t: number) => {
      if (!running) return
      if (t - last > 38) {
        drawing = true
        const f = Math.floor(((t - start) * scene.fps) / 1000) % frames
        try {
          await eng.draw(scene, f, st.assets)
          last = t
          canvas.dataset.frame = String(f)
        } catch (e) {
          if (running) setError(String(e))
          return
        } finally {
          drawing = false
          if (!running) eng.dispose()
        }
      }
      if (running) raf = requestAnimationFrame(loop)
    }
    void loop(performance.now())
    return () => {
      running = false
      cancelAnimationFrame(raf)
      if (!drawing) eng.dispose()
    }
  }, [asset?.id, template, material && JSON.stringify(material), fx, large, paired, layout?.id])
  return (
    <>
      <canvas className="demo" ref={ref} hidden={!!error} />
      {error && <small className="warn">{error}</small>}
    </>
  )
}
