import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { Store, atomic } from '../src/main/store'
import { SoundQueue, validateSound } from '../src/main/soundQueue'
import { newProject } from '../src/shared/model'
const bell = { prompt: 'a small bell', duration: 2, type: 'sfx', bpm: 144, seed: 19, name: 'bell' }
test('音の種類、長さ・BPM・シードは実際の生成入力を検証する', () => {
  assert.equal(validateSound(bell).bpm, 0)
  assert.equal(validateSound({ ...bell, type: 'instrument' }).bpm, 144)
  for (const bad of [
    { duration: NaN },
    { type: 'unknown' },
    { duration: 381 },
    { seed: 3.4 },
    { prompt: '' },
    { seed: -999 },
    { duration: -1 },
  ])
    assert.throws(() => validateSound({ ...bell, ...bad }))
})
test('保留の音声キューは再起動だけで生成を始めず、優先、待機中止、AI連動停止を保持する', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-sound-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir),
    project = db.save(newProject('Sound'), '', true)
  const q = new SoundQueue(db, () => {})
  await q.control('pause')
  const a = q.submit(bell, project.id),
    b = q.submit({ ...bell, name: 'ring' }, project.id)
  await q.control('first', b.id)
  assert.equal(q.jobs[0].id, b.id)
  const c = new AbortController()
  const promise = q.request(bell, project.id, c.signal)
  c.abort()
  await assert.rejects(promise, /停止/)
  await q.control('cancel', a.id)
  assert.equal(q.jobs[1].state, 'stopped')
  q.close()
  const after = new SoundQueue(db, () => {})
  assert.ok(after.paused && after.active && !after.current)
  assert.equal(after.jobs[0].state, 'waiting')
  after.jobs[0].state = 'running'
  atomic(db.path('library', 'audio-queue.json'), after.list())
  const restored = new SoundQueue(db, () => {})
  assert.equal(restored.jobs[0].state, 'stopped')
  assert.equal(restored.active, false)
})
