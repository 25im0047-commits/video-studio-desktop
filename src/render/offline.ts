import { Engine } from './engine'
import { type Assets, type Seq, type ExportOpt } from '../shared/model'
async function exportFrames() {
  const pipe = (window as any).framesOut
  const { s, a, opt, count }: { s: Seq; a: Assets; opt: ExportOpt; count: number } = await pipe.begin()
  const canvas = document.createElement('canvas')
  canvas.width = opt.w
  canvas.height = opt.h
  const engine = new Engine(canvas, true),
    ctx = canvas.getContext('2d', { willReadFrequently: true })!
  try {
    for (let i = 0; i < count; i++) {
      await engine.draw(s, opt.start + (i * s.fps) / opt.fps, a, false, opt.alpha)
      await pipe.write(i, ctx.getImageData(0, 0, opt.w, opt.h).data.buffer)
    }
    await pipe.done()
  } finally {
    engine.dispose()
  }
}
exportFrames().catch(e => (window as any).framesOut.fail(String(e)))
