import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import type { Store } from './store'
import {
  active,
  duration,
  refs,
  brandRefs,
  dependencyIds,
  type Assets,
  type Asset,
  type Entry,
  type Project,
  type Session,
} from '../shared/model'
import {
  projectRefs,
  projectScope,
  baseContext,
  contextSchema,
  visibleAsset,
  type Alias,
  type Context,
  type ManagementData,
} from '../shared/management'
import type { ContextPreview } from '../shared/context'

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
// Codex loads home instructions independently from repository discovery. Keep
// the user's login and MCP configuration in place. Never put document text in
// the project data, diagnostic log, or any VIDEO STUDIO prompt.
export function operationalSources(home = path.join(os.homedir(), '.codex')) {
  for (const k of ['AGENTS.override.md', 'AGENTS.md']) {
    const file = path.join(home, k)
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile()) continue
      if (stat.size > 1024 * 1024) throw Error('共通の指示ファイルが大きすぎます')
      const bytes = fs.readFileSync(file)
      if (!bytes.toString('utf8').trim()) continue
      return [{ name: '~/.codex/' + k, sha: createHash('sha256').update(bytes).digest('hex') }]
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Codexの共通指示を確認できません')
    }
  }
  return []
}
export const isolatedConfig = {
  project_doc_max_bytes: 0,
  memories: { use_memories: false, generate_memories: false },
} as const

function entryFiles(e: Entry): string[] {
  if (e.type === 'brand') return brandRefs(e.data)
  if (e.type === 'preset') return refs(e.data)
  if (e.type === 'template') return (e.data as Project).sequences.flatMap(s => s.clips.flatMap(refs))
  if (e.type === 'material') return ['texture', 'hdri', 'fontAsset'].map(k => e.data?.[k]).filter(Boolean)
  return []
}
function policyNames(m: ManagementData, p: Project, c: Context) {
  if (c.mode === 'fresh') return []
  return c.mode === 'inherit' ? [m.membership[p.id]] : c.sections
}
function pastSummary(db: Store, d: Project, explicit: boolean) {
  const s = active(d)
  const notes = db.management.data.notes.filter(
    n => n.project === d.id && (explicit || n.kind === 'accepted' || n.kind === 'solution'),
  )
  const clips = s.clips.filter(v => v.kind === 'text' || v.kind === 'subtitle')
  return {
    id: d.id,
    name: d.name,
    revision: d.rev,
    format: [s.w, s.h, s.fps],
    frames: duration(s),
    tags: d.tags,
    titles: clips
      .slice(0, explicit ? 32 : 3)
      .map(v => String(v.p.text || '').slice(0, explicit ? 360 : 80)),
    brief: explicit ? d.notes?.slice(0, 3600) : undefined,
    notes: notes
      .slice(0, explicit ? 14 : 3)
      .map(v => ({ kind: v.kind, text: v.text.slice(0, explicit ? 2500 : 480) })),
  }
}
const missing = () => Error('参照範囲が変わりました。AIの参照範囲を確認し、もう一度送信してください')
export function resolveContext(db: Store, d: Project, files: string[] = [], override?: Context) {
  db.management.assertCurrent()
  const m = db.management.data,
    c = override ? contextSchema.parse(override) : projectScope(m, d)
  const operation = operationalSources()
  const project = d.id,
    sectionIds = policyNames(m, d, c)
  const sections = sectionIds.map(id => {
    const s = m.sections.find(v => v.id === id)
    if (!s) throw missing()
    return { id, name: s.name, rules: s.rules, brand: s.brand }
  })
  const works =
    c.mode === 'choose'
      ? c.projects.map(k => {
          const other = db.get(k)
          if (other.id === project || other.status === 'trash') throw missing()
          return pastSummary(db, other, true)
        })
      : c.mode === 'inherit'
        ? db
            .projects()
            .filter(
              p => p.id !== project && p.status !== 'trash' && m.membership[p.id] === m.membership[project],
            )
            .slice(0, 5)
            .map(p => pastSummary(db, p, false))
        : []
  const memories = m.memories
    .filter(
      v =>
        v.status === 'active' &&
        (c.mode === 'inherit'
          ? !v.section || sectionIds.includes(v.section)
          : c.mode === 'choose' && c.memories.includes(v.id)),
    )
    .map(({ id, text, origin, section, sources }) => ({ id, text, origin, section, sources }))
  const notes = m.notes
    .filter(v => v.project === project)
    .map(({ id, text, kind, revision }) => ({ id, text, kind, revision }))
  const chosenEntries = new Set(c.mode === 'choose' ? c.entries : [])
  for (const s of sections) if (s.brand) chosenEntries.add(s.brand)
  if (d.brand) chosenEntries.add(d.brand)
  const sectionGrant = (key: string) => sections.find(s => m.grants[key]?.sections[s.id])
  const entries = db.book.entries.filter(
    e =>
      e.type !== 'extension' &&
      (e.id === d.brand ||
        (!e.trash &&
          (chosenEntries.has(e.id) || !!m.grants[e.id]?.projects[project] || !!sectionGrant(e.id)))),
  )
  if ([...chosenEntries].some(k => !entries.some(e => e.id === k))) throw missing()
  const brand = entries.find(v => v.id === d.brand)
  const keys = projectRefs(d, db.book),
    explicit = new Set(c.mode === 'choose' ? c.assets : [])
  for (const e of entries) for (const k of entryFiles(e)) keys.add(k)
  for (const k of explicit) keys.add(k)
  for (const [k, g] of Object.entries(m.grants)) {
    if (db.book.assets[k] && (g.projects[project] || sectionGrant(k))) keys.add(k)
  }
  const allowed = dependencyIds(db.book.assets, [...keys])
  const assets: Assets = {},
    catalog: ContextPreview['files'] = []
  const inherited: unknown[] = []
  for (const k of [...allowed].sort()) {
    const a = db.book.assets[k]
    if (!a || a.id !== k) throw missing()
    const g = m.grants[k],
      linked = sectionGrant(k)
    const selected = explicit.has(k)
    const label: Alias | undefined =
      g?.projects[project] ||
      (linked && g?.sections[linked.id]) ||
      g?.global ||
      (selected ? { name: a.name, origin: 'link' } : undefined)
    // A reference to the same binary is not a grant to another project's notes.
    const v = visibleAsset(a, label || { name: '参照素材 · ' + a.id.slice(0, 8), origin: 'link' })
    assets[k] = v
    const source = g?.projects[project]
      ? 'プロジェクト専用'
      : linked
        ? linked.name
        : selected
          ? '個別指定'
          : g?.global
            ? '全体共通'
            : '使用中'
    catalog.push({ id: k, name: v.name, source })
    if (selected || linked) inherited.push([k, label, linked?.id])
  }
  if (!Array.isArray(files) || files.some(k => !Object.hasOwn(assets, k)))
    throw Error('添付素材は現在の参照範囲にありません。専用に登録するか、個別指定で選んでください')
  const attachments = files.map(k => assets[k])
  const payloadAssets = Object.values(assets).map(a => {
    const { wave, proxy, thumb, playback, star, ...data } = a
    return { ...data, readOnlyPath: db.assetPath(a) }
  })
  const entryList = entries.map(({ id, name, type, version, data }) => ({ id, name, type, version, data }))
  const quality = db.jobs
    .filter(j => j.project === project && j.review && !j.review.running)
    .slice(0, 3)
    .map(j => ({
      revision: j.rev,
      passed: j.review.passed,
      score: j.review.score,
      issues: j.review.issues,
      summary: j.review.summary,
    }))
  const payload = {
    project: d,
    brand: brand?.data,
    assets: payloadAssets,
    attachments: files,
    mode: c.mode,
    sections,
    works,
    notes,
    quality,
    memories: memories.map(({ sources, ...v }) => v),
    entries: entryList.filter(e => e.id !== d.brand),
  }
  const epoch = m.epochs[project] || 0
  const unassigned = !m.membership[project] && !m.context[project]
  const fingerprintFor = (included: typeof memories, pinnedWorks = works, generation = epoch) =>
    digest({
      schema: 2,
      project,
      config: isolatedConfig,
      operation,
      epoch: generation,
      c,
      sections,
      works: pinnedWorks,
      notes,
      memories: included,
      brand: brand && [brand.id, brand.version],
      inherited,
      entries: entryList
        .filter(e => chosenEntries.has(e.id) || sectionGrant(e.id))
        .map(e => [e.id, e.version]),
    })
  const fingerprint = fingerprintFor(memories)
  // Reconstruct exactly what the earlier turn was authorized to see, excluding additions only.
  const compatible = (previous: typeof trace) =>
    previous.mode === 'inherit' &&
    previous.memories.length < memories.length &&
    previous.fingerprint === fingerprintFor(memories.filter(v => previous.memories.includes(v.id)))
  const preview: ContextPreview = {
    mode: c.mode,
    project,
    fingerprint,
    digest: digest(payload),
    sections,
    operations: operation.map(o => o.name),
    memories,
    works: works.map(({ id, name, revision }) => ({ id, name, revision })),
    files: catalog,
    entries: entryList.map(({ id, name }) => ({ id, name })),
    notes: notes.length,
    quality: quality.length,
  }
  const trace: NonNullable<Session['messages'][number]['context']> = {
    mode: c.mode,
    fingerprint,
    digest: preview.digest,
    sources: [
      project,
      ...sectionIds,
      ...works.map(v => v.id),
      ...entries.map(e => e.id),
      ...preview.operations,
    ],
    memories: memories.map(v => v.id),
    assets: [...allowed].sort(),
  }
  return {
    preview,
    payload,
    trace,
    attachments,
    assets,
    compatible,
    epoch,
    unassigned,
    pinnedFingerprint: (previous: typeof works, generation: number) =>
      fingerprintFor(memories, previous, generation),
  }
}

export function ensureAuthorized(
  db: Store,
  base: Project,
  files: string[],
  snapshot: ReturnType<typeof resolveContext>,
) {
  const m = db.management.data
  const section = m.membership[base.id]
  // A project can be filed for the first time while queued. Never widen that turn's input.
  const filed =
    snapshot.unassigned &&
    snapshot.preview.mode === 'fresh' &&
    !!section &&
    m.sections.some(s => s.id === section) &&
    !m.context[base.id] &&
    m.epochs[base.id] === snapshot.epoch + 1
  const current = resolveContext(db, base, files, filed ? baseContext() : undefined)
  const inherited = snapshot.preview.mode === 'inherit' && current.preview.mode === 'inherit'
  // The five most recent projects are a discovery list, not a revocation list.
  // Retain only the already-sent summaries, checking membership even outside the top five.
  const works = inherited ? snapshot.payload.works : current.payload.works
  if (
    inherited &&
    works.some(w => !section || m.membership[w.id] !== section || db.get(w.id).status === 'trash')
  )
    throw missing()
  if (
    current.pinnedFingerprint(works, filed ? snapshot.epoch : current.epoch) !==
      snapshot.preview.fingerprint ||
    Object.keys(snapshot.assets).some(k => !Object.hasOwn(current.assets, k))
  )
    throw missing()
}
export function threadFor(project: string, session: Session, fingerprint: string) {
  const b = session.binding
  if (
    !b ||
    !session.thread ||
    b.thread !== session.thread ||
    b.project !== project ||
    b.session !== session.id ||
    b.fingerprint !== fingerprint
  )
    return undefined
  return session.thread
}
export function authorizeEdits(db: Store, allowed: Assets, produced: Asset[]): Assets {
  const result = { ...allowed }
  for (const k of dependencyIds(
    db.book.assets,
    produced.map(a => a.id),
  )) {
    const original = db.book.assets[k]
    if (!original) throw missing()
    result[k] = produced.find(a => a.id === k) || allowed[k] || original
  }
  return result
}
