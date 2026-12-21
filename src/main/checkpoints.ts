import fs from 'node:fs'
import path from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import type { Project } from '../shared/model'
import { atomic, join, safe } from './store'

const limit = 256 * 1024 ** 2
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const invalid = (): never => {
  throw Error('履歴の基準版または差分を検証できません。整理を停止しました。')
}
function unpack(file: string) {
  const raw = fs.readFileSync(file)
  return JSON.parse(
    (file.endsWith('.gz') ? gunzipSync(raw, { maxOutputLength: limit }) : raw).toString('utf8'),
  )
}
// Patches only address the serialized document, never filesystem paths or object keys.
// One shared full checkpoint per group. No recursive delta chain.
export function materialize(file: string) {
  const v = unpack(file)
  if (!v?.delta) return v
  const { base, source, hash, start, end, text } = v.delta
  if (
    typeof base !== 'string' ||
    !/^[-\w]+\.json(\.gz)?$/.test(base) ||
    !file.endsWith('.json.gz') ||
    typeof text !== 'string'
  )
    return invalid()
  const anchor = unpack(join(path.dirname(file), base))
  if (!anchor.doc || anchor.delta || base.split('.')[0] !== anchor.id) return invalid()
  const original = JSON.stringify(anchor.doc)
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end > original.length ||
    digest(original) !== source
  )
    return invalid()
  const out = original.slice(0, start) + text + original.slice(end)
  if (Buffer.byteLength(out) > limit || digest(out) !== hash) return invalid()
  const doc = JSON.parse(out)
  doc.rev = v.rev
  doc.updated = v.updated
  if (
    digest(JSON.stringify(doc)) !== v.checksum ||
    doc.id !== anchor.doc.id ||
    v.id !== path.basename(file).split('.')[0]
  )
    return invalid()
  return { ...v, doc }
}
export function checkpoint(
  dir: string,
  v: { id: string; time: number; reason: string; auto: boolean; doc: Project },
) {
  const name = join(dir, safe(v.id) + '.json')
  const raw = JSON.stringify(v)
  if (!v.auto || Buffer.byteLength(raw) > limit) return atomic(name, raw)
  const compress = (s: string) => gzipSync(s, { level: 4 })
  let bytes = compress(raw)
  const { doc, ...meta } = v
  // Separate volatile fields before comparing. A change to one line of source
  // usually needs only the inserted text, even when a clip contains a large script.
  if (doc.rev % 10 !== 1) {
    const names = fs
      .readdirSync(dir)
      .filter(n => /^[\w-]+\.json(\.gz)?$/.test(n))
      .sort()
      .reverse()
      .slice(0, 9)
    for (const n of names) {
      let base
      try {
        base = unpack(join(dir, n))
      } catch {
        break
      }
      if (base.delta) continue
      if (
        !base.doc ||
        base.doc.id !== doc.id ||
        base.id !== n.split('.')[0] ||
        doc.rev - base.doc.rev >= 10
      )
        break
      const original = JSON.stringify(base.doc)
      const target = JSON.stringify({ ...doc, rev: base.doc.rev, updated: base.doc.updated })
      let start = 0,
        suffix = 0
      const length = Math.min(original.length, target.length)
      while (start < length && original[start] === target[start]) start++
      while (
        suffix < length - start &&
        original[original.length - suffix - 1] === target[target.length - suffix - 1]
      )
        suffix++
      const delta = {
        base: n,
        source: digest(original),
        hash: digest(target),
        start,
        end: original.length - suffix,
        text: target.slice(start, target.length - suffix),
      }
      const compact = compress(
        JSON.stringify({
          ...meta,
          delta,
          rev: doc.rev,
          updated: doc.updated,
          checksum: digest(JSON.stringify(doc)),
        }),
      )
      if (compact.length < bytes.length) bytes = compact
      break
    }
  }
  if (bytes.length >= Buffer.byteLength(raw)) atomic(name, raw)
  else atomic(name + '.gz', bytes)
}
