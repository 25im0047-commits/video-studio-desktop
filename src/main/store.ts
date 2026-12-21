import fs from 'node:fs'
import { Outputs, retainedAssets, verifyAssets } from './audit'
import path from 'node:path'
import { Delivery, type Destinations } from './delivery'
import { Management } from './management'
import { cloneNew, fingerprint } from './disk'
import { checkpoint, materialize } from './checkpoints'
import { createHash, randomUUID } from 'node:crypto'
import {
  type Project,
  type Job,
  type Book,
  type Prefs,
  type Entry,
  type Session,
  type Asset,
  defaults,
  parseProject,
  id,
  refs,
  brandRefs,
  dependencyIds,
} from '../shared/model'
export const safe = (s: string) => {
  if (typeof s !== 'string' || !/^[\w-]{1,90}$/.test(s)) throw Error('不正なID')
  return s
}
export function join(root: string, ...parts: string[]) {
  let p = root
  for (const item of parts) {
    if (typeof item !== 'string' || !item || item === '.' || item === '..' || /[\/\\\0]/.test(item))
      throw Error('不正なパス')
    p = path.join(p, item)
    if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('管理領域のリンクは使用できません')
  }
  return p
}
export const mkdir = (p: string) => {
  fs.mkdirSync(p, { recursive: true, mode: 0o700 })
  return p
}
export const read = <T>(file: string, fallback: T): T =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback
export function atomic(file: string, data: any) {
  const temp = file + '.' + randomUUID() + '.partial'
  mkdir(path.dirname(file))
  try {
    const fd = fs.openSync(temp, 'wx', 0o600)
    try {
      fs.writeFileSync(fd, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temp, file)
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
  }
}
export const disk = (p: string) => {
  const s = fs.statfsSync(p)
  return s.bavail * s.bsize
}
export function checkSpace(p: string, bytes = 0) {
  if (disk(p) < bytes + 256 * 1024 ** 2)
    throw Error('ディスクの空きが不足しています。256 MB の予備領域を残してください。')
}
export function bytes(dir: string): number {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink()) return 0
  return stat.isDirectory()
    ? fs.readdirSync(dir).reduce((n, f) => n + bytes(path.join(dir, f)), 0)
    : stat.size
}
export async function sha(file: string) {
  const h = createHash('sha256')
  for await (const b of fs.createReadStream(file)) h.update(b)
  return h.digest('hex')
}
export const readVersionFile = materialize
// Validating a future location must never run migrations, recover edits, or
// create a library in that directory before the user actually switches to it.
export function inspectDataRoot(dir: string) {
  const base = fs.realpathSync(dir)
  const root = join(base, 'Desktop')
  const marker = join(root, 'studio-v2.json')
  if (fs.existsSync(marker)) {
    const data = read<{ app: string; schema?: number }>(marker, { app: '' })
    if (data?.app !== 'video-studio-desktop') throw Error('別のアプリの保存先です')
    if (data.schema !== undefined && data.schema !== 2) throw Error('この版で扱えないデータ形式です')
  } else if (fs.existsSync(root) && fs.readdirSync(root).some(f => f !== '.DS_Store')) {
    throw Error('Desktop に別のデータがあります。空の保存先を選んでください。')
  }
  fs.accessSync(fs.existsSync(root) ? root : base, fs.constants.R_OK | fs.constants.W_OK)
  return { base, root, marker }
}
export class Store {
  readonly outputs = new Outputs(this)
  readonly management: Management
  readonly delivery: Delivery
  root: string
  book: Book
  prefs: Prefs
  jobs: Job[]
  issues: string[] = []
  docs = new Map<string, Project>()
  duplicates = 0
  reading = 0
  constructor(dir: string, destination?: Destinations) {
    const { base, root, marker } = inspectDataRoot(mkdir(dir))
    this.root = mkdir(root)
    if (!fs.existsSync(marker)) atomic(marker, { app: 'video-studio-desktop', schema: 2 })
    for (const d of ['projects', 'assets', 'cache', 'exports', 'backups', 'library', 'extensions', 'logs'])
      mkdir(this.path(d))
    this.prefs = { ...structuredClone(defaults), ...read(this.path('prefs.json'), {}) }
    this.book = read(this.path('library', 'index.json'), { assets: {}, entries: [] })
    this.duplicates = read(this.path('library', 'duplicates.json'), 0)
    this.jobs = read(this.path('exports', 'queue.json'), [])
    for (const j of this.jobs)
      if (j.file) {
        try {
          j.file = this.outputs.path(j)
        } catch {
          delete j.file
        }
      }
    for (const j of this.jobs)
      if (['render', 'queued', 'verify', 'review', 'fix'].includes(j.state)) {
        j.state = 'stopped'
        j.error = '前回の処理は中断されました'
      }
    for (const j of this.jobs)
      if (j.review?.running)
        Object.assign(j.review, {
          running: false,
          passed: false,
          status: '確認中断',
          error: '前回終了時に処理が中断されました。再確認してください。',
        })
    for (const key of fs.readdirSync(this.path('projects')).filter(f => /^[\w-]+$/.test(f))) {
      try {
        const file = this.projectPath(key, 'project.json')
        let d: Project
        try {
          d = parseProject(read(file, null))
        } catch {
          const backup = this.path('backups', key + '.json')
          const files = [backup, ...this.history(key).map(v => this.versionPath(key, v.id))]
          const valid = files
            .map(f => {
              try {
                const v = readVersionFile(f)
                return parseProject(v?.doc ?? v)
              } catch {
                return null
              }
            })
            .find(q => q?.id === key)
          if (!valid) throw Error('有効な復旧データがありません')
          d = valid
          if (fs.existsSync(file))
            fs.copyFileSync(
              file,
              this.projectPath(key, 'recovery-' + id() + '.json'),
              fs.constants.COPYFILE_EXCL,
            )
          atomic(file, d)
          this.issues.push(d.name + ' をバックアップから復旧しました')
        }
        if (d.id !== key) throw Error('フォルダと文書IDが一致しません')
        this.docs.set(key, d)
      } catch (e) {
        this.issues.push(key + ' ／ ' + String(e))
      }
    }
    this.management = new Management(this)
    this.delivery = new Delivery(
      this,
      destination || {
        legacyProjects: [],
        profile: path.join(base, 'profile'),
        defaultDir: path.join(base, 'VIDEO STUDIO', '完成動画'),
      },
    )
    this.recoverPending()
  }
  journal(d: Project) {
    const doc = parseProject(d, new Set(Object.keys(this.book.assets)))
    if (!this.docs.has(doc.id)) throw Error('復旧用の対象がありません')
    checkSpace(this.root, JSON.stringify(doc).length * 4)
    atomic(this.projectPath(doc.id, 'draft.json'), { time: Date.now(), doc })
  }
  sameContent(a: Project, b: Project) {
    return JSON.stringify({ ...a, rev: 0, updated: 0 }) === JSON.stringify({ ...b, rev: 0, updated: 0 })
  }
  recoverPending() {
    for (const key of [...this.docs.keys()]) {
      try {
        const file = this.projectPath(key, 'draft.json')
        if (!fs.existsSync(file)) continue
        const d = parseProject(read<any>(file, null)?.doc, new Set(Object.keys(this.book.assets)))
        if (d.id !== key) throw Error('復旧データのID不一致')
        if (!this.sameContent(d, this.docs.get(key)!)) {
          const alt = this.fork(d, d.name.slice(0, 128) + ' · 復旧版')
          this.issues.push('未保存の変更を「' + alt.name + '」として復旧しました。元の版も残っています。')
        }
        fs.unlinkSync(file)
      } catch (e) {
        this.issues.push('復旧用データを保持しました ／ ' + String(e))
      }
    }
  }
  path(...s: string[]) {
    return join(this.root, ...s)
  }
  projectPath(key: string, ...s: string[]) {
    return this.path('projects', safe(key), ...s)
  }
  assetPath(a: Asset) {
    return this.path('assets', safe(a.id) + '.' + safe(a.ext))
  }
  cache(key: string, suffix: string) {
    return this.path('cache', safe(key) + '.' + suffix)
  }
  variant(key: string, variant: string) {
    const a = this.book.assets[safe(key)]
    if (!a || a.id !== key) throw Error('素材が見つかりません')
    if (variant === 'thumb' && a.thumb) return this.cache(key, 'jpg')
    if (variant === 'proxy' && a.proxy) return this.cache(key, a.alpha ? 'webm' : 'mp4')
    if (variant === 'converted' && a.derived) {
      const b = this.book.assets[a.derived]
      if (!b) throw Error('変換済み素材がありません')
      return this.assetPath(b)
    }
    return this.assetPath(a)
  }
  get(key: string) {
    const d = this.docs.get(safe(key))
    if (!d) throw Error('プロジェクトがありません')
    return structuredClone(d)
  }
  projects() {
    return [...this.docs.values()].sort((a, b) => b.updated - a.updated)
  }
  savePrefs(p: Prefs) {
    atomic(this.path('prefs.json'), p)
    this.prefs = p
  }
  saveBook() {
    this.management.registerMissing()
    atomic(this.path('library', 'index.json'), this.book)
  }
  saveJobs() {
    atomic(
      this.path('exports', 'queue.json'),
      this.jobs.map(j => {
        const r = this.management.data.receipts[j.id]
        if (r && !j.purpose) return { ...j, file: this.path('exports', j.id, r.original) }
        return j
      }),
    )
  }
  save(input: Project, reason = '', create = false) {
    const d = parseProject(input, new Set(Object.keys(this.book.assets))),
      old = this.docs.get(d.id)
    if (create ? !!old || fs.existsSync(this.projectPath(d.id)) : !old || old.rev !== d.rev)
      throw Error('別の変更が先に保存されました。変更を別案で保存するか、最新版を開き直してください。')
    checkSpace(this.root)
    if (old) {
      const current = read<Project | null>(this.projectPath(old.id, 'project.json'), null)
      if (current?.rev !== old.rev || JSON.stringify(parseProject(current)) !== JSON.stringify(old))
        throw Error('ディスク上の変更と競合しました。上書きを中止しました。')
      if (reason && (this.prefs.versions || reason.startsWith('AI'))) {
        // New AI results already have a protected restore point. Preserve explicit manual saves.
        const saved = this.historyHead(old.id)
        if (
          reason.startsWith('手動') ||
          !saved ||
          saved.reason !== '生成結果' ||
          JSON.stringify(saved.doc) !== JSON.stringify(old)
        )
          this.snapshot(old, reason)
      }
      if (this.prefs.backup) atomic(this.path('backups', old.id + '.json'), old)
    } else {
      for (const key of ['ai', 'reviews', 'versions', 'code', 'previews'])
        mkdir(this.projectPath(d.id, key))
    }
    d.rev = (old?.rev ?? 0) + 1
    d.updated = Date.now()
    d.created = old?.created ?? d.updated
    atomic(this.projectPath(d.id, 'project.json'), d)
    this.docs.set(d.id, d)
    if (old)
      try {
        const file = this.projectPath(d.id, 'draft.json')
        if (fs.existsSync(file)) {
          const journal = parseProject(read<any>(file, null)?.doc)
          if (this.sameContent(journal, d) || (journal.rev === old.rev && !reason.startsWith('AI')))
            fs.unlinkSync(file)
        }
      } catch {
        /* A stale journal can only create another recovery copy. */
      }
    return structuredClone(d)
  }
  fork(d: Project, name = d.name + ' のコピー') {
    return this.save({ ...d, id: id(), rev: 0, name: name.slice(0, 148), status: 'active' }, '', true)
  }
  historyHead(key: string) {
    const dir = this.projectPath(key, 'versions')
    const last = fs
      .readdirSync(dir)
      .filter(n => /^[\w-]+\.json(?:\.gz)?$/.test(n))
      .sort()
      .at(-1)
    if (last)
      try {
        return readVersionFile(join(dir, last))
      } catch {
        return
      }
  }
  snapshot(d: Project, reason: string) {
    const v = {
      id: Date.now() + '-' + id().slice(0, 8),
      time: Date.now(),
      reason,
      auto: !/^(手動|AI|復元|バージョン)/.test(reason),
      doc: d,
    }
    checkpoint(this.projectPath(d.id, 'versions'), v)
    return v.id
  }
  versionPath(key: string, vid: string) {
    const file = this.projectPath(key, 'versions', safe(vid) + '.json')
    return fs.existsSync(file) ? file : this.projectPath(key, 'versions', safe(vid) + '.json.gz')
  }
  history(key: string) {
    const dir = this.projectPath(key, 'versions')
    if (!fs.existsSync(dir)) return []
    return fs
      .readdirSync(dir)
      .filter(f => /^[\w-]+\.json(?:\.gz)?$/.test(f))
      .sort()
      .reverse()
      .flatMap(f => {
        try {
          const v = readVersionFile(join(dir, f))
          if (!v?.id || (f !== v.id + '.json' && f !== v.id + '.json.gz') || v.doc?.id !== key)
            throw Error()
          return [
            {
              id: v.id as string,
              time: v.time as number,
              reason: v.reason as string,
              auto: !!v.auto,
              rev: v.doc.rev as number,
              pinned: this.management?.data.pinnedVersions.includes(v.id) || false,
              compressed: f.endsWith('.gz'),
              base: v.delta?.base as string | undefined,
              bytes: fs.statSync(join(dir, f)).size,
            },
          ]
        } catch {
          return []
        }
      })
  }
  version(key: string, vid: string) {
    const v = readVersionFile(this.versionPath(key, vid))
    if (v.id !== vid || v.doc?.id !== key) throw Error('版の記録が一致しません')
    return parseProject(v.doc, new Set(Object.keys(this.book.assets)))
  }
  sessions(key: string): Session[] {
    return read(this.projectPath(key, 'ai', 'sessions.json'), [])
  }
  updateSession(key: string, s: Session) {
    const a = this.sessions(key)
    atomic(this.projectPath(key, 'ai', 'sessions.json'), [s, ...a.filter(v => v.id !== s.id)])
  }
  entry(v: Entry) {
    const old = this.book.entries.find(e => e.id === v.id)
    if (old && old.type !== v.type) throw Error('種類を変更できません')
    const x = { ...v, id: safe(v.id), version: (old?.version || 0) + 1, date: Date.now() }
    atomic(this.path('library', x.id + '-' + x.version + '.json'), x)
    this.book.entries = [x, ...this.book.entries.filter(e => e.id !== v.id)]
    this.saveBook()
    return x
  }
  async ingest(file: string, ext: string) {
    const stat = await fs.promises.lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0)
      throw Error('通常ファイルを選択してください')
    const before = fingerprint(file),
      key = await sha(file),
      existing = this.book.assets[key]
    if (fingerprint(file) !== before) throw Error('読み込み中にファイルが変更されました')
    const dest = this.path('assets', key + '.' + safe(existing?.ext || ext))
    const verifyExisting = async () => {
      const stamp = fingerprint(dest)
      if ((await sha(dest)) !== key || fingerprint(dest) !== stamp)
        throw Error('登録済み原本の内容が変わっています。上書きせずに中止しました')
      if (this.book.assets[key]) {
        this.duplicates++
        atomic(this.path('library', 'duplicates.json'), this.duplicates)
      }
      return { key, existing: this.book.assets[key] }
    }
    if (fs.existsSync(dest)) return verifyExisting()
    const tmp = this.path('assets', id() + '.partial')
    try {
      checkSpace(this.root)
      if (!(await cloneNew(file, tmp))) {
        checkSpace(this.root, stat.size)
        await fs.promises.copyFile(file, tmp, fs.constants.COPYFILE_EXCL)
        await fs.promises.chmod(tmp, 0o600)
      }
      if (fingerprint(file) !== before || (await sha(tmp)) !== key)
        throw Error('取り込み先と元ファイルが一致しません')
      try {
        // A temporary exclusive link within assets closes the concurrent import race.
        // It is never linked to the source and only one name survives the operation.
        fs.linkSync(tmp, dest)
      } catch (e: any) {
        if (e.code === 'EEXIST') return await verifyExisting()
        throw e
      }
      return { key, existing }
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    }
  }
  projectInfo(key: string) {
    const d = this.get(key)
    const brand = this.book.entries.find(e => e.id === d.brand && e.type === 'brand')
    const ids = dependencyIds(this.book.assets, [
      ...brandRefs(brand?.data),
      ...d.sequences.flatMap(s => s.clips.flatMap(refs)),
    ])
    const jobs = this.jobs.filter(j => j.project === d.id)
    const sources = Array.from(ids, ref => this.book.assets[ref]).filter(Boolean)
    return {
      projectBytes: bytes(this.projectPath(d.id)),
      backupBytes: bytes(this.path('backups', d.id + '.json')),
      exportBytes: jobs.reduce((n, j) => n + bytes(this.path('exports', safe(j.id))), 0),
      sources: sources.filter(a => !a.playback).map(a => a.id),
      assetBytes: sources.reduce((n, a) => n + a.bytes, 0),
      versions: fs
        .readdirSync(this.projectPath(d.id, 'versions'))
        .filter(f => /^[\w-]+\.json(?:\.gz)?$/.test(f)).length,
      missing: ids.size - sources.length,
    }
  }
  stats() {
    const used = new Map<string, Set<string>>()
    for (const d of this.docs.values())
      for (const s of d.sequences)
        for (const c of s.clips)
          for (const ref of dependencyIds(this.book.assets, refs(c))) {
            if (!used.has(ref)) used.set(ref, new Set())
            used.get(ref)!.add(d.name)
          }
    return {
      free: disk(this.root),
      cache: bytes(this.path('cache')),
      backups: bytes(this.path('backups')),
      assets: bytes(this.path('assets')),
      duplicates: this.duplicates,
      projects: this.projects().map(d => ({ name: d.name, bytes: bytes(this.projectPath(d.id)) })),
      unused: Object.keys(this.book.assets).filter(k => !used.has(k)),
      used: Object.fromEntries([...used].map(([k, v]) => [k, Array.from(v)])),
    }
  }
  async statistics() {
    return { ...this.stats(), ...(await retainedAssets(this)), exports: bytes(this.path('exports')) }
  }
  async integrity() {
    const errors: string[] = []
    await verifyAssets(this, errors)
    for (const j of [...this.jobs]) {
      const issue = await this.outputs.inspect(j, true)
      if (issue) errors.push(j.name + ' ／ ' + issue)
    }
    return [...new Set(errors)]
  }
  clearCache() {
    let freed = 0
    for (const a of Object.values(this.book.assets))
      for (const ext of ['jpg', 'mp4', 'webm']) {
        const file = this.cache(a.id, ext)
        if (fs.existsSync(file)) {
          freed += bytes(file)
          fs.unlinkSync(file)
        }
        if (ext === 'jpg') delete a.thumb
        else delete a.proxy
      }
    for (const j of this.jobs) {
      const file = this.path('cache', 'view-' + safe(j.id) + (j.opt.alpha ? '.webm' : '.mp4'))
      if (fs.existsSync(file)) {
        freed += bytes(file)
        fs.unlinkSync(file)
      }
    }
    this.saveBook()
    return freed
  }
}
