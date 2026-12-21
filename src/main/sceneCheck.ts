import { ff, localInput } from './media'
import type { Asset, Prefs } from '../shared/model'
import { sampleFilter, samples, sceneWarnings } from './sceneMotion'
export async function checkShot(
  prefs: Prefs,
  file: string,
  duration: number,
  moving: boolean,
  signal: AbortSignal,
) {
  const notes = new Set<string>()
  const starts =
    duration > 1.5
      ? [0.1, 0.5, 0.9].map(k => Math.max(0, Math.min(duration - 0.38, k * duration - 0.18)))
      : [0]
  for (const t of starts) {
    signal.throwIfAborted()
    const { out } = await ff(
      prefs,
      [
        '-ss',
        String(t),
        ...localInput(file),
        '-map',
        '0:v:0',
        '-vf',
        'fps=12,' + sampleFilter,
        '-frames:v',
        '4',
        '-pix_fmt',
        'gray',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      signal,
      12000,
    )
    for (const note of sceneWarnings(samples(out), moving)) notes.add(note)
  }
  return [...notes]
}
export async function checkShots(
  prefs: Prefs,
  assets: Asset[],
  file: (a: Asset) => string,
  moving: boolean,
  signal: AbortSignal,
) {
  const lines: string[] = []
  const until = Date.now() + 30000
  for (const a of assets) {
    if (a.kind !== 'video') continue
    if (Date.now() > until) {
      lines.push('残りのカットは時間上限のため未確認')
      break
    }
    try {
      const notes = await checkShot(prefs, file(a), a.duration || 0, moving, signal)
      if (notes.length) lines.push(a.name + ' ／ ' + notes.join('、'))
    } catch {
      signal.throwIfAborted()
      lines.push(a.name + ' ／ 映像のサンプルを確認できませんでした')
    }
  }
  return lines.length ? '\n\n映像の確認メモ（端末内の簡易検出）\n' + lines.join('\n') : ''
}
