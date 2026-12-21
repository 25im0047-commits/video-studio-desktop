import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareChanges } from '../src/shared/scope'
import { active, newProject, clip } from '../src/shared/model'
const setup = () => {
  const d = newProject('変更の確認')
  const s = active(d),
    a = clip(s, 'text', s.tracks[0].id, 0),
    b = clip(s, 'shape', s.tracks[1].id, 0)
  s.clips.push(a, b)
  const scope = { type: 'selection', ids: [a.id] },
    ops = [
      { op: 'set', id: a.id, p: { text: 'ALBA' } },
      { op: 'set', id: b.id, p: { opacity: 0.4 } },
    ]
  return { d, a, b, s, ops, scope }
}
test('部分範囲の変更を自動で広げず、理由のある案は別データで比較できる', () => {
  const { d, ops, scope } = setup(),
    before = structuredClone(d)
  assert.throws(() => prepareChanges(d, ops, {}, scope))
  assert.throws(() => prepareChanges(d, ops, {}, scope, '  '))
  const { edited, proposal } = prepareChanges(d, ops, {}, scope, '明るい字幕の背面を暗くするため')
  assert.equal(proposal?.revision, d.rev)
  assert.equal(proposal?.rows.length, 2)
  assert.ok(proposal?.rows.some(row => row.fields.some(f => f.key === 'p.opacity' && f.now === '0.4')))
  assert.deepEqual(JSON.parse(proposal!.details), ops)
  assert.equal(active(edited).clips[0].p.text, 'ALBA')
  assert.deepEqual(d, before)
  assert.equal(prepareChanges(d, ops.slice(0, 1), {}, scope, '確認').proposal, undefined)
})
test('理由付きでもロック・不正な変更は承認候補にしない', () => {
  const { d, ops, scope, s, b } = setup()
  b.locked = true
  assert.throws(() => prepareChanges(d, ops, {}, scope, '確認'))
  b.locked = false
  s.tracks[1].locked = true
  assert.throws(() => prepareChanges(d, ops, {}, scope, '確認'))
  assert.throws(() => prepareChanges(d, [{ op: 'set', id: b.id, start: -1 }], {}, scope, '確認'))
})
test('指定プロパティ以外の変更と範囲を越えるトリムは確認対象', () => {
  const { d, ops, a } = setup()
  const restricted = { type: 'property', key: 'color', ids: [a.id] }
  assert.ok(prepareChanges(d, ops.slice(0, 1), {}, restricted, '本文も変更').proposal)
  const edge = { type: 'range', range: [0, a.len] as [number, number] }
  assert.ok(
    prepareChanges(d, [{ op: 'trim', id: a.id, side: 'right', delta: 1 }], {}, edge, '1コマ延長').proposal,
  )
})
