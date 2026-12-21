import test from 'node:test'
import assert from 'node:assert/strict'
import { projectChanges, compareLines } from '../src/shared/history'
import { newProject, active, clip, id } from '../src/shared/model'
test('保存日時・版・プロパティの順序だけで差分が発生しない', () => {
  const d = newProject('記録'),
    a = active(d)
  a.clips.push(clip(a, 'text', a.tracks[0].id, 0))
  const copy = structuredClone(d)
  copy.updated++
  copy.rev++
  const c = active(copy).clips[0]
  c.p = Object.fromEntries(Object.entries(c.p).reverse())
  assert.deepEqual(projectChanges(d, copy), [])
})
test('別シーケンスの同じIDを識別し、面とキーの値・マーカー・層の順序も比較', () => {
  const d = newProject('前'),
    a = active(d),
    c = clip(a, 'scene', a.tracks[0].id, 0)
  c.faces = { '0:51': '#ffff00' }
  c.keys.yaw = [{ f: 0, v: 5, e: 'linear' }]
  a.clips.push(c)
  const b = structuredClone(a)
  b.id = id()
  d.sequences.push(b)
  const e = structuredClone(d)
  e.name = '後'
  active(e).tracks.reverse()
  const extra = e.sequences[1]
  extra.markers.push({ f: 1, name: '一' })
  extra.clips[0].keys.yaw[0].v = 15
  extra.clips[0].faces!['0:51'] = '#001122'
  const delta = projectChanges(d, e)
  const row = delta.find(v => v.type === 'clip')!
  assert.equal(row.parent, b.id)
  assert.deepEqual(
    row.fields.find(v => v.key === 'keys.yaw.0.v'),
    { key: 'keys.yaw.0.v', old: '5', now: '15' },
  )
  assert.equal(row.fields.find(v => v.key === 'faces.0:51')?.now, '#001122')
  assert.ok(delta.some(v => v.fields.find(x => x.key === 'markers.0.name')))
  assert.ok(delta.some(v => v.fields.find(x => x.key === 'layerOrder')))
  assert.ok(delta.some(v => v.type === 'project' && v.fields[0].old === '前'))
  assert.equal(delta.filter(v => v.type === 'clip').length, 1)
  assert.equal(c.keys.yaw[0].v, 5)
})
test('コード比較で左右の行番号を揃え、挿入・削除・空行と末尾の改行を保持', () => {
  const a = 'old()\nnext()\nlast()\n',
    b = 'new()\nadded()\nnext()\nlast()'
  const diff = compareLines(a, b)!
  assert.equal(
    diff
      .filter(v => v.left != null)
      .map(v => v.old)
      .join('\n'),
    a,
  )
  assert.equal(
    diff
      .filter(v => v.right != null)
      .map(v => v.now)
      .join('\n'),
    b,
  )
  assert.deepEqual(
    diff.map(v => v.type),
    ['changed', 'added', 'same', 'same', 'removed'],
  )
  assert.equal(diff[2].left, 2)
  assert.equal(diff[2].right, 3)
  assert.equal(compareLines('x\n'.repeat(7100), 'y'), undefined)
})
