import { z } from 'zod'
import { atomic, read } from './store'
import { projectChanges } from '../shared/history'
import type { Project } from '../shared/model'
import fs from 'node:fs'
import type { Store } from './store'
import { readVersionFile } from './store'
import { parseProject } from '../shared/model'

export function protectedVersion(reason: string) {
  return /^(手動|AI|生成結果|復元|バージョン|元の|初期|manual|restore|original)/i.test(reason)
}
export function expiredVersions(db: Store, project: string, now: number) {
  const { policy, pinnedVersions } = db.management.data
  let total = 0,
    index = 0
  const eligible = new Set<string>()
  const list = db.history(project)
  const final = labels(db, project).final
  const anchors = new Set(list.map(v => v.base?.split('.')[0]))
  if (
    list.length !==
    fs.readdirSync(db.projectPath(project, 'versions')).filter(n => /^[\w-]+\.json(\.gz)?$/.test(n)).length
  )
    throw Error('履歴が破損しています')
  for (const v of list) {
    const file = db.versionPath(project, v.id),
      stat = fs.lstatSync(file)
    total += stat.size
    // Manual checkpoints, pre-AI edits, restoration points and the three newest
    // changes are not part of retention cleanup, even if they exceed the soft limit.
    if (
      ++index <= 3 ||
      anchors.has(v.id) ||
      v.id === final ||
      !stat.isFile() ||
      stat.nlink !== 1 ||
      pinnedVersions.includes(v.id) ||
      protectedVersion(v.reason)
    )
      continue
    if (v.time >= now - policy.versionDays * 86400000 && total <= policy.versionGB * 1e9) continue
    const record = readVersionFile(file)
    if (!record.auto || !Number.isFinite(v.time) || v.time <= 0 || record.id !== v.id) continue
    const d = parseProject(record.doc, new Set(Object.keys(db.book.assets)))
    if (d.id === project && d.rev < db.get(project).rev) eligible.add(file)
  }
  return eligible
}
const annotation = z.object({ title: z.string().max(120), memo: z.string().max(4000) })
const meta = z.object({
  final: z.string().optional(),
  rows: z.record(z.string(), annotation),
  source: z.object({ project: z.string(), rev: z.number() }).optional(),
})
const labelFile = (db: Store, k: string) => db.projectPath(k, 'history-labels.json')
const labels = (db: Store, k: string) => meta.parse(read(labelFile(db, k), { rows: {} }))
export function markVersion(db: Store, k: string, vid: string, patch: unknown) {
  db.version(k, vid)
  const m = labels(db, k)
  if (typeof patch === 'boolean') m.final = patch ? vid : undefined
  else m.rows[vid] = annotation.parse(patch)
  atomic(labelFile(db, k), m)
}
export function branch(db: Store, k: string, vid: string) {
  const base = db.version(k, vid)
  const copy = db.fork(base, base.name.slice(0, 110) + ' · v' + base.rev + ' 別案')
  const context = db.management.data.context[k]
  if (context && context.mode !== 'inherit') db.management.setContext(copy.id, context)
  const section = db.management.data.membership[k]
  if (section) db.management.move(copy.id, section)
  atomic(labelFile(db, copy.id), { rows: {}, source: { project: k, rev: base.rev } })
  return copy
}
function describe(a: Project | undefined, b: Project) {
  if (!a) return b.rev === 1 ? '初回作成' : '最も古い保存版'
  const changes = projectChanges(a, b)
  const tags = new Set<string>()
  const kinds = new Map(
    b.sequences.concat(a.sequences).flatMap(s => s.clips.map(c => [c.id, c.kind] as const)),
  )
  for (const x of changes) {
    const k = kinds.get(x.id)
    if (x.code) tags.add('コード')
    if (k === 'text' || k === 'subtitle') tags.add('タイトル・字幕')
    else if (k === 'audio') tags.add('音楽・効果音')
    else if (k === 'camera' || k === 'model' || k === 'scene' || k === 'light') tags.add('カメラ・3D')
    else if (k === 'effect' || k === 'transition' || k === 'adjust') tags.add('エフェクト')
    else if (x.type === 'clip') tags.add('映像')
    else if (x.type === 'track') tags.add('レイヤー')
    else if (x.type === 'sequence') tags.add('シーケンス')
    else tags.add('作品設定')
    if (x.fields.some(f => ['start', 'len', 'offset', 'speed', 'track'].includes(f.key)))
      tags.add('タイムライン')
  }
  return changes.length
    ? [...tags].slice(0, 3).join('、') +
        (changes.every(x => x.kind === 'added')
          ? 'を追加'
          : changes.every(x => x.kind === 'removed')
            ? 'を削除'
            : 'を調整')
    : '編集内容は同じ'
}
export function timeline(db: Store, k: string) {
  const m = labels(db, k),
    list = db.history(k)
  const ai = new Map<number, { model?: string; provider: string; prompt: string }>()
  for (const session of db.sessions(k)) {
    let prompt = ''
    for (const msg of session.messages) {
      if (msg.role === 'user') prompt = msg.text
      if (msg.role === 'assistant' && msg.revision && (!msg.project || msg.project === k))
        ai.set(msg.revision, { model: msg.model, provider: msg.provider || 'codex', prompt })
    }
  }
  let prev: Project | undefined
  const rows = list
    .slice()
    .reverse()
    .map(v => {
      const d = db.version(k, v.id)
      const job = db.jobs
        .filter(j => j.project === k && j.rev === d.rev && j.review)
        .sort((a, b) => b.date - a.date)[0]
      const review = job?.review
      const info = {
        ...v,
        ...m.rows[v.id],
        final: m.final === v.id,
        ai: ai.get(d.rev),
        summary: describe(prev, d),
        quality: !review
          ? '未確認'
          : review.error
            ? '確認エラー'
            : review.running
              ? '確認中'
              : (review.passed ? '合格' : '要修正') +
                (review.score != null ? ' ' + review.score + '点' : ''),
        report: review?.summary as string | undefined,
      }
      prev = d
      return info
    })
    .reverse()
  const source = m.source && db.docs.get(m.source.project)
  return {
    rows,
    source: source && source.name + ' · v' + m.source?.rev,
    missing:
      fs.readdirSync(db.projectPath(k, 'versions')).filter(n => /^[\w-]+\.json(\.gz)?$/.test(n)).length -
      list.length,
  }
}
