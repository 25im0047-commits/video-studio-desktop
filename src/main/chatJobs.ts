import fs from 'node:fs'
import path from 'node:path'
import { Agents } from './agent'
import { clean } from './codex'
import { importMedia, inspect, kindOf } from './media'
import {
  active,
  clip,
  duration,
  exportDefaults,
  id,
  newProject,
  type Asset,
  type Job,
  type Project,
} from '../shared/model'
import { checkSpace, type Store } from './store'
import type { RenderQueue } from './render'
import {
  claim,
  startedAt,
  defaultAd,
  frames,
  jobFolder,
  status,
  terminal,
  writeResult,
  type Result,
  type Spec,
} from './chatRequest'

// Each submitted shot becomes independently editable. Offsets in the project are source seconds.
export function assemble(doc: Project, spec: Spec, assets: Asset[]) {
  const s = active(doc),
    fps = s.fps
  let frame = 0
  const shots: NonNullable<Spec['shots']> =
    spec.shots || assets.flatMap((a, file) => (a.kind === 'audio' ? [] : [{ file }]))
  for (const shot of shots) {
    const a = shot.file === undefined ? undefined : assets[shot.file],
      offset = shot.offset || 0
    const available = a?.kind === 'video' ? (a.duration || 0) - offset : undefined
    const count = Math.round((shot.seconds ?? available ?? 4) * fps)
    if (count < 1 || (available !== undefined && count > Math.round(available * fps)))
      throw Error('指定した長さが元の映像を超えています')
    if (a) {
      if (a.kind !== 'image' && a.kind !== 'video') throw Error('映像素材を指定してください')
      const v = clip(s, a.kind, s.tracks[2].id, frame, a)
      v.len = count
      v.offset = offset
      if (shot.mute) v.p.volume = 0
      s.clips.push(v)
    }
    if (shot.text) {
      const title = clip(s, a ? 'subtitle' : 'text', s.tracks[0].id, frame)
      title.p.text = shot.text
      title.len = count
      s.clips.push(title)
    }
    frame += count
  }
  if (spec.music !== undefined) {
    const a = assets[spec.music]
    if (a.kind !== 'audio') throw Error('BGMは音声素材のみ指定できます')
    const bed = clip(s, 'audio', s.tracks[3].id, 0, a)
    bed.len = Math.min(frame, bed.len)
    s.clips.push(bed)
  }
  if (!frame || frame > 1800 * fps) throw Error('直接配置は30分までです')
  return doc
}
export async function validateFiles(db: Store, files: string[]) {
  let bytes = 0
  for (const file of files) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    const canonical =
      process.platform === 'darwin' && /^\/(tmp|var)\//.test(file) ? '/private' + file : file
    if (
      !stat?.isFile() ||
      !stat.size ||
      fs.realpathSync(file).normalize('NFC') !== canonical.normalize('NFC')
    )
      throw Error('通常のローカル素材を指定してください。リンクは使えません。')
    bytes += stat.size
    checkSpace(db.root, bytes)
    const info = await inspect(db.prefs, file)
    const kind = kindOf(path.extname(file).slice(1).toLowerCase())
    if (
      !info.streams.some(
        (v: { codec_type: string }) => v.codec_type === (kind === 'audio' ? 'audio' : 'video'),
      )
    )
      throw Error('ファイルの種類が一致しません')
  }
}

export class ChatJobs {
  private stopped = false
  private tasks = new Map<string, AbortController>()
  private chain = Promise.resolve()
  constructor(
    private profile: string,
    private db: Store,
    private queue: RenderQueue,
    private update: (event: string, value: any) => void,
    private onIdle: () => void,
    private use: (fn: () => Promise<void>) => Promise<void>,
  ) {}
  get busy() {
    return this.tasks.size > 0
  }
  stop() {
    this.stopped = true
    for (const [key, c] of this.tasks) {
      c.abort()
      try {
        const s = status(this.profile, key)
        if (!terminal(s))
          writeResult(jobFolder(this.profile, key), {
            ...s,
            state: 'interrupted',
            message: 'アプリを終了しました。自動再実行しません。',
            updated: Date.now(),
          })
      } catch {
        /* status also detects a lost owner */
      }
    }
  }
  accept(key: string) {
    if (this.stopped || this.tasks.has(key)) return
    const folder = jobFolder(this.profile, key)
    let s = status(this.profile, key)
    if (s.state !== 'queued') return
    const set = (v: Partial<Result>) => {
      if (this.stopped || terminal(s)) return
      s = { ...s, ...v, updated: Date.now() }
      writeResult(folder, s)
    }
    let spec: Spec | undefined
    try {
      spec = claim(this.profile, key)
    } catch {
      set({ state: 'failed', message: '受付内容を確認できませんでした' })
      return
    }
    if (!spec) return
    set({ state: 'running', pid: process.pid, ownerStarted: startedAt(process.pid), message: '処理待ち' })
    const ctrl = new AbortController()
    this.tasks.set(key, ctrl)
    const cancelled = () => fs.existsSync(path.join(folder, 'cancel'))
    let pending = true
    const timer = setInterval(() => {
      if (cancelled() && !ctrl.signal.aborted) {
        ctrl.abort()
        if (pending) set({ state: 'cancelled', message: '開始前に停止しました' })
      }
    }, 200)
    const check = () => {
      if (cancelled()) ctrl.abort()
      ctrl.signal.throwIfAborted()
    }
    const run = async () => {
      pending = false
      check()
      const db = this.db,
        files = spec.files || []
      set({ message: '素材を確認中' })
      await validateFiles(db, files)
      check()
      const [w, h] = frames[spec.format || '16:9']
      const title = spec.title || 'チャット制作 · ' + key.slice(0, 8)
      const base = db.save(newProject(title, w, h, Number(spec.fps || 30)), '', true)
      set({ projectId: base.id, title, message: '素材を読み込み中' })
      const assets: Asset[] = []
      await db.management.scoped(base.id, 'import', async () => {
        for (const file of files) {
          check()
          assets.push(await importMedia(db, file))
        }
      })
      check()
      let doc: Project
      if (spec.engine === 'timeline') {
        doc = db.save(assemble(structuredClone(base), spec, assets), 'チャットから配置')
      } else {
        // No Platform, provider fallback, full access, external tools or interactive approval.
        const worker = new Agents(
          db,
          (event, v) => {
            if (event !== 'ai') return
            if (v.event === 'approval') worker.control(v.id, 'approve', { id: v.data.id, allow: false })
            if (v.event === 'status' && v.status === 'running')
              set({ message: String(v.message || '制作中').slice(0, 160) })
          },
          true,
        )
        const stop = () => {
          for (const task of worker.tasks())
            if (task.status === 'running' || task.status === 'waiting')
              void worker.control(task.id, 'cancel')
        }
        ctrl.signal.addEventListener('abort', stop, { once: true })
        try {
          set({ message: '制作プランを作成中' })
          const result = await worker.start({
            project: base.id,
            session: id(),
            scope: { type: 'all' },
            revision: base.rev,
            mode: 'direct',
            access: 'workspace',
            model: db.prefs.model,
            effort: db.prefs.effort,
            prompt: spec.prompt || (spec.engine === 'photo_ad' ? defaultAd : ''),
            fileIds: [...new Set(assets.map(a => a.id))],
            localAd: spec.engine === 'photo_ad',
            noRender: true,
          })
          if (!result.doc)
            throw Error('タイムラインの編集を確認できません。プロジェクトのチャットをご確認ください')
          doc = result.doc
        } finally {
          ctrl.signal.removeEventListener('abort', stop)
        }
      }
      const seq = active(doc),
        count = duration(seq)
      if (!count) throw Error('タイムラインにクリップがありません')
      set({
        message: 'タイムライン保存済み',
        projectId: doc.id,
        title: doc.name,
        clips: seq.clips.length,
        seconds: count / seq.fps,
      })
      if (spec.preview && !cancelled()) {
        try {
          set({ message: '試写を準備中' })
          const scale = Math.min(1, 640 / Math.max(seq.w, seq.h)),
            dim = (v: number) => 2 * Math.max(1, Math.round((v * scale) / 2))
          const opt = {
            ...exportDefaults(seq, false),
            w: dim(seq.w),
            h: dim(seq.h),
            fps: Math.min(24, seq.fps),
            end: Math.min(count, seq.fps * 30),
          }
          const q = this.queue
          if (q.current || q.preview || q.list.length) throw Error('描画処理が使用中です')
          q.preview = ctrl
          try {
            await q.export({ id: id(), opt } as Job, doc, ctrl.signal, key)
            set({ preview: db.cache('scene-' + key, 'mp4') })
          } finally {
            delete q.preview
            void q.next()
          }
        } catch {
          set({ previewError: '試写は中断または失敗しました。編集内容は保存済みです。' })
        }
      }
      set({ state: 'completed', message: '編集可能なタイムラインを保存しました' })
    }
    this.chain = this.chain
      .then(() => this.use(run))
      .catch(e => {
        set({
          state: ctrl.signal.aborted ? 'cancelled' : 'failed',
          message: ctrl.signal.aborted ? '停止しました' : clean(e).slice(0, 320),
        })
      })
      .finally(() => {
        clearInterval(timer)
        this.tasks.delete(key)
        try {
          if (s.projectId) {
            this.update('book', this.db.book)
            this.update('document', this.db.get(s.projectId))
          }
        } finally {
          if (!this.busy) this.onIdle()
        }
      })
      .catch(() => {})
  }
}
