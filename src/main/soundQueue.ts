import { id, type Asset } from '../shared/model'
import { type Store, atomic, read, checkSpace } from './store'
import { AudioStudio, type AudioRequest } from './audio'
import { clean, type Signal } from './codex'

export type SoundJob = {
  id: string
  date: number
  project?: string
  args: AudioRequest
  state: 'waiting' | 'running' | 'done' | 'error' | 'stopped'
  detail: string
  asset?: string
  seed?: number
}
export interface SoundList {
  jobs: SoundJob[]
  paused: boolean
}

export function validateSound(x: AudioRequest): AudioRequest {
  if (
    typeof x.prompt !== 'string' ||
    !x.prompt.trim() ||
    x.prompt.length > 8000 ||
    !['music', 'instrument', 'sfx', 'raw'].includes(x.type)
  )
    throw Error('音の説明と種類を確認してください')
  const duration = +x.duration,
    bpm = Number(x.bpm ?? 0),
    seed = Number(x.seed ?? -1)
  if (!Number.isFinite(duration) || duration < 1 || duration > 380)
    throw Error('時間は1〜380秒で指定してください')
  if (!Number.isInteger(bpm) || bpm < 0 || bpm > 360) throw Error('BPMを確認してください')
  if (!Number.isSafeInteger(seed) || seed < -1 || seed > 2147483647) throw Error('シードを確認してください')
  return {
    type: x.type,
    prompt: x.prompt.trim(),
    name: (String(x.name || '').trim() || x.prompt).slice(0, 95),
    duration,
    bpm: x.type === 'music' || x.type === 'instrument' ? bpm : 0,
    seed,
    idea: typeof x.idea === 'string' ? x.idea.slice(0, 8000) : undefined,
  }
}

// Local Stable Audio uses one shared model. The app serializes requests even if several
// projects ask for sounds. Restarting never launches a generation without the user.
export class SoundQueue {
  readonly synth: AudioStudio
  canBegin?: (job: SoundJob) => Promise<boolean>
  jobs: SoundJob[] = []
  paused = false
  current?: SoundJob
  private file: string
  private pending = new Map<string, { ok: (a: Asset) => void; fail: (e: Error) => void }>()
  private timer?: NodeJS.Timeout
  private closing = false
  constructor(
    private db: Store,
    private emit: Signal,
  ) {
    this.file = db.path('library', 'audio-queue.json')
    const old = read<SoundList>(this.file, { jobs: [], paused: false })
    this.jobs = old.jobs
    this.paused = old.paused
    for (const j of this.jobs) {
      if (j.state === 'waiting') this.paused = true
      if (j.state === 'running') {
        j.state = 'stopped'
        j.detail = '前回の処理を中断。必要に応じて再実行できます'
      }
    }
    this.synth = new AudioStudio(db, (event, value) => {
      if (event === 'sound') {
        if (this.current && value && this.current.state === 'running') {
          this.current.detail = clean(value).slice(0, 200)
          this.send(false)
        }
      } else this.emit(event, value)
    })
  }
  get active() {
    return !!this.current || this.jobs.some(j => j.state === 'waiting')
  }
  list(): SoundList {
    return { jobs: this.jobs, paused: this.paused }
  }
  private send(save = true) {
    if (save) atomic(this.file, this.list())
    this.emit('audioJobs', this.list())
  }
  submit(request: AudioRequest, project?: string) {
    const args = validateSound(request)
    checkSpace(this.db.root, Math.ceil(args.duration * 44100 * 12))
    if (project) this.db.get(project)
    const job: SoundJob = { id: id(), date: Date.now(), args, project, state: 'waiting', detail: '待機中' }
    this.jobs.push(job)
    try {
      this.send()
    } catch (e) {
      this.jobs.pop()
      throw e
    }
    this.pump()
    return job
  }
  async request(args: AudioRequest, project: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const job = this.submit(args, project)
    const cancel = () => {
      void this.control('cancel', job.id)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await new Promise<Asset>((ok, fail) => this.pending.set(job.id, { ok, fail }))
    } finally {
      signal.removeEventListener('abort', cancel)
      this.pending.delete(job.id)
    }
  }
  async control(action: string, key?: string) {
    if (action === 'pause' || action === 'resume') {
      this.paused = action === 'pause'
      this.send()
      this.pump()
      return
    }
    const j = this.jobs.find(item => item.id === key)
    if (!j) throw Error('音声の処理が見つかりません')
    if (action === 'retry' && !['waiting', 'running'].includes(j.state))
      return this.submit({ ...j.args, seed: j.seed ?? j.args.seed }, j.project)
    if (action === 'first' && j.state === 'waiting') {
      const i = this.jobs.findIndex(item => item.state === 'waiting')
      this.jobs.splice(this.jobs.indexOf(j), 1)
      this.jobs.splice(i, 0, j)
    } else if (action === 'cancel' && (j.state === 'running' || j.state === 'waiting')) {
      const wasRunning = j === this.current
      j.state = 'stopped'
      j.detail = wasRunning
        ? '受け取りを停止しました。Audio Studio側の処理が続く場合があります'
        : '中止しました'
      this.pending.get(j.id)?.fail(Error('音声生成を停止しました'))
      if (wasRunning) {
        this.paused = this.jobs.some(item => item.state === 'waiting')
        this.send()
        await this.synth.client?.stop()
      }
    }
    this.send()
    this.pump()
  }
  private pump() {
    if (this.current || this.paused || this.closing || this.timer) return
    const job = this.jobs.find(x => x.state === 'waiting')
    if (!job) return
    this.timer = setTimeout(() => {
      delete this.timer
      if (this.paused || this.closing) return
      void this.process().catch(e => {
        this.paused = true
        this.emit('error', clean(e))
      })
    }, 5)
  }
  private async process() {
    const j = this.jobs.find(x => x.state === 'waiting')
    if (!j || this.current || this.closing || this.paused) return
    this.current = j
    j.state = 'running'
    j.detail = '接続中'
    try {
      this.send()
      if (this.canBegin && !(await this.canBegin(j))) {
        j.state = 'stopped'
        j.detail = '空き容量の確認で中止しました'
        this.pending.get(j.id)?.fail(Error(j.detail))
        this.paused = this.jobs.some(x => x.state === 'waiting')
        return
      }
      if (this.closing || this.current?.state !== 'running') return
      const a = await this.db.management.scoped(j.project, 'audio', () => this.synth.create(j.args))
      if (this.closing || this.current?.state !== 'running') throw Error('停止しました')
      j.state = 'done'
      j.detail = '生成完了'
      j.asset = a.id
      const seed = this.synth.lastSeed
      if (typeof seed === 'number' && Number.isSafeInteger(seed) && seed >= 0) j.seed = seed
      this.pending.get(j.id)?.ok(a)
    } catch (e) {
      if ((j as SoundJob).state === 'running') {
        j.state = 'error'
        j.detail = clean(e).slice(0, 600)
      }
      this.pending.get(j.id)?.fail(Error(j.detail))
    } finally {
      delete this.current
      this.send()
      this.pump()
    }
  }
  close() {
    this.closing = true
    clearTimeout(this.timer)
    for (const p of this.pending.values()) p.fail(Error('アプリを終了しました'))
    if (this.current) {
      this.current.state = 'stopped'
      this.current.detail = '終了時に停止しました'
    }
    if (this.active) this.send()
    void this.synth.client?.stop()
  }
}
