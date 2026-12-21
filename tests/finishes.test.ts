import test from 'node:test'
import assert from 'node:assert/strict'
import { applyFinish, makeFinish, finishSequence, studioShot } from '../src/shared/finishes'
import { active, clip, newProject, parseProject, refs } from '../src/shared/model'
test('選択した部品だけに材質を適用し、姿勢、面の塗り分けと他の部品を守る', () => {
  const s = active(newProject('3D')),
    a = clip(s, 'scene', s.tracks[0].id, 0)
  a.parts = { '2': { dx: 3, spin: 45, paint: true, color: '#abcdef' }, '0': { color: '#307480' } }
  a.faces = { '2:27': '#ee00ff', '0:42': '#ffcc99' }
  a.keys = { 'part.2.dx': [{ f: 0, v: 3, e: 'smooth' }] }
  const prev = structuredClone(a)
  const material = { color: '#ff3000', texture: 'oak', metalness: 0.65 }
  const v = makeFinish(a, { id: 'pick', name: 'Orange', material }, 2, '#cc2211')
  assert.deepEqual(v.parts?.[0], a.parts[0])
  assert.equal(v.parts?.[2].color, '#cc2211')
  assert.equal(v.parts?.[2].texture, 'oak')
  assert.deepEqual(refs(v), ['oak'])
  assert.deepEqual(a, prev)
  applyFinish(a, v)
  assert.deepEqual(a.keys, prev.keys)
  assert.equal(a.parts[2].dx, 3)
  assert.equal(a.parts[2].spin, 45)
  assert.deepEqual(a.faces, prev.faces)
  const wrong = structuredClone(a)
  wrong.p.geometry = 'sphere'
  assert.throws(() => applyFinish(a, wrong))
})
test('縦型29.97fpsで色違いを別シーケンスに作成、原版・キーを保持する', () => {
  const d = newProject('Looks', 1080, 1920, 29.97),
    s = active(d)
  const src = clip(s, 'scene', s.tracks[0].id, 12)
  s.clips.push(src)
  src.keys = { x: [{ v: 12, e: 'out', f: 200 }] }
  const base = structuredClone(s)
  const items = ['#0000aa', '#007700', '#bb0000'].map(color => ({
    name: color,
    data: makeFinish(src, { name: '', id: 'x' }, -1, color),
  }))
  const v = finishSequence(s, items, 2, true)
  assert.deepEqual([v.w, v.h, v.fps], [1080, 1920, 29.97])
  assert.deepEqual(
    v.markers.map(m => m.f),
    [0, 60, 120],
  )
  assert.equal(v.clips.length, 6)
  assert.deepEqual(
    v.clips.filter(c => c.kind === 'scene').map(c => c.p.color),
    items.map(v => v.name),
  )
  assert.ok(v.clips.every(c => !Object.keys(c.keys).length))
  assert.deepEqual(s, base)
  assert.ok(parseProject({ ...d, sequences: [s, v] }))
  assert.ok(Number(studioShot(src, s.w, s.h).p.distance) > Number(studioShot(src).p.distance))
  assert.throws(() => finishSequence(s, [items[0]], 2, false))
})
