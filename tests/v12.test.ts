import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { Store, atomic, readVersionFile } from '../src/main/store'
import { active, clip, newProject, id, type Session } from '../src/shared/model'
import { expiredVersions, branch, timeline, markVersion } from '../src/main/versions'
import { Platform, httpProblem } from '../src/main/openai'
import { Limit, Usage, cost } from '../src/main/usage'
import { route, defaultsAI, apiModels, settingsSchema, total } from '../src/shared/providers'
import { Runtime, budgetEstimate, modelMatches, responseInput } from '../src/main/runtime'
import { handoff } from '../src/main/handoff'
import { resolveContext } from '../src/main/context'
import { Agents } from '../src/main/agent'
import { LocalTools, toolList } from '../src/main/localTools'
function dir(t: TestContext) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vs12-')))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  return temp
}
const b = { project: 'film', section: 'demo', role: 'edit' as const, repair: false, root: 'first' }
const model = defaultsAI.edit.model
test('One-hop deltas, branch, annotation, final, pinned and protected anchor survive restart and retention', async t => {
  const root = dir(t),
    db = new Store(root)
  const d = newProject('One'),
    s = active(d),
    c = clip(s, 'code', s.tracks[0].id, 0)
  c.code = '//' + randomBytes(16000).toString('hex') + '\nctx.fillRect(1,2,3,4)'
  s.clips.push(c)
  let p = db.save(d, '', true)
  const section = db.management.section('create', { value: { name: 'Demo' } }).sections.at(-1)!
  db.management.move(p.id, section.id)
  let full = 0
  const original = []
  for (let i = 0; i < 17; i++) {
    original.push(JSON.parse(JSON.stringify(p)))
    full += gzipSync(JSON.stringify(p)).length
    const next = structuredClone(p)
    active(next).clips[0].code = c.code + ' // ' + i
    await new Promise(r => setTimeout(r, 2))
    p = db.save(next, 'コード編集')
  }
  const rows = db.history(p.id).reverse()
  assert.equal(rows.length, 17)
  assert.equal(rows.filter(r => r.base).length, 15)
  for (const [i, v] of rows.entries()) assert.deepEqual(db.version(p.id, v.id), original[i])
  const sum = rows.reduce((n, v) => n + v.bytes, 0)
  t.diagnostic('17 code revisions, history ' + sum + ' bytes, separate gzip documents ' + full + ' bytes')
  assert(sum < full / 3)
  db.management.pin('version', rows[3].id, true)
  markVersion(db, p.id, rows[4].id, true)
  markVersion(db, p.id, rows[4].id, { title: 'Master', memo: 'OK' })
  const disk = new Store(root),
    copy = branch(disk, p.id, rows[4].id)
  assert.equal(disk.management.data.membership[copy.id], section.id)
  assert.equal(timeline(disk, copy.id).source, 'One · v5')
  assert.deepEqual(active(copy), active(original[4]))
  assert.deepEqual(disk.get(p.id), JSON.parse(JSON.stringify(p)))
  const final = timeline(disk, p.id).rows.find(v => v.final)
  assert.equal(final?.title, 'Master')
  const expired = expiredVersions(disk, p.id, Date.now() + 86400000 * 2000)
  assert(expired.size > 0)
  for (const i of [0, 3, 4, 10, 14, 15, 16]) assert(!expired.has(disk.versionPath(p.id, rows[i].id)))
  const file = disk.versionPath(p.id, rows[0].id)
  const base = readVersionFile(file)
  base.doc.name = 'changed'
  atomic(file, gzipSync(JSON.stringify(base)))
  assert.throws(() => disk.version(p.id, rows[2].id))
  assert.throws(() => expiredVersions(disk, p.id, Date.now()))
})
test('Conservative aggregate validation cap persists even on rejected calls, settlement and abort', t => {
  const root = dir(t),
    u = new Usage(root, 1)
  const a = u.reserve(defaultsAI, b, model, 0.3)
  u.settle(a, 'done', {
    input_tokens: 1000,
    output_tokens: 90,
    input_tokens_details: { cached_tokens: 250 },
  })
  assert.equal(a.usd, cost(model, 1000, 250, 90))
  const r = u.reserve(defaultsAI, b, model, 0.2)
  u.settle(r, 'rejected')
  assert.equal(r.usd, 0)
  u.reserve(defaultsAI, b, model, 0.5)
  const restarted = new Usage(root, 1)
  assert.equal(restarted.rows[2].state, 'unknown')
  assert.throws(() => restarted.reserve(defaultsAI, b, model, 0.00001), /検証累計/)
  assert.throws(() => u.settle(a, 'rejected'))
  assert(total(restarted.rows) > 0.5)
})
test('Calendar, project, root across roles and automatic repair limits reserve before transmission', t => {
  const u = new Usage(dir(t)),
    c = { ...defaultsAI, monthly: 1 }
  for (const [n, mark] of [
    [0.5, '50%'],
    [0.3, '80%'],
    [0.15, '95%'],
  ] as const) {
    u.reserve(c, b, model, n)
    assert.match(u.warnings(c)[0], new RegExp(mark))
  }
  assert.throws(() => u.reserve(c, b, model, 0.051), Limit)
  assert.throws(
    () =>
      u.reserve(
        { ...defaultsAI, projects: { film: { budget: 0.95 } } },
        { ...b, root: 'next' },
        model,
        0.01,
      ),
    /作品/,
  )
  assert.throws(() => u.reserve(defaultsAI, { ...b, role: 'review' }, model, 0.051), /1依頼/)
  assert.throws(
    () => u.reserve({ ...defaultsAI, repairs: 0 }, { ...b, role: 'fix', repair: true }, model, 0.001),
    /自動修正/,
  )
  assert.throws(() => u.reserve({ ...defaultsAI, monthly: 0 }, b, model, 0.01))
  assert.equal(u.rows.length, 3)
})
test('No credentials or network required for settings, unavailable models, credit exhaustion and rate error classification', async t => {
  const root = dir(t),
    p = new Platform(root, () => {})
  assert(!p.info().hasKey)
  await assert.rejects(p.resumeValidation(), /検証履歴/)
  await assert.rejects(new Platform(root, () => {}, undefined, 1).resumeValidation(), /検証履歴/)
  assert.equal(p.settings.fallback, 'manual')
  await assert.rejects(p.test(), /キー/)
  const cfg = settingsSchema.parse({
    ...defaultsAI,
    projects: { p: { provider: 'api' } },
    sessions: { p_s: { provider: 'codex' } },
  })
  assert.equal(route(cfg, 'p', 's', 'edit').provider, 'codex')
  assert.equal(route(cfg, 'p', 'm', 'edit').provider, 'api')
  assert.equal(route(cfg, 'p', 'm', 'review').provider, 'codex')
  assert.deepEqual(
    apiModels(['other', model]).map(m => m.id),
    [model],
  )
  assert(modelMatches(model, model + '-2026-02-01'))
  assert(!modelMatches(model, 'gpt-5.4'))
  assert(budgetEstimate({}, model, 1, 2000) > cost(model, 14000, 0, 2000))
  assert.match(httpProblem(429, 'insufficient_quota'), /残高/)
  assert.match(httpProblem(429, 'rate_limit_exceeded', '16'), /16秒/)
  assert.match(httpProblem(402), /残高/)
  assert.match(httpProblem(429, 'billing_hard_limit_reached'), /残高/)
  assert.match(httpProblem(429, 'credit_balance_exhausted'), /残高/)
  assert.throws(() => p.configure({ ...cfg, org: ['sk', 'proj', 'x'.repeat(26)].join('-') }))
  atomic(path.join(root, 'OpenAI', 'usage-v1.json'), '{')
  const bad = new Platform(root, () => {})
  assert(bad.info().blocked)
  assert.throws(() => bad.usage.reserve(defaultsAI, b, model, 0.001))
  assert.equal(bad.settings.production, 'codex')
})
test('Offline billing failures block new POSTs across restart and distinguish temporary rate limiting', async t => {
  const root = dir(t)
  const marker = Buffer.from('unit test marker')
  atomic(path.join(root, 'OpenAI', 'credentials.enc'), marker)
  const offline = () =>
    new Platform(root, () => {}, {
      isEncryptionAvailable: () => true,
      decryptString(data) {
        assert(data.equals(marker))
        return 'offline'
      },
      encryptString: () => {
        throw Error('unexpected registration')
      },
    })
  const signal = new AbortController().signal
  let attempts = 0,
    reason = 'credit_balance_exhausted'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    if (init.method === 'GET') return Response.json({ data: [{ id: model }] })
    assert.equal(url, 'https://api.openai.com/v1/responses')
    attempts++
    return Response.json({ error: { code: reason } }, { status: 429, headers: { 'retry-after': '16' } })
  })
  const first = offline()
  await first.test()
  first.configure({ ...first.settings, monthly: 0 })
  const send = (p: Platform) => p.submit({ model }, b, 0.2, signal)
  await assert.rejects(send(first), Limit)
  assert.equal(attempts, 0)
  first.configure(defaultsAI)
  await assert.rejects(send(first), /残高/)
  assert.equal(first.info().rows[0].state, 'rejected')
  assert.equal(first.info().rows[0].usd, 0)
  assert(first.info().blocked)
  await assert.rejects(send(first), /残高/)
  const next = offline()
  await assert.rejects(next.available(signal), /残高/)
  assert.equal(attempts, 1)
  await next.test()
  assert(!next.info().blocked)
  reason = 'rate_limit_exceeded'
  await assert.rejects(send(next), /16秒/)
  await assert.rejects(send(next), /レート制限中/)
  assert.equal(attempts, 2)
  assert(!next.info().blocked)
  next.key(null)
  assert(!next.info().hasKey)
  assert.equal(next.info().config.fallback, 'manual')
})
test('Manual and suggestion modes never use a paid API when Codex quota runs out', async t => {
  const root = dir(t),
    db = new Store(root),
    platform = new Platform(root, () => {})
  const probe = t.mock.method(platform, 'available', async () => {
    throw Error('Unexpected paid connection')
  })
  for (const fallback of ['manual', 'suggestApi'] as const) {
    platform.configure({ ...defaultsAI, fallback })
    const r = new Runtime(
      db,
      { id: id(), project: 'film', session: id(), status: 'waiting', kind: 'direct', message: '', date: 0 },
      root,
      () => {},
      platform,
    )
    // Simulate only the local account check, without launching a Codex process.
    Object.assign(r, {
      connect: async () => {
        Object.assign(r, {
          client: { account: async () => ({ ok: false, reason: '通常の利用枠がありません' }) },
        })
      },
    })
    if (fallback === 'manual') {
      await r.init()
      assert.equal((await r.account()).ok, false)
    } else await assert.rejects(r.init(), /別料金/)
    assert.equal(r.provider, 'codex')
  }
  assert.equal(probe.mock.callCount(), 0)
  assert.deepEqual(platform.info().rows, [])
})
test('Exact instructions, revoked context, file revocation and accidental secret in user input', async t => {
  const db = new Store(dir(t)),
    p = db.save(newProject('Test'), '', true)
  const trace = resolveContext(db, p).trace,
    session = id()
  const first = { role: 'user' as const, text: '重要。必ず最初の原文を維持する。', context: trace, date: 1 }
  const list: Session['messages'] = [
    first,
    { role: 'assistant', date: 2, text: 'Done', revision: 1 },
    { ...first, context: { ...trace, fingerprint: 'other' }, text: 'denied' },
    { ...first, text: 'revoked' },
    { role: 'tool', text: 'old file', date: 2, files: ['unavailable'] },
  ]
  const x = handoff(list, trace, '続きを', 1)
  assert.equal(x.length, 1)
  assert.equal(x[0].instruction, first.text)
  const input = responseInput({
    model,
    effort: 'low',
    prompt: '最新の指示',
    history: x,
    network: false,
    access: 'read',
  })
  assert.deepEqual(
    input.map(v => v.role),
    ['user', 'assistant', 'user'],
  )
  assert.equal(input[0].content, first.text)
  assert.equal(input[2].content[0].text, '最新の指示')
  assert(!JSON.stringify(input).includes('denied'))
  assert(!handoff(list, { ...trace, sources: ['another'] }, '', 1).length)
  const agents = new Agents(db, () => {})
  await assert.rejects(
    agents.start({
      project: p.id,
      session,
      mode: 'chat',
      prompt: ['sk', 'proj', 'x'.repeat(26)].join('-'),
      scope: { type: 'all' },
      model: '',
      effort: 'low',
      fileIds: [],
      access: 'read',
    }),
    /キー/,
  )
  assert.equal(db.sessions(p.id).length, 0)
})
test('Local tool permissions and filesystem boundaries', async t => {
  const db = new Store(dir(t)),
    cwd = dir(t)
  const local = new LocalTools(db, cwd, new AbortController().signal, async () => false)
  assert(!toolList(false, false).some(t => t.name === 'run_full' || t.name === 'search_material'))
  await local.invoke('write_file', { name: 'demo.js', content: '1+1' }, false, false)
  assert.equal((await local.invoke('read_file', { name: 'demo.js', offset: 0 }, false, false)).text, '1+1')
  for (const name of ['../outside', 'output.json', '/tmp/test'])
    await assert.rejects(local.invoke('write_file', { name, content: 'x' }, false, false))
  fs.symlinkSync('demo.js', path.join(cwd, 'link'))
  await assert.rejects(local.invoke('read_file', { name: 'link', offset: 0 }, false, false))
  await assert.rejects(
    local.invoke('run_local', { program: 'python3', args: ['-c', 'print(1)'] }, false, false),
    /拒否/,
  )
})
test(
  'Approved local Python reads only an authorized media ID without copying or allowing writes',
  { skip: process.platform !== 'darwin' || !fs.existsSync('/opt/homebrew/bin/python3') },
  async t => {
    const root = dir(t),
      db = new Store(root),
      cwd = dir(t)
    const source = path.join(root, 'caption.srt')
    atomic(source, '1\n00:00:00,000 --> 00:00:01,000\nFILE_TEST\n')
    const { importMedia } = await import('../src/main/media')
    const asset = await importMedia(db, source)
    const signal = new AbortController().signal
    const local = new LocalTools(db, cwd, signal, async () => true, [asset.id])
    const invoke = (code: string, key = asset.id) =>
      local.invoke(
        'run_local',
        { program: 'python3', args: ['-c', 'import sys;' + code, 'asset:' + key] },
        false,
        false,
      )
    assert.match(await invoke('print(open(sys.argv[1]).read())'), /FILE_TEST/)
    await assert.rejects(invoke('print(42)', id()), /参照範囲/)
    await assert.rejects(invoke('open(sys.argv[1],"w")'), /PermissionError/)
    assert.deepEqual(fs.readdirSync(cwd), [])
    assert.equal(fs.readFileSync(db.assetPath(asset), 'utf8'), fs.readFileSync(source, 'utf8'))
  },
)

import { Client, type Turn } from '../src/main/codex'
test('通常版は旧API設定を保持したまま制作用・評価用ルートと自動切替を無効化', async t => {
  const root = dir(t)
  const prior = new Platform(root, () => {})
  prior.configure({
    ...defaultsAI,
    production: 'api',
    review: 'api',
    fallback: 'auto',
    sessions: { test: { provider: 'api' } },
  })
  const normal = new Platform(root, () => {}, undefined, undefined, true)
  assert.deepEqual(normal.info().config, defaultsAI)
  assert.throws(() => normal.configure(defaultsAI), /Codex/)
  await assert.rejects(normal.test(), /Codex/)
  assert.equal(new Platform(root, () => {}).settings.production, 'api')
  const db = new Store(root)
  assert.equal(db.prefs.fullAccess, true)
  db.savePrefs({ ...db.prefs, fullAccess: false, guided: true })
  assert.equal(new Store(root).prefs.fullAccess, false)
  assert.equal(new Store(root).prefs.guided, true)
})

test('同一ターンの指示のみ記録しrender:trueでも編集のみ。解除はフルアクセスだけ停止', async t => {
  const db = new Store(dir(t)),
    project = db.save(newProject('Test'), '', true).id,
    session = id()
  const agents = new Agents(db, () => {})
  agents.mayUseFull = () => true
  const client = Object.assign(Object.create(Client.prototype), {
    thread: 'A',
    turn: 'B',
    close() {},
    rpc: async (method: string, args: any) => {
      assert.equal(method, 'turn/steer')
      assert.deepEqual(args, {
        threadId: 'A',
        expectedTurnId: 'B',
        input: [{ type: 'text', text: '青に', text_elements: [] }],
      })
      return { turnId: 'B' }
    },
  })
  t.mock.method(Runtime.prototype, 'init', async function (this: Runtime) {
    Object.assign(this, { client })
  })
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.equal(o.access, 'full')
    assert.match(o.instructions!, /Metal/)
    const key = agents.tasks()[0].id
    const req = { project, session, text: '青に' }
    await assert.rejects(async () => agents.control(key, 'steer', { ...req, session: id() }), /生成中/)
    await agents.control(key, 'steer', req)
    client.turn = ''
    await assert.rejects(async () => agents.control(key, 'steer', req), /生成中/)
    return {
      model: 'test',
      effort: 'low',
      images: [],
      text: JSON.stringify({
        answer: '完了',
        render: true,
        ops: [{ op: 'add', kind: 'text', track: 0, start: 0, len: 60, p: { text: '青' } }],
      }),
    }
  })
  let called = false
  Object.assign(agents, {
    onRender() {
      called = true
    },
  })
  const r = await agents.start({
    project,
    session,
    mode: 'direct',
    prompt: 'タイトル',
    scope: { type: 'all' },
    model: 'test',
    effort: 'low',
    fileIds: [],
    access: 'full',
    auto: true,
  })
  assert.equal(active(r.doc).clips.length, 1)
  assert.equal(called, false)
  assert.equal(db.jobs.length, 0)
  assert.deepEqual(
    db
      .sessions(project)[0]
      .messages.filter(m => m.role === 'user')
      .map(m => m.text),
    ['タイトル', '青に'],
  )
  let n = 0
  for (const full of [true, false])
    agents.running.set(id(), {
      client: {
        full,
        stop() {
          n += full ? 1 : 10
        },
      },
    } as any)
  await agents.revokeFull()
  assert.equal(n, 1)
})
