import { glslWorker } from './shader'
// An opaque-origin sandbox owns a disposable dedicated Worker. No app bridge in either context.
export const sandboxPage =
  '<!doctype html><meta charset="utf-8"><script>(' +
  runInFrame.toString() +
  ')(' +
  JSON.stringify('(' + glslWorker.toString() + ')()') +
  ')</script>'
function runInFrame(shader: string) {
  let worker: Worker | undefined,
    last = '',
    timer: any
  window.onmessage = e => {
    if (e.source !== parent || e.origin !== 'studio://app') return
    const { code, nonce, ...payload } = e.data
    const send = (v: any) => {
      clearTimeout(timer)
      parent.postMessage({ nonce, ...v }, '*', v.bitmap ? [v.bitmap] : [])
    }
    const gpu = payload.p.language === 'glsl'
    if (gpu) payload.glsl = code
    if (!worker || last !== gpu + ':' + code) {
      worker?.terminate()
      last = gpu + ':' + code
      const script = gpu
        ? shader
        : 'self.onmessage=async function(ev){const {w,h,p,t,f,duration,seed,images}=ev.data;try{const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext("2d");let k=seed;const random=()=>((k=(Math.imul(1664525,k)+1013904223)>>>0)/4294967296);Math.random=random;await (async()=>{\n' +
          code +
          '\n})();const bitmap=canvas.transferToImageBitmap();postMessage({bitmap},[bitmap])}catch(e){postMessage({error:String(e)})}}'
      const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
      worker = new Worker(url)
      URL.revokeObjectURL(url)
    }
    worker.onmessage = msg => {
      if (msg.data.bitmap instanceof ImageBitmap) send({ bitmap: msg.data.bitmap })
      else {
        worker?.terminate()
        worker = undefined
        send({ error: String(msg.data.error || '無効な出力').slice(0, 600) })
      }
    }
    worker.onerror = e => {
      e.preventDefault()
      worker?.terminate()
      worker = undefined
      send({ error: e.message + ' (' + e.lineno + ')' })
    }
    timer = setTimeout(() => {
      worker?.terminate()
      worker = undefined
      send({ error: '演出の処理が時間内に完了しませんでした' })
    }, 2500)
    worker.postMessage(payload, Object.values(payload.images || {}))
  }
}
export class CodePlayer {
  frame = document.createElement('iframe')
  ready: Promise<void>
  constructor() {
    this.frame.sandbox.add('allow-scripts')
    this.frame.hidden = true
    this.frame.src = 'studio-code://runner/runner.html'
    this.ready = new Promise(resolve => (this.frame.onload = () => resolve()))
    document.body.append(this.frame)
  }
  async render(data: any): Promise<ImageBitmap> {
    await this.ready
    return new Promise((res, rej) => {
      const nonce = crypto.randomUUID()
      const clean = () => {
        clearTimeout(timer)
        window.removeEventListener('message', handler)
      }
      const timer = setTimeout(() => {
        clean()
        rej(Error('演出の応答がありません'))
      }, 5000)
      const handler = (e: MessageEvent) => {
        if (e.source !== this.frame.contentWindow || e.data?.nonce !== nonce) return
        clean()
        if (e.data.error) rej(Error(e.data.error))
        else res(e.data.bitmap)
      }
      window.addEventListener('message', handler)
      this.frame.contentWindow!.postMessage({ ...data, nonce }, '*', Object.values(data.images || {}))
    })
  }
  dispose() {
    this.frame.remove()
  }
}
