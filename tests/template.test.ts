import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clip, active, newProject, type Asset } from '../src/shared/model'
import { reframe, adaptPreset, resolvePreset } from '../src/shared/edit'
import { fillTemplate, fitRect, templateSlots } from '../src/shared/template'
import { wrapLines } from '../src/render/effects'

const asset = (id: string, kind: Asset['kind'], duration?: number): Asset => ({
  id,
  kind,
  ext: 'raw',
  bytes: 1,
  name: id,
  date: 0,
  duration,
})
test('登録演出の元の画面寸法と時間軸を復元し、半分の解像度と30fpsに適応', () => {
  const d = newProject('original'),
    s = active(d),
    preset = clip(s, 'code', s.tracks[1].id, 170)
  preset.keys.scale = [{ f: 60, v: 1, e: 'smooth' }]
  s.clips.push(preset)
  const { template, known } = resolvePreset(structuredClone(preset), [d])
  assert.ok(known)
  const c = adaptPreset(template, active(newProject('target', 960, 540, 30)))
  assert.deepEqual([c.p.x, c.p.y, c.p.w, c.p.h], [480, 270, 960, 540])
  assert.deepEqual(c.codeSpace, { w: 1920, h: 1080, fps: 60 })
  assert.equal(c.len, 120)
  assert.equal(c.keys.scale[0].f, 30)
  assert.equal(c.code, preset.code)
  assert.equal(preset.start, 170)
  assert.equal(preset.len, 240)
  assert.equal(resolvePreset({ ...preset, code: 'something else' }, [d]).known, false)
})
test('同じ文字・色・マテリアルとパラメーターをまとめて置換し、元データやロックを変えない', () => {
  const d = newProject('source'),
    s = active(d)
  const assets = {
    a: asset('a', 'image'),
    b: asset('b', 'image'),
    m: asset('m', 'model'),
    n: asset('n', 'model'),
  }
  const title = clip(s, 'text', s.tracks[0].id, 0),
    code = clip(s, 'code', s.tracks[1].id, 0),
    model = clip(s, 'model', s.tracks[2].id, 0, assets.m)
  title.locked = true
  title.p.text = 'HELLO'
  title.p.color = '#AF03DE'
  code.p.logo = 'a'
  code.p.word = 'HELLO'
  code.params!.push(
    { key: 'word', type: 'text', label: '言葉' },
    { key: 'logo', type: 'asset', label: '写真' },
  )
  model.parts = { 0: { color: '#af03de', texture: 'a' } }
  model.faces = { '0:8': '#af03de' }
  model.keys['part.0.dx'] = [{ v: 2, f: 0, e: 'linear' }]
  model.keys.yaw = [{ v: 3, f: 0, e: 'smooth' }]
  s.clips = [title, code, model]
  const source = structuredClone(d)
  const slots = templateSlots(d, assets),
    key = (k: string) => slots.find(i => i.source === k)!.id
  assert.equal(slots.find(q => q.type === 'text')!.count, 2)
  const changes = { [key('HELLO')]: '山', [key('#AF03DE')]: '#112233', [key('a')]: 'b' }
  const [a, b, c] = active(fillTemplate(d, assets, changes)).clips
  assert.equal(a.p.text, '山')
  assert.equal(b.p.word, '山')
  assert.equal(a.locked, true)
  assert.equal(a.p.color, '#112233')
  assert.equal(c.faces!['0:8'], '#112233')
  assert.equal(c.parts![0].color, '#112233')
  assert.equal(c.parts![0].texture, 'b')
  assert.equal(b.p.logo, 'b')
  assert.throws(() => fillTemplate(d, assets, { [key('a')]: 'm' }))
  const ship = active(fillTemplate(d, assets, { [key('m')]: 'n' })).clips[2]
  assert.equal(ship.asset, 'n')
  assert.equal(ship.parts, undefined)
  assert.equal(ship.faces, undefined)
  assert.equal(ship.keys['part.0.dx'], undefined)
  assert.equal(ship.keys.yaw[0].v, 3)
  assert.deepEqual(d, source)
})
test('短い素材に差し替える場合は再生時間の維持と短縮を選べる', () => {
  const d = newProject('a'),
    s = active(d),
    assets = { a: asset('a', 'audio', 5), b: asset('b', 'audio', 1.5) }
  const c = clip(s, 'audio', s.tracks[0].id, 50, assets.a)
  c.offset = 3
  c.speed = 0.75
  s.clips = [c]
  const change = { [templateSlots(d, assets).find(i => i.source === 'a')!.id]: 'b' }
  const [loop, trim] = [true, false].map(v => active(fillTemplate(d, assets, change, v)).clips[0])
  assert.equal(loop.len, 300)
  assert.equal(loop.offset, 0)
  assert.equal(loop.p.loop, true)
  assert.equal(trim.len, 120)
  assert.equal(trim.start, 50)
  assert.equal(trim.p.loop, false)
})
test('リフレームで映像の比率を保ち、画角と字幕を調整。29.97fpsでキーフレームの衝突を解消', () => {
  const s = active(newProject('s')),
    v = clip(s, 'video', s.tracks[1].id, 60, asset('v', 'video', 5)),
    caption = clip(s, 'subtitle', s.tracks[0].id, 0),
    model = clip(s, 'scene', s.tracks[0].id, 0)
  s.clips = [v, caption, model]
  v.keys.scale = [
    { f: 0, e: 'smooth', v: 0.8 },
    { f: 1, e: 'linear', v: 1 },
  ]
  s.range = [2, 3]
  const q = reframe(s, 1080, 1920, 29.97),
    [m, t, g] = q.clips
  assert.equal(m.p.fit, 'cover')
  assert.equal(m.start, 30)
  assert.equal(m.len, 150)
  assert.equal(m.keys.scale.length, 1)
  assert.equal(m.keys.scale[0].v, 1)
  assert.equal(Number(g.p.distance).toFixed(2), '6.22')
  assert.equal(t.p.wrap, true)
  assert.equal(Math.round(Number(t.p.w)), 929)
  assert.ok(q.range![1] > q.range![0])
  assert.equal(v.p.fit, undefined)
  assert.equal(s.fps, 60)
  assert.deepEqual(
    fitRect(1920, 1080, 1080, 1920, 'cover', 1, 0.5),
    [1312.5, 0, 607.5, 1080, -540, -960, 1080, 1920],
  )
  assert.deepEqual(fitRect(1600, 900, 800, 800, 'contain'), [0, 0, 1600, 900, -400, -225, 800, 450])
})
test('自動改行は元の段落と句読点、短い英単語を維持する', () => {
  assert.deepEqual(
    wrapLines('海が、光る。\nBLUE SKY\n\n山', 4, s => s.length),
    ['海が、', '光る。', 'BLUE', 'SKY', '', '山'],
  )
})
