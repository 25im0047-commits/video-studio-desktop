import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store, atomic } from '../src/main/store'
import { newProject, active, clip, parseProject, exportIdentity } from '../src/shared/model'
import { sample, split, trim, applyOps, reframe, snap, srt, subtitles, erase } from '../src/shared/edit'
function fixture() {
  const d = newProject('最初の作品', 1920, 1080, 30),
    s = active(d),
    c = clip(s, 'text', s.tracks[0].id, 10)
  c.keys.x = [
    { f: 0, v: 0, e: 'linear' },
    { f: 100, v: 100, e: 'smooth' },
  ]
  s.clips.push(c)
  return { d, s, c }
}
test('書き出しは保存直後のキー順・省略値では止めず、実際の内容変更を検出する', () => {
  const { d, c } = fixture()
  const expected = exportIdentity(d)
  const persisted = parseProject(JSON.parse(JSON.stringify(d)))
  persisted.rev++
  assert.equal(exportIdentity(persisted), expected)
  c.p = Object.fromEntries(Object.entries(c.p).reverse())
  assert.equal(exportIdentity(d), expected)
  c.p.text = 'changed'
  assert.notEqual(exportIdentity(d), expected)
})
test('分割してもカーブと曲の開始位置は連続', () => {
  const { s, c } = fixture()
  c.kind = 'video'
  c.speed = 2
  c.offset = 1
  split(s, [], 40, {})
  assert.equal(sample(s.clips[1], 40).x, 30)
  assert.equal(s.clips[1].offset, 3)
  trim(s.clips[1], s, 'left', -5, {})
  assert.equal(sample(s.clips[1], 40).x, 30)
  assert.equal(s.clips[1].start, 35)
})
test('スナップ対象にマーカー・他端・ヘッドを含める', () => {
  const { s, c } = fixture()
  s.markers = [{ f: 67, name: '拍' }]
  assert.equal(snap(s, [], [62], 22, 6).guide, 67)
  assert.equal(snap(s, [], [131], 22, 6).guide, 130)
  assert.equal(snap(s, [c.id], [19], 22, 6).guide, 22)
  assert.equal(snap(s, [c.id], [131], 22, 6).guide, undefined)
})
test('SRTと縦型に変換しても元の時刻を保持', () => {
  const { s } = fixture()
  const src = '1\n00:00:01,000 --> 00:00:03,000\n改行\nのテスト'
  s.clips.push(...subtitles(s, src, s.tracks[0].id))
  const t = reframe(s, 1080, 1920, 60)
  assert.equal(srt(t).trim(), src)
  assert.equal(t.clips[1].p.y, 1632)
  assert.equal(t.clips[0].keys.x[1].f, 200)
  assert.equal(s.w, 1920)
})
test('指定外変更・ロックを拒否し、複数操作の一部だけを適用しない', () => {
  const { s, c, d } = fixture()
  const valid = { op: 'set', id: c.id, p: { color: '#abcdef' } },
    scope = { type: 'property', key: 'color', ids: [c.id] }
  assert.equal(active(applyOps(d, [valid], {}, scope)).clips[0].p.color, '#abcdef')
  assert.throws(() => applyOps(d, [valid, { ...valid, start: 55 }], {}, scope))
  assert.equal(c.p.color, '#ffffff')
  s.tracks[0].locked = true
  assert.throws(() => applyOps(d, [valid], {}, { type: 'all' }))
  erase(s, [c.id])
  assert.equal(s.clips.length, 1)
})
test('範囲外移動と未登録素材を拒否、v1移行', () => {
  const { c, d } = fixture()
  assert.throws(() =>
    applyOps(d, [{ op: 'set', id: c.id, start: 80 }], {}, { type: 'range', range: [0, 130] }),
  )
  assert.throws(() => applyOps(d, [{ op: 'add', kind: 'video', asset: 'missing' }], {}, { type: 'all' }))
  assert.equal(parseProject({ ...d, schema: 1 }).schema, 2)
})
test('保存競合、履歴、破損復旧、シンボリックリンク、重複取り込み', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-unit-'))
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }))
  const db = new Store(dir),
    p = db.save(fixture().d, '', true),
    q = db.save({ ...p, name: '改訂版' }, '編集')
  assert.throws(() => db.save(p, 'AI変更前'), /変更/)
  assert.equal(new Store(dir).get(p.id).name, q.name)
  assert.equal(db.version(p.id, db.history(p.id)[0].id).rev, 1)
  atomic(db.projectPath(p.id, 'project.json'), '{')
  const recovering = new Store(dir)
  assert.equal(recovering.get(p.id).name, p.name)
  assert.throws(() => db.projectPath('../escape'))
  fs.symlinkSync(dir, db.path('assets', 'link'))
  assert.throws(() => db.path('assets', 'link', 'outside'))
  const src = path.join(dir, 'tiny.txt')
  fs.writeFileSync(src, 'test')
  const { key } = await db.ingest(src, 'txt')
  db.book.assets[key] = { name: 'tiny', date: 0, bytes: 4, ext: 'txt', kind: 'file', id: key }
  assert.equal((await db.ingest(src, 'txt')).existing?.id, key)
  assert.equal(db.duplicates, 1)
  db.clearCache()
  assert.equal(fs.readFileSync(db.assetPath(db.book.assets[key]), 'utf8'), 'test')
})

test('AIによるシーケンスの複製、分割、端の調整。選択限定の境界を越えない', () => {
  const { d, s, c } = fixture(),
    initial = structuredClone(s)
  const ops = [
    { op: 'sequence', copy: true, alias: 'port', activate: true, w: 1080, h: 1920, name: '縦' },
    { op: 'split', id: c.id, f: 57, sequence: 'port', alias: 'next' },
    { op: 'trim', id: 'next', side: 'right', delta: -1 },
    { op: 'set', id: 'next', p: { text: '次' } },
  ]
  const out = applyOps(d, ops, {}, { type: 'all' })
  assert.equal(out.sequences.length, 2)
  assert.equal(active(out).clips[0].len, 47)
  assert.equal(active(out).clips[1].len, 72)
  assert.equal(active(out).clips[1].p.text, '次')
  assert.deepEqual(JSON.parse(JSON.stringify(out.sequences[0])), JSON.parse(JSON.stringify(initial)))
  assert.deepEqual(d.sequences, [initial])
  assert.throws(() => applyOps(d, ops, {}, { type: 'scene' }))
  assert.throws(() =>
    applyOps(d, [{ op: 'split', id: c.id, f: 57 }], {}, { type: 'property', key: 'x', ids: [c.id] }),
  )
  assert.throws(() =>
    applyOps(
      d,
      [{ op: 'trim', id: c.id, side: 'right', delta: 1 }],
      {},
      { type: 'range', range: [10, 130] },
    ),
  )
  assert.throws(() => applyOps(d, [{ op: 'split', id: c.id, f: 9 }], {}, { type: 'all' }))
})
test('種類の違う素材・フォント・コード用画像はAI変更の確定前に拒否する', () => {
  const { d, c } = fixture()
  const assets = { v: { id: 'v', ext: 'mov', kind: 'video' as const, name: '映像', date: 0, bytes: 12 } }
  const apply = (next: any) =>
    applyOps(d, [{ op: 'set', id: c.id, p: { text: '前の操作' } }, next], assets, { type: 'all' })
  assert.throws(() => apply({ op: 'add', kind: 'image', asset: 'v' }))
  assert.throws(() => apply({ op: 'set', id: c.id, p: { fontAsset: 'v' } }))
  assert.throws(() =>
    apply({
      op: 'add',
      kind: 'code',
      p: { plate: 'v' },
      params: [{ key: 'plate', type: 'asset', label: '背景' }],
    }),
  )
  assert.equal(c.p.text, 'テキスト')
  assert.equal(active(apply({ op: 'add', kind: 'video', asset: 'v' })).clips.length, 2)
})
