import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store, sha, atomic, mkdir } from '../src/main/store'
import { archiveReview, checksum, pastReports, readExportSnapshot, pngDigest } from '../src/main/audit'
import { active, clip, newProject, exportDefaults, type Job, type Asset, id } from '../src/shared/model'

test('一つ前の作品と出力・原稿・登録履歴・AI添付だけに残る参照を未使用と扱わない', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-links-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir),
    assets: Asset[] = []
  for (let i = 0; i < 7; i++) {
    const f = path.join(dir, i + '.raw')
    fs.writeFileSync(f, 'asset-' + i)
    const { key } = await db.ingest(f, 'raw')
    const a: Asset = { kind: 'image', ext: 'raw', bytes: 7, date: Date.now(), id: key, name: 'test ' + i }
    db.book.assets[key] = a
    assets.push(a)
  }
  db.saveBook()
  const draft = newProject('Assembly'),
    s = active(draft)
  s.clips.push(clip(s, 'image', s.tracks[0].id, 4, assets[0]))
  s.clips.push(clip(s, 'scene', s.tracks[1].id, 0))
  const d = db.save(draft, '', true)
  assert.deepEqual(await db.integrity(), [])
  active(d).clips[0].asset = assets[1].id
  db.save(d, '差し替え')
  db.entry({
    id: 'reusable',
    name: 'ロゴ',
    type: 'brand',
    version: 0,
    date: 0,
    data: { logo: assets[2].id },
  })
  db.entry({
    id: 'reusable',
    name: 'ロゴ',
    type: 'brand',
    version: 1,
    date: 0,
    data: { logo: assets[3].id },
  })
  db.updateSession(d.id, {
    id: id(),
    name: 'chat',
    messages: [{ role: 'user', text: '質問', date: 0, files: [assets[4].id] }],
  })
  active(d).clips[0].asset = assets[5].id
  atomic(db.projectPath(d.id, 'previews', 'output.json'), { doc: d })
  const stats = await db.statistics()
  assert.deepEqual(stats.usageErrors, [])
  assert.deepEqual(stats.unused, [assets[6].id])
  assert.match(stats.used[assets[0].id].join(), /変更履歴/)
  assert.match(stats.used[assets[5].id].join(), /書き出し時/)
  assert.deepEqual(await db.integrity(), [])
  fs.writeFileSync(db.projectPath(d.id, 'versions', 'damaged.json'), '{')
  const fail = await db.statistics()
  assert.ok(fail.usageErrors.length > 0)
  assert.deepEqual(fail.unused, [])
})
test('完成版の変更・欠落・評価改変で合格を隠し、原本に戻ると同じ評価を再確認できる', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-proof-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir),
    doc = db.save(newProject('Clip'), '', true),
    job = id(),
    key = id()
  const opt = exportDefaults(active(doc), true)
  mkdir(db.path('exports', job))
  const file = db.path('exports', job, 'example.mp4')
  const original = Buffer.from([0, 1, 2, 3])
  atomic(file, original)
  const hash = await sha(file)
  const info = { hash, bytes: 4, frames: 1, decoded: true }
  const review = {
    rev: doc.rev,
    hash,
    id: key,
    model: 'fixture',
    method: 'テスト記録',
    passed: true,
    status: '合格',
    score: 90,
  }
  const record = db.projectPath(doc.id, 'reviews', job, key, 'review.json')
  atomic(db.path('exports', job, 'verification.json'), info)
  atomic(db.projectPath(doc.id, 'previews', job + '.json'), { doc, opt })
  atomic(record, review)
  const j: Job = {
    name: doc.name,
    id: job,
    project: doc.id,
    rev: doc.rev,
    date: 0,
    state: 'done',
    progress: 1,
    file,
    info,
    review,
    opt,
  }
  db.jobs.push(j)
  db.saveJobs()
  assert.equal(db.outputs.view(j).review.passed, false)
  await db.outputs.first()
  assert.equal(db.outputs.view(j).review.passed, true)
  atomic(file, Buffer.from([3, 2, 1, 0]))
  assert.equal(db.outputs.view(j).review.passed, false)
  assert.match(await db.outputs.inspect(j), /完成ファイル/)
  assert.equal(db.outputs.view(j).review.score, undefined)
  assert.equal(j.review.passed, true)
  atomic(file, original)
  assert.equal(await db.outputs.inspect(j), '')
  atomic(record, { ...review, score: 91 })
  const restart = new Store(dir)
  await restart.outputs.first()
  assert.equal(restart.outputs.view(restart.jobs[0]).review.passed, false)
  assert.match(await db.outputs.inspect(j), /品質確認/)
  atomic(record, review)
  assert.deepEqual(await db.integrity(), [])
  assert.equal(db.outputs.view(j).review.passed, true)
  const source = db.projectPath(doc.id, 'previews', job + '.json')
  const bytes = fs.readFileSync(source)
  j.snapshotHash = checksum(bytes)
  assert.deepEqual(readExportSnapshot(db, j), doc)
  atomic(source, { doc: { ...doc, notes: 'Another edit under the same revision' }, opt })
  assert.throws(() => readExportSnapshot(db, j), /編集内容/)
  assert.match(await db.outputs.inspect(j), /編集内容/)
  atomic(source, bytes)
  assert.equal(await db.outputs.inspect(j), '')
  archiveReview(j)
  archiveReview(j)
  assert.equal(j.pastReviews?.length, 1)
  j.review = { ...review, passed: false, id: id(), error: 'failed' }
  assert.deepEqual(await pastReports(db, j), [review])
  atomic(record, { ...review, score: 55 })
  assert.deepEqual(await pastReports(db, j), [{ id: key, invalid: true }])
  atomic(record, review)
  fs.unlinkSync(file)
  assert.match(await db.outputs.inspect(j), /ありません/)
  await assert.rejects(pastReports(db, j), /ありません/)
  assert.equal(db.outputs.view(j).review.passed, false)
})
test('PNG連番は中間コマの内容と番号を検査', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-frames-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const f = (i: number) => path.join(folder, 'frame-00000' + i + '.png')
  for (let i = 1; i < 4; i++) atomic(f(i), 'A' + i)
  const h = await pngDigest(folder, 3)
  atomic(f(2), 'X2')
  assert.notEqual(await pngDigest(folder, 3), h)
  fs.renameSync(f(3), f(5))
  await assert.rejects(pngDigest(folder, 3), /連続/)
})
test('登録後に破損した保管原本を重複登録で上書きしない', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-ingest-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir),
    file = path.join(dir, 'sample.raw')
  atomic(file, 'valid')
  const { key } = await db.ingest(file, 'raw')
  const a: Asset = { kind: 'file', ext: 'raw', id: key, name: 'sample', bytes: 5, date: 0 }
  db.book.assets[key] = a
  db.saveBook()
  atomic(db.assetPath(a), 'corrupt')
  await assert.rejects(db.ingest(file, 'raw'), /内容が変わって/)
  assert.equal(fs.readFileSync(db.assetPath(a), 'utf8'), 'corrupt')
  assert.equal((await db.integrity()).length, 1)
})
