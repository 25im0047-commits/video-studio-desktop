import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { z } from 'zod'
import { schema, parseProject, newProject, clip, active } from '../src/shared/model'

test('published Project v2 document matches the full normalized Zod schema', () => {
  const { title, description, ...stored } = JSON.parse(fs.readFileSync('docs/project.schema.json', 'utf8'))
  assert.match(title, /Project v2$/)
  assert.ok(description.includes('parseProject'))
  assert.deepEqual(stored, JSON.parse(JSON.stringify(z.toJSONSchema(schema, { target: 'draft-2020-12' }))))
})
test('v1 migration is non-mutating, restores missing keys and markers, and is stable across saves', () => {
  const d = newProject('互換性')
  const s = active(d)
  s.clips.push(clip(s, 'text', s.tracks[0].id, 5))
  const v1 = JSON.parse(JSON.stringify(d))
  delete v1.active
  delete v1.sequences[0].markers
  delete v1.sequences[0].clips[0].keys
  v1.schema = 1
  const original = structuredClone(v1)
  const parsed = parseProject(v1)
  assert.deepEqual(v1, original)
  assert.equal(parsed.active, s.id)
  assert.deepEqual(active(parsed).markers, [])
  assert.deepEqual(active(parsed).clips[0].keys, {})
  assert.equal(parsed.schema, 2)
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(parsed))), parsed)
})
test('semantic guards reject a broken layer and missing custom asset even when scalar fields are valid', () => {
  const d = newProject('参照')
  const s = active(d)
  const c = clip(s, 'code', s.tracks[0].id, 0)
  c.params = [{ key: 'mat', type: 'asset', label: 'Texture' }]
  c.p.mat = 'unregistered'
  s.clips.push(c)
  assert.ok(schema.safeParse(d).success)
  assert.throws(() => parseProject(d, new Set()), /未登録/)
  c.track = 'removed'
  assert.throws(() => parseProject(d, new Set(['unregistered'])), /レイヤー/)
})
