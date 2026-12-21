import { BrowserWindow, ipcMain, app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { exportDefaults, active, id, refs, type ExportOpt, type Job, type Project } from '../shared/model'
import { Store, atomic, checkSpace, mkdir, join, sha } from './store'
import { bin, environment, tools } from './media'
import { pngDigest, checksum, readExportSnapshot } from './audit'
import { audioOnly, encodeArgs, validate, verify } from './encode'
import { sceneRanges } from './sceneRanges'
type Work = { job: Job; doc: Project }
export class RenderQueue {
  list: Work[] = []
  current?: Work
  controller?: AbortController
  paused = false
  review?: (j: Job, d: Project) => void
  constructor(
    public db: Store,
    private emit: (channel: string, payload: any) => void,
  ) {}
  send(j: Job, persist = true) {
    if (persist) this.db.saveJobs()
    this.emit('job', this.db.outputs.view(j))
  }
  get(id: string) {
    const j = this.db.jobs.find(j => j.id === id)
    if (!j) throw Error('書き出し履歴がありません')
    return j
  }
  async queue(
    doc: Project,
    opt: ExportOpt,
    parent?: string,
    intent: {
      purpose: NonNullable<Job['purpose']>
      customName?: string
      conversation?: string
      requestId?: string
    } = {
      purpose: 'test',
    },
  ) {
    validate(opt, (await tools(this.db.prefs)).encoders || [])
    const s = active(doc),
      key = id()
    const job: Job = {
      id: key,
      project: doc.id,
      rev: doc.rev,
      name: doc.name + ' ／ ' + s.name,
      date: Date.now(),
      state: 'queued',
      progress: 0,
      opt,
      parent,
      purpose: intent.purpose,
      customName: intent.customName,
      conversation: intent.conversation,
      requestId: intent.requestId,
    }
    const entries = [...new Set(s.clips.flatMap(refs))]
    const snapshot = JSON.stringify({
      doc,
      opt,
      app: app.getVersion(),
      purpose: job.purpose,
      hashes: entries,
      created: job.date,
    })
    job.snapshotHash = checksum(snapshot)
    atomic(this.db.projectPath(doc.id, 'previews', key + '.json'), snapshot)
    this.db.jobs.unshift(job)
    this.list.push({ job, doc })
    this.send(job)
    void this.next()
    return job
  }
  manifest(j: Job) {
    return readExportSnapshot(this.db, j)
  }
  async control(action: string, key: string) {
    if (action === 'pause' || action === 'resume') {
      this.paused = action === 'pause'
      this.emit('queue', this.paused)
      if (!this.paused) void this.next()
      return
    }
    const j = this.get(key)
    if (action === 'retry')
      return this.queue(this.manifest(j), { ...j.opt, folder: undefined, review: false }, j.id, {
        purpose: j.purpose || 'preview',
        customName: j.customName,
        conversation: j.conversation,
        requestId: j.requestId || j.id,
      })
    if (action === 'cancel') {
      if (this.current?.job.id === key) this.controller?.abort()
      else if (this.list.some(x => x.job.id === key)) {
        this.list = this.list.filter(x => x.job.id !== key)
        j.state = 'stopped'
        this.send(j)
      }
    }
    if (action === 'first') this.list.sort((a, b) => +(b.job.id === key) - +(a.job.id === key))
  }
  preview?: AbortController
  async background(x: { project: string; seq: string; rev: number; frame: number; build: boolean }) {
    const d = this.db.get(x.project),
      s = active(d)
    if (d.rev !== x.rev || s.id !== x.seq || !Number.isFinite(x.frame)) return []
    const ranges = sceneRanges(s, x.frame)
    const ready = ranges.filter(v => fs.existsSync(this.db.cache('scene-' + v.key, 'mp4')))
    const part = ranges.find(v => !ready.includes(v))
    if (!x.build || !part || this.current || this.preview || this.list.length || this.paused) return ready
    const dir = this.db.path('cache')
    let bytes = 0
    for (const file of fs.readdirSync(dir))
      if (/^scene-.*[.]mp4$/.test(file)) bytes += fs.lstatSync(join(dir, file)).size
    if (
      bytes >= Math.min(2, this.db.management.data.policy.cacheGB) * 1e9 ||
      fs.statfsSync(this.db.root).bavail * fs.statfsSync(this.db.root).bsize < 2e9
    )
      return ready
    const controller = (this.preview = new AbortController())
    try {
      const scale = Math.min(1, 1920 / Math.max(s.w, s.h), 1080 / Math.min(s.w, s.h))
      const opt = {
        ...exportDefaults(s, false),
        start: part.start,
        end: part.end,
        w: Math.max(2, Math.round((s.w * scale) / 2) * 2),
        h: Math.max(2, Math.round((s.h * scale) / 2) * 2),
        audio: 'none',
      }
      await this.export({ id: id(), opt } as Job, d, controller.signal, part.key)
      ready.push(part)
    } catch (e) {
      if (!controller.signal.aborted) throw e
    } finally {
      delete this.preview
      void this.next()
    }
    return ready
  }
  async next() {
    if (this.preview) {
      if (this.list.length) this.preview.abort()
      return
    }
    if (this.current || this.paused || !this.list.length) return
    this.current = this.list.shift()!
    const { job, doc } = this.current
    this.controller = new AbortController()
    const signal = this.controller.signal
    try {
      job.state = 'render'
      this.send(job)
      await this.export(job, doc, signal)
      job.state = 'done'
      job.completed = Date.now()
      job.progress = 1
      this.db.saveJobs()
      if (job.purpose === 'manual') {
        try {
          await this.db.delivery.deliver(job, 'manual')
        } catch (e) {
          job.deliveryError = String(e)
        }
      }
      this.send(job)
      if (job.opt.review && !audioOnly(job.opt) && job.opt.format !== 'png') this.review?.(job, doc)
    } catch (e) {
      job.state = signal.aborted ? 'stopped' : 'error'
      job.error = signal.aborted ? 'キャンセルしました' : String(e)
      this.send(job)
    } finally {
      delete this.current
      delete this.controller
      void this.next()
    }
  }
  async export(job: Job, doc: Project, signal: AbortSignal, preview?: string) {
    const db = this.db,
      s = active(doc),
      o = job.opt,
      count = Math.max(1, Math.round(((o.end - o.start) * o.fps) / s.fps))
    checkSpace(db.root, Math.min(2e10, Math.ceil((count / o.fps) * ((o.bitrate || 7000) * 125))))
    const name =
      doc.name
        .normalize('NFC')
        .replace(/[\/\\:\x00-\x1f%]/g, '_')
        .replace(/^\.+/, '')
        .slice(0, 50) || 'Movie'
    const dir = preview ? mkdir(db.path('cache')) : mkdir(db.path('exports', job.id))
    const png = o.format === 'png',
      target = preview
        ? db.cache('scene-' + preview, 'mp4')
        : png
          ? join(dir, 'PNG')
          : join(dir, name + '.' + o.format)
    const temp = png
      ? mkdir(join(dir, 'frames.partial'))
      : join(dir, (preview ? job.id : '') + 'partial.' + o.format)
    const file = png ? join(temp, 'frame-%06d.png') : temp
    const { cmd, audio } = encodeArgs(db, s, o, file, count)
    const graph = cmd.indexOf('-filter_complex'),
      filter = join(dir, (preview ? job.id : '') + 'mix.partial.txt')
    if (graph >= 0 && cmd[graph + 1].length > 8192) {
      atomic(filter, cmd[graph + 1])
      cmd.splice(graph, 2, '-/filter_complex', filter)
    }
    signal.throwIfAborted()
    const proc = spawn(bin(db.prefs, 'ffmpeg'), cmd, {
      stdio: ['pipe', 'ignore', 'pipe'],
      env: environment(),
    })
    let log = '',
      win: BrowserWindow | undefined,
      index = 0,
      timer: NodeJS.Timeout | undefined,
      finished = false,
      last = 0,
      failure = ''
    proc.stderr.on('data', b => (log = (log + b).slice(-1500)))
    const fail = (e: unknown) => {
      if (!failure) failure = String(e)
      // FFmpeg can block in its very first read even after SIGTERM. Close our pipe first.
      if (!proc.stdin.destroyed) proc.stdin.destroy()
      if (!proc.killed && proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM')
    }
    const exit = new Promise<void>((resolve, reject) => {
      proc.once('error', reject)
      proc.once('close', code => {
        if (code || failure || !finished) reject(Error(failure || log || 'エンコーダーが終了しました'))
        else resolve()
      })
    })
    const abort = () => fail('キャンセルしました')
    signal.addEventListener('abort', abort, { once: true })
    proc.stdin.on('error', e => {
      if (!finished) fail(e)
    })
    const timeout = () => {
      clearTimeout(timer)
      timer = setTimeout(() => fail('描画の応答がありません'), 60000)
    }
    const failHandler = (e: Electron.IpcMainEvent, msg: string) => {
      if (e.sender === win?.webContents) fail(msg)
    }
    const valid = (e: Electron.IpcMainInvokeEvent) => {
      if (e.sender !== win?.webContents || e.senderFrame !== win?.webContents.mainFrame)
        throw Error('不正な出力元です')
    }
    try {
      if (audioOnly(o)) {
        finished = true
        proc.stdin.end()
      } else {
        win = new BrowserWindow({
          show: false,
          width: 128,
          height: 128,
          webPreferences: {
            preload: path.join(__dirname, 'pipe.cjs'),
            nodeIntegration: false,
            sandbox: true,
            contextIsolation: true,
            backgroundThrottling: false,
            webSecurity: true,
            spellcheck: false,
          },
        })
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
        win.webContents.on('will-navigate', e => e.preventDefault())
        win.webContents.once('render-process-gone', (_, d) =>
          fail('描画プロセスが終了しました ' + d.reason),
        )
        win.webContents.on('console-message', event => {
          if (
            !index &&
            event.level === 'error' &&
            /^Uncaught (SyntaxError|TypeError|ReferenceError|Error):/.test(event.message)
          )
            fail('描画を開始できません ' + event.message.slice(0, 320))
        })
        ipcMain.handle('render:begin', e => {
          valid(e)
          return { s, a: db.book.assets, opt: o, count }
        })
        ipcMain.handle('render:frame', async (e, i: number, data: ArrayBuffer) => {
          valid(e)
          if (i !== index || data.byteLength !== o.w * o.h * 4 || i >= count)
            throw Error('フレーム列が不正です')
          timeout()
          if (i % 30 === 0) checkSpace(dir)
          if (!proc.stdin.write(Buffer.from(data))) await once(proc.stdin, 'drain', { signal })
          index++
          if (Date.now() - last > 120 || index === count) {
            last = Date.now()
            job.progress = (index / count) * 0.97
            if (!preview) this.send(job, false)
          }
        })
        ipcMain.handle('render:end', e => {
          valid(e)
          if (index !== count) throw Error('フレームが不足しています')
          finished = true
          proc.stdin.end()
          timeout()
        })
        ipcMain.on('render:error', failHandler)
        timeout()
        void win.loadURL('studio://app/render.html').catch(fail)
      }
      await exit
      clearTimeout(timer)
      signal.throwIfAborted()
      job.state = 'verify'
      if (!preview) this.send(job)
      job.info = await verify(db, file, o, count, audio, signal)
      signal.throwIfAborted()
      job.info.hash = png ? await pngDigest(temp, count, signal) : await sha(file)
      signal.throwIfAborted()
      fs.renameSync(temp, target)
      if (preview) return
      job.file = target
      if (o.folder)
        try {
          const dst = join(
            fs.realpathSync(o.folder),
            name + '-' + job.id.slice(0, 8) + (png ? '' : '.' + o.format),
          )
          if (fs.existsSync(dst)) throw Error('同名ファイルがあります。共通保存先の出力をお使いください。')
          if (png)
            await fs.promises.cp(target, dst, {
              recursive: true,
              errorOnExist: true,
              force: false,
              mode: fs.constants.COPYFILE_FICLONE,
            })
          else
            await fs.promises.copyFile(
              target,
              dst,
              fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE,
            )
          if ((png ? await pngDigest(dst, count) : await sha(dst)) !== job.info.hash)
            throw Error('コピーの照合に失敗しました')
          job.info.copy = dst
        } catch (e) {
          job.info.copyError =
            '追加先への保存に失敗しました。共通保存先に完成版があります。 ' + String(e).slice(0, 240)
        }
      atomic(join(dir, 'verification.json'), job.info)
      readExportSnapshot(db, job)
      db.outputs.remember(job)
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (!proc.stdin.destroyed) proc.stdin.destroy()
      if (!proc.killed && proc.exitCode === null && proc.signalCode === null) proc.kill()
      for (const event of ['render:begin', 'render:frame', 'render:end']) ipcMain.removeHandler(event)
      ipcMain.off('render:error', failHandler)
      if (win && !win.isDestroyed()) win.destroy()
      if (fs.existsSync(filter)) fs.unlinkSync(filter)
      if (fs.existsSync(temp)) fs.rmSync(temp, { recursive: true, force: true })
    }
  }
}
