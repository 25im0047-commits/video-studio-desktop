import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Store, atomic, sha } from '../src/main/store'
import { legacyProjectKey } from '../src/main/delivery'
import { cloneNew, nativeDisk, streamInfo } from '../src/main/disk'
import { Maintenance, reconcileCleanup } from '../src/main/maintenance'
import { checksum } from '../src/main/audit'
import { type Job, newProject, active, clip, id, exportDefaults } from '../src/shared/model'
import { gallery, movieName } from '../src/shared/delivery'
const forProject = (root: string, project: string) =>
  new Store(root, {
    profile: path.join(root, 'profile'),
    defaultDir: path.join(root, 'VIDEO STUDIO', '完成動画'),
    legacyProjects: [legacyProjectKey(project)],
  })
function fixture(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vs-delivery-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const doc = newProject('Scene/01 : 夜')
  const db = forProject(root, doc.id)
  active(doc).clips.push(clip(active(doc), 'shape', active(doc).tracks[0].id, 0))
  const d = db.save(doc, '', true)
  const create = async (purpose: Job['purpose'], text = 'movie', approved?: boolean) => {
    const opt = exportDefaults(active(d), approved !== undefined)
    const k = id(),
      file = db.path('exports', k, 'file.mp4')
    atomic(file, Buffer.from(text))
    const hash = await sha(file)
    const info = {
      hash,
      frames: 2,
      bytes: Buffer.byteLength(text),
      decoded: true,
      w: 1920,
      h: 1080,
      fps: 30,
      duration: 2,
    }
    atomic(db.path('exports', k, 'verification.json'), info)
    const date = Date.now(),
      snapshot = JSON.stringify({ doc: d, opt, created: date, app: purpose ? '1.1.0' : '1.0.0', purpose })
    atomic(db.projectPath(d.id, 'previews', k + '.json'), snapshot)
    const j: Job = {
      id: k,
      project: d.id,
      rev: d.rev,
      name: d.name,
      date,
      state: 'done',
      progress: 1,
      opt,
      file,
      info,
      purpose,
      snapshotHash: checksum(snapshot),
    }
    if (approved !== undefined) {
      const r = {
        id: id(),
        model: 'test',
        method: 'structured',
        score: approved ? 90 : 60,
        hash,
        rev: d.rev,
        passed: approved,
      }
      atomic(db.projectPath(d.id, 'reviews', k, r.id, 'review.json'), r)
      j.review = r
    }
    db.jobs.unshift(j)
    db.saveJobs()
    return j
  }
  return { root, db, d, create }
}
test('正式出力は人が選んだ保存形式、衝突と重複に対応し同内容の再出力は1ファイル', async t => {
  const { db, create, d, root } = fixture(t)
  const a = db.management.section('create', { value: { name: '朝/夜' } }).sections[0]
  db.management.move(d.id, a.id)
  const j = await create('manual', 'one'),
    source = j.file!
  const r = await db.delivery.deliver(j, 'manual')
  assert.equal(r!.folder, '朝_夜')
  assert.equal(r!.name, 'Scene_01 _ 夜.mp4')
  assert.equal(fs.existsSync(source), false)
  const first = j.file!
  assert.equal(await sha(first), j.info.hash)
  const b = await create('manual', 'two')
  const c = await create('manual', 'two')
  await Promise.all([db.delivery.deliver(b, 'manual'), db.delivery.deliver(c, 'manual')])
  assert.match(b.file!, /_v02\.mp4$/)
  assert.equal(b.file, c.file)
  assert.equal(fs.readdirSync(path.dirname(first)).length, 2)
  assert.equal(gallery(db.jobs, db.management.data.receipts).length, 2)
  db.delivery.favorite(b)
  assert.equal(db.management.data.receipts[c.id].star, true)
  const reload = new Store(root)
  await reload.delivery.recover()
  assert.deepEqual(await reload.integrity(), [])
  assert.equal(await sha(first), j.info.hash)
  assert.equal(gallery(reload.jobs, reload.management.data.receipts).length, 2)
  assert.match(
    movieName('{project}_{section}_{date}_{version}_{resolution}', 'A', 'B', 3, Date.now(), 640, 360),
    /^A_B_\d{4}-\d{2}-\d{2}_v03_640x360$/,
  )
})
test('AI出力は一致する合格記録と明示された制作目的が揃った版のみ。テスト・過程・未評価は混ぜない', async t => {
  const { db, create } = fixture(t)
  for (const job of [
    await create('test', 'test', true),
    await create('preview', 'preview', true),
    await create('production', 'failed', false),
    await create('production', 'none'),
  ]) {
    await assert.rejects(db.delivery.deliver(job, 'approved'))
  }
  const j = await create('production', 'passed', true)
  db.management.change(m => {
    m.policy.autoDeliver = false
  })
  assert.equal(await db.delivery.deliver(j, 'approved'), undefined)
  db.management.change(m => {
    m.policy.autoDeliver = true
    m.policy.layout = 'flat'
  })
  const file = db.projectPath(j.project, 'reviews', j.id, j.review.id, 'review.json')
  atomic(file, { ...j.review, score: 100 })
  await assert.rejects(db.delivery.deliver(j, 'approved'), /記録/)
  atomic(file, j.review)
  assert.equal(Object.keys(db.management.data.receipts).length, 0)
  await db.delivery.deliver(j, 'approved')
  assert.equal(path.dirname(j.file!), db.delivery.root)
  assert.deepEqual(fs.readdirSync(db.delivery.root), [path.basename(j.file!)])
  assert.equal(gallery(db.jobs, db.management.data.receipts).length, 1)
})
test('Finderでの移動を検知し、内容が違うファイルとリンクを拒否。保存先変更後も過去版を参照できる', async t => {
  const { db, root, create } = fixture(t)
  const j = await create('manual')
  j.customName = '紹介版.mp4'
  await db.delivery.deliver(j, 'manual')
  assert.equal(path.basename(j.file!), '紹介版.mp4')
  const bad = path.join(root, 'wrong.mp4'),
    moved = path.join(root, 'renamed.mp4')
  atomic(bad, 'wrong')
  fs.renameSync(j.file!, moved)
  assert.ok(await db.outputs.inspect(j))
  await assert.rejects(db.delivery.relink(j, bad), /内容/)
  const link = path.join(root, 'link.mp4')
  fs.symlinkSync(moved, link)
  await assert.rejects(db.delivery.relink(j, link))
  await db.delivery.relink(j, moved)
  assert.equal(db.outputs.path(j), moved)
  assert.deepEqual(await db.integrity(), [])
  const newDir = path.join(root, 'next')
  fs.mkdirSync(newDir)
  db.delivery.setRoot(newDir)
  const next = await create('manual', 'NEW')
  await db.delivery.deliver(next, 'manual')
  assert.ok(next.file!.startsWith(newDir + '/'))
  const check = new Store(root)
  assert.equal(check.delivery.root, newDir)
  assert.deepEqual(await check.integrity(), [])
  assert.throws(() => check.delivery.setRoot(db.path('assets')))
})
test('個人用の移行対象に含まれない旧プロジェクトの合格版は履歴だけに残す', async t => {
  for (const approved of [[], [legacyProjectKey(id()), legacyProjectKey(id())]]) {
    const { root, db, create } = fixture(t)
    const other = await create(undefined, 'approved since the survey', true)
    const reload = new Store(root, {
      defaultDir: db.delivery.root,
      profile: path.join(root, 'profile'),
      legacyProjects: approved,
    })
    await reload.delivery.recover()
    assert.deepEqual(reload.management.data.legacySelection, {})
    assert.deepEqual(reload.management.data.receipts, {})
    assert.equal(reload.jobs.find(j => j.id === other.id)?.file, other.file)
    assert.equal(await sha(other.file!), other.info!.hash)
    await assert.rejects(reload.delivery.deliver(reload.jobs[0], 'legacy'))
  }
})
test(
  '旧版は編集範囲によらず最新の全尺合格版を1本だけ領域共有で登録し、旧履歴も保つ',
  { skip: !nativeDisk() },
  async t => {
    const { db, root, create } = fixture(t)
    const earlier = await create(undefined, 'legacy', true)
    const scoped = await create(undefined, 'with scope', true)
    const source = scoped.file!
    scoped.opt.scope = { type: 'all' }
    const scopedFile = db.projectPath(scoped.project, 'previews', scoped.id + '.json')
    const original = JSON.parse(fs.readFileSync(scopedFile, 'utf8'))
    atomic(scopedFile, { ...original, opt: scoped.opt })
    scoped.snapshotHash = await sha(scopedFile)
    await create(undefined, 'unreviewed')
    await create(undefined, 'failed', false)
    const partial = await create(undefined, 'partial', true)
    partial.opt.start = 1
    const previewFile = db.projectPath(partial.project, 'previews', partial.id + '.json')
    atomic(previewFile, { ...JSON.parse(fs.readFileSync(previewFile, 'utf8')), opt: partial.opt })
    partial.snapshotHash = await sha(previewFile)
    const sample = await create(undefined, 'development sample', true)
    const sampleFile = db.projectPath(sample.project, 'previews', sample.id + '.json')
    atomic(sampleFile, { ...JSON.parse(fs.readFileSync(sampleFile, 'utf8')), app: '45.7.0' })
    sample.snapshotHash = await sha(sampleFile)
    db.saveJobs()
    const before = await sha(db.path('exports', 'queue.json'))
    await db.delivery.recover()
    assert.equal(await sha(db.path('exports', 'queue.json')), before)
    assert.equal(gallery(db.jobs, db.management.data.receipts).length, 1)
    assert.deepEqual(db.management.data.legacySelection, { [scoped.project]: scoped.id })
    assert.equal(db.delivery.imported, 1)
    await assert.rejects(db.delivery.deliver(earlier, 'legacy'))
    const [x, y] = await streamInfo([source, scoped.file!])
    assert.ok(x?.shared && y?.shared && x.clone === y.clone)
    assert.equal(await sha(source), scoped.info.hash)
    const reload = new Store(root)
    await reload.delivery.recover()
    assert.equal(reload.delivery.imported, 0)
    assert.deepEqual(Object.keys(reload.management.data.receipts), [scoped.id])
    assert.deepEqual(await reload.integrity(), [])
  },
)
test(
  '旧版の最新合格版が破損したときは以前の版に差し替えず、同じ版を復旧後に再照合する',
  { skip: !nativeDisk() },
  async t => {
    const { db, root, create } = fixture(t)
    await create(undefined, 'old', true)
    const latest = await create(undefined, 'latest', true)
    const source = latest.file!
    atomic(source, Buffer.from('broken'))
    await db.delivery.recover()
    assert.deepEqual(db.management.data.receipts, {})
    assert.equal(db.issues.length, 1)
    assert.deepEqual(db.management.data.legacySelection, { [latest.project]: latest.id })
    atomic(source, Buffer.from('latest'))
    const restored = forProject(root, latest.project)
    await restored.delivery.recover()
    assert.deepEqual(Object.keys(restored.management.data.receipts), [latest.id])
    assert.deepEqual(await restored.integrity(), [])
  },
)
test('正式保存の中断から再起動。既存の別ファイルや未照合の変更は上書きしない', async t => {
  const { db, root, create } = fixture(t)
  const j = await create('manual')
  await db.delivery.deliver(j, 'manual')
  const target = j.file!
  db.management.change(m => {
    m.receipts[j.id].state = 'copying'
  })
  const reload = new Store(root)
  await reload.delivery.recover()
  assert.equal(reload.management.data.receipts[j.id].state, 'ready')
  assert.deepEqual(await reload.integrity(), [])
  reload.management.change(m => {
    m.receipts[j.id].state = 'copying'
  })
  atomic(target, 'different')
  const again = new Store(root)
  await again.delivery.recover()
  assert.equal(again.management.data.receipts[j.id].state, 'copying')
  assert.ok(again.issues.length)
  assert.equal(fs.readFileSync(target, 'utf8'), 'different')
  assert.equal(gallery(again.jobs, again.management.data.receipts).length, 0)
})

test('確認用動画を整理中に終了しても保存状態とマーカーの矛盾を再開時に解消する', async t => {
  const { db, root, create } = fixture(t)
  const a = await create('preview', 'A')
  const b = await create('test', 'B')
  const c = await create('test', 'C')
  await create('manual', '正式')
  db.management.change(m => {
    for (const v of [a, b, c]) m.pruned[v.id] = { at: Date.now(), hash: v.info!.hash, pending: true }
  })
  fs.renameSync(b.file!, path.join(root, 'trash.mp4'))
  atomic(c.file!, 'changed')
  const d = new Store(root)
  await reconcileCleanup(d)
  assert(!d.management.data.pruned[a.id])
  assert(!d.management.data.pruned[b.id].pending)
  assert(d.management.data.pruned[c.id].pending)
  assert.equal(d.issues.length, 1)
  assert.equal(await sha(a.file!), a.info!.hash)
  assert.equal(fs.readFileSync(c.file!, 'utf8'), 'changed')
})
test('後続動画が照合できない場合は古い確認動画を残し、正常な後続があっても固定中や手動書き出しは整理しない', async t => {
  const { db, create } = fixture(t)
  const first = await create('test', 'before')
  const user = await create('manual', 'manual')
  const pinned = await create('preview', 'pinned')
  const last = await create('test', 'last')
  db.management.pin('job', pinned.id, true)
  const m = new Maintenance(db, async () => assert.fail())
  const old = new Date(Date.now() - 10 * 86400000)
  for (const j of db.jobs) fs.utimesSync(j.file!, old, old)
  atomic(last.file!, 'changed')
  assert(!(await m.preview()).items.some(v => v.action === 'intermediate'))
  atomic(last.file!, 'last')
  const r = await m.preview()
  assert.deepEqual(
    r.items.filter(v => v.action === 'intermediate').map(v => v.job),
    [first.id],
  )
  assert.equal((await m.automatic())?.count, 1)
  assert(!fs.existsSync(first.file!))
  assert.equal(await db.outputs.inspect(first), '')
  for (const j of [user, pinned, last]) assert.equal(await sha(j.file!), j.info!.hash)
  assert.deepEqual(await db.integrity(), [])
})

test(
  '初回移行前のFinder用クローンだけを再利用し同名の別ファイルは保持する',
  { skip: !nativeDisk() },
  async t => {
    for (const mode of ['clone', 'copy', 'different', 'link']) {
      const { db, create, root } = fixture(t)
      const j = await create(undefined, 'prepared', true)
      const src = j.file!
      const dir = path.join(db.delivery.root, '単発動画')
      fs.mkdirSync(dir, { recursive: true })
      const target = path.join(dir, 'Scene_01 _ 夜.mp4')
      if (mode === 'clone') assert.ok(await cloneNew(src, target))
      else if (mode === 'link') fs.symlinkSync(src, target)
      else fs.writeFileSync(target, mode === 'copy' ? 'prepared' : 'different')
      const ino = fs.lstatSync(target).ino
      await db.delivery.recover()
      if (mode === 'link') {
        assert.equal(db.delivery.imported, 0)
        assert.match(db.issues.join(), /リンク/)
        assert.equal(fs.lstatSync(target).ino, ino)
        assert.equal(await sha(src), j.info.hash)
        continue
      }
      assert.equal(db.delivery.imported, 1, mode + db.issues.join())
      assert.equal(j.file === target, mode === 'clone')
      assert.equal(fs.lstatSync(target).ino, ino)
      assert.equal(await sha(src), j.info.hash)
      const reload = forProject(root, j.project)
      await reload.delivery.recover()
      assert.equal(reload.delivery.imported, 0)
      assert.equal(fs.readdirSync(dir).length, mode === 'clone' ? 1 : 2)
      assert.deepEqual(await reload.integrity(), [])
    }
  },
)
