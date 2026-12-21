import { diffArrays } from 'diff'
import type { Project, Seq, Track, Clip } from './model'

export type ChangeKind = 'added' | 'removed' | 'changed'
export type ObjectChange = {
  kind: ChangeKind
  type: 'project' | 'sequence' | 'track' | 'clip'
  id: string
  name: string
  sequence?: string
  parent?: string
  fields: FieldChange[]
  extra: number
  code?: [string, string]
}
export type FieldChange = { key: string; old?: string; now?: string }
export type SourceLine = {
  old?: string
  now?: string
  left?: number
  right?: number
  type: 'same' | ChangeKind
}
const entries = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object'
const both = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  new Set([...Object.keys(a), ...Object.keys(b)])
function display(v: unknown): string | undefined {
  if (v === undefined) return
  if (typeof v === 'string') return v || '""'
  if (Array.isArray(v)) return '[' + v.length + ']'
  if (entries(v)) return '{' + Object.keys(v).length + '}'
  return String(v)
}

// Content-based comparison, independent of property insertion order or save time.
function compareObject(row: ObjectChange, key: string, a: unknown, b: unknown) {
  if (a === b) return
  const av = entries(a),
    bv = entries(b)
  if (
    (av && bv && Array.isArray(a) === Array.isArray(b)) ||
    (av && b === undefined) ||
    (bv && a === undefined)
  ) {
    const left = av ? a : {},
      right = bv ? b : {}
    const keys = both(left, right)
    if (keys.size || av === bv) {
      for (const k of keys) compareObject(row, key ? key + '.' + k : k, left[k], right[k])
      return
    }
  }
  if (row.fields.length < 120) row.fields.push({ key, old: display(a), now: display(b) })
  else row.extra++
}

type Item = Project | Seq | Track | Clip
export function projectChanges(previous: Project, current: Project): ObjectChange[] {
  const out: ObjectChange[] = []
  function record(type: ObjectChange['type'], old?: Item, now?: Item, sequence?: string, parent?: string) {
    const item = (now || old)!
    const row: ObjectChange = {
      kind: old && now ? 'changed' : old ? 'removed' : 'added',
      type,
      id: item.id,
      name: item.name,
      sequence,
      parent,
      fields: [],
      extra: 0,
    }
    if (type === 'clip' && (old as Clip | undefined)?.code !== (now as Clip | undefined)?.code)
      row.code = [(old as Clip | undefined)?.code || '', (now as Clip | undefined)?.code || '']
    if (old && now) {
      const a = old as Record<string, unknown>,
        b = now as Record<string, unknown>
      for (const k of both(a, b)) {
        if (['id', 'updated', 'created', 'rev', 'code', 'tracks', 'sequences', 'clips'].includes(k))
          continue
        compareObject(row, k, a[k], b[k])
      }
    }
    if (!old || !now || row.fields.length || row.code) out.push(row)
    return row
  }
  function order(row: ObjectChange, old: Item[], now: Item[], key: string) {
    const a = new Set(old.map(v => v.id)),
      b = new Set(now.map(v => v.id))
    // Inserting an item must not mark every subsequent item as moved.
    const before = old.filter(v => b.has(v.id)),
      after = now.filter(v => a.has(v.id))
    if (before.some((v, i) => after[i]?.id !== v.id)) {
      const names = (items: Item[]) =>
        items
          .slice(0, 25)
          .map(v => v.name)
          .join(' → ') + (items.length > 25 ? ' …' : '')
      if (!row.fields.length && !row.extra && !row.code) out.push(row)
      row.fields.push({ key, old: names(before), now: names(after) })
    }
  }
  function byID<T extends Item>(a: T[], b: T[], visit: (x: T | undefined, y: T | undefined) => void) {
    const prev = new Map(a.map(x => [x.id, x])),
      cur = new Map(b.map(x => [x.id, x]))
    for (const x of a) visit(x, cur.get(x.id))
    for (const y of b) if (!prev.has(y.id)) visit(undefined, y)
  }
  order(record('project', previous, current), previous.sequences, current.sequences, 'sequenceOrder')
  byID(previous.sequences, current.sequences, (a, b) => {
    const row = record('sequence', a, b)
    if (!a || !b) {
      const s = (a || b)!
      row.fields.push({
        key: 'clips',
        old: a ? String(s.clips.length) : undefined,
        now: b ? String(s.clips.length) : undefined,
      })
      for (const c of s.clips) record('clip', a ? c : undefined, b ? c : undefined, s.name, s.id)
      return
    }
    order(row, a.tracks, b.tracks, 'layerOrder')
    order(row, a.clips, b.clips, 'clipOrder')
    byID(a.tracks, b.tracks, (left, right) => record('track', left, right, b.name, b.id))
    byID(a.clips, b.clips, (left, right) => record('clip', left, right, b.name, b.id))
  })
  return out
}

// Aligned rows let the panes share a scroll position without executing or parsing code.
// A pathological rewrite still exposes the raw source on both sides.
export function compareLines(a: string, b: string): SourceLine[] | undefined {
  const left = a ? a.split('\n') : [],
    right = b ? b.split('\n') : []
  if (left.length + right.length > 7000 || left.length + right.length === 0) return
  const deltas = diffArrays(left, right, { timeout: 40, maxEditLength: 620 })
  if (!deltas) return
  const lines: SourceLine[] = []
  let i = 0,
    j = 0
  const pendingOld: string[] = [],
    pendingNew: string[] = []
  const flush = () => {
    for (let at = 0; at < Math.max(pendingOld.length, pendingNew.length); at++) {
      const old = pendingOld[at],
        now = pendingNew[at]
      lines.push({
        old,
        now,
        left: old == null ? undefined : ++i,
        right: now == null ? undefined : ++j,
        type: old == null ? 'added' : now == null ? 'removed' : 'changed',
      })
    }
    pendingOld.length = pendingNew.length = 0
  }
  for (const d of deltas) {
    if (d.added) pendingNew.push(...d.value)
    else if (d.removed) pendingOld.push(...d.value)
    else {
      flush()
      for (const line of d.value) lines.push({ old: line, now: line, left: ++i, right: ++j, type: 'same' })
    }
  }
  flush()
  return lines
}
