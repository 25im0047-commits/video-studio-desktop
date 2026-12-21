import fs from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import type { Store } from './store'
import { atomic, mkdir, safe } from './store'
import {
  type SourceKind,
  type ManagementData,
  type Grant,
  type Alias,
  type LibraryScope,
  type ShareAction,
  managementSchema,
  emptyManagement,
  policySchema,
  sectionSchema,
  contextSchema,
  baseContext,
  aliasFor,
  visibleAsset,
  keySchema,
  colors,
  projectRefs,
} from '../shared/management'
import { id, type Asset, type Entry } from '../shared/model'

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const metadata = [
  'name',
  'folder',
  'tags',
  'note',
  'author',
  'license',
  'conditions',
  'commercial',
  'credit',
  'url',
] as const
function alias(a: Partial<Asset>, origin: SourceKind): Alias {
  const v: Alias = { name: a.name?.trim().slice(0, 150) || '素材', origin, star: !!a.star }
  for (const key of metadata)
    if (key !== 'name' && a[key])
      v[key] = String(a[key]).slice(0, key === 'note' ? 16000 : key === 'url' ? 4000 : 1500)
  return v
}
export function rotateContext(m: ManagementData, project: string) {
  m.epochs[project] = (m.epochs[project] || 0) + 1
}
const grant = (): Grant => ({ projects: {}, sections: {} })
type Acting = { project?: string; section?: string; origin: SourceKind }
export function checkManagement(data: unknown) {
  const m = managementSchema.parse(data)
  const sections = new Set(m.sections.map(s => s.id))
  if (sections.size !== m.sections.length || Object.values(m.membership).some(k => !sections.has(k)))
    throw Error('セクションの対応を確認できません')
  for (const [key, item] of Object.entries(m.receipts))
    if (key !== item.job) throw Error('完成品の記録が一致しません')
  return m
}

// Only the management index is replaced during a section/scope change. Old v2 files
// and source paths stay untouched. Never silently broaden access on parse failure.
export class Management {
  data: ManagementData
  onChange?: (data: ManagementData) => void
  private scope = new AsyncLocalStorage<Acting>()
  private checksum = ''
  private file: string
  private backup: string
  constructor(public db: Store) {
    const root = mkdir(db.path('management'))
    this.file = db.path('management', 'index.json')
    this.backup = db.path('management', 'previous.json.gz')
    if (fs.existsSync(this.file)) {
      const data = fs.readFileSync(this.file)
      try {
        this.data = checkManagement(JSON.parse(data.toString('utf8')))
      } catch {
        throw Error(
          '管理情報を読み取れません。自動上書きを停止しました。管理データのバックアップを確認してください。',
        )
      }
      this.checksum = hash(data)
      return
    }
    if (fs.existsSync(this.backup)) throw Error('管理情報が見つかりません。管理データの復元が必要です。')
    this.data = emptyManagement()
    const assets = Object.values(db.book.assets),
      entries = db.book.entries
    this.data.migrated = {
      projects: db.docs.size,
      assets: assets.length,
      entries: entries.length,
      jobs: db.jobs.length,
    }
    for (const a of [...assets, ...entries]) {
      const info = 'kind' in a ? a : { name: a.name }
      this.data.grants[keySchema.parse(a.id)] = { ...grant(), global: alias(info, 'legacy'), legacy: true }
    }
    // Compressed rollback evidence is written before the first new index. Reopening
    // an existing index does not rewrite the sidecar or any historical JSON.
    if (db.docs.size || assets.length || entries.length || db.jobs.length) {
      const manifest = db.path('management', 'before-1.1.json.gz')
      const originals: Record<string, { hash: string; data: string }> = {}
      for (const parts of [
        ['library', 'index.json'],
        ['exports', 'queue.json'],
        ['prefs.json'],
        ...[...db.docs.keys()].map(k => ['projects', k, 'project.json']),
      ]) {
        const file = db.path(...parts)
        if (fs.existsSync(file)) {
          const data = fs.readFileSync(file, 'utf8')
          originals[parts.join('/')] = { hash: hash(data), data }
        }
      }
      const body = JSON.stringify({ schema: 1, date: Date.now(), originals })
      if (!fs.existsSync(manifest)) atomic(manifest, gzipSync(body))
      // A crash may have left only the backup. Recheck it against the current
      // inputs on resume; don't silently reuse stale metadata or overwrite it.
      try {
        const saved = JSON.parse(
          gunzipSync(fs.readFileSync(manifest), {
            maxOutputLength: Buffer.byteLength(body) + 1024,
          }).toString('utf8'),
        )
        if (
          saved.schema !== 1 ||
          !Number.isSafeInteger(saved.date) ||
          !isDeepStrictEqual(saved.originals, originals)
        )
          throw Error()
      } catch {
        throw Error('移行前のバックアップを照合できません。元のデータは保持されています。')
      }
    }
    if (
      fs
        .readdirSync(root)
        .some(f => f !== 'before-1.1.json.gz' && f !== '.DS_Store' && !f.endsWith('.partial'))
    )
      throw Error('不明な管理情報があります。初期化を停止しました')
    this.change(() => {})
  }
  get current() {
    return this.scope.getStore()
  }
  scoped<T>(project: string | undefined, origin: SourceKind, fn: () => T, section?: string): T {
    if (project && !this.db.docs.has(project)) throw Error('プロジェクトを開き直してください')
    if (section && (project || !this.data.sections.some(v => v.id === section)))
      throw Error('セクションを選び直してください')
    return this.scope.run({ project, section, origin }, fn)
  }
  assertCurrent() {
    if (this.checksum && (!fs.existsSync(this.file) || hash(fs.readFileSync(this.file)) !== this.checksum))
      throw Error('管理情報が更新されました。再起動して再確認してください')
  }
  change(fn: (next: ManagementData) => void) {
    this.assertCurrent()
    const data = structuredClone(this.data)
    fn(data)
    data.generation++
    const valid = checkManagement(data)
    const raw = JSON.stringify(valid)
    if (this.checksum) atomic(this.backup, gzipSync(fs.readFileSync(this.file)))
    atomic(this.file, raw)
    this.checksum = hash(raw)
    this.data = valid
    this.onChange?.(valid)
    return valid
  }
  policy(next: unknown) {
    const result = policySchema.safeParse(next)
    if (!result.success) throw Error('保持日数、上限容量とファイル名を確認してください')
    if (
      !/\{(project|section|date|version|resolution)\}/.test(result.data.pattern) &&
      !result.data.pattern.trim()
    )
      throw Error('ファイル名を入力してください')
    return this.change(m => {
      m.policy = result.data
    })
  }
  // New registrations are written before the shared media index is made visible.
  // An import of identical bytes can thus add a private alias without relabeling an old one.
  registerMissing() {
    const list = [...Object.values(this.db.book.assets), ...this.db.book.entries].filter(
      a => !this.data.grants[a.id],
    )
    if (!list.length) return
    const { project, section } = this.current || {}
    this.change(m => {
      for (const a of list) {
        const v = alias(
          'kind' in a ? a : { name: a.name },
          this.current?.origin || ('kind' in a ? 'import' : 'entry'),
        )
        delete m.retired[a.id]
        m.grants[keySchema.parse(a.id)] = project
          ? { ...grant(), projects: { [project]: v } }
          : section
            ? { ...grant(), sections: { [section]: v } }
            : { ...grant(), global: v }
      }
    })
  }
  register(a: Asset | Entry, local?: Partial<Asset>) {
    const origin = this.current?.origin || ('kind' in a ? 'import' : 'entry')
    const { project, section } = this.current || {}
    const k = keySchema.parse(a.id)
    const g = this.data.grants[k]
    if (project ? g?.projects[project] : section ? g?.sections[section] : g?.global) return
    // A reimport made outside an editor must not promote private files implicitly.
    if (!project && !section && g) return
    const value = alias(local || ('kind' in a ? a : { name: a.name }), origin)
    this.change(m => {
      delete m.retired[k]
      const next = (m.grants[k] ??= grant())
      if (project) next.projects[project] = value
      else if (section) next.sections[section] = value
      else next.global = value
    })
  }
  presentation(a: Asset, project: string, section = this.data.membership[project]) {
    const g = this.data.grants[a.id]
    const meta = g?.projects[project] || g?.sections[section] || g?.global
    return visibleAsset(
      a,
      meta || (g ? { name: '参照素材 · ' + a.id.slice(0, 8), origin: 'link' } : undefined),
    )
  }
  updateAlias(
    a: Asset,
    project: string,
    scope: LibraryScope,
    patch: Partial<Asset>,
    section = this.data.membership[project],
  ) {
    const existing = aliasFor(this.data, a.id, scope, project, section)
    if (!existing) throw Error('管理範囲が変わりました。素材を選び直してください')
    const updated = alias({ ...existing, ...patch }, existing.origin)
    this.change(m => {
      const g = m.grants[a.id]
      if (scope === 'project') g.projects[project] = updated
      else if (scope === 'section') g.sections[section] = updated
      else g.global = updated
    })
    return visibleAsset(a, updated)
  }
  pin(kind: 'job' | 'version', key: string, enabled: boolean) {
    safe(key)
    return this.change(m => {
      const field = kind === 'job' ? 'pinnedJobs' : 'pinnedVersions'
      m[field] = m[field].filter(x => x !== key)
      if (enabled) m[field].push(key)
    })
  }
  move(project: string, section = '') {
    this.db.get(project)
    if (section && !this.data.sections.some(v => v.id === section)) throw Error('セクションがありません')
    if ((this.data.membership[project] || '') === section) return this.data
    return this.change(m => {
      rotateContext(m, project)
      if (section) m.membership[project] = section
      else delete m.membership[project]
      // Preserve an explicitly chosen fresh/custom mode, never silently import a new series.
      if (m.context[project]?.mode === 'inherit') delete m.context[project]
    })
  }
  section(action: string, x: any = {}) {
    return this.change(m => {
      const pos = m.sections.findIndex(v => v.id === x.id)
      const copy = action === 'copy',
        now = Date.now()
      if (action !== 'create' && pos === -1) throw Error('セクションを選択してください')
      const old = m.sections[pos]
      if (copy || action === 'create' || action === 'edit') {
        const value = sectionSchema.parse({
          id: id(),
          icon: 'folder',
          color: colors[m.sections.length % colors.length],
          collapsed: false,
          archived: false,
          rules: '',
          ...(action === 'edit' || copy ? old : {}),
          ...(copy
            ? { id: id(), name: (old.name + ' のコピー').slice(0, 150), collapsed: false, archived: false }
            : x.value),
          updated: now,
        })
        if (
          value.brand &&
          !this.db.book.entries.some(e => !e.trash && e.type === 'brand' && e.id === value.brand)
        )
          throw Error('ブランドを選び直してください')
        if (action === 'edit' && value.id !== old.id) throw Error('セクションIDを変更できません')
        if (m.sections.some(s => s.id !== value.id && s.name === value.name))
          throw Error('同じ名前のセクションがあります')
        if (action === 'edit') m.sections.splice(pos, 1, value)
        else m.sections.push(value)
        if (copy) {
          for (const g of Object.values(m.grants))
            if (g.sections[old.id]) g.sections[value.id] = structuredClone(g.sections[old.id])
          for (const memory of [...m.memories])
            if (memory.section === old.id)
              m.memories.push({ ...memory, id: id(), section: value.id, updated: now })
        }
      } else if (action === 'order') {
        m.sections.splice(pos, 1)
        m.sections.splice(Math.min(m.sections.length, Math.max(0, Number(x.index))), 0, old)
      } else if (action === 'collapse') old.collapsed = !old.collapsed
      else if (action === 'archive') old.archived = !old.archived
      else if (action === 'remove') {
        const dest = x.to
        if (typeof dest !== 'string' || dest === old.id || (dest && !m.sections.some(v => v.id === dest)))
          throw Error('移動先を選択してください')
        const members = Object.keys(m.membership).filter(k => m.membership[k] === old.id)
        for (const p of members) {
          rotateContext(m, p)
          if (dest) m.membership[p] = dest
          else delete m.membership[p]
          if (m.context[p]?.mode === 'inherit') delete m.context[p]
        }
        for (const c of Object.values(m.context)) c.sections = c.sections.filter(k => k !== old.id)
        // Keep label data and references private to previous members, including when
        // the target is a new section. An empty private grant stays in the recovery list.
        for (const g of Object.values(m.grants)) {
          const v = g.sections[old.id]
          if (!v) continue
          for (const p of members) g.projects[p] ??= v
          delete g.sections[old.id]
        }
        // Orphaned notes remain accessible for restoration, never become global on deletion.
        for (const v of m.memories) if (v.section === old.id) v.status = 'off'
        m.sections.splice(pos, 1)
      } else throw Error('不明な操作です')
    })
  }
  setContext(project: string, value: unknown) {
    this.db.get(project)
    const c = contextSchema.parse(value)
    if (c.mode === 'inherit' && !this.data.membership[project]) throw Error('セクションを選択してください')
    if (
      c.projects.some(k => k === project || !this.db.docs.has(k)) ||
      c.sections.some(k => !this.data.sections.some(s => s.id === k)) ||
      c.memories.some(k => !this.data.memories.some(v => v.id === k && v.status === 'active')) ||
      c.assets.some(k => !this.db.book.assets[k]) ||
      c.entries.some(k => !this.db.book.entries.some(e => e.id === k && !e.trash))
    )
      throw Error('参照先を確認してください')
    return this.change(m => {
      rotateContext(m, project)
      m.context[project] = c.mode === 'choose' ? c : { ...baseContext(), mode: c.mode }
    })
  }
  share(x: {
    ids: string[]
    action: ShareAction
    project: string
    scope: LibraryScope
    section?: string
    target?: string
    source?: { project: string; section: string }
  }) {
    const { project, action, target } = x
    if (project) this.db.get(project)
    const section = x.section || this.data.membership[project]
    if (!Array.isArray(x.ids) || !x.ids.length) throw Error('素材を選択してください')
    if (target) this.db.get(target)
    if (section && !this.data.sections.some(v => v.id === section)) throw Error('セクションがありません')
    return this.change(m => {
      for (const k of new Set(x.ids)) {
        keySchema.parse(k)
        const a = this.db.book.assets[k]
        const entry = this.db.book.entries.find(e => e.id === k)
        if (!a && !entry) throw Error('素材がありません')
        const g = (m.grants[k] ??= grant())
        const aliasValue =
          aliasFor(m, k, x.scope, x.source?.project ?? project, x.source?.section ?? section) ||
          g.projects[project] ||
          g.global ||
          g.sections[section] ||
          alias(a ? this.presentation(a, project) : { name: entry?.name }, 'link')
        if (action === 'private' && project) {
          // Narrow shared visibility without discarding another project's private registration.
          g.projects[project] ??= aliasValue
          delete g.global
          g.sections = {}
        } else if (action === 'project' && target) g.projects[target] ??= aliasValue
        else if (action === 'section' && section) g.sections[section] ??= aliasValue
        else if (action === 'global') g.global ??= aliasValue
        else if (action === 'unglobal') {
          if (project) g.projects[project] ??= aliasValue
          delete g.global
        } else if (action === 'unsection' && section) {
          if (project) g.projects[project] ??= aliasValue
          delete g.sections[section]
        } else if (action === 'unproject' && target) delete g.projects[target]
        else throw Error('共有先を選択してください')
        if (!g.global && !Object.keys(g.projects).length && !Object.keys(g.sections).length)
          throw Error('最後の登録は解除できません。先に移動先を選んでください')
        // Existing timeline references are valid but revoked optional permissions do not survive.
        if (['private', 'unglobal', 'unsection', 'unproject'].includes(action)) {
          if (action === 'unproject' && target) rotateContext(m, target)
          for (const [p, c] of Object.entries(m.context)) {
            if (g.projects[p] || g.global || g.sections[m.membership[p]]) continue
            if (c.assets.includes(k) || c.entries.includes(k)) rotateContext(m, p)
            c.assets = c.assets.filter(v => v !== k)
            c.entries = c.entries.filter(v => v !== k)
          }
        }
      }
    })
  }
  classify(chosen: { project: string; id: string }[]) {
    const list = new Map(this.suggestions().map(v => [v.id, v.project]))
    if (
      !Array.isArray(chosen) ||
      !chosen.length ||
      chosen.some(v => !v.project || list.get(v.id) !== v.project)
    )
      throw Error('分類候補が変わりました。選び直してください')
    return this.change(m => {
      for (const { id, project } of chosen) {
        const g = m.grants[id]
        if (!g.global) continue
        g.projects[project] = g.global
        delete g.global
        for (const [key, c] of Object.entries(m.context))
          if (key !== project && !g.sections[m.membership[key]]) c.assets = c.assets.filter(k => k !== id)
      }
    })
  }
  suggestions() {
    const docs = this.db.projects()
    const refs = docs.map(d => ({ id: d.id, keys: projectRefs(d, this.db.book) }))
    return Object.values(this.db.book.assets).flatMap(a => {
      const g = this.data.grants[a.id]
      if (!g?.global || !g.legacy || Object.keys(g.projects).length || Object.keys(g.sections).length)
        return []
      const linked = refs.filter(d => d.keys.has(a.id))
      return linked.length === 1 ? [{ id: a.id, project: linked[0].id }] : []
    })
  }
}
