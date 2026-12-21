import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { type Store, read, mkdir, join, atomic, sha, checkSpace } from './store'
import { id, type Job, active, duration } from '../shared/model'
import { fileComponent, movieName, movie, sameDelivery } from '../shared/delivery'
import type { Receipt } from '../shared/management'
import { readExportSnapshot } from './audit'
import { cloneNew, copyNew, moveNew, fingerprint, streamInfo } from './disk'

type Locations = { current: string; grants: Record<string, { root: string; file?: string }> }
export type Destinations = { defaultDir: string; profile: string; legacyProjects: readonly string[] }
export const legacyProjectKey = (project: string) =>
  createHash('sha256')
    .update('video-studio/legacy-project/v1/' + project)
    .digest('hex')
const normalized = (s: string) => s.normalize('NFC')
function noLinks(dir: string) {
  if (!path.isAbsolute(dir) || dir !== path.normalize(dir)) throw Error('保存先を選択し直してください')
  const segments = dir.split('/').filter(Boolean)
  return join('/', ...segments)
}
function checkName(j: Job, r: Receipt) {
  if (
    r.job !== j.id ||
    r.hash !== j.info?.hash ||
    r.snapshot !== j.snapshotHash ||
    r.revision !== j.rev ||
    r.project !== j.project ||
    !movie(j.opt.format) ||
    !r.name.toLowerCase().endsWith('.' + j.opt.format) ||
    !r.original.endsWith('.' + j.opt.format)
  )
    throw Error('完成動画と履歴の対応を確認できません')
}
const fileOk = async (file: string, hash: string) => {
  const v = fingerprint(file)
  if ((await sha(file)) !== hash || v !== fingerprint(file))
    throw Error('選択したファイルの内容が一致しません')
  return v
}
export class Delivery {
  private locations: Locations
  private locationFile: string
  private linked = new Map<string, Promise<Receipt | undefined>>()
  private tail: Promise<unknown> = Promise.resolve()
  get busy() {
    return this.linked.size > 0
  }
  constructor(
    public db: Store,
    private dest: Destinations,
  ) {
    // Machine permissions live outside portable projects. An imported sidecar cannot
    // grant itself write access to arbitrary absolute paths on this Mac.
    const token = createHash('sha256').update(db.root).digest('hex')
    this.locationFile = join(dest.profile, 'destinations-' + token + '.json')
    this.locations = read<Locations>(this.locationFile, { current: 'default', grants: {} })
    for (const j of db.jobs) {
      const r = db.management.data.receipts[j.id]
      if (r?.state === 'ready')
        try {
          j.file = this.pathFor(j, r)
        } catch {
          j.file = r.name
        }
    }
  }
  get root() {
    return this.directory(this.locations.current)
  }
  private directory(token: string, allowFile = false) {
    if (token === 'default') return noLinks(this.dest.defaultDir)
    const g = this.locations.grants[token]
    if (!g || (!allowFile && g.file)) throw Error('このMacで保存先を選び直してください')
    return noLinks(g.root)
  }
  openRoot() {
    const dir = this.root
    if (this.locations.current === 'default') mkdir(dir)
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
      throw Error('完成動画の保存先を接続するか、設定で変更してください')
    return dir
  }
  // Invoked only with native dialog results, not paths supplied by the renderer.
  setRoot(dir?: string) {
    const next = structuredClone(this.locations)
    if (!dir) next.current = 'default'
    else {
      const root = fs.realpathSync(dir)
      if (
        !fs.statSync(root).isDirectory() ||
        root === '/' ||
        root === this.db.root ||
        root.startsWith(this.db.root + '/') ||
        this.db.root.startsWith(root + '/')
      )
        throw Error('管理データの外に専用フォルダを選択してください')
      next.current =
        Object.keys(next.grants).find(k => next.grants[k].root === root && !next.grants[k].file) || id()
      next.grants[next.current] = { root }
    }
    atomic(this.locationFile, next)
    this.locations = next
    return this.root
  }
  pathFor(j: Job, r = this.db.management.data.receipts[j.id]) {
    checkName(j, r)
    const root = this.directory(r.directory, true)
    const grant = this.locations.grants[r.directory]
    if (grant?.file && (grant.file !== r.name || r.folder))
      throw Error('再リンクしたファイルが一致しません')
    return join(root, ...(r.folder ? [r.folder] : []), r.name)
  }
  private source(j: Job, r: Receipt) {
    return this.db.path('exports', j.id, r.original)
  }
  private complete(j: Job, r: Receipt) {
    const file = this.pathFor(j, r)
    const ready: Receipt = { ...r, state: 'ready' }
    this.db.management.change(m => {
      m.receipts[j.id] = ready
    })
    j.file = file
    delete j.deliveryError
    this.db.outputs.remember(j)
    return ready
  }
  imported = 0
  // v1's scope constrains AI editing, not the rendered range. Only full-length
  // desktop exports with an approval for this exact revision and digest qualify.
  private legacyApproved(j: Job) {
    if (
      !this.dest.legacyProjects.includes(legacyProjectKey(j.project)) ||
      j.purpose ||
      j.state !== 'done' ||
      !j.file ||
      !movie(j.opt.format) ||
      !j.snapshotHash ||
      !j.info?.decoded ||
      !j.opt.review ||
      !j.review?.passed ||
      j.review.running ||
      j.review.error ||
      j.review.rev !== j.rev ||
      j.review.hash !== j.info.hash ||
      j.opt.folder ||
      !this.db.docs.has(j.project)
    )
      return false
    try {
      const d = readExportSnapshot(this.db, j)
      const data = read<any>(this.db.projectPath(j.project, 'previews', j.id + '.json'), {})
      return (
        data.app === '1.0.0' &&
        data.created === j.date &&
        isDeepStrictEqual(data.opt, j.opt) &&
        !data.purpose &&
        j.opt.start === 0 &&
        j.opt.end === duration(active(d))
      )
    } catch {
      return false
    }
  }
  private planLegacy() {
    const { management, jobs } = this.db
    if (management.data.legacySelection || !jobs.some(j => !j.purpose)) return
    const choices = new Map<string, string>()
    const stamp = (j: Job) => j.completed ?? j.date
    for (const j of [...jobs].sort((a, b) => stamp(b) - stamp(a))) {
      if (!choices.has(j.project) && !management.data.pruned[j.id] && this.legacyApproved(j))
        choices.set(j.project, j.id)
    }
    // Record the selection before publishing. Full source, report and snapshot
    // verification in commit() fails closed on corruption, without substituting
    // another version or silently changing the selection on the next launch.
    management.change(m => {
      m.legacySelection = Object.fromEntries(choices)
    })
  }
  async recover(legacy = true) {
    const db = this.db
    if (legacy) this.planLegacy()
    for (const j of db.jobs) {
      const r = db.management.data.receipts[j.id]
      if (r?.state === 'copying') {
        try {
          const target = this.pathFor(j, r)
          const src = this.source(j, r)
          if (fs.existsSync(target)) {
            await fileOk(target, r.hash)
            const proof = read<any>(db.path('exports', j.id, 'verification.json'), {})
            if (!proof.decoded || proof.hash !== r.hash) throw Error('書き出しの検証記録が一致しません')
            readExportSnapshot(db, j)
            // Revalidate the entire chain, including the report, before marking it ready.
            const previous = j.file
            j.file = target
            try {
              const error = await db.outputs.inspect(j, true)
              if (error) throw Error(error)
            } finally {
              j.file = previous
            }
            this.complete(j, r)
          } else if (fs.existsSync(src)) {
            await fileOk(src, r.hash)
            db.management.change(m => {
              delete m.receipts[j.id]
            })
            j.file = src
            j.deliveryError = '正式保存が中断されました。履歴から保存を再試行できます'
          } else throw Error('保存先を接続してから再起動してください')
        } catch (e) {
          j.deliveryError = String(e)
          db.issues.push(j.name + ' ／ ' + j.deliveryError)
        }
      }
      if (r || j.state !== 'done' || db.management.data.pruned[j.id]) continue
      try {
        if (legacy && db.management.data.legacySelection?.[j.project] === j.id) {
          if (await this.deliver(j, 'legacy')) this.imported++
        } else if (j.purpose === 'manual' && !j.deliveryError) await this.deliver(j, 'manual')
        else if (j.purpose === 'production' && j.review?.passed && !j.deliveryError)
          await this.deliver(j, 'approved')
      } catch (e) {
        j.deliveryError = String(e)
        db.issues.push(j.name + ' ／ ' + j.deliveryError)
      }
    }
  }
  deliver(j: Job, origin: Receipt['origin']) {
    const prior = this.linked.get(j.id)
    if (prior) return prior
    const work = this.tail.then(() => this.commit(j, origin)).finally(() => this.linked.delete(j.id))
    this.linked.set(j.id, work)
    this.tail = work.catch(() => undefined)
    return work
  }
  private async commit(j: Job, origin: Receipt['origin']): Promise<Receipt | undefined> {
    const db = this.db
    if (!movie(j.opt.format)) return
    const prior = db.management.data.receipts[j.id]
    if (prior) {
      if (prior.state !== 'ready') throw Error('正式保存を復旧するため再起動してください')
      const issue = await db.outputs.inspect(j, true)
      if (issue) throw Error(issue)
      return prior
    }
    if (
      j.purpose === 'test' ||
      j.state !== 'done' ||
      !j.file ||
      !j.snapshotHash ||
      !j.info?.decoded ||
      db.management.data.pruned[j.id] ||
      !db.jobs.includes(j) ||
      j.review?.running
    )
      throw Error('正式保存できる出力を選択してください')
    if (origin === 'approved') {
      if (!db.management.data.policy.autoDeliver) return
      if (
        j.purpose !== 'production' ||
        !j.opt.review ||
        !j.review?.passed ||
        j.review.hash !== j.info.hash ||
        j.review.rev !== j.rev ||
        j.review.error
      )
        throw Error('この版は正式出力の条件を満たしていません')
    } else if (origin === 'manual' && j.purpose !== 'manual') throw Error('手動書き出しを選択してください')
    else if (
      origin === 'legacy' &&
      (db.management.data.legacySelection?.[j.project] !== j.id || !this.legacyApproved(j))
    )
      throw Error('旧版での正式な書き出しを確認できません')
    const issue = await db.outputs.inspect(j, true)
    if (issue) throw Error(issue)
    const d = readExportSnapshot(db, j),
      s = active(d)
    const snapshot = read<any>(db.projectPath(j.project, 'previews', j.id + '.json'), {})
    if (j.purpose && snapshot.purpose !== j.purpose) throw Error('書き出しの用途が一致しません')
    if (!isDeepStrictEqual(snapshot.opt, JSON.parse(JSON.stringify(j.opt))))
      throw Error('書き出し設定が一致しません')
    const original = db.outputs.path(j),
      stamp = fingerprint(original)
    const m = db.management.data,
      section = m.membership[j.project]
    const sectionName = m.sections.find(x => x.id === section)?.name
    const folder = m.policy.layout === 'flat' ? undefined : fileComponent(sectionName || '単発動画')
    const dir = this.openRoot()
    const outputDir = folder ? mkdir(join(dir, folder)) : dir
    const past = Object.values(m.receipts).filter(r => r.project === j.project && r.state === 'ready')
    const number = 1 + Math.max(0, ...past.map(r => r.number))
    const stampDate = j.completed || j.date
    const base = j.customName
      ? fileComponent(j.customName.replace(/\.(mp4|mov|webm|gif)$/i, ''))
      : movieName(m.policy.pattern, d.name, sectionName || '', number, stampDate, j.opt.w, j.opt.h)
    const extension = '.' + j.opt.format
    const equivalent = past.find(
      r =>
        r.hash === j.info.hash &&
        r.sequence === s.id &&
        r.directory === this.locations.current &&
        r.folder === folder &&
        r.name.endsWith(extension) &&
        !r.linked &&
        (!j.customName || r.name === base + extension),
    )
    let shared: Receipt | undefined
    if (equivalent) {
      const parent = db.jobs.find(v => v.id === equivalent.job)
      if (parent && !(await db.outputs.inspect(parent, true))) shared = equivalent
    }
    let staged: string | undefined
    let name = shared?.name || base + extension
    for (let n = 2; !shared && fs.lstatSync(join(outputDir, name), { throwIfNoEntry: false }); n++) {
      // Finder may already contain an APFS clone prepared before first launch.
      // Only reuse a verified, independent clone of the selected legacy export.
      if (origin === 'legacy' && n === 2) {
        const candidate = join(outputDir, name)
        const st = fs.lstatSync(candidate)
        if (
          st.isFile() &&
          st.nlink === 1 &&
          st.size === j.info.bytes &&
          st.ino !== fs.statSync(original).ino
        ) {
          const before = fingerprint(candidate)
          const [a, b] = await streamInfo([original, candidate])
          if (
            a?.shared &&
            b?.shared &&
            a.clone === b.clone &&
            (await sha(candidate)) === j.info.hash &&
            fingerprint(candidate) === before
          ) {
            staged = before
            break
          }
        }
      }
      if (n > 10000) throw Error('保存できるファイル名を指定してください')
      name = base + '_v' + String(n).padStart(2, '0') + extension
    }
    const r: Receipt = {
      job: j.id,
      project: j.project,
      revision: j.rev,
      snapshot: j.snapshotHash,
      hash: j.info.hash,
      folder,
      name,
      directory: this.locations.current,
      origin,
      state: 'copying',
      section,
      sectionName,
      exported: stampDate,
      star: shared?.star || false,
      original: path.basename(original),
      sequence: s.id,
      number: shared?.number || number,
    }
    const target = this.pathFor(j, r)
    if (target !== join(outputDir, name) || fingerprint(original) !== stamp)
      throw Error('正式保存の条件が変わりました')
    if (
      origin === 'approved' &&
      (!db.management.data.policy.autoDeliver || !j.review?.passed || j.review.running)
    )
      throw Error('品質確認または設定が変更されました')
    db.management.change(next => {
      next.receipts[j.id] = r
    })
    let published = false
    const legacy = !j.purpose
    try {
      if (staged) {
        if (fingerprint(target) !== staged) throw Error('先に保存した動画が変更されました')
      } else if (!shared) {
        if (legacy) {
          // v1 still points at its own filename. A verified COW clone keeps that
          // installation usable without an unconditional second copy.
          if (!(await cloneNew(original, target)))
            throw Error('この保存先では旧版の原本を共有できません。APFSの保存先を選んでください')
        } else {
          try {
            await moveNew(original, target)
          } catch (e: any) {
            if (e.code !== 'EXDEV') throw e
            checkSpace(outputDir, j.info.bytes)
            // Stage on the destination volume, outside the gallery folder.
            const temp = join(path.dirname(dir), '.video-studio-' + id() + '.partial')
            try {
              await copyNew(original, temp)
              await fileOk(temp, r.hash)
              await moveNew(temp, target)
            } finally {
              if (fs.existsSync(temp)) fs.unlinkSync(temp)
            }
          }
        }
      }
      published = true
      const checked = await fileOk(target, r.hash)
      const result = this.complete(j, r)
      if (
        !legacy &&
        fs.existsSync(original) &&
        fingerprint(original) === stamp &&
        fingerprint(target) === checked
      )
        fs.unlinkSync(original)
      return result
    } catch (e) {
      if (!published && fs.existsSync(original))
        db.management.change(next => {
          delete next.receipts[j.id]
        })
      throw e
    }
  }
  async relink(j: Job, selected: string) {
    const m = this.db.management.data,
      r = m.receipts[j.id]
    if (!r || r.state !== 'ready' || !fs.lstatSync(selected).isFile())
      throw Error('完成動画を選択してください')
    const actual = fs.realpathSync(selected)
    if (
      !normalized(actual)
        .toLowerCase()
        .endsWith('.' + j.opt.format) ||
      actual.startsWith(this.db.root + '/')
    )
      throw Error('管理領域の外で同じ形式の完成動画を選んでください')
    checkName(j, r)
    const stamp = await fileOk(actual, r.hash)
    readExportSnapshot(this.db, j)
    const next = structuredClone(this.locations)
    const directory = id(),
      name = path.basename(actual)
    next.grants[directory] = { root: path.dirname(actual), file: name }
    atomic(this.locationFile, next)
    this.locations = next
    if (fingerprint(actual) !== stamp) throw Error('選択した動画が変更されました')
    const matches = Object.values(m.receipts).filter(v => sameDelivery(v, r))
    this.db.management.change(data => {
      for (const v of matches)
        data.receipts[v.job] = { ...v, directory, folder: undefined, name, linked: true }
    })
    for (const v of matches) {
      const job = this.db.jobs.find(x => x.id === v.job)!
      job.file = actual
      const error = await this.db.outputs.inspect(job, true)
      if (error) throw Error(error)
    }
    return actual
  }
  favorite(j: Job) {
    return this.db.management.change(m => {
      const r = m.receipts[j.id]
      if (!r || r.state !== 'ready') throw Error('完成動画を選択してください')
      const value = !r.star
      for (const other of Object.values(m.receipts)) if (sameDelivery(r, other)) other.star = value
    })
  }
}
