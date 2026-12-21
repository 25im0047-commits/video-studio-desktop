import { test } from 'node:test'
import assert from 'node:assert/strict'
import { subject, reconstruct } from '../src/main/photoMesh'
import { compose, parseDirection, type Still } from '../src/main/product'
import { active, newProject } from '../src/shared/model'
import { sample } from '../src/shared/edit'
const bottle: Still = {
  width: 400,
  height: 760,
  ratio: 0.52,
  asset: 'a',
  original: 'original',
  density: 0.73,
  mode: 'alpha',
  light: 35,
  rgb: [36, 30, 38],
  rows: Array.from({ length: 128 }, (_, i) => (i < 30 ? [120, 279, 160] : [8, 391, 384])),
}
const pc: Still = {
  ...bottle,
  width: 1000,
  height: 720,
  rows: Array.from({ length: 128 }, (_, i) => {
    const l = Math.max(22, 150 - Math.max(i - 78, 0) * 3)
    return [l, 999 - l, 1000 - 2 * l]
  }),
}
const plan = {
  title: 'RISE',
  style: 'studio',
  hook: '明日へ',
  detail: '黒の曲線',
  scene: '朝の光',
  category: '小物',
  audience: '大人',
  order: [0],
  focus: [0.5, 0.5],
  lifestyle: -1,
}
const seq = active(newProject('demo', 1280, 720, 30))
test('Only a single supported silhouette can be selected', () => {
  const pair = { ...bottle, rows: bottle.rows!.map(([l, r, n]) => [l, r, n - 26]) }
  assert.equal(subject([pair], '香水'), undefined)
  assert.equal(subject([{ ...bottle, mode: 'frame' }], '香水'), undefined)
  assert.equal(subject([bottle], '', { front: 0, form: 'other' }), undefined)
  assert.deepEqual(subject([pair, bottle], ''), { index: 1, form: 'bottle' })
  assert.equal(subject([pc], '')?.form, 'laptop')
  assert.equal(
    parseDirection(JSON.stringify({ ...plan, shape: { front: 1, form: 'laptop' } }), 1),
    undefined,
  )
})
test('Embedded photo, real depth and bounds on both model types', () => {
  for (const p of [bottle, pc]) {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const glb = reconstruct(p, subject([p], '')!, png)
    assert.equal(glb.toString('ascii', 0, 4), 'glTF')
    assert.equal(glb.readUInt32LE(8), glb.length)
    const end = 20 + glb.readUInt32LE(12)
    const doc = JSON.parse(glb.toString('utf8', 20, end))
    assert.equal(doc.images[0].uri, undefined)
    assert.deepEqual(glb.subarray(end + 8, end + 8 + png.length), png)
    assert.equal(doc.meshes.length, 2)
    for (const v of doc.bufferViews)
      assert.ok(v.byteOffset % 4 === 0 && v.byteOffset + v.byteLength <= doc.buffers[0].byteLength)
    const a = doc.accessors[0]
    if (p === bottle) {
      const verts = doc.bufferViews[a.bufferView].byteOffset + end + 8
      const tex = doc.bufferViews[doc.accessors[2].bufferView].byteOffset + end + 8
      for (let i = 0; i < a.count; i += 3) {
        const tri = [i, i + 1, i + 2]
        if (tri.every(v => glb.readFloatLE(verts + v * 12 + 8) <= 0)) {
          for (const v of tri) assert.ok(glb.readFloatLE(tex + v * 8) < 0.4)
        }
      }
    }
    assert.ok(a.count > 300 && a.max[2] > a.min[2])
  }
})
test('Seven edit patterns have distinct timings with no shrink, no gaps and editable copy', () => {
  const grids = new Set()
  for (const edit of ['sprint', 'salon', 'home', 'sound', 'gallery', 'editorial', 'desk']) {
    const d = parseDirection(JSON.stringify({ ...plan, edit }), 1)!
    const { ops, marks } = compose(seq, '広告を作って', [bottle], d, {}, {})
    grids.add(marks.join(','))
    assert.ok(ops.some(o => o.p?.text === plan.hook))
    const visuals = ops.filter(o => o.kind === 'image')
    assert.ok(visuals.every(o => !o.keys.scale && !o.keys.magnification))
    for (let f = 0; f < 450; f++) assert.ok(visuals.some(o => o.start <= f && f < o.start + o.len))
  }
  assert.equal(grids.size, 7)
})
test('3D only request turns once without ad copy or sound. Desk hinge scrubs deterministically', () => {
  const { ops } = compose(
    seq,
    'この商品の3Dモデル作って360度回転',
    [bottle],
    undefined,
    null,
    {},
    subject([bottle], ''),
  )
  const c = ops.find(o => o.kind === 'model')
  assert.equal(c.keys.yaw.at(-1).v - c.keys.yaw[0].v, 360)
  assert.ok(!ops.some(o => ['text', 'audio', 'image'].includes(o.kind)))
  const laptop = compose(
    seq,
    'この商品の広告作って',
    [pc],
    undefined,
    null,
    {},
    subject([pc], ''),
  ).ops.find(o => o.p?.productSet === 'desk')
  const pose = (n: number) => sample({ ...laptop, phase: 0 }, n)['part.0.hinge']
  const half = pose(50)
  assert.ok(Number(pose(laptop.len - 1)) < 0)
  assert.ok(Number(pose(0)) > 70)
  assert.equal(pose(50), half)
})
