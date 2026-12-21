import { z } from 'zod'
import { refs, dependencyIds, brandRefs, type Asset, type Book, type Project } from './model'

export const keySchema = z
  .string()
  .regex(/^[\w-]{1,90}$/)
  .refine(v => !Object.hasOwn(Object.prototype, v))
const key = keySchema
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const keys = z.array(key).max(20000)
const time = z.number().int().nonnegative()
const label = z.string().trim().min(1).max(150)
export const icons = ['folder', 'film', 'tv', 'music', 'sparkles', 'book', 'camera', 'layers'] as const
export const colors = [
  '#6366d9',
  '#2486d4',
  '#0b9988',
  '#63a047',
  '#d18a26',
  '#d3604c',
  '#c0589f',
  '#8056cf',
]
export const sectionSchema = z
  .object({
    id: key,
    name: label,
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    icon: z.enum(icons),
    collapsed: z.boolean(),
    archived: z.boolean(),
    rules: z.string().max(16000),
    brand: key.optional(),
    updated: time,
  })
  .strict()
export type Section = z.infer<typeof sectionSchema>
export const contextSchema = z
  .object({
    mode: z.enum(['fresh', 'inherit', 'choose']),
    projects: keys,
    sections: keys,
    assets: keys,
    memories: keys,
    entries: keys,
  })
  .strict()
export type Context = z.infer<typeof contextSchema>
export const baseContext = (section?: string): Context => ({
  mode: section ? 'inherit' : 'fresh',
  projects: [],
  sections: [],
  assets: [],
  memories: [],
  entries: [],
})
export const sourceNames = [
  'import',
  'ai',
  'audio',
  'voice',
  'model',
  'local',
  'entry',
  'legacy',
  'link',
] as const
export type SourceKind = (typeof sourceNames)[number]
// One content address can have independent names and grants in different projects.
export const aliasSchema = z
  .object({
    name: label,
    folder: z.string().max(1500).optional(),
    tags: z.string().max(1500).optional(),
    note: z.string().max(16000).optional(),
    star: z.boolean().optional(),
    origin: z.enum(sourceNames),
    author: z.string().max(1500).optional(),
    url: z.string().max(4000).optional(),
    license: z.string().max(1500).optional(),
    credit: z.string().max(1500).optional(),
    commercial: z.string().max(1500).optional(),
    conditions: z.string().max(1500).optional(),
  })
  .strict()
export type Alias = z.infer<typeof aliasSchema>
const grantSchema = z
  .object({
    global: aliasSchema.optional(),
    projects: z.record(key, aliasSchema),
    sections: z.record(key, aliasSchema),
    // Keep provenance and private access separate from permissions that can be revoked.
    legacy: z.boolean().optional(),
  })
  .strict()
export type Grant = z.infer<typeof grantSchema>
export type ShareAction =
  'private' | 'section' | 'global' | 'project' | 'unsection' | 'unglobal' | 'unproject'
export type LibraryScope = 'project' | 'section' | 'global'
export const noteKinds = ['script', 'accepted', 'rejected', 'problem', 'solution', 'memo'] as const
const noteSchema = z
  .object({
    id: key,
    project: key,
    kind: z.enum(noteKinds),
    text: z.string().trim().min(1).max(100000),
    time,
    revision: time,
  })
  .strict()
export type ProductionNote = z.infer<typeof noteSchema>
export const memorySchema = z
  .object({
    id: key,
    text: z.string().trim().min(1).max(4000),
    section: key.optional(),
    origin: z.enum(['explicit', 'inferred', 'technique']),
    status: z.enum(['pending', 'active', 'off']),
    sources: keys,
    automatic: z.boolean(),
    updated: time,
  })
  .strict()
export type Memory = z.infer<typeof memorySchema>
export const policySchema = z
  .object({
    automatic: z.boolean(),
    cacheDays: z.number().int().min(1).max(3650),
    tempDays: z.number().int().min(1).max(3650),
    failedDays: z.number().int().min(1).max(3650),
    reviewDays: z.number().int().min(1).max(3650),
    versionDays: z.number().int().min(1).max(3650),
    cacheGB: z.number().min(0.001).max(10000),
    versionGB: z.number().min(0.001).max(10000),
    lowGB: z.number().min(0.1).max(1000),
    sectionLearning: z.boolean().optional(),
    autoMemory: z.boolean(),
    autoDeliver: z.boolean(),
    layout: z.enum(['section', 'flat']),
    pattern: z.string().trim().min(1).max(150),
  })
  .strict()
export type Policy = z.infer<typeof policySchema>
export const defaultPolicy: Policy = {
  automatic: true,
  cacheDays: 7,
  tempDays: 3,
  failedDays: 3,
  reviewDays: 7,
  versionDays: 30,
  cacheGB: 5,
  versionGB: 1,
  lowGB: 5,
  autoMemory: false,
  autoDeliver: true,
  layout: 'section',
  pattern: '{project}',
}
const component = z
  .string()
  .min(1)
  .max(255)
  .refine(v => !/[\/\\\0]/.test(v) && v !== '.' && v !== '..')
export const receiptSchema = z
  .object({
    job: key,
    project: key,
    revision: time,
    snapshot: hash,
    hash,
    folder: component.optional(),
    name: component,
    directory: key,
    origin: z.enum(['manual', 'approved', 'selected', 'legacy']),
    state: z.enum(['copying', 'ready']),
    section: key.optional(),
    sectionName: z.string().max(150).optional(),
    exported: time,
    star: z.boolean(),
    original: component,
    sequence: key,
    number: z.number().int().positive(),
    linked: z.boolean().optional(),
  })
  .strict()
export type Receipt = z.infer<typeof receiptSchema>
export const cleanupSchema = z
  .object({
    id: key,
    time,
    reason: z.enum(['manual', 'automatic', 'archive', 'compact']),
    count: time,
    bytes: time,
    trash: time,
    skipped: time,
    items: z.array(z.string().max(250)).max(100),
  })
  .strict()
export type CleanupRecord = z.infer<typeof cleanupSchema>
export const managementSchema = z
  .object({
    schema: z.literal(1),
    generation: time,
    created: time,
    policy: policySchema,
    sections: z.array(sectionSchema),
    membership: z.record(key, key),
    epochs: z.record(key, time).default({}),
    context: z.record(key, contextSchema),
    grants: z.record(key, grantSchema),
    notes: z.array(noteSchema),
    memories: z.array(memorySchema),
    ignored: z.array(hash),
    receipts: z.record(key, receiptSchema),
    // Fixed on first import. Losing a receipt must never promote the next older cut.
    legacySelection: z.record(key, key).optional(),
    pinnedVersions: keys,
    pinnedJobs: keys,
    pruned: z.record(key, z.object({ hash, at: time, pending: z.boolean().optional() })),
    cleanup: z.array(cleanupSchema).max(100),
    retired: z.record(
      key,
      z.object({ at: time, record: component, metaHash: hash.optional(), pending: z.boolean().optional() }),
    ),
    migrated: z.object({ projects: time, assets: time, entries: time, jobs: time }),
  })
  .strict()
export type ManagementData = z.infer<typeof managementSchema>
export function emptyManagement(): ManagementData {
  return {
    schema: 1,
    created: Date.now(),
    generation: 0,
    policy: { ...defaultPolicy },
    sections: [],
    membership: {},
    epochs: {},
    context: {},
    grants: {},
    notes: [],
    memories: [],
    ignored: [],
    receipts: {},
    pinnedVersions: [],
    pinnedJobs: [],
    pruned: {},
    cleanup: [],
    retired: {},
    migrated: { projects: 0, assets: 0, entries: 0, jobs: 0 },
  }
}
export function projectRefs(d: Project, book: Book) {
  const brand = book.entries.find(v => v.type === 'brand' && v.id === d.brand)
  return dependencyIds(book.assets, [
    ...brandRefs(brand?.data),
    ...d.sequences.flatMap(s => s.clips.flatMap(refs)),
  ])
}
export function projectScope(m: ManagementData, d: Project) {
  return m.context[d.id] || baseContext(m.membership[d.id])
}
export function aliasFor(
  m: ManagementData,
  id: string,
  scope: LibraryScope,
  project = '',
  section = m.membership[project],
): Alias | undefined {
  const g = m.grants[id]
  if (!g) return
  return scope === 'global' ? g.global : scope === 'section' ? g.sections[section] : g.projects[project]
}
export function visibleAsset(a: Asset, alias?: Alias): Asset {
  if (!alias) return a
  const b = { ...a }
  for (const key of [
    'name',
    'note',
    'star',
    'folder',
    'tags',
    'author',
    'url',
    'license',
    'credit',
    'conditions',
    'commercial',
  ] as const)
    delete b[key]
  const { origin, ...metadata } = alias
  return { ...b, ...metadata }
}
export function scopeLabel(m: ManagementData, id: string, project: string) {
  const g = m.grants[id],
    sec = m.membership[project]
  return (
    [g?.projects[project] && '専用', sec && g?.sections[sec] && 'セクション', g?.global && '全体共通']
      .filter(Boolean)
      .join(' · ') || '使用中'
  )
}
export const byteText = (n: number) => {
  if (!n) return '0 B'
  const index = Math.min(4, Math.max(0, Math.floor(Math.log(Math.abs(n)) / Math.log(1000))))
  return (
    (n / 1000 ** index).toLocaleString(undefined, { maximumFractionDigits: index === 0 ? 0 : 2 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB', 'TB'][index]
  )
}
export const dateText = (n: number) =>
  new Date(n).toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })

export type LibraryView = { scope: LibraryScope; project: string; section: string }
export function assetLabel(m: ManagementData, a: Asset, project: string, section = m.membership[project]) {
  const g = m.grants[a.id]
  return visibleAsset(
    a,
    g?.projects[project] ||
      g?.sections[section] ||
      g?.global || { name: '参照素材 · ' + a.id.slice(0, 8), origin: 'link' },
  )
}
export function inLibrary(m: ManagementData, id: string, project: string, section = m.membership[project]) {
  const g = m.grants[id]
  return !!(g?.projects[project] || g?.global || g?.sections[section])
}
// Keep timeline dependencies usable even when someone revokes sharing.
// A revoked private label, note or attribution never travels to another project.
export function browseAssets(m: ManagementData, book: Book, doc?: Project, view?: LibraryView) {
  const project = view?.project || doc?.id || ''
  const section = view?.section || m.membership[project]
  const refs = doc && (!view || view.scope === 'project') ? projectRefs(doc, book) : undefined
  return Object.values(book.assets).flatMap(a => {
    if (a.playback) return []
    if (view) {
      const label = aliasFor(m, a.id, view.scope, project, section)
      if (label) return [visibleAsset(a, label)]
      if (!refs?.has(a.id)) return []
    } else if (!inLibrary(m, a.id, project, section) && !refs?.has(a.id)) return []
    return [assetLabel(m, a, project, section)]
  })
}
