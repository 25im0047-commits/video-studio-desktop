import fs from 'node:fs'
import { type Job, id } from '../shared/model'
import { Store, checkSpace, join, safe, sha } from './store'
import { ff, inspect, localInput } from './media'

// Render the saved file rather than replaying the project, even if the timeline has changed.
export function playbackFile(db: Store, j: Job) {
  return db.path('cache', 'view-' + safe(j.id) + (j.opt.alpha ? '.webm' : '.mp4'))
}
export class Playbacks {
  pending = new Map<string, Promise<void>>()
  controller = new AbortController()
  last = Promise.resolve()
  constructor(private db: Store) {}
  get(j: Job) {
    if (this.pending.has(j.id)) return this.pending.get(j.id)!
    const promise = this.last.then(() => this.create(j)).finally(() => this.pending.delete(j.id))
    this.pending.set(j.id, promise)
    this.last = promise.catch(() => {})
    return promise
  }
  async create(j: Job) {
    const db = this.db,
      signal = this.controller.signal
    signal.throwIfAborted()
    if (
      !j.file ||
      j.state !== 'done' ||
      !j.info?.decoded ||
      !['mov', 'mp4', 'webm', 'png'].includes(j.opt.format)
    )
      throw Error('完了済みの映像を選択してください')
    const png = j.opt.format === 'png',
      src = db.outputs.path(j)
    if (png) {
      const count = j.info.frames
      if (!Number.isSafeInteger(count) || count <= 0) throw Error('連番の情報がありません')
      const files = await fs.promises.readdir(src, { withFileTypes: true })
      const frames = files.filter(f => /^frame-\d{6,}\.png$/.test(f.name))
      if (frames.length !== count || frames.some(f => !f.isFile()))
        throw Error('連番に欠落、リンク、または追加があります')
    } else if (!j.info.hash || (await sha(src)) !== j.info.hash)
      throw Error('書き出し後にファイルが変更されています')
    const target = playbackFile(db, j),
      suffix = j.opt.alpha ? 'webm' : 'mp4'
    if (fs.statSync(target, { throwIfNoEntry: false })?.size) return
    const tmp = db.path('cache', id() + '.preview.' + suffix)
    checkSpace(db.root, Math.max(1024 * 1024, (j.info.duration || 0) * 850000))
    try {
      const input = png
        ? ['-framerate', String(j.opt.fps), ...localInput(join(src, 'frame-%06d.png'), true)]
        : [...(j.opt.alpha && j.opt.format === 'webm' ? ['-c:v', 'libvpx-vp9'] : []), ...localInput(src)]
      const args = j.opt.alpha
        ? [
            '-c:v',
            'libvpx-vp9',
            '-pix_fmt',
            'yuva420p',
            '-row-mt',
            '1',
            '-cpu-used',
            '6',
            '-auto-alt-ref',
            '0',
            '-b:v',
            '0',
            '-crf',
            '18',
            '-c:a',
            'libopus',
          ]
        : [
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '17',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-movflags',
            '+faststart',
          ]
      await ff(
        db.prefs,
        [
          ...input,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          ...args,
          '-threads',
          '3',
          tmp,
        ],
        signal,
        3600000,
      )
      const info = await inspect(db.prefs, tmp, signal)
      if (
        !info.streams.some((v: any) => v.codec_type === 'video') ||
        Math.abs(Number(info.format.duration) - j.info.duration) > Math.max(0.1, 1 / j.opt.fps)
      )
        throw Error('確認用の長さが一致しません')
      signal.throwIfAborted()
      fs.renameSync(tmp, target)
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    }
  }
}
