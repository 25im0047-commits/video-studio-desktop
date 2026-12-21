import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readVersionFile, type Store } from './store'
import { type Job, type Project, dependencyIds, refs, parseProject } from '../shared/model'

export const checksum = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export function readExportSnapshot(db: Store, j: Job): Project {
  const file = db.projectPath(j.project, 'previews', j.id + '.json')
  const raw = fs.readFileSync(file)
  if (j.snapshotHash && checksum(raw) !== j.snapshotHash)
    throw Error('書き出し時の編集内容が変わっています')
  const { doc } = JSON.parse(raw.toString('utf8'))
  if (doc?.id !== j.project || doc?.rev !== j.rev) throw Error('書き出し時の編集版と一致しません')
  return parseProject(doc)
}
export function archiveReview(j: Job) {
  const r = j.review
  if (!r?.id || r.running || r.hash !== j.info?.hash || r.rev !== j.rev) return
  if (!j.pastReviews) j.pastReviews = []
  if (!j.pastReviews.some(v => v.id === r.id))
    j.pastReviews.unshift({ id: r.id, checksum: checksum(JSON.stringify(r)) })
}
export async function pastReports(db: Store, j: Job) {
  if (j.state !== 'done' || !j.pastReviews?.length) return []
  const error = await db.outputs.inspect(j)
  if (error) throw Error(error)
  const reports = []
  for (const item of j.pastReviews) {
    try {
      const file = db.projectPath(j.project, 'reviews', j.id, item.id, 'review.json')
      const data = await fs.promises.readFile(file)
      if (checksum(data) !== item.checksum) throw Error()
      const r = JSON.parse(data.toString('utf8'))
      if (
        r.id !== item.id ||
        r.hash !== j.info.hash ||
        r.rev !== j.rev ||
        r.running ||
        (r.passed && (!r.model || !r.method || !Number.isFinite(r.score)))
      )
        throw Error()
      reports.push(r)
    } catch {
      reports.push({ id: item.id, invalid: true })
    }
  }
  return reports
}
async function digest(file: string) {
  const h = createHash('sha256')
  for await (const b of fs.createReadStream(file)) h.update(b)
  return h.digest('hex')
}
export async function pngDigest(folder: string, frames: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(frames) || frames < 1) throw Error('連番のフレーム数が不正です')
  const names = await fs.promises.readdir(folder, { withFileTypes: true })
  const files = names.filter(x => /^frame-\d+\.png$/.test(x.name))
  if (files.length !== frames || files.some(x => !x.isFile() || x.isSymbolicLink()))
    throw Error('PNG連番に欠落または追加があります')
  const valid = new Set(files.map(x => x.name)),
    h = createHash('sha256')
  for (let i = 1; i <= frames; i++) {
    signal?.throwIfAborted()
    const name = 'frame-' + String(i).padStart(6, '0') + '.png'
    if (!valid.has(name)) throw Error('PNG連番が連続していません')
    h.update(name + '\n' + (await digest(path.join(folder, name))) + '\n')
  }
  return h.digest('hex')
}
async function json(file: string) {
  return JSON.parse(await fs.promises.readFile(file, 'utf8'))
}
const message = (e: unknown) =>
  e instanceof Error
    ? (e as NodeJS.ErrnoException).code === 'ENOENT'
      ? '必要なファイルがありません'
      : e.message.slice(0, 240)
    : '照合できません'
function signature(file: string) {
  const st = fs.lstatSync(file, { bigint: true })
  if (st.isSymbolicLink() || !st.isFile()) throw Error('通常ファイルを指定してください')
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/')
}

// Never overwrite a historical verdict because the current file has moved or changed.
// Expose a separate view to the editor, withholding approval until the bytes match.
export class Outputs {
  private good = new Map<string, string>()
  private bad = new Map<string, string>()
  private pending = new Map<string, Promise<string>>()
  private initial?: Promise<void>
  constructor(private db: Store) {}
  path(j: Job) {
    if (!j.file || typeof j.file !== 'string' || !/^[a-z0-9]+$/.test(j.opt.format))
      throw Error('出力先が不正です')
    const receipt = this.db.management?.data.receipts[j.id]
    if (
      receipt &&
      (receipt.state === 'ready' ||
        (receipt.state === 'copying' && j.file === this.db.delivery.pathFor(j, receipt)))
    )
      return this.db.delivery.pathFor(j, receipt)
    const base = path.basename(j.file)
    if (j.opt.format === 'png' ? base !== 'PNG' : !base.endsWith('.' + j.opt.format))
      throw Error('保存済みの形式とファイルが一致しません')
    return this.db.path('exports', j.id, base)
  }
  private stamp(j: Job) {
    const output = this.path(j),
      png = j.opt.format === 'png'
    const report = j.review?.passed
      ? this.db.projectPath(j.project, 'reviews', j.id, j.review.id, 'review.json')
      : ''
    return [
      png ? 'png' : signature(output),
      signature(this.db.path('exports', j.id, 'verification.json')),
      signature(this.db.projectPath(j.project, 'previews', j.id + '.json')),
      j.rev,
      j.snapshotHash,
      j.info?.hash,
      report ? signature(report) : '',
      report ? JSON.stringify(j.review) : '',
    ].join('|')
  }
  remember(j: Job) {
    try {
      this.good.set(j.id, this.stamp(j))
      this.bad.delete(j.id)
    } catch (e) {
      this.bad.set(j.id, message(e))
    }
  }
  view(j: Job): Job {
    if (j.state !== 'done') return j
    if (this.db.management?.data.pruned[j.id]) return { ...j, file: undefined, pruned: true }
    let error = this.bad.get(j.id),
      pending = false
    if (!error)
      try {
        pending = this.good.get(j.id) !== this.stamp(j)
      } catch (e) {
        error = message(e)
      }
    if (!error && !pending) return j
    const status = error ? '照合失敗' : 'ファイル照合中'
    return {
      ...j,
      fileError: error,
      checking: pending,
      review: j.review
        ? {
            ...j.review,
            score: undefined,
            summary: undefined,
            issues: [],
            passed: false,
            status,
            stop: undefined,
            error: undefined,
          }
        : undefined,
    }
  }
  async inspect(j: Job, force = false): Promise<string> {
    if (j.state !== 'done') return ''
    const pruned = this.db.management?.data.pruned[j.id]
    if (pruned) {
      try {
        if (
          pruned.hash !== j.info?.hash ||
          this.db.management.data.receipts[j.id] ||
          !['preview', 'test', 'production'].includes(j.purpose || '')
        )
          throw Error()
        readExportSnapshot(this.db, j)
        return ''
      } catch {
        return '整理した確認用動画の復元記録が一致しません'
      }
    }
    const previous = this.pending.get(j.id)
    if (previous) {
      const err = await previous
      if (!force) return err
    }
    const run = async () => {
      try {
        const before = this.stamp(j)
        if (!force && !this.bad.has(j.id) && this.good.get(j.id) === before && j.opt.format !== 'png')
          return ''
        const file = this.path(j),
          db = this.db
        const info = await json(db.path('exports', j.id, 'verification.json'))
        readExportSnapshot(db, j)
        if (
          !info.decoded ||
          info.hash !== j.info?.hash ||
          info.frames !== j.info?.frames ||
          info.bytes !== j.info?.bytes
        )
          throw Error('ファイル検証記録が一致しません')
        if (j.opt.format === 'png') {
          const h = await pngDigest(file, info.frames)
          if (info.hash && info.hash !== h) throw Error('PNG連番の内容が変わっています')
        } else if (!info.hash || (await digest(file)) !== info.hash)
          throw Error('完成ファイルの内容が変わっています')
        if (j.review?.passed) {
          const r = await json(db.projectPath(j.project, 'reviews', j.id, j.review.id, 'review.json'))
          if (
            r.hash !== info.hash ||
            r.rev !== j.rev ||
            !r.passed ||
            r.running ||
            !r.method ||
            !r.model ||
            !isDeepStrictEqual(r, JSON.parse(JSON.stringify(j.review)))
          )
            throw Error('映像と品質確認の記録が一致しません')
        }
        if (before !== this.stamp(j)) throw Error('照合中に記録が更新されました。再確認してください')
        this.good.set(j.id, before)
        this.bad.delete(j.id)
        return ''
      } catch (e) {
        const reason = message(e)
        this.good.delete(j.id)
        this.bad.set(j.id, reason)
        return reason
      }
    }
    const promise = run().finally(() => this.pending.delete(j.id))
    this.pending.set(j.id, promise)
    return promise
  }
  first() {
    return (this.initial ??= (async () => {
      let budget = 256 * 1024 * 1024
      for (const j of this.db.jobs) {
        if (j.state !== 'done' || j.opt.format === 'png' || !(j.info?.bytes <= budget)) continue
        budget -= j.info.bytes
        await this.inspect(j)
      }
    })())
  }
}

export async function retainedAssets(db: Store) {
  const used = new Map<string, Set<string>>(),
    errors: string[] = []
  const ids = new Set(Object.keys(db.book.assets))
  const retain = (name: string, keys: string[]) => {
    for (const k of dependencyIds(db.book.assets, keys)) {
      if (!ids.has(k)) {
        errors.push(name + ' ／ 参照切れ ' + k.slice(0, 14))
        continue
      }
      if (!used.has(k)) used.set(k, new Set())
      used.get(k)!.add(name)
    }
  }
  const doc = (name: string, d: Project) => {
    if (!Array.isArray(d?.sequences)) throw Error('保存データの形式が不正です')
    for (const s of d.sequences)
      for (const c of s.clips) {
        retain(name, refs(c))
        if (c.code) scan(name, c.code)
      }
    if (d.notes) scan(name, d.notes)
  }
  const scan = (name: string, data: unknown) => {
    const walk = [data]
    while (walk.length) {
      const v = walk.pop()
      if (typeof v === 'string') {
        if (ids.has(v)) retain(name, [v])
        else if (v.length >= 64)
          for (const h of v.match(/[a-f0-9]{64}/g) || []) if (ids.has(h)) retain(name, [h])
      } else if (v && typeof v === 'object') for (const child of Object.values(v)) walk.push(child)
    }
  }
  const inspect = async (name: string, read: () => string, fn: (v: any) => void) => {
    try {
      const file = read()
      fn(file.endsWith('.gz') || file.includes('/versions/') ? readVersionFile(file) : await json(file))
    } catch (e) {
      errors.push(name + ' ／ ' + message(e))
    }
  }
  const files = async (dir: string) =>
    fs.promises.readdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') errors.push(message(e))
      return [] as string[]
    })
  for (const d of db.docs.values()) {
    doc(d.name, d)
    const label = (type: string) => d.name + '（' + type + '）'
    try {
      for (const [type, file] of [
        ['バックアップ', db.path('backups', d.id + '.json')],
        ['未保存の変更', db.projectPath(d.id, 'draft.json')],
        ['AI添付', db.projectPath(d.id, 'ai', 'sessions.json')],
      ]) {
        if (fs.existsSync(file))
          await inspect(
            label(type),
            () => file,
            v => (type === 'AI添付' ? scan(label(type), v) : doc(label(type), v.doc || v)),
          )
      }
      for (const session of (await files(db.projectPath(d.id, 'ai'))).filter(k => /^[\w-]+$/.test(k))) {
        for (const work of (await files(db.projectPath(d.id, 'ai', session))).filter(k =>
          /^work-[\w-]+$/.test(k),
        )) {
          for (const name of ['input.json', 'output.json']) {
            const file = db.projectPath(d.id, 'ai', session, work, name)
            if (fs.existsSync(file)) {
              if (fs.statSync(file).size > 64000000) errors.push(label('AI参照情報が大きすぎます'))
              else scan(label('AI作業記録'), await fs.promises.readFile(file, 'utf8'))
            }
          }
        }
      }
      for (const [dir, t] of [
        ['versions', '変更履歴'],
        ['previews', '書き出し時の版'],
        ['', '復旧データ'],
      ]) {
        const list = await files(dir ? db.projectPath(d.id, dir) : db.projectPath(d.id))
        for (const f of list.filter(n =>
          dir ? /^[\w-]+\.json(?:\.gz)?$/.test(n) : /^recovery-[\w-]+\.json$/.test(n),
        )) {
          await inspect(
            label(t),
            () => (dir ? db.projectPath(d.id, dir, f) : db.projectPath(d.id, f)),
            v => doc(label(t), v.doc || v),
          )
        }
      }
    } catch (e) {
      errors.push(d.name + ' ／ ' + message(e))
    }
  }
  const soundJobs = db.path('library', 'audio-queue.json')
  if (fs.existsSync(soundJobs))
    await inspect(
      '音声の生成履歴',
      () => soundJobs,
      v =>
        scan(
          '音声の生成履歴',
          v.jobs.map((j: any) => j.asset),
        ),
    )
  for (const e of db.book.entries) scan(e.name + '（ライブラリ）', e.data)
  for (const f of (await files(db.path('library'))).filter(n => /^[\w-]+-\d+\.json$/.test(n))) {
    await inspect(
      '登録履歴 ' + f,
      () => db.path('library', f),
      e => scan(e.name + '（登録履歴）', e.data),
    )
  }
  try {
    db.management.assertCurrent()
    const m = db.management.data
    for (const [key, c] of Object.entries(m.context))
      if (c.mode === 'choose') retain((db.docs.get(key)?.name || key) + '（指定した参照）', c.assets)
    for (const note of m.notes) scan('制作記録', note.text)
    for (const s of m.sections) {
      const brand = db.book.entries.find(e => e.id === s.brand)
      if (brand) scan(s.name + '（ブランド）', brand.data)
      if (s.brand && !brand) errors.push(s.name + ' ／ ブランドの参照切れ')
    }
  } catch (e) {
    errors.push(message(e))
  }
  const linked = new Set<string>()
  for (const a of Object.values(db.book.assets))
    for (const k of dependencyIds(db.book.assets, [a.id]))
      if (k !== a.id) {
        if (!ids.has(k)) errors.push(a.name + ' ／ 変換元または関連ファイルがありません')
        else linked.add(k)
      }
  for (const pathKey of await files(db.path('projects')))
    if (/^[\w-]+$/.test(pathKey) && !db.docs.has(pathKey))
      errors.push('読み込めないプロジェクト ' + pathKey)
  for (const j of db.jobs) if (!db.docs.has(j.project)) errors.push(j.name + ' ／ 編集データがありません')
  return {
    used: Object.fromEntries([...used].map(([k, names]) => [k, [...names]])),
    unused: errors.length ? [] : [...ids].filter(x => !used.has(x) && !linked.has(x)),
    linked: [...linked],
    usageErrors: [...new Set(errors)],
  }
}
export async function verifyAssets(db: Store, errors: string[]) {
  const ids = new Set(Object.keys(db.book.assets))
  for (const [key, a] of Object.entries(db.book.assets)) {
    try {
      if (key !== a.id || (await digest(db.assetPath(a))) !== a.id) errors.push(a.name + ' 内容不一致')
      const side = db.path('library', a.id + '-voice.json')
      if (fs.existsSync(side) && (await json(side)).hash !== a.id)
        errors.push(a.name + ' 原稿の参照が一致しません')
    } catch {
      errors.push(a.name + ' 参照切れ')
    }
  }
  for (const d of db.docs.values())
    try {
      const disk = parseProject(await json(db.projectPath(d.id, 'project.json')), ids)
      if (!isDeepStrictEqual(JSON.parse(JSON.stringify(parseProject(d))), disk))
        errors.push(d.name + ' ディスク上の編集データが変更されました')
    } catch {
      errors.push(d.name + ' 編集情報のエラー')
    }
  errors.push(...(await retainedAssets(db)).usageErrors)
}
