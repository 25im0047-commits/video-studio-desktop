import { Worker } from 'node:worker_threads'
import { verifyDelivery } from './sceneReview'
declare const __VS_CHECK_SHOTS__: string

// Only the application-bundled verifier can run here, never a script supplied
// by a project. Reading the hashes of scan meshes must not block the editor.
export function acceptShot(
  root: string,
  file: string,
  known: Set<string>,
  required: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (typeof __VS_CHECK_SHOTS__ === 'undefined')
    return Promise.resolve(verifyDelivery(root, file, known, required))
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(__VS_CHECK_SHOTS__, { eval: true, workerData: [root, file, known, required] })
    const stop = () => {
      reject(Error('映像の確認を停止しました'))
      void worker.terminate()
    }
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, 60000)
    worker.once('message', ({ hash, error }) => (error ? reject(Error(error)) : resolve(hash)))
    worker.once('error', reject)
    worker.once('exit', () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      reject(Error('映像を確認できませんでした'))
    })
  })
}
