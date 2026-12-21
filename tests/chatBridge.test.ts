import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { active, id, newProject, type Asset } from '../src/shared/model'
import { Store } from '../src/main/store'
import { Agents, type Request } from '../src/main/agent'
import { Runtime } from '../src/main/runtime'
import type { Turn } from '../src/main/codex'
import {
  validateRequest,
  jobFolder,
  claim,
  submit,
  status,
  writeResult,
  lockProfile,
} from '../src/main/chatRequest'
import { ChatJobs, assemble, validateFiles } from '../src/main/chatJobs'

function root(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vs-bridge-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('Only one handoff for an identical request and no automatic replay after termination', t => {
  const dir = root(t),
    requestId = id(),
    spec = { engine: 'timeline', shots: [{ text: 'HELLO' }], requestId }
  assert.equal(submit(dir, spec).fresh, true)
  assert.equal(submit(dir, spec).fresh, false)
  assert.throws(() => submit(dir, { ...spec, title: 'different' }))
  assert.deepEqual(claim(dir, requestId), spec)
  const folder = jobFolder(dir, requestId)
  assert(!fs.existsSync(path.join(folder, 'request.json')))
  writeResult(folder, { ...status(dir, requestId), updated: Date.now() - 31000 })
  assert.equal(status(dir, requestId).state, 'interrupted')
  assert(!claim(dir, requestId))
  assert.equal(submit(dir, spec).fresh, false)
  assert.throws(() => status(dir, '../../escape'))
})
test(
  'On this Mac the dispatch and library locks are independent and exclusive',
  { skip: process.platform !== 'darwin' },
  t => {
    const dir = root(t),
      a = lockProfile(dir, 'dispatch'),
      b = lockProfile(dir, 'writer')
    try {
      assert.throws(() => lockProfile(dir, 'writer'), { code: 'EAGAIN' })
      assert.throws(() => lockProfile(dir, 'dispatch'), { code: 'EAGAIN' })
    } finally {
      fs.closeSync(a)
      fs.closeSync(b)
    }
    fs.closeSync(lockProfile(dir, 'writer'))
  },
)
test('Only supplied media, explicit shot indices and creation requests are accepted', () => {
  for (const bad of [
    { engine: 'chatgpt', prompt: 'まず提案だけお願い' },
    { engine: 'chatgpt', prompt: '端末内のみで動画を作って' },
    { engine: 'chatgpt', prompt: '作って', access: 'full' },
    { engine: 'timeline', prompt: '音楽をつけて', files: ['/m.mp4'] },
    { engine: 'timeline', shots: [{ file: 1 }], files: ['/m.mp4'] },
    { engine: 'timeline', shots: [{ file: 0, offset: 2 }], files: ['/m.png'] },
    {
      engine: 'timeline',
      shots: Array(120).fill({ text: 'あ'.repeat(300) }),
      files: Array(48).fill('/' + 'あ'.repeat(1900) + '.mp4'),
    },
    ...['/a/../b.jpg', '/a/.env.jpg', '~/.keys.jpg', 'https://example.org/a.jpg', '/secret.txt'].map(
      file => ({ engine: 'timeline', files: [file] }),
    ),
  ])
    assert.throws(() => validateRequest(bad))
  assert.equal(
    validateRequest({
      engine: 'photo_ad',
      files: [path.join(os.homedir(), '.codex/attachments', id(), 'a.jpg')],
    }).engine,
    'photo_ad',
  )
})
test('Media cannot be symlinked, missing or exceed free space', async t => {
  const dir = root(t),
    db = new Store(dir)
  const f = path.join(dir, 'a.jpg')
  await assert.rejects(validateFiles(db, [f]))
  fs.writeFileSync(f, 'a')
  fs.symlinkSync(f, f + 'b.jpg')
  await assert.rejects(validateFiles(db, [f + 'b.jpg']), /リンク/)
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 1, bsize: 4096 }))
  await assert.rejects(validateFiles(db, [f]), /256 MB/)
})
test('Local cuts preserve source time, mute, captions, music and frame boundaries', () => {
  const a = { id: id(), bytes: 1, date: 1, name: 'a', ext: 'mp4', duration: 8 }
  const assets: Asset[] = [
    { ...a, kind: 'video' },
    { ...a, id: id(), kind: 'audio', ext: 'wav' },
  ]
  const doc = assemble(
    newProject('動画', 1080, 1920, 30),
    {
      engine: 'timeline',
      music: 1,
      shots: [
        { file: 0, offset: 3, seconds: 1.5, mute: true, text: '一' },
        { text: '二', seconds: 2 },
      ],
    },
    assets,
  )
  const clips = active(doc).clips
  assert.deepEqual(
    clips.map(c => [c.kind, c.start, c.len]),
    [
      ['video', 0, 45],
      ['subtitle', 0, 45],
      ['text', 45, 60],
      ['audio', 0, 105],
    ],
  )
  assert.equal(clips[0].offset, 3)
  assert.equal(clips[0].p.volume, 0)
  assert.throws(() =>
    assemble(
      newProject('x', 1280, 720, 30),
      { engine: 'timeline', shots: [{ file: 0, offset: 7, seconds: 2 }] },
      assets,
    ),
  )
})
test('External runtime does not inherit configured API, fallback or network permissions', async t => {
  const db = new Store(root(t)),
    agents = new Agents(db, () => {}, true)
  db.prefs.network = true
  agents.platform = { settings: { production: 'api', fallback: 'auto' } } as any
  const project = db.save(newProject('外部', 1280, 720, 30), '', true).id
  const req: Request = {
    project,
    mode: 'direct',
    access: 'workspace',
    prompt: 'シンプルなタイトル映像を作って 無音',
    session: id(),
    scope: { type: 'all' },
    fileIds: [],
    model: '',
    effort: '',
  }
  await assert.rejects(agents.start({ ...req, access: 'full' }))
  const response = (text: string) => ({ text, thread: '', model: 'mock', effort: '', images: [] })
  t.mock.method(Runtime.prototype, 'init', async function (this: Runtime) {
    assert.equal(this.provider, 'codex')
  })
  t.mock.method(Runtime.prototype, 'planning', async (o: Turn) => {
    assert.equal(o.network, false)
    return response('{}')
  })
  const writer = t.mock.method(Runtime.prototype, 'run', async function (this: Runtime, o: Turn) {
    assert.equal(this.provider, 'codex')
    assert.equal(o.access, 'workspace')
    assert.equal(o.network, false)
    return response(
      JSON.stringify({
        answer: '作成',
        ops: [{ op: 'add', kind: 'text', start: 0, len: 60, track: 0, text: 'Title' }],
      }),
    )
  })
  const result = await agents.start(req)
  assert(result.doc)
  assert.equal(writer.mock.callCount(), 1)
  assert.equal(db.prefs.network, true)
  assert.equal(agents.platform?.settings.production, 'api')
})
test('Shutdown wins over later abort handlers and a reused PID cannot revive the job', async t => {
  const dir = root(t),
    db = new Store(dir),
    spec = { engine: 'timeline', shots: [{ text: 'test' }] }
  const item = submit(dir, spec)
  let finish!: () => void
  const done = new Promise<void>(resolve => {
    finish = resolve
  })
  const q = new ChatJobs(
    dir,
    db,
    {} as never,
    () => {},
    () => finish(),
    f => f(),
  )
  q.accept(item.id)
  q.stop()
  await done
  const result = status(dir, item.id)
  assert.equal(result.state, 'interrupted')
  assert(!result.projectId)
  writeResult(jobFolder(dir, item.id), {
    ...result,
    state: 'running',
    updated: Date.now() - 90000,
    ownerStarted: 'previous owner',
    pid: process.pid,
  })
  assert.equal(status(dir, item.id).state, 'interrupted')
})
