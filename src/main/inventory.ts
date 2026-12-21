import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { type Asset, type Job, id, refs, dependencyIds } from '../shared/model'
import { categories, type Group, type StorageReport, type DiskItem } from '../shared/storage'
import { projectRefs } from '../shared/management'
import { expiredVersions } from './versions'
import { type Store, sha, disk, read, join } from './store'
import { retainedAssets, readExportSnapshot } from './audit'
import { fingerprint, streamInfo, nativeDisk, duplicateOperation } from './disk'

export type RecordOnDisk = {
  file: string
  stamp: string
  identity: string
  links: number
  parts: string[]
  row: DiskItem
  digest?: string
  source?: string
  sourceStamp?: string
  plain?: boolean
  foreign?: boolean
}
export type Inventory = { report: StorageReport; records: Map<string, RecordOnDisk>; generation: number }
const key = (s: string) => createHash('sha256').update(s).digest('hex')
const sum = (items: DiskItem[], field: 'size' | 'physical' | 'allocated' | 'reclaim') =>
  items.reduce((a, v) => a + v[field], 0)
const day = 86400000
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const mediaWork = new RegExp(
  '^projects/' +
    uuid +
    '/ai/' +
    uuid +
    '/work-' +
    uuid +
    '/[^/]+\\.(mp4|mov|webm|mp3|wav|png|jpe?g|webp|glb|stl|obj|gltf|bin)$',
  'i',
)
const tmpFile = new RegExp('^' + uuid + '\\.(?:playback|tmp|preview)\\.(?:mp4|webm|wav|mov)$')
const partialFile = new RegExp('^' + uuid + '\\.partial$')
const mediaCategories = new Set(['projectMedia', 'globalMedia', 'sectionMedia'])
const removable = (
  r: DiskItem,
  action: NonNullable<DiskItem['action']>,
  reason: string,
  impact: string,
  auto = false,
) => {
  r.action = action
  r.reason = reason
  r.impact = impact
  r.auto = auto
  r.importance = action === 'unused' || action === 'version' ? 'consider' : 'generated'
  r.reclaim = Math.min(r.physical, r.privateBytes ?? r.physical)
}
const unique = <T>(a: T[]) => [...new Set(a)]
function group(id: string, name: string, items: DiskItem[]): Group {
  return { id, name, bytes: sum(items, 'physical'), logical: sum(items, 'size'), files: items.length }
}
function internalRow(file: string, parts: string[], foreign = false): RecordOnDisk {
  const st = fs.lstatSync(file, { bigint: true })
  if (!st.isFile()) throw Error('ファイルの種類が変わりました')
  const stamp = fingerprint(file)
  return {
    file,
    stamp,
    identity: [st.dev, st.ino].join('/'),
    links: Number(st.nlink),
    parts,
    foreign,
    row: {
      id: key(file),
      name: parts.at(-1)!,
      size: Number(st.size),
      allocated: Number(st.blocks) * 512,
      physical: 0,
      modified: Number(st.mtimeMs),
      category: 'other',
      importance: 'essential',
      projects: [],
      sections: [],
      tags: [],
      used: [],
      reclaim: 0,
    },
  }
}
async function walk(
  root: string,
  errors: string[],
  visitor: (file: string, parts: string[]) => void,
  parts: string[] = [],
) {
  try {
    const parent = join(root, ...parts)
    for (const f of await fs.promises.readdir(parent, { withFileTypes: true })) {
      if (f.isSymbolicLink()) {
        errors.push('リンクを集計から除外しました ／ ' + f.name)
        continue
      }
      try {
        if (f.isDirectory()) await walk(root, errors, visitor, [...parts, f.name])
        else if (f.isFile()) visitor(join(parent, f.name), [...parts, f.name])
      } catch {
        errors.push('集計できません ／ ' + f.name)
      }
    }
  } catch {
    errors.push('フォルダを集計できません ／ ' + (parts.at(-1) || '保存先'))
  }
}
function addTags(r: DiskItem, a: Asset, origins: string[]) {
  const voice = origins.includes('voice') || !!a.credit?.includes('VOICEVOX') || a.folder === 'ナレーション'
  const audio = origins.includes('audio') || a.folder === 'Audio Studio'
  const ai = origins.includes('ai') || a.folder === 'AI生成' || !!a.author?.match(/Codex|OpenAI/i)
  if (a.kind === 'model') r.tags.push('3Dモデル')
  if (a.kind === 'texture' || a.folder === '3D 関連ファイル') r.tags.push('テクスチャ')
  if (a.kind === 'video') r.tags.push('動画')
  if (voice) r.tags.push('読み上げ')
  if (audio) r.tags.push('Audio Studio')
  if (a.kind === 'audio' && (voice || audio || ai)) r.tags.push('AI生成音声')
  if (a.kind === 'image' && ai) r.tags.push('AI生成画像')
}
export function consistent(db: Store) {
  db.management.assertCurrent()
  for (const d of db.docs.values()) {
    const current = read<any>(db.projectPath(d.id, 'project.json'), null)
    if (!current || !isDeepStrictEqual(current, JSON.parse(JSON.stringify(d))))
      throw Error('外部でプロジェクトが変更されました。再起動してください')
  }
  if (
    !isDeepStrictEqual(
      read(db.path('library', 'index.json'), { assets: {}, entries: [] }),
      JSON.parse(JSON.stringify(db.book)),
    )
  )
    throw Error('素材情報を再読み込みしてください')
}
export class InventoryReader {
  private hashes = new Map<string, string>()
  constructor(
    public db: Store,
    public externalAudio = '',
  ) {}
  async digest(file: string, stamp = fingerprint(file)) {
    let h = this.hashes.get(stamp)
    if (!h) {
      h = await sha(file)
      if (this.hashes.size > 30000) this.hashes.clear()
      this.hashes.set(stamp, h)
    }
    if (fingerprint(file) !== stamp) throw Error('測定中にファイルが変わりました')
    return h
  }
  async scan(now = Date.now(), undo: string[] = []): Promise<Inventory> {
    const db = this.db,
      m = db.management.data,
      policy = m.policy
    const { used, unused, usageErrors } = await retainedAssets(db)
    const errors = [...usageErrors],
      notice: string[] = []
    try {
      consistent(db)
      if ([...Object.values(m.retired), ...Object.values(m.pruned)].some(v => v.pending))
        throw Error('前回の整理記録を確認してください')
    } catch (e) {
      errors.push(String(e))
    }
    const records = new Map<string, RecordOnDisk>()
    const byPath = new Map<string, RecordOnDisk>()
    const jobs = new Map(db.jobs.map(j => [j.id, j]))
    const mediaUse = new Map<string, Set<string>>()
    const archived = new Set<string>(),
      stale = new Set<string>()
    const old = new Set<string>(),
      recent = new Map<string, string>()
    for (const d of db.docs.values()) {
      if (d.status === 'archive' || m.sections.some(s => s.archived && s.id === m.membership[d.id]))
        archived.add(d.id)
      try {
        for (const f of expiredVersions(db, d.id, now)) stale.add(f)
      } catch {
        errors.push(d.name + ' ／ 版を読み取れません')
      }
      for (const k of projectRefs(d, db.book)) {
        if (!mediaUse.has(k)) mediaUse.set(k, new Set())
        mediaUse.get(k)!.add(d.id)
      }
    }
    for (const j of [...db.jobs].sort((a, b) => b.date - a.date)) {
      if (j.state !== 'done' || m.pruned[j.id]) continue
      if (recent.has(j.project)) old.add(j.id)
      else recent.set(j.project, j.id)
    }
    const add = (file: string, parts: string[], foreign = false) => {
      const item = internalRow(file, parts, foreign)
      records.set(item.row.id, item)
      byPath.set(file, item)
      return item
    }
    await walk(db.root, errors, add)
    for (const [k, receipt] of Object.entries(m.receipts)) {
      if (receipt.state !== 'ready') continue
      const j = jobs.get(k)
      try {
        if (!j) throw Error()
        const file = db.outputs.path(j)
        const f = byPath.get(file) || add(file, ['finals', k, path.basename(file)], true)
        f.row.job = k
        f.row.projects = unique([...f.row.projects, j.project])
      } catch {
        notice.push(receipt.name + ' ／ 再リンクしてください')
      }
    }
    // Charge shared blocks to the canonical movie or managed asset, never an arbitrary work copy.
    const priority = (v: RecordOnDisk) => (v.foreign ? 0 : v.parts[0] === 'assets' ? 1 : 2)
    const files = [...records.values()].sort((a, b) => priority(a) - priority(b))
    const sizes = new Map<number, RecordOnDisk[]>()
    for (const f of files) {
      const size = f.row.size
      if (!sizes.has(size)) sizes.set(size, [])
      sizes.get(size)!.push(f)
    }
    const streams = await streamInfo(files.map(f => f.file))
    const identities = new Set<string>(),
      blocks = new Set<string>()
    let unknown = 0,
      shared = 0
    for (const [i, f] of files.entries()) {
      const r = f.row,
        v = streams[i]
      if (v) {
        r.privateBytes = v.privateBytes
        f.plain = v.plain
      } else unknown++
      const clone = v?.shared ? f.identity.split('/')[0] + '-' + v.clone + '-' + r.size : ''
      if (!identities.has(f.identity)) {
        if (clone && blocks.has(clone)) shared += r.allocated
        else r.physical = r.allocated
        identities.add(f.identity)
        if (clone) blocks.add(clone)
      }
      if (clone || f.links > 1) r.shared = true
      if (f.links > 1) r.privateBytes = 0
    }
    const filesByHash = new Map<string, RecordOnDisk[]>()
    for (const [size, group] of sizes) {
      if (!size || group.length < 2) continue
      for (const f of group)
        try {
          f.digest = await this.digest(f.file, f.stamp)
          if (!filesByHash.has(f.digest)) filesByHash.set(f.digest, [])
          filesByHash.get(f.digest)!.push(f)
        } catch {
          errors.push(f.row.name + ' ／ 重複を照合できません')
        }
    }
    const audioMatches = new Map<string, string>()
    if (this.externalAudio && fs.lstatSync(this.externalAudio, { throwIfNoEntry: false })?.isDirectory()) {
      const external: string[] = []
      await walk(this.externalAudio, notice, file => {
        if (/\.(wav|mp3|flac)$/i.test(file) && sizes.has(fs.lstatSync(file).size)) external.push(file)
      })
      for (const file of external)
        try {
          const h = await this.digest(file)
          if (db.book.assets[h]) audioMatches.set(h, file)
        } catch {
          notice.push('外部音源を照合できませんでした')
        }
    }
    const protectedIds = new Set([...undo])
    for (const [k, g] of Object.entries(m.grants)) {
      if (
        Object.keys(g.projects).length > 1 ||
        Object.keys(g.sections).length ||
        (g.global && Object.keys(g.projects).length)
      )
        protectedIds.add(k)
    }
    const validAsset = async (k: string) => {
      try {
        const a = db.book.assets[k],
          file = db.assetPath(a)
        return (await this.digest(file)) === k
      } catch {
        return false
      }
    }
    const checks = new Map<string, boolean>()
    const validJob = async (j: Job) => {
      if (!checks.has(j.id)) {
        try {
          const d = readExportSnapshot(db, j)
          const ids = dependencyIds(
            db.book.assets,
            d.sequences.flatMap(s => s.clips.flatMap(refs)),
          )
          let valid = !!j.snapshotHash && !(await db.outputs.inspect(j))
          for (const k of ids)
            if (!(await validAsset(k))) {
              valid = false
              break
            }
          checks.set(j.id, valid)
        } catch {
          checks.set(j.id, false)
        }
      }
      return !!checks.get(j.id)
    }
    for (const f of files) {
      const { row: r, parts } = f
      const [base, k, sub, mid, record] = parts,
        name = parts.at(-1)!,
        age = (now - r.modified) / day
      const fileJob =
        base === 'exports'
          ? k
          : base === 'projects' && sub === 'reviews'
            ? mid
            : base === 'finals'
              ? r.job
              : ''
      const job = jobs.get(fileJob || '')
      if (base === 'projects' && db.docs.has(k)) r.projects = [k]
      if (base === 'backups' && k.endsWith('.json') && db.docs.has(k.slice(0, -5)))
        r.projects = [k.slice(0, -5)]
      if (job) {
        r.projects = unique([...r.projects, job.project])
        r.job = job.id
      }
      if (parts.some(p => ['node_modules', '.venv', 'venv', 'site-packages', 'Chromium.app'].includes(p))) {
        r.category = 'dependencies'
        r.reason = '外部の実行環境は自動で削除しません'
      } else if (base === 'finals') {
        r.category = 'movies'
        r.importance = 'final'
      } else if (base === 'assets') {
        const a = db.book.assets[name.split('.')[0]]
        if (a && db.assetPath(a) === f.file) {
          const g = m.grants[a.id]
          r.category = g?.global
            ? 'globalMedia'
            : Object.keys(g?.sections || {}).length
              ? 'sectionMedia'
              : 'projectMedia'
          r.asset = a.id
          r.name = a.name
          r.projects = unique([...Object.keys(g?.projects || {}), ...(mediaUse.get(a.id) || [])])
          r.sections = Object.keys(g?.sections || {})
          r.used = used[a.id] || []
          const origins = [
            ...Object.values(g?.projects || {}),
            ...Object.values(g?.sections || {}),
            g?.global,
          ].flatMap(v => (v ? [v.origin] : []))
          addTags(r, a, origins)
          if (audioMatches.has(a.id)) {
            r.tags.push('外部と一致')
            r.external = true
          }
          if (
            unused.includes(a.id) &&
            !protectedIds.has(a.id) &&
            !r.used.length &&
            g &&
            !a.playback &&
            !r.projects.some(p => archived.has(p)) &&
            (await validAsset(a.id))
          ) {
            r.tags.push('未使用')
            removable(
              r,
              'unused',
              '編集・履歴・登録・AI添付から参照なし',
              '素材の登録を外し、ファイルをゴミ箱へ移します。管理情報は保持します。同じ音・画像の再生成は保証されません。',
            )
          }
        } else if (partialFile.test(k) && age >= policy.tempDays) {
          r.category = 'temp'
          r.reason = '取り込み途中のデータ。元ファイルの所在を確認できないため保持します'
        }
      } else if (base === 'cache' && parts.length === 2) {
        const match = /^([a-f0-9]{64})\.(jpg|webm|mp4)$/.exec(name)
        const view = /^(view|final)-([\w-]+)\.(mp4|webm|jpg)$/.exec(name)
        const a = match && db.book.assets[match[1]]
        const j = view && jobs.get(view[2])
        if (a && match && (a.kind === 'image' || a.kind === 'video')) {
          r.asset = a.id
          r.projects = unique([
            ...(mediaUse.get(a.id) || []),
            ...Object.keys(m.grants[a.id]?.projects || {}),
          ])
          r.used = used[a.id] || []
          r.name = a.name
          const thumb = match[2] === 'jpg'
          r.category = thumb ? 'thumbnails' : 'proxy'
          if (
            (thumb ? a.thumb : a.proxy && a.kind === 'video' && match[2] === (a.alpha ? 'webm' : 'mp4')) &&
            (await validAsset(a.id))
          )
            removable(
              r,
              'cache',
              thumb ? '原本から作り直せるサムネイル' : '原本を照合済みの縮小版',
              thumb ? '一覧で再作成できます' : '必要なときに縮小版を作り直せます',
              age >= policy.cacheDays,
            )
        } else if (/^scene-[a-f0-9]{64}[.]mp4$/.test(name)) {
          r.category = 'previews'
          removable(
            r,
            'cache',
            '編集中の映像キャッシュ',
            '編集素材から再生成できます',
            age >= policy.cacheDays,
          )
        } else if (j && view) {
          r.job = j.id
          r.projects = [j.project]
          r.name = j.name
          r.category = view[1] === 'final' ? 'thumbnails' : 'previews'
          if (
            j.state === 'done' &&
            !m.pruned[j.id] &&
            view[3] === (view[1] === 'final' ? 'jpg' : j.opt.alpha ? 'webm' : 'mp4') &&
            (await validJob(j))
          )
            removable(
              r,
              'cache',
              '照合済みの出力から再作成できます',
              '次回の表示や再生に時間がかかる場合があります',
              age >= policy.cacheDays,
            )
        } else {
          r.category = 'temp'
          if (tmpFile.test(name) && age >= policy.tempDays)
            removable(r, 'temp', '変換を終えなかった一時データ', '原本と編集内容は保持します', true)
        }
      } else if (base === 'projects') {
        if (sub === 'versions') {
          r.category = 'versions'
          r.pinned = m.pinnedVersions.includes(name.replace(/\.json(?:\.gz)?$/, ''))
          if (stale.has(f.file) && !r.pinned)
            removable(
              r,
              'version',
              '保管期間または上限を超えた自動保存',
              'ゴミ箱から戻すまでこの版への復元はできません。手動版・AI変更前・直近3版は保持します。',
            )
        } else if (sub === 'reviews') {
          r.category = /\.json$/.test(name) ? 'reports' : 'reviews'
          if (
            job?.project === k &&
            job.review?.id &&
            parts.length === 6 &&
            /^(sound\.wav|motion\.jpg|cuts\.jpg|contact\.jpg)$/.test(name)
          ) {
            const past = job.pastReviews?.some(v => v.id === record)
            r.pinned = m.pinnedJobs.includes(job.id)
            const previous = past || old.has(job.id)
            if (
              (record === job.review.id || past) &&
              !r.pinned &&
              !job.review.running &&
              (await validJob(job)) &&
              (previous || archived.has(k)) &&
              name !== 'contact.jpg'
            )
              removable(
                r,
                'review',
                '解析用に抽出した音・補助画像',
                '短評、点数、代表シートと元動画は残ります',
                age >= policy.reviewDays && !!previous,
              )
          }
        } else if (sub === 'previews') {
          r.category =
            name === 'poster.jpg' ? 'thumbnails' : /\.json$/.test(name) ? 'snapshots' : 'previews'
        } else if (sub === 'ai') {
          r.category = name === 'sessions.json' ? 'sessions' : 'aiWork'
          if (mediaWork.test(parts.join('/'))) r.tags.push('AI作業素材')
        } else r.category = 'projects'
      } else if (base === 'exports') {
        r.category = 'outputs'
        if (
          job &&
          fileIsVideo(name) &&
          job.file &&
          job.state === 'done' &&
          path.basename(job.file) === name &&
          parts.length === 3
        ) {
          r.name = job.name
          r.pinned = m.pinnedJobs.includes(job.id)
          if (old.has(job.id)) r.tags.push('古いレンダリング')
          const superseded = !!job.review?.child && jobs.get(job.review.child)?.state === 'done'
          const preview =
            job.purpose === 'preview' ||
            job.purpose === 'test' ||
            (job.purpose === 'production' && job.review?.passed === false && superseded)
          if (
            preview &&
            !r.pinned &&
            !m.receipts[job.id] &&
            old.has(job.id) &&
            (await validJob(jobs.get(recent.get(job.project)!)!)) &&
            !job.review?.running &&
            !job.opt.folder &&
            db.outputs.path(job) === f.file &&
            (await validJob(job))
          ) {
            removable(
              r,
              'intermediate',
              '後続版がある確認用動画',
              '編集状態と検査結果を保持します。再書き出しでファイルが変わる可能性があります。',
              age >= policy.reviewDays,
            )
          }
        } else if (
          job &&
          ['error', 'stopped'].includes(job.state) &&
          !job.file &&
          ((parts.length === 3 && ['partial.' + job.opt.format, 'mix.partial.txt'].includes(name)) ||
            (parts.length === 4 && sub === 'frames.partial' && /^frame-\d{6,}\.png$/.test(name)))
        ) {
          r.category = 'failed'
          if (age >= policy.failedDays && job.snapshotHash) {
            try {
              readExportSnapshot(db, job)
              removable(
                r,
                'failed',
                '失敗または中断した書き出しの断片',
                '編集データから再試行できます',
                true,
              )
            } catch {}
          }
        } else if (name.endsWith('.json')) r.category = 'internal'
      } else if (base === 'backups' || (base === 'management' && name.endsWith('.gz')))
        r.category = 'backups'
      else if (base === 'library' || base === 'extensions') r.category = 'library'
      else if (base === 'management' || base === 'logs' || parts.length === 1) r.category = 'internal'
      if (r.pinned) r.tags.push('固定済み')
      if (r.projects.some(p => archived.has(p))) r.tags.push('アーカイブ')
      r.sections = unique([...r.sections, ...r.projects.map(p => m.membership[p] || 'standalone')])
      if (!r.used.length && r.action !== 'unused') r.used = r.projects.map(p => db.docs.get(p)?.name || p)
    }
    let duplicates = 0
    for (const group of filesByHash.values()) {
      if (group.length < 2) continue
      const rank = (f: RecordOnDisk) =>
        mediaCategories.has(f.row.category) ? 0 : f.foreign ? 1 : f.row.category === 'outputs' ? 2 : 3
      group.sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file))
      const keep = group[0]
      if (
        mediaCategories.has(keep.row.category) &&
        keep.row.asset === keep.digest &&
        group.some(f => mediaWork.test(f.parts.join('/')))
      ) {
        // The working copy may depend on this registration for restored access.
        const owner = keep.row
        owner.used = unique([...owner.used, 'AI作業素材'])
        if (owner.action === 'unused') {
          delete owner.action
          delete owner.impact
          owner.reason = 'AIの作業ファイルと同じ素材を保持します'
          owner.tags = owner.tags.filter(v => v !== '未使用')
          owner.importance = 'essential'
          owner.reclaim = 0
        }
      }
      for (const f of group.slice(1)) {
        const r = f.row
        duplicates += r.size
        r.duplicate = keep.row.id
        r.tags.push('重複')
        if (
          !r.shared &&
          nativeDisk() &&
          mediaCategories.has(keep.row.category) &&
          keep.row.asset === keep.digest &&
          mediaWork.test(f.parts.join('/')) &&
          f.links === 1 &&
          !r.action
        ) {
          // Cloning also copies extended attributes. An independently verified internal
          // export can be a clean source when the asset carries extra macOS metadata.
          let source = keep.plain && !keep.row.action ? keep : undefined
          if (!source && f.plain) {
            for (const alt of group) {
              if (
                !alt.plain ||
                alt.foreign ||
                alt.row.category !== 'outputs' ||
                alt.row.action ||
                !alt.row.job
              )
                continue
              const j = jobs.get(alt.row.job)
              if (
                j?.state === 'done' &&
                j.info?.hash === f.digest &&
                (await validJob(j)) &&
                db.outputs.path(j) === alt.file
              ) {
                source = alt
                break
              }
            }
          }
          if (source && f.plain && r.privateBytes) {
            try {
              await duplicateOperation('compatible', source.file, f.file)
            } catch {
              source = undefined
            }
          }
          if (!source || !f.plain || !r.privateBytes) {
            r.reason = '追加属性またはディスクの共有状態を保護するため、元のファイルを残します'
            continue
          }
          f.source = source.file
          f.sourceStamp = source.stamp
          r.duplicate = source.row.id
          r.action = 'compact'
          r.reason =
            source === keep
              ? '素材庫と完全一致したAI作業用コピー'
              : '検証済みの書き出しと完全一致したAI作業用コピー'
          r.impact = '同じパスと内容でAPFSクローンに置き換えます。別々に編集できます。'
          r.reclaim = Math.min(r.privateBytes ?? 0, r.physical)
          r.importance = 'consider'
        }
      }
    }
    const items = files.map(v => v.row)
    let cache = sum(
      items.filter(r => r.action === 'cache' && !r.auto),
      'size',
    )
    for (const f of files
      .filter(v => v.row.action === 'cache' && !v.row.auto)
      .sort((a, b) => a.row.modified - b.row.modified)) {
      if (cache <= policy.cacheGB * 1e9) break
      f.row.auto = true
      cache -= f.row.size
    }
    for (const f of files) {
      const r = f.row
      if (!r.action) continue
      if (errors.length || f.links !== 1 || f.foreign || r.pinned) {
        delete r.action
        r.auto = false
        r.reclaim = 0
        r.reason = '保護中。参照情報と実ファイルを確認してください'
      }
    }
    const groups = Object.keys(categories)
      .map(k =>
        group(
          k,
          categories[k as keyof typeof categories],
          items.filter(r => r.category === k),
        ),
      )
      .filter(g => g.files)
    const projects = db.projects().map(d =>
      group(
        d.id,
        d.name,
        items.filter(r => r.projects.includes(d.id)),
      ),
    )
    const sections = [...m.sections, { id: 'standalone', name: '単発動画' }].map(s =>
      group(
        s.id,
        s.name,
        items.filter(r => r.sections.includes(s.id)),
      ),
    )
    const mac = os.homedir(),
      vol = fs.statfsSync(mac)
    let destinationFree: number | undefined
    try {
      const destination = db.delivery.root
      if (
        fs.existsSync(destination) &&
        ![fs.statSync(mac).dev, fs.statSync(db.root).dev].includes(fs.statSync(destination).dev)
      )
        destinationFree = disk(destination)
    } catch {
      notice.push('完成動画の保存先を確認してください')
    }
    const report: StorageReport = {
      token: id(),
      at: now,
      free: disk(mac),
      separateVolume: fs.statSync(mac).dev !== fs.statSync(db.root).dev,
      destinationFree,
      total: vol.blocks * vol.bsize,
      externalFree: disk(db.root),
      count: items.length,
      physical: sum(items, 'physical'),
      allocated: sum(items, 'allocated'),
      logical: sum(items, 'size'),
      privateBytes: items.reduce((n, v) => n + (v.privateBytes || 0), 0),
      unknown,
      shared,
      recoverable: sum(items, 'reclaim'),
      duplicates,
      cache: sum(
        items.filter(r => r.action === 'cache'),
        'reclaim',
      ),
      auto: sum(
        items.filter(r => r.auto),
        'reclaim',
      ),
      classes: groups,
      sections,
      projects,
      notice: unique(notice),
      items,
      errors: unique(errors),
    }
    return { records, report, generation: m.generation }
  }
}
const fileIsVideo = (name: string) => /\.(mp4|mov|webm)$/i.test(name)
