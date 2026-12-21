import fs from 'node:fs'
import path from 'node:path'
import { id, type Asset } from '../shared/model'
import { checksum } from './audit'
import type { CleanupRecord } from '../shared/management'
import { InventoryReader, consistent, type Inventory, type RecordOnDisk } from './inventory'
import { cloneNew, duplicateOperation, fingerprint, streamInfo } from './disk'
import { Store, atomic, sha, join } from './store'

function matches(db: Store, f: RecordOnDisk) {
  return (
    !f.foreign &&
    db.path(...f.parts) === f.file &&
    fingerprint(f.file) === f.stamp &&
    fs.lstatSync(f.file).nlink === 1
  )
}

// Keep both directory entries until the replacement has been checked. A crash
// during the exchange leaves at worst an extra regular file in the working folder.
class RecoveryNeeded extends Error {}
function sameEntry(file: string, saved: fs.BigIntStats | undefined) {
  const v = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  return !!(
    saved &&
    v?.isFile() &&
    v.nlink === 1n &&
    v.dev === saved.dev &&
    v.ino === saved.ino &&
    v.mtimeNs === saved.mtimeNs &&
    v.size === saved.size
  )
}
async function compact(db: Store, f: RecordOnDisk) {
  const original = f.source
  if (
    !original ||
    !f.digest ||
    !matches(db, f) ||
    fingerprint(original) !== f.sourceStamp ||
    (await sha(original)) !== f.digest ||
    (await sha(f.file)) !== f.digest
  )
    throw Error('一致を確認できません')
  const tmp = join(path.dirname(f.file), '.compact-' + id() + '.partial')
  const before = fs.lstatSync(f.file, { bigint: true })
  let exchanged = false,
    created: fs.BigIntStats | undefined
  try {
    if (!(await cloneNew(original, tmp))) throw Error('このボリュームはAPFSクローンに対応していません')
    created = fs.lstatSync(tmp, { bigint: true })
    await duplicateOperation('attributes', f.file, tmp)
    const st = fs.lstatSync(tmp, { bigint: true })
    if (created.dev !== st.dev || created.ino !== st.ino) throw Error('複製先が変更されました')
    created = st
    if (
      st.mode !== before.mode ||
      st.uid !== before.uid ||
      st.gid !== before.gid ||
      st.mtimeNs !== before.mtimeNs ||
      (await sha(tmp)) !== f.digest
    )
      throw Error('属性を保てないため、そのまま残しました')
    if (!matches(db, f) || fingerprint(original) !== f.sourceStamp)
      throw Error('処理中にファイルが変更されました')
    await duplicateOperation('exchange', tmp, f.file)
    exchanged = true
    const observed = fingerprint(tmp),
      replacement = fingerprint(f.file)
    const newData = fs.lstatSync(f.file, { bigint: true }),
      old = fs.lstatSync(tmp, { bigint: true })
    const [a, b] = await streamInfo([original, f.file])
    if (
      newData.ino !== st.ino ||
      old.ino !== before.ino ||
      !a?.shared ||
      !b?.shared ||
      a.clone !== b.clone ||
      (await sha(tmp)) !== f.digest ||
      (await sha(f.file)) !== f.digest ||
      fingerprint(tmp) !== observed ||
      fingerprint(f.file) !== replacement
    )
      throw Error('ディスク上の共有またはファイルの一致を確認できません')
    fs.unlinkSync(tmp)
  } catch (e) {
    if (created) {
      try {
        if (exchanged) {
          if (
            !sameEntry(tmp, before) ||
            !sameEntry(f.file, created) ||
            (await sha(f.file)) !== f.digest ||
            (await sha(tmp)) !== f.digest ||
            !sameEntry(tmp, before) ||
            !sameEntry(f.file, created)
          )
            throw Error()
          await duplicateOperation('exchange', tmp, f.file)
        }
        if (
          !sameEntry(f.file, before) ||
          !sameEntry(tmp, created) ||
          (await sha(tmp)) !== f.digest ||
          !sameEntry(tmp, created)
        )
          throw Error()
        fs.unlinkSync(tmp)
      } catch {
        throw new RecoveryNeeded(
          '変更を検出しました。両方を確認してください' + ' ／ ' + f.file + ' ／ ' + tmp,
        )
      }
    }
    throw e
  }
}

// The file operation can outlive the process. Resolve only verifiable states.
// A surviving original wins, and a missing file is never synthesized or deleted here.
export async function reconcileCleanup(db: Store) {
  const index = db.management.data
  for (const [key, row] of Object.entries(index.retired)) {
    if (!row.pending) continue
    try {
      const raw = fs.readFileSync(db.path('management', 'retired', row.record))
      if (checksum(raw) !== row.metaHash) throw Error('復元記録が変更されました')
      const { asset } = JSON.parse(raw.toString('utf8')) as { asset: Asset }
      if (asset.id !== key || !index.grants[key]) throw Error('素材IDを照合できません')
      const file = db.assetPath(asset)
      if (fs.existsSync(file)) {
        const stamp = fingerprint(file)
        if ((await sha(file)) !== key || stamp !== fingerprint(file)) throw Error('素材が変更されました')
        if (!db.book.assets[key]) {
          consistent(db)
          db.book.assets[key] = asset
          try {
            db.saveBook()
          } catch (e) {
            delete db.book.assets[key]
            throw e
          }
        }
        db.management.change(m => {
          delete m.retired[key]
        })
      } else {
        if (db.book.assets[key]) throw Error('素材のファイルが見つかりません')
        db.management.change(m => {
          delete m.retired[key].pending
          delete m.grants[key]
        })
      }
    } catch (e) {
      db.issues.push('素材の整理を保留しました ／ ' + key.slice(0, 10) + ' ／ ' + String(e))
    }
  }
  for (const [key, row] of Object.entries(index.pruned)) {
    if (!row.pending) continue
    try {
      const j = db.jobs.find(v => v.id === key)
      if (!j?.file || j.state !== 'done' || j.info?.hash !== row.hash || index.receipts[key])
        throw Error('書き出しを照合できません')
      const file = db.outputs.path(j)
      if (fs.existsSync(file)) {
        const stamp = fingerprint(file)
        if ((await sha(file)) !== row.hash || stamp !== fingerprint(file))
          throw Error('確認用動画が変更されました')
        db.management.change(m => {
          delete m.pruned[key]
        })
      } else
        db.management.change(m => {
          delete m.pruned[key].pending
        })
    } catch (e) {
      db.issues.push('確認用動画の整理を保留しました ／ ' + key.slice(0, 10) + ' ／ ' + String(e))
    }
  }
}

export class Maintenance {
  reader: InventoryReader
  private plans = new Map<string, Inventory>()
  private operations = 0
  private locked = false
  private released = new Set<() => void>()
  private deferred = new Set<string>()
  private archiving = false
  busy = () => false
  undo = () => [] as string[]
  onChange = () => {}
  constructor(
    public db: Store,
    private trash: (file: string) => Promise<void>,
    audio = '',
  ) {
    this.reader = new InventoryReader(db, audio)
  }
  get active() {
    return this.locked
  }
  get inUse() {
    return this.locked || this.operations > 0 || this.busy()
  }
  async using<T>(fn: () => Promise<T>): Promise<T> {
    while (this.locked) await new Promise<void>(resolve => this.released.add(resolve))
    this.operations++
    try {
      return await fn()
    } finally {
      this.operations--
    }
  }
  async preview(extra: string[] = []) {
    const v = await this.reader.scan(Date.now(), [...extra, ...this.undo()])
    if (this.plans.size >= 4) this.plans.delete(this.plans.keys().next().value!)
    this.plans.set(v.report.token, v)
    return v.report
  }
  fileFor(token: string, k: string) {
    const f = this.plans.get(token)?.records.get(k)
    if (!f || (!f.foreign && !matches(this.db, f)) || fingerprint(f.file) !== f.stamp)
      throw Error('最新の一覧を取得してください')
    return f.file
  }
  targetList(token: string, selection: string[]) {
    const plan = this.plans.get(token)
    if (!plan || !Array.isArray(selection) || !selection.length || selection.length > plan.records.size)
      throw Error('最新の一覧で整理対象を選び直してください')
    return [...new Set(selection)].map(k => {
      const row = plan.records.get(k)?.row
      if (!row?.action) throw Error('整理対象外')
      return row
    })
  }
  async automatic(idle = () => true) {
    if (this.inUse || !this.db.management.data.policy.automatic) return
    const v = await this.preview()
    const ids = v.items.filter(r => r.auto && r.action).map(r => r.id)
    if (!ids.length || this.inUse || !idle()) return
    return this.execute(v.token, ids, 'automatic', [], idle)
  }
  private archived(key: string) {
    const m = this.db.management.data
    const doc = this.db.docs.get(key)
    return (
      !!doc && (doc.status === 'archive' || m.sections.some(s => s.id === m.membership[key] && s.archived))
    )
  }
  get hasDeferred() {
    return this.deferred.size > 0
  }
  async archive(keys: string[]) {
    for (const k of keys) if (this.archived(k)) this.deferred.add(k)
    if (this.archiving || !this.deferred.size) return
    this.archiving = true
    try {
      // Browser reads for the project just closed can still be draining. The
      // scan does not own the write lock. Let those reads finish, then recheck.
      for (let i = 0; i < 2; i++) {
        if (this.inUse) await new Promise(resolve => setTimeout(resolve, 180))
        if (this.inUse) continue
        const owners = [...this.deferred]
        const v = await this.preview()
        if (this.inUse) continue
        const ids = v.items
          .filter(
            r =>
              r.projects.length &&
              r.projects.every(k => owners.includes(k) && this.archived(k)) &&
              ['temp', 'cache', 'review', 'failed'].includes(r.action || ''),
          )
          .map(r => r.id)
        for (const k of owners) this.deferred.delete(k)
        if (ids.length) return await this.execute(v.token, ids, 'archive')
        return
      }
    } finally {
      this.archiving = false
    }
  }
  async execute(
    token: string,
    selection: string[],
    reason: CleanupRecord['reason'] = 'manual',
    extra: string[] = [],
    idle = () => true,
  ) {
    if (this.inUse) throw Error('保存、取り込み、AI、書き出し、再生が終わってから整理してください')
    const original = this.plans.get(token),
      db = this.db
    if (
      !original ||
      !Array.isArray(selection) ||
      !selection.length ||
      original.generation !== db.management.data.generation
    )
      throw Error('最新の一覧で整理対象を選び直してください')
    this.locked = true
    this.plans.delete(token)
    try {
      const fresh = await this.reader.scan(Date.now(), [...extra, ...this.undo()])
      if (this.busy() || fresh.report.errors.length || fresh.generation !== original.generation)
        throw Error('作業中または参照を確認できないデータがあります。整理を中止しました')
      const targets = [...new Set(selection)].map(k => {
        const a = original.records.get(k),
          b = fresh.records.get(k)
        if (
          !a?.row.action ||
          !b?.row.action ||
          a.stamp !== b.stamp ||
          a.row.action !== b.row.action ||
          a.sourceStamp !== b.sourceStamp ||
          !matches(db, b) ||
          b.row.pinned ||
          (reason === 'automatic' &&
            (!b.row.auto || ['compact', 'version', 'unused'].includes(b.row.action))) ||
          (reason === 'archive' &&
            (!b.row.projects.length ||
              !b.row.projects.every(k => this.archived(k)) ||
              !['cache', 'temp', 'failed', 'review'].includes(b.row.action)))
        )
          throw Error('使用状況または対象ファイルが変わりました。再集計してください')
        return b
      })
      const result: CleanupRecord = {
        id: id(),
        time: Date.now(),
        reason,
        count: 0,
        skipped: 0,
        bytes: 0,
        trash: 0,
        items: [],
      }
      const errors: string[] = []
      let changed = false
      for (const f of targets) {
        if (!idle()) break
        const r = f.row
        try {
          if (this.busy() || !matches(db, f)) throw Error('使用中または変更あり')
          db.management.assertCurrent()
          if (r.action === 'compact') await compact(db, f)
          else if (r.action === 'unused') {
            consistent(db)
            const asset = db.book.assets[r.asset!]
            if (!asset || db.assetPath(asset) !== f.file || !matches(db, f) || r.used.length)
              throw Error('使用状況を確認できません')
            const record = asset.id + '-' + id() + '.json'
            const meta = JSON.stringify({ asset, grant: db.management.data.grants[asset.id] })
            atomic(db.path('management', 'retired', record), meta)
            db.management.change(m => {
              m.retired[asset.id] = { at: Date.now(), record, metaHash: checksum(meta), pending: true }
            })
            delete db.book.assets[asset.id]
            try {
              db.saveBook()
              if (!matches(db, f)) throw Error('素材が変更されました')
              await this.trash(f.file)
            } catch (e) {
              if (fs.existsSync(f.file)) {
                db.book.assets[asset.id] = asset
                db.saveBook()
                db.management.change(m => {
                  delete m.retired[asset.id]
                })
              }
              throw e
            }
            db.management.change(m => {
              delete m.retired[asset.id].pending
              delete m.grants[asset.id]
            })
            result.trash += r.size
          } else if (r.action === 'version') {
            consistent(db)
            await this.trash(f.file)
            result.trash += r.size
          } else if (r.action === 'intermediate') {
            const j = db.jobs.find(j => j.id === r.job)!
            if (
              !j?.info?.hash ||
              db.management.data.receipts[j.id] ||
              db.management.data.pinnedJobs.includes(j.id) ||
              (await db.outputs.inspect(j, true)) ||
              !matches(db, f)
            )
              throw Error('出力を照合できません')
            db.management.change(m => {
              m.pruned[j.id] = { at: Date.now(), hash: j.info.hash, pending: true }
            })
            try {
              if (!matches(db, f)) throw Error('出力が変わりました')
              if (reason === 'manual') {
                await this.trash(f.file)
                result.trash += r.size
              } else fs.unlinkSync(f.file)
            } catch (e) {
              if (fs.existsSync(f.file))
                db.management.change(m => {
                  delete m.pruned[j.id]
                })
              throw e
            }
            db.management.change(m => {
              delete m.pruned[j.id].pending
            })
          } else {
            if (!['cache', 'review', 'temp', 'failed'].includes(r.action!)) throw Error('整理対象外')
            fs.unlinkSync(f.file)
            if (r.category === 'thumbnails' && r.asset && db.book.assets[r.asset]) {
              delete db.book.assets[r.asset].thumb
              changed = true
            }
            if (r.category === 'proxy' && r.asset && db.book.assets[r.asset]) {
              delete db.book.assets[r.asset].proxy
              changed = true
            }
          }
          if (changed) {
            db.saveBook()
            changed = false
          }
          result.count++
          if (result.items.length < 100) result.items.push(r.name.slice(0, 240))
          if (
            !['version', 'unused'].includes(r.action!) &&
            !(r.action === 'intermediate' && reason === 'manual')
          )
            result.bytes += r.reclaim
        } catch (e) {
          errors.push(
            r.name +
              ' ／ ' +
              (e instanceof RecoveryNeeded
                ? e.message
                : r.action === 'compact'
                  ? '属性または共有状態を保てないため保留'
                  : String(e).slice(0, 180)),
          )
          result.skipped++
        }
      }
      if (changed) db.saveBook()
      if (!result.count && !result.skipped) return { ...result, errors }
      db.management.change(m => {
        m.cleanup = [result, ...m.cleanup].slice(0, 100)
      })
      this.onChange()
      return { ...result, errors }
    } finally {
      this.locked = false
      for (const release of this.released) release()
      this.released.clear()
    }
  }
}
