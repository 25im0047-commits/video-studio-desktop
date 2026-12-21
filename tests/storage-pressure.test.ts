import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { Store, sha, atomic } from '../src/main/store'
import { newProject, active, clip } from '../src/shared/model'

test('容量不足では保存済みの版と下書きを残し、空きが戻った後は同じ編集中の版から保存できる', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-capacity-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir)
  const d = newProject('容量の回復')
  const s = active(d)
  const title = clip(s, 'text', s.tracks[0].id, 0)
  title.p.text = 'EDIT 0086'
  s.clips.push(title)
  const current = db.save(d, '', true)
  const saved = db.projectPath(current.id, 'project.json')
  const draft = db.projectPath(current.id, 'draft.json')
  db.journal(current)
  const old = [await sha(saved), await sha(draft)]
  active(current).clips[0].p.text = 'EDIT 0087'
  // This only replaces the reported free space for this isolated test process. No disk filling.
  const stats = fs.statfsSync(db.root)
  const low = t.mock.method(fs, 'statfsSync', () => ({ ...stats, bavail: 1 }))
  try {
    assert.throws(() => db.journal(current), /空きが不足/)
    assert.throws(() => db.save(current, '変更前'), /空きが不足/)
    assert.equal(active(db.get(current.id)).clips[0].p.text, 'EDIT 0086')
    assert.equal(active(current).clips[0].p.text, 'EDIT 0087')
    assert.deepEqual([await sha(saved), await sha(draft)], old)
    assert.deepEqual(db.history(current.id), [])
  } finally {
    low.mock.restore()
  }
  const next = db.save(current, '変更前')
  assert.equal(next.rev, current.rev + 1)
  assert.equal(fs.existsSync(draft), false)
  const after = new Store(dir)
  assert.deepEqual(after.issues, [])
  assert.deepEqual(await after.integrity(), [])
  assert.equal(active(after.get(next.id)).clips[0].p.text, 'EDIT 0087')
  const previous = after.version(next.id, after.history(next.id)[0].id)
  assert.equal(active(previous).clips[0].p.text, 'EDIT 0086')
})

test('書き込み同期時に容量不足が発生しても前の正本が変わらず、未確定のファイルが残らない', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-fsync-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'project.json')
  atomic(file, { rev: 1 })
  const prev = fs.readFileSync(file)
  const sync = t.mock.method(fs, 'fsyncSync', () => {
    throw Object.assign(new Error('simulated ENOSPC'), { code: 'ENOSPC' })
  })
  try {
    assert.throws(() => atomic(file, { rev: 2 }), { code: 'ENOSPC' })
  } finally {
    sync.mock.restore()
  }
  assert.deepEqual(fs.readFileSync(file), prev)
  assert.deepEqual(fs.readdirSync(dir), ['project.json'])
  atomic(file, { rev: 2 })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { rev: 2 })
})
