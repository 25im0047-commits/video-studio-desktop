import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { active, id, newProject, duration, defaults, type Asset } from '../src/shared/model'
import { prepareChanges } from '../src/shared/scope'
import { photoAd, privatePhotos } from '../src/shared/product'
import { checkAd, compose, parseDirection, productSchema, type Still } from '../src/main/product'
import { score } from '../src/main/productMusic'
import { audioOutput } from '../src/main/audio'
import { setupCommand, blenderReply, setupLocal } from '../src/main/connections'
import { Store } from '../src/main/store'
import { Agents } from '../src/main/agent'
import { Runtime } from '../src/main/runtime'
import type { Turn } from '../src/main/codex'

const ask = 'この商品のかっこいい広告作って'
const pic: Still = {
  asset: 'image',
  original: 'image',
  height: 600,
  width: 280,
  density: 0.6,
  rgb: [43, 78, 62],
  ratio: 0.46,
  light: 120,
  mode: 'alpha',
}
const good = {
  title: 'OPEN',
  style: 'studio',
  hook: '毎日に、彩りを。',
  detail: '丸いフォルム',
  scene: '朝のひととき',
  category: 'カップ',
  audience: '朝を楽しむ人',
  order: [0],
  focus: [0.4, 0.6],
  lifestyle: -1,
}
test('Product brief requires creation intent and empty authorized timeline', () => {
  const matches = (q = ask, mode = 'direct', scope = 'all', n = 0, kinds = ['image']) =>
    photoAd(q, mode, scope, n, kinds)
  assert.ok(matches())
  assert.ok(matches('商品紹介を３Ｄで作って'))
  assert.ok(matches('この商品の3Dモデルを作って360度回転させて'))
  for (const q of [
    '承認まで商品の広告は作らないで',
    '広告の作り方を教えて',
    '広告を作ってほしくない',
    '広告の企画だけお願い',
    '商品画像です',
    'アプリの広告を作って',
    'このスクショでプロモーション動画作って',
    'Make a product video about our app',
    '広告を作って。まずは提案のみ',
    '商品紹介を３Ｄで作る方法を教えて',
    '広告を作って、90秒',
  ])
    assert.equal(matches(q), false, q)
  for (const m of ['chat', 'plan', 'fix', 'image', 'reference']) assert.ok(!matches(ask, m))
  assert.ok(!matches(ask, 'direct', 'selection'))
  assert.ok(!matches(ask, 'direct', 'all', 1))
  assert.ok(!matches(ask, 'direct', 'all', 0, ['image', 'video']))
  assert.ok(!matches(ask, 'direct', 'all', 0, []))
})
test('Direction accepts only bounded fields and source photo indices', () => {
  assert.deepEqual(parseDirection(JSON.stringify(good), 1), good)
  for (const patch of [
    { ops: [] },
    { order: [1] },
    { order: [0, 0] },
    { detail: '今だけ９９円' },
    { scene: '全世界で最高' },
    { focus: [-1, 1] },
    { hook: 'https://invalid/' },
  ])
    assert.equal(parseDirection(JSON.stringify({ ...good, ...patch }), 1), undefined)
})
test('The read-only photo planner is bounded to its source list and its own output fields', () => {
  const schema = productSchema(3) as any
  assert.equal(schema.additionalProperties, false)
  assert.ok(schema.required.includes('angles'))
  assert.deepEqual(schema.properties.angles.required, ['detail', 'rhythm', 'story'])
  assert.equal(schema.properties.order.items.maximum, 2)
  assert.equal(schema.properties.order.minItems, 3)
  assert.equal(schema.properties.focus.maxItems, 2)
  assert.equal(schema.properties.shape.properties.front.maximum, 2)
  assert.equal(schema.properties.lifestyle.minimum, -1)
  assert.equal(schema.properties.lifestyle.maximum, 2)
})
test('A single photo analysis supplies three distinct, checked product-specific scripts', async t => {
  const { agents, request, db } = source(t)
  const angles = {
    detail: {
      title: 'CURVE',
      hook: '白いふちに沿って',
      scene: '指先から、朝',
      idea: 'カップの丸みを見せる',
    },
    rhythm: {
      title: 'CLINK',
      hook: '鳴らそう、朝を',
      scene: 'スプーンを置いたら',
      idea: '音に合わせて切り返す',
    },
    story: { title: 'WINDOW', hook: '窓をひらいて', scene: '朝日と、ひとくち', idea: '日の光と過ごす時間' },
  }
  const value = { ...good, angles }
  for (const bad of [
    { title: 'EDIT' },
    { title: 'CLINK' },
    { scene: '最高の味' },
    { idea: '今だけ半額９円' },
    { ops: [] },
  ]) {
    assert.equal(
      parseDirection(
        JSON.stringify({ ...good, angles: { ...angles, detail: { ...angles.detail, ...bad } } }),
        1,
      ),
      undefined,
    )
  }
  const send = t.mock.method(Runtime.prototype, 'adDirection', async (o: Turn) => {
    assert.deepEqual(o.outputSchema, productSchema(1))
    return { text: JSON.stringify(value), thread: '', model: 'test', effort: 'low', images: [] }
  })
  const { preview } = await agents.start({ ...request, compare: true })
  assert.equal(preview.source, 'codex')
  assert.equal(active(db.get(request.project)).clips.length, 0)
  for (const [i, a] of Object.values(angles).entries()) {
    assert.equal(preview.options[i].idea, a.idea)
    const seq = preview.sequences[i]
    assert.ok(seq.clips.some((c: any) => c.p.text === a.title))
  }
  const edit = await agents.start({ ...request, choice: { token: preview.token, index: 2 } })
  assert.equal(edit.production.selected.idea, angles.story.idea)
  assert.ok(active(edit.doc).clips.some(c => c.p.text === 'WINDOW'))
  assert.equal(send.mock.calls.length, 1)
  assert.equal(db.jobs.length, 0)
})
test('Portrait, square and landscape ad ops preserve aspect, respect brand, timing, mute and no text', () => {
  for (const [w, h] of [
    [720, 1280],
    [1080, 1080],
    [1920, 1080],
  ]) {
    const d = newProject('商品', w, h, 30)
    const { ops } = compose(
      active(d),
      ask + ' ８秒 無音'.normalize('NFKC'),
      [pic],
      undefined,
      { copy: '朝の余白', color: '#1276cc' },
      {},
    )
    const { edited } = prepareChanges(
      d,
      ops,
      { image: { id: 'image', kind: 'image', w: 280, h: 600 } as Asset },
      { type: 'all' },
    )
    const s = active(edited)
    assert.equal(duration(s), 240)
    assert.equal(s.markers.length, 6)
    assert.ok(s.clips.some(c => c.p.text === '朝の余白'))
    assert.ok(!s.clips.some(c => c.kind === 'audio'))
    for (const c of s.clips.filter(c => c.kind === 'image' && !c.p.detail))
      assert.ok(Math.abs(Number(c.p.w) / Number(c.p.h) - 280 / 600) < 0.001)
    const silent = compose(active(d), ask + ' 文字とBGMなし', [pic], undefined, null, {}).ops
    assert.ok(!silent.some(o => o.kind === 'text' || o.asset === 'music'))
    assert.ok(silent.some(o => o.asset === 'impacts'))
    assert.throws(() => prepareChanges(d, ops, {}, { type: 'selection', ids: [] }))
  }
})
test('Music grid produces two playable stems with exact sample count', () => {
  for (const fx of [true, false]) {
    const buffer = score(5, 8, 'linen', fx)
    assert.equal(buffer.toString('ascii', 0, 4), 'RIFF')
    assert.equal(buffer.readUInt32LE(40), 44100 * 5 * 2)
    assert.ok(buffer.subarray(44).some(v => v))
  }
})
test('Built-in soundtracks keep their dynamics and headroom when the accent stem plays', () => {
  for (const [style, layout] of [
    ['silk', 'salon'],
    ['pulse', 'sprint'],
    ['linen', 'home'],
    ['studio', 'desk'],
    ['pulse', 'sound'],
    ['linen', 'editorial'],
  ]) {
    const b = score(5, 8, style, false, undefined, layout),
      f = score(5, 8, style, true, undefined, layout)
    let power = 0,
      peak = 0
    for (let i = 44; i < b.length; i += 2) {
      const mixed = (b.readInt16LE(i) * 0.94 + f.readInt16LE(i) * 0.62) / 32768
      power += mixed * mixed
      peak = Math.max(peak, Math.abs(mixed))
    }
    assert.ok(peak < 0.98, layout)
    const rms = Math.sqrt(power / (44100 * 5))
    assert.ok(rms > 0.13 && rms < 0.24, layout + ' ' + rms)
    assert.equal(b.readInt16LE(b.length - 2), 0)
  }
})
function temp(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsphoto-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
function source(t: TestContext) {
  const root = temp(t),
    db = new Store(root),
    agents = new Agents(db, () => {})
  const d = db.save(newProject('商品', 720, 1280, 30), '', true)
  const request = {
    project: d.id,
    session: id(),
    prompt: ask + ' 無音',
    model: '',
    effort: '',
    fileIds: ['photo'],
    access: 'workspace' as const,
    scope: { type: 'all' },
    mode: 'direct' as const,
  }
  db.book.assets.photo = {
    id: 'photo',
    name: 'sample',
    date: 1,
    kind: 'image',
    w: 600,
    h: 600,
    bytes: 123,
    ext: 'png',
  }
  db.management.scoped(d.id, 'ai', () => db.management.register(db.book.assets.photo))
  const original = path.join(root, 'fixture.png')
  // A single pixel forces the background-preserving path with no OS model downloads.
  fs.writeFileSync(
    original,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  )
  t.mock.method(db, 'assetPath', () => original)
  return { agents, request, db, root }
}
test('Photo upload opt-outs bypass all providers and persist an editable sequence without exports', async t => {
  const { agents, request, db } = source(t)
  const connect = t.mock.method(Runtime.prototype, 'init', async () => {
    throw Error('unexpected connection')
  })
  const send = t.mock.method(Runtime.prototype, 'adDirection', async () => {
    throw Error('unexpected upload')
  })
  for (const clause of [
    '外部に送らず',
    '写真は端末から出さない',
    'アップロードしないで',
    '端末内のみ',
    '外部送信禁止',
    'do not upload',
  ]) {
    assert.ok(privatePhotos(clause), clause)
    const project = db.save(newProject('商品'), '', true).id
    db.management.scoped(project, 'ai', () => db.management.register(db.book.assets.photo))
    const r = await agents.start({
      ...request,
      project,
      session: id(),
      prompt: clause + '、' + request.prompt,
    })
    assert.equal(active(r.doc).markers.length, 6)
    assert.equal(active(db.get(project)).clips.length, active(r.doc).clips.length)
  }
  assert.equal(send.mock.callCount(), 0)
  assert.equal(connect.mock.callCount(), 0)
  assert.equal(db.jobs.length, 0)
  await assert.rejects(agents.start({ ...request, localAd: true, mode: 'chat' }), /送信せず/)
})
test('Changes during direction save a fork and cancellation never applies ops', async t => {
  const { agents, request, db } = source(t)
  let cancel = false
  t.mock.method(Runtime.prototype, 'adDirection', async function (this: Runtime, o: Turn) {
    assert.equal(o.access, 'read')
    assert.equal(o.network, false)
    assert.equal(o.ephemeral, true)
    if (cancel) this.stop()
    else db.save({ ...db.get(request.project), name: '手動変更' }, '変更')
    return { text: JSON.stringify(good), model: 'test', effort: 'low', thread: '', images: [] }
  })
  const result = await agents.start(request)
  assert.notEqual(result.doc.id, request.project)
  assert.equal(db.get(request.project).name, '手動変更')
  cancel = true
  await assert.rejects(agents.start({ ...request, session: id() }))
  assert.equal(active(db.get(request.project)).clips.length, 0)
})
test('Connection states, fixed commands, cancellation and existing registration guards', async t => {
  assert.equal(blenderReply({ isError: true }), 'offline')
  assert.equal(blenderReply({ content: [{ type: 'text', text: '{"up_to_date":false}' }] }), 'outdated')
  assert.equal(
    blenderReply({ content: [{ type: 'text', text: '{"protocol_version":22,"blender_version":"5"}' }] }),
    'ready',
  )
  assert.deepEqual(setupCommand('audio-studio', 'register', '/path with space/uvx'), [
    'mcp',
    'add',
    'audio-studio',
    '--',
    '/path with space/uvx',
    '--python',
    '3.11',
    'audio-studio-mcp@1.3.1',
  ])
  assert.throws(() => setupCommand('shell' as never, 'register', 'uvx'))
  assert.ok(audioOutput('/home/a/AudioStudio/music.wav', '/home/a'))
  assert.ok(!audioOutput('/home/a/AudioStudio/../private.wav', '/home/a'))
  assert.ok(!audioOutput('/home/a/AudioStudio2/music.wav', '/home/a'))
  const dir = temp(t)
  const cmd = path.join(dir, 'mock')
  const prefs = { ...defaults, paths: { codex: cmd } }
  fs.writeFileSync(cmd, '#!/bin/sh\n[ "$2" = "list" ] || exit 1\necho "[]"\n', { mode: 0o700 })
  if (
    !['/opt/homebrew/bin/uvx', '/usr/local/bin/uvx', path.join(os.homedir(), '.local/bin/uvx')].some(f =>
      fs.existsSync(f),
    )
  )
    return
  assert.equal(await setupLocal(prefs, 'blender', 'register', async () => false), false)
  await assert.rejects(
    setupLocal(prefs, 'blender', 'register', async () => {
      fs.writeFileSync(cmd, '#!/bin/sh\necho \'[{"name":"BLENDER"}]\'\n')
      return true
    }),
    /上書き/,
  )
  assert.match(execFileSync(cmd).toString(), /BLENDER/)
})

test('All ad treatments pass the actual sequence checks across common formats, short cuts and brand settings', () => {
  const item = {
    ...pic,
    width: 740,
    height: 796,
    original: 'original',
    density: 0.32,
    mode: 'vision' as const,
    ratio: 1.5,
    detail: [0.65, 0.76] as [number, number],
    sweepLight: 193,
    bounds: [0.433, 0.15, 0.878, 0.865] as [number, number, number, number],
  }
  const assets = Object.fromEntries(
    ['original', 'image', 'logo'].map(id => [
      id,
      { id, kind: 'image', w: item.width, h: item.height } as Asset,
    ]),
  )
  for (const edit of [
    'salon',
    'sound',
    'sprint',
    'gallery',
    'desk',
    'home',
    'editorial',
    'table',
  ] as const) {
    for (const [w, h] of [
      [1080, 1920],
      [1920, 1080],
      [1080, 1080],
    ]) {
      const base = newProject('写真', w, h, 30)
      const plan = { ...parseDirection(JSON.stringify({ ...good }), 1)!, layout: edit }
      const q = ask + ' 5秒 タイトル「見えるところ」 無音'
      const { ops } = compose(active(base), q, [item], plan, { logo: 'logo' }, assets)
      const seq = active(prepareChanges(base, ops, assets, { type: 'all' }).edited)
      assert.doesNotThrow(() => checkAd(seq, q), edit + ' ' + w + 'x' + h)
      assert.ok(seq.clips.some(c => c.p.text === '見えるところ'))
      const broken = structuredClone(seq)
      broken.clips = broken.clips.filter(c => c.kind !== 'image' || c.start !== 0)
      assert.throws(() => checkAd(broken, q), /写真|商品/)
      const outside = structuredClone(seq)
      outside.clips.find(c => c.kind === 'text')!.p.x = -20
      assert.throws(() => checkAd(outside, q), /コピー/)
    }
  }
})
test('An edit refinement sent during photo direction takes priority without a second upload', async t => {
  const { agents, request, db } = source(t)
  const send = t.mock.method(Runtime.prototype, 'adDirection', async () => {
    await agents.control([...agents.running.keys()][0], 'steer', {
      project: request.project,
      session: request.session,
      text: '8秒、文字なし、無音で',
    })
    return { text: JSON.stringify(good), thread: '', model: 'test', effort: 'low', images: [] }
  })
  const res = await agents.start({ ...request, prompt: ask + ' 15秒' })
  const edited = active(res.doc)
  assert.equal(duration(edited), 8 * edited.fps)
  assert.ok(edited.clips.every(c => c.kind !== 'audio' && c.kind !== 'text'))
  assert.equal(send.mock.callCount(), 1)
  assert.equal(db.jobs.length, 0)
})
