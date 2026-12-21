import { parentPort, workerData } from 'node:worker_threads'
import { verifyDelivery } from './sceneReview'
try {
  const [root, file, known, required] = workerData
  parentPort!.postMessage({ hash: verifyDelivery(root, file, known, required) })
} catch (e) {
  parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) })
}
