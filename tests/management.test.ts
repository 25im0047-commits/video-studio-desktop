import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Store, inspectDataRoot, sha, atomic, read, mkdir } from '../src/main/store'
import { importMedia } from '../src/main/media'
import { streamInfo, nativeDisk } from '../src/main/disk'
import { newProject, id, active, clip } from '../src/shared/model'
import { execFileSync } from 'node:child_process'
import { checksum } from '../src/main/audit'
import { Maintenance, reconcileCleanup } from '../src/main/maintenance'
import { projectScope } from '../src/shared/management'

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-management-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir)
  const p = db.save(newProject('A'), '', true)
  const q = db.save(newProject('B'), '', true)
  const m = db.management
  const trash = mkdir(path.join(dir, 'trash'))
  const cleanup = new Maintenance(db, async f => fs.renameSync(f, path.join(trash, path.basename(f))))
  const input = (name: string, content: string) => {
    const file = path.join(dir, name + '.srt')
    atomic(file, content)
    return file
  }
  return { db, m, p, q, dir, cleanup, trash, input }
}
test('独立した専用登録は同一の原本を共有し、別名・権利メモや公開範囲は自動で伝わらない', async t => {
  const { db, p, q, m, input, dir } = fixture(t)
  const a = input('first', '1\nA'),
    b = input('second', '1\nA'),
    c = input('third', '1\nB')
  const source = await m.scoped(p.id, 'ai', () =>
    importMedia(db, a, [], { name: 'リスの朝', note: '赤いマフラー' }),
  )
  const other = await m.scoped(q.id, 'ai', () => importMedia(db, b, [], { name: '風の午後' }))
  assert.equal(source.id, other.id)
  assert.equal(other.name, '風の午後')
  assert.equal(other.note, undefined)
  assert.equal(m.data.grants[source.id].global, undefined)
  await m.scoped(p.id, 'ai', () => importMedia(db, a))
  assert.equal(fs.readdirSync(db.path('assets')).length, 1)
  assert.equal(db.duplicates, 2)
  const [aInfo, bInfo] = await streamInfo([a, db.assetPath(source)])
  if (nativeDisk() && aInfo && bInfo) {
    assert.ok(aInfo.shared && bInfo.shared)
    assert.equal(aInfo.clone, bInfo.clone)
  }
  fs.writeFileSync(a, 'different')
  assert.equal(await sha(db.assetPath(source)), source.id)
  const distinct = await m.scoped(p.id, 'ai', () => importMedia(db, c, [], { name: 'リスの朝' }))
  assert.notEqual(distinct.id, source.id)
  const sec = m.section('create', { value: { name: '旅' } }).sections[0]
  m.move(p.id, sec.id)
  const share = { project: p.id, scope: 'project' as const, ids: [source.id, distinct.id] }
  m.share({ ...share, action: 'section' })
  m.share({ ...share, action: 'global' })
  m.share({ ...share, action: 'project', target: q.id })
  assert.equal(m.data.grants[source.id].sections[sec.id].name, 'リスの朝')
  assert.equal(m.data.grants[source.id].global?.name, 'リスの朝')
  m.share({ ...share, action: 'private' })
  assert.equal(Object.keys(m.data.grants[source.id].sections).length, 0)
  assert.equal(m.data.grants[source.id].global, undefined)
  assert.equal(m.presentation(source, q.id).name, '風の午後')
  assert.equal(fs.readdirSync(db.path('assets')).length, 2)
  const reload = new Store(dir)
  assert.equal(reload.management.presentation(source, q.id).name, '風の午後')
  assert.deepEqual(await reload.integrity(), [])
})
test('セクションの順序と所属は別。複製、退避、削除、移動の後も動画と素材が残る', async t => {
  const { db, p, q, m, dir, input } = fixture(t)
  const a = m.section('create', { value: { name: '森', rules: 'カメラは固定' } }).sections[0]
  const b = m.section('copy', { id: a.id }).sections[1]
  assert.equal(b.rules, a.rules)
  assert.equal(m.section('order', { id: b.id, index: 0 }).sections[0].id, b.id)
  assert.equal(m.section('archive', { id: b.id }).sections[0].archived, true)
  assert.equal(m.section('collapse', { id: a.id }).sections[1].collapsed, true)
  assert.equal(projectScope(m.data, p).mode, 'fresh')
  m.move(p.id, a.id)
  m.move(q.id, a.id)
  assert.equal(projectScope(m.data, p).mode, 'inherit')
  const f = await m.scoped(p.id, 'voice', () => importMedia(db, input('s', 'x')))
  m.share({ project: p.id, scope: 'project', ids: [f.id], action: 'section' })
  assert.throws(() => m.section('remove', { id: a.id }), /移動先/)
  m.section('remove', { id: a.id, to: b.id })
  assert.equal(m.data.membership[p.id], b.id)
  assert.ok(m.data.grants[f.id].projects[q.id])
  m.section('remove', { id: b.id, to: '' })
  assert.equal(projectScope(m.data, p).mode, 'fresh')
  const next = new Store(dir)
  assert.equal(next.projects().length, 2)
  assert.equal(await sha(next.assetPath(f)), f.id)
  assert.equal(next.management.data.grants[f.id].global, undefined)
  assert.deepEqual(await next.integrity(), [])
})
test('履歴は単独復元でき、手動、AI直前、指定した版、最近の3件を上限整理から保護する', async t => {
  const { db, p, cleanup, dir, m } = fixture(t)
  let d = p
  const manual = db.snapshot(d, '手動保存'),
    ai = db.snapshot(d, 'AI変更前')
  let pin = ''
  const old = Date.now() - 40 * 86400000
  for (let i = 0; i < 9; i++) {
    await new Promise<void>(r => setTimeout(r, 2))
    d.notes = ('長い台本' + i).repeat(500)
    d = db.save(d, 'テキスト編集')
    if (i === 1) pin = db.history(d.id)[0].id
  }
  m.pin('version', pin, true)
  const versions = db.history(d.id)
  assert.ok(versions.some(v => v.compressed))
  const chosen = versions.find(v => v.id === pin)!
  assert.equal(db.version(d.id, chosen.id).notes, '長い台本0'.repeat(500))
  const future = await cleanup.reader.scan(Date.now() + 40 * 86400000)
  const expiring = future.report.items.filter(v => v.action === 'version')
  assert.ok(expiring.length >= 4)
  for (const key of [manual, ai, pin, ...versions.slice(0, 3).map(v => v.id)])
    assert.ok(!expiring.some(f => f.name.startsWith(key)))
  const plain = db.projectPath(p.id, 'versions', 'v-old.json')
  atomic(plain, { time: old, id: 'v-old', reason: '古い保存', doc: p })
  assert.equal(db.version(p.id, 'v-old').rev, 1)
  const r = await cleanup.preview()
  assert.ok(!r.items.find(f => f.name === 'v-old.json')?.action)
  assert.equal(new Store(dir).version(d.id, chosen.id).notes, '長い台本0'.repeat(500))
})
test('整理直前の編集・処理・未知ファイル・壊れた履歴を検出。未使用原本は選択時のみ復元可能な場所へ', async t => {
  const { db, p, cleanup, trash, input } = fixture(t)
  const a = await db.management.scoped(p.id, 'import', () => importMedia(db, input('a', 'A')))
  const b = await db.management.scoped(p.id, 'import', () => importMedia(db, input('b', 'B')))
  const bad = db.path('cache', 'family.jpg')
  atomic(bad, 'private')
  let v = await cleanup.preview()
  assert.ok(!v.items.find(x => x.name === 'family.jpg')?.action)
  const selection = v.items.filter(x => x.action === 'unused').map(x => x.id)
  assert.equal(selection.length, 2)
  cleanup.busy = () => true
  await assert.rejects(cleanup.execute(v.token, selection), /終わって/)
  cleanup.busy = () => false
  db.updateSession(p.id, {
    id: id(),
    name: 's',
    messages: [{ role: 'user', text: 'model', files: [a.id], date: 1 }],
  })
  await assert.rejects(cleanup.execute(v.token, selection), /変わりました/)
  assert.equal(await sha(db.assetPath(a)), a.id)
  assert.equal(await sha(db.assetPath(b)), b.id)
  v = await cleanup.preview([b.id])
  assert.ok(!v.items.some(x => x.action === 'unused'))
  v = await cleanup.preview()
  const item = v.items.find(x => x.action === 'unused')!
  assert.equal(item.asset, b.id)
  const result = await cleanup.execute(v.token, [item.id])
  assert.equal(result.count, 1)
  assert.ok(!db.book.assets[b.id])
  assert.equal(await sha(path.join(trash, path.basename(db.assetPath(b)))), b.id)
  assert.equal(await sha(db.assetPath(a)), a.id)
  assert.equal(fs.readFileSync(bad, 'utf8'), 'private')
  fs.writeFileSync(db.projectPath(p.id, 'versions', 'bad.json'), '{')
  const blocked = await cleanup.preview()
  assert.ok(blocked.errors.length)
  assert.ok(!blocked.items.some(x => x.action))
})
test('自動整理で期限切れの確認済みサムネイルだけを消し、現在使用中の同じ原本を保持する', async t => {
  const { db, p, cleanup, input } = fixture(t)
  const a = await importMedia(db, input('media', 'abc'))
  a.kind = 'image'
  a.thumb = true
  db.saveBook()
  const f = db.cache(a.id, 'jpg')
  atomic(f, 'thumb')
  const s = active(p)
  s.clips.push(clip(s, 'image', s.tracks[0].id, 0, a))
  db.save(p, '編集')
  const fresh = await cleanup.preview()
  assert.equal(fresh.auto, 0)
  const old = new Date(Date.now() - 8 * 86400000)
  fs.utimesSync(f, old, old)
  await cleanup.using(async () => {
    assert.equal(await cleanup.automatic(), undefined)
    assert.ok(fs.existsSync(f))
  })
  const changed = await cleanup.preview()
  atomic(f, 'changed')
  await assert.rejects(
    cleanup.execute(
      changed.token,
      changed.items.filter(r => r.auto).map(r => r.id),
    ),
    /変わりました/,
  )
  fs.utimesSync(f, old, old)
  assert.equal((await cleanup.automatic())?.count, 1)
  assert.equal(fs.existsSync(f), false)
  assert.equal(await sha(db.assetPath(a)), a.id)
  assert.equal(db.book.assets[a.id].thumb, undefined)
  assert.deepEqual(await db.integrity(), [])
  assert.equal(db.management.data.cleanup[0].reason, 'automatic')
})
test(
  '複製済みの作業ファイルは内容を保ってAPFSで共有し、編集は独立する',
  { skip: !nativeDisk() },
  async t => {
    const { db, p, cleanup } = fixture(t)
    const file = db.projectPath(p.id, 'ai', id(), 'work-' + id(), 'demo.mp4')
    const bytes = Buffer.alloc(1024 * 1024, 25)
    atomic(file, bytes)
    const k = await sha(file)
    const asset = db.path('assets', k + '.mp4')
    atomic(asset, bytes)
    db.book.assets[k] = { id: k, kind: 'video', ext: 'mp4', name: 'demo', bytes: bytes.length, date: 1 }
    db.saveBook()
    const v = await cleanup.preview()
    assert.equal(v.duplicates, bytes.length)
    const selected = v.items.filter(x => x.action === 'compact')
    assert.equal(selected.length, 1)
    const result = await cleanup.execute(v.token, [selected[0].id])
    assert.deepEqual(result.errors, [])
    assert.equal(await sha(file), k)
    const after = await cleanup.preview()
    assert.ok(after.shared >= bytes.length)
    assert.ok(after.physical < v.physical)
    assert.ok(!after.items.some(x => x.action === 'compact'))
    fs.writeFileSync(file, 'test')
    assert.equal(await sha(asset), k)
  },
)
test('旧データの移行で元のバイトと登録を維持し、壊れた管理データを自動で上書きしない', async t => {
  const { db, dir, p, input } = fixture(t)
  const a = await importMedia(db, input('registered', 'x'))
  const file = db.projectPath(p.id, 'project.json'),
    before = await sha(file)
  fs.renameSync(db.path('management'), path.join(dir, 'old'))
  const next = new Store(dir)
  assert.equal(next.management.data.migrated.assets, 1)
  assert.ok(next.management.data.grants[a.id].global)
  const index = db.path('management', 'index.json')
  assert.ok(fs.existsSync(db.path('management', 'before-1.1.json.gz')))
  const state = await sha(index)
  assert.equal(new Store(dir).management.data.generation, 1)
  assert.equal(await sha(index), state)
  assert.equal(await sha(file), before)
  const saved = read(index, {})
  atomic(index, '{')
  assert.throws(() => new Store(dir), /管理情報/)
  assert.equal(fs.readFileSync(index, 'utf8'), '{')
  atomic(index, saved)
  assert.deepEqual(await new Store(dir).integrity(), [])
})

test('次回用の保存先は読み取り確認のみ。未対応の形式やリンク先には作成しない', t => {
  const { dir } = fixture(t)
  const candidate = mkdir(path.join(dir, 'candidate'))
  const expected = inspectDataRoot(candidate)
  assert.deepEqual(fs.readdirSync(candidate), [])
  atomic(expected.marker, { app: 'video-studio-desktop', schema: 3 })
  assert.throws(() => new Store(candidate), /データ形式/)
  assert.deepEqual(fs.readdirSync(expected.root), ['studio-v2.json'])
  const alias = mkdir(path.join(dir, 'alias'))
  fs.symlinkSync(expected.root, path.join(alias, 'Desktop'))
  assert.throws(() => inspectDataRoot(alias), /リンク/)
})
test('移行の中断後は残った復元用データを再照合し、破損や旧版の追加変更を見逃さない', t => {
  const { db, dir, p } = fixture(t)
  const doc = db.projectPath(p.id, 'project.json')
  const original = fs.readFileSync(doc)
  fs.renameSync(db.path('management'), path.join(dir, 'first'))
  const upgraded = new Store(dir)
  const file = upgraded.path('management', 'before-1.1.json.gz')
  const good = fs.readFileSync(file)
  const index = db.path('management', 'index.json')
  fs.renameSync(index, path.join(dir, 'paused'))
  atomic(file, Buffer.from('broken'))
  assert.throws(() => new Store(dir), /移行前のバックアップ/)
  assert.equal(fs.existsSync(index), false)
  assert.equal(fs.readFileSync(file, 'utf8'), 'broken')
  atomic(file, good)
  atomic(doc, { ...p, name: '変更あり' })
  assert.throws(() => new Store(dir), /移行前のバックアップ/)
  assert.equal(fs.existsSync(index), false)
  assert.equal(read(doc, p).name, '変更あり')
  atomic(doc, original)
  assert.equal(new Store(dir).management.data.generation, 1)
  assert.deepEqual(good, fs.readFileSync(file))
})
test('共有前の別名を分離し、履歴に使った素材は無効化後も再生用に残す', async t => {
  const { db, m, p, q, input } = fixture(t)
  const { browseAssets } = await import('../src/shared/management')
  const a = await m.scoped(p.id, 'voice', () =>
    importMedia(db, input('s1', 'caption-a'), [], { name: '非公開の字幕', note: 'メモは専用' }),
  )
  assert.equal(browseAssets(m.data, db.book, q).length, 0)
  const share = { ids: [a.id], project: p.id, scope: 'project' as const }
  m.share({ ...share, action: 'global' })
  m.updateAlias(a, '', 'global', { name: '共通字幕', note: '' })
  assert.equal(browseAssets(m.data, db.book, q)[0].name, '共通字幕')
  assert(!browseAssets(m.data, db.book, q)[0].note)
  assert.equal(browseAssets(m.data, db.book, p)[0].note, 'メモは専用')
  m.share({ ...share, action: 'private' })
  assert.equal(browseAssets(m.data, db.book, q).length, 0)
  const s = active(q)
  s.clips.push(clip(s, 'image', s.tracks[0].id, 0, a))
  const linked = browseAssets(m.data, db.book, q)
  assert.equal(linked[0].id, a.id)
  assert.notEqual(linked[0].name, a.name)
  assert.equal(linked[0].note, undefined)
})
test('既存素材の提案は表示だけでは変わらず、確認直前に利用先が増えたら専用化を中止する', async t => {
  const { db, p, q, dir, input } = fixture(t)
  const media = await importMedia(db, input('registration', 'x'))
  media.kind = 'image'
  db.saveBook()
  const s = active(p),
    b = active(q)
  const make = (seq: typeof s) => clip(seq, 'image', seq.tracks[0].id, 0, media)
  s.clips.push(make(s))
  db.save(p, '変更')
  fs.renameSync(db.path('management'), path.join(dir, 'old'))
  const next = new Store(dir),
    m = next.management
  const choices = m.suggestions()
  assert.deepEqual(choices, [{ project: p.id, id: media.id }])
  assert.ok(m.data.grants[media.id].global)
  b.clips.push(make(b))
  next.save(q, '変更')
  assert.throws(() => m.classify(choices), /分類候補/)
  assert.ok(m.data.grants[media.id].global)
})

test('未使用素材を整理中に終了した場合、残った原本を再登録し、移動済みのものは元の範囲で再公開しない', async t => {
  const { db, p, q, input, dir, trash } = fixture(t)
  const paths = ['before', 'afterIndex', 'afterTrash', 'changed'].map(k => input(k, k))
  const items = await db.management.scoped(p.id, 'ai', async () =>
    Promise.all(paths.map(f => importMedia(db, f))),
  )
  for (const [i, asset] of items.entries()) {
    const record = id() + '.json'
    const raw = JSON.stringify({ asset, grant: db.management.data.grants[asset.id] })
    atomic(db.path('management', 'retired', record), raw)
    db.management.change(m => {
      m.retired[asset.id] = { at: 1, record, metaHash: checksum(raw), pending: true }
    })
    if (i > 0) {
      delete db.book.assets[asset.id]
      db.saveBook()
    }
    if (i === 2) fs.renameSync(db.assetPath(asset), path.join(trash, asset.id))
    if (i === 3) atomic(db.assetPath(asset), 'different')
  }
  const restarted = new Store(dir)
  await reconcileCleanup(restarted)
  for (const a of items.slice(0, 2)) {
    assert(restarted.book.assets[a.id])
    assert(restarted.management.data.grants[a.id].projects[p.id])
    assert(!restarted.management.data.retired[a.id])
    assert.equal(await sha(db.assetPath(a)), a.id)
  }
  assert(!restarted.book.assets[items[2].id])
  assert(!restarted.management.data.grants[items[2].id])
  assert(!restarted.management.data.retired[items[2].id].pending)
  assert(restarted.management.data.retired[items[3].id].pending)
  assert.equal(restarted.issues.length, 1)
  assert.equal(fs.readFileSync(db.assetPath(items[3]), 'utf8'), 'different')
  const guard = new Maintenance(restarted, async () => assert.fail())
  assert((await guard.preview()).errors.length > 0)
  await restarted.management.scoped(q.id, 'import', () => importMedia(restarted, paths[2]))
  assert(restarted.management.data.grants[items[2].id].projects[q.id])
  assert(!restarted.management.data.grants[items[2].id].projects[p.id])
  assert(!restarted.management.data.retired[items[2].id])
})
test(
  'タグ付き・独自の属性・複数リンクは最適化しない。試算は共有済みブロックを含めない',
  { skip: !nativeDisk() },
  async t => {
    const { db, p, cleanup, dir } = fixture(t)
    const work = db.projectPath(p.id, 'ai', id(), 'work-' + id(), 'test.mp4')
    const bytes = Buffer.alloc(1024 * 32, 35)
    atomic(work, bytes)
    const k = await sha(work)
    const asset = db.path('assets', k + '.mp4')
    atomic(asset, bytes)
    db.book.assets[k] = { id: k, kind: 'video', ext: 'mp4', name: 'test', bytes: bytes.length, date: 1 }
    db.saveBook()
    const before = await cleanup.preview()
    assert.equal(before.items.filter(v => v.action === 'compact').length, 1)
    assert(!before.items.find(v => v.asset === k)?.action)
    const a = 'dev.videostudio.test'
    execFileSync('/usr/bin/xattr', ['-w', a, 'preserve', asset])
    const after = await cleanup.preview()
    assert(!after.items.some(v => v.action === 'compact'))
    const row = before.items.find(v => v.action === 'compact')!
    await assert.rejects(cleanup.execute(before.token, [row.id]))
    assert.equal(execFileSync('/usr/bin/xattr', ['-p', a, asset]).toString().trim(), 'preserve')
    fs.linkSync(work, path.join(dir, 'extra'))
    assert(!(await cleanup.preview()).items.some(v => v.action === 'compact'))
    assert.equal(await sha(work), k)
  },
)
test('未使用素材のゴミ箱操作が拒否されたら原本も登録も変更しない', async t => {
  const { db, p, input } = fixture(t)
  const item = await db.management.scoped(p.id, 'import', () => importMedia(db, input('untouched', 'ok')))
  const guard = new Maintenance(db, async () => {
    throw Error('denied')
  })
  const plan = await guard.preview()
  const result = await guard.execute(plan.token, [plan.items.find(v => v.action === 'unused')!.id])
  assert.equal(result.skipped, 1)
  assert.equal(await sha(db.assetPath(item)), item.id)
  assert(db.book.assets[item.id] && !db.management.data.retired[item.id])
  assert.deepEqual(await db.integrity(), [])
})
