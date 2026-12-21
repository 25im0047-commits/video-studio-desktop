import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { active, id, newProject, duration } from '../src/shared/model'
import { canCompare, holdForProposal, materialPrompt, planFirst } from '../src/shared/creative'
import { Store } from '../src/main/store'
import { Agents, type Request } from '../src/main/agent'
import { Runtime } from '../src/main/runtime'
import type { Turn, Client } from '../src/main/codex'
import { canUnderscore, design, selectedNote, underscore } from '../src/main/director'

function photo(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-director-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const db = new Store(root),
    agents = new Agents(db, () => {})
  const project = db.save(newProject('制作', 720, 1280, 30), '', true).id
  const request: Request = {
    project,
    session: id(),
    mode: 'direct',
    access: 'workspace',
    scope: { type: 'all' },
    fileIds: ['picture'],
    prompt: 'この商品のかっこいい広告作って 無音',
    model: '',
    effort: '',
  }
  db.book.assets.picture = {
    kind: 'image',
    name: 'A.jpg',
    bytes: 1,
    date: 1,
    id: 'picture',
    ext: 'jpg',
    w: 720,
    h: 900,
  }
  db.management.scoped(project, 'ai', () => db.management.register(db.book.assets.picture))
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
  return { agents, request, db, project }
}
const ok = (text: string) => ({ text, thread: '', model: 'mock', effort: '', images: [] })
test('An edit must not bypass an explicit proposal, approval or no-production instruction', () => {
  for (const q of [
    '提案だけお願い',
    '承認まで作らないで',
    '広告を作って。まずは企画だけ',
    'まず構成案を出して',
    '勝手に編集しないで',
    '動画を作って。実装はまだ',
    'plan only',
    'don’t edit'.replace('’', "'"),
    'wait for my approval',
  ]) {
    assert.ok(holdForProposal(q), q)
    assert.equal(planFirst(q, 'direct', { type: 'all' }, 0, 2), false)
  }
  for (const q of [
    '素材でいい感じにして',
    '短めに作って',
    'なんか作って',
    'この写真を動画に',
    'おまかせ',
    '提案から制作まで任せる',
    '解説動画を作って',
    'make a commercial',
  ]) {
    assert.equal(planFirst(q, 'direct', { type: 'all' }, 0, 1), true, q)
    assert.equal(canCompare(q, 'plan', { type: 'all' }, 0, 1), false)
    assert.equal(canCompare(q, 'direct', { type: 'selection' }, 0, 1), false)
    assert.equal(planFirst(q, 'direct', { type: 'all' }, 1, 2), false)
  }
  for (const q of [
    '承認した制作案をもとに制作してください。\n広告を作って',
    'Produce the video using the approved plan.\ncreate a video',
    '編集方法を教えて',
    '動画作れる？',
    '作業を再開して',
  ])
    assert.equal(planFirst(q, 'direct', { type: 'scene' }, 0, 1), false)
})
test('No-network ad comparisons create no media, work tree or session until a single verified choice', async t => {
  const { agents, request, db, project } = photo(t)
  t.mock.method(Runtime.prototype, 'init', async () => assert.fail('writer started'))
  t.mock.method(Runtime.prototype, 'adDirection', async () => assert.fail('planner started'))
  const r = { ...request, localAd: true }
  const initial = JSON.stringify(db.get(project)),
    available = Object.keys(db.book.assets)
  const { preview } = await agents.start({ ...r, compare: true })
  assert.equal(preview.options.length, 3)
  assert.equal(new Set(preview.options.map((p: any) => p.name)).size, 3)
  assert.equal(
    new Set(preview.sequences.map((p: any) => JSON.stringify(p.markers.map((m: any) => m.f)))).size,
    3,
  )
  for (const s of preview.sequences) {
    assert.equal(duration(s), 450)
    assert.ok(s.clips.every((c: any) => c.kind !== 'audio' && c.kind !== 'model'))
  }
  assert.equal(preview.source, 'local')
  assert.equal(JSON.stringify(db.get(project)), initial)
  assert.equal(db.sessions(project).length, 0)
  assert.equal(db.jobs.length, 0)
  assert.deepEqual(Object.keys(db.book.assets), available)
  assert.ok(!fs.readdirSync(db.path('cache')).some(k => k.startsWith('concept-')))
  const choose = { ...r, choice: { token: preview.token, index: 1 } }
  for (const patch of [
    { session: id() },
    { localAd: false },
    { prompt: 'この広告を作って' },
    { access: 'read' },
    { head: 8 },
    { mode: 'plan' },
    { choice: { token: preview.token, index: 3 } },
  ]) {
    await assert.rejects(agents.start({ ...choose, ...patch } as Request), /比較/)
  }
  const result = await agents.start(choose)
  assert.equal(result.production.automatic, false)
  assert.equal(result.production.selected.name, preview.options[1].name)
  assert.deepEqual(
    active(result.doc).markers.map((m: any) => m.f),
    preview.sequences[1].markers.map((m: any) => m.f),
  )
  assert.equal(db.jobs.length, 0)
  await assert.rejects(agents.start(choose), /比較/)
})
test('New versions, cancellation, timeout and dismissed proposals invalidate the choice without editing', async t => {
  const { agents, request, db, project } = photo(t)
  const r = { ...request, localAd: true }
  const run = async () => {
    const { preview } = await agents.start({ ...r, compare: true })
    return { ...r, choice: { token: preview.token, index: 0 } }
  }
  const first = await run()
  agents.discard(first.choice.token)
  await assert.rejects(agents.start(first), /比較/)
  const second = await run()
  db.save({ ...db.get(project), name: '別の版' }, '変更')
  await assert.rejects(agents.start(second), /比較/)
  const third = await run()
  const now = Date.now()
  const mock = t.mock.method(Date, 'now', () => now + 31 * 60000)
  await assert.rejects(agents.start(third), /比較/)
  mock.mock.restore()
  t.mock.method(Runtime.prototype, 'adDirection', async function (this: Runtime) {
    this.stop()
    return ok('{}')
  })
  await assert.rejects(agents.start({ ...request, compare: true }))
  assert.equal(db.sessions(project).length, 0)
  assert.equal(active(db.get(project)).clips.length, 0)
  assert.ok(!fs.readdirSync(db.path('cache')).some(k => k.startsWith('concept-')))
})
test('Vague and attachment-only direct editing plans before the writer and forwards one structured idea', async t => {
  const { agents, request, db, project } = photo(t)
  const events: string[] = []
  t.mock.method(Runtime.prototype, 'init', async () => {})
  t.mock.method(Runtime.prototype, 'planning', async (o: Turn) => {
    assert.equal(o.network, false)
    assert.equal(o.ephemeral, true)
    assert.equal(o.access, 'read')
    assert.equal(o.attachments?.length, 1)
    events.push('plan')
    return ok(
      JSON.stringify({
        recommended: 1,
        reason: '色と動きが主役',
        options: ['影の入り口', '音と緑', '午後の庭'].map(name => ({
          name,
          audience: '初めて見る人',
          idea: '光の変化を追う',
          look: '淡い緑',
          sound: '短い拍',
          beats: [name, '葉を見せる', '空を見上げる'].map(action => ({ file: 0, action })),
        })),
      }),
    )
  })
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.ok(o.prompt.includes('音と緑'))
    assert.ok(!o.prompt.includes('影の入り口'))
    assert.ok(o.prompt.includes(materialPrompt))
    events.push('write')
    return ok(
      JSON.stringify({
        answer: '作成',
        ops: [{ op: 'add', kind: 'image', asset: 'picture', start: 0, len: 60, track: 0 }],
      }),
    )
  })
  const result = await agents.start({ ...request, prompt: '' })
  assert.deepEqual(events, ['plan', 'write'])
  assert.equal(result.production.source, 'codex')
  assert.equal(active(db.get(project)).clips.length, 1)
  assert.equal(
    db.sessions(project)[0].messages.find(m => m.role === 'assistant')?.production?.selected.name,
    '音と緑',
  )
  assert.equal(db.jobs.length, 0)
})
test('Explicit proposals and approved work do not replan. A selected idea is reused without a new writer during comparison', async t => {
  const { agents, request, db, project } = photo(t)
  const calls: string[] = []
  t.mock.method(Runtime.prototype, 'init', async () => {
    calls.push('init')
  })
  t.mock.method(Runtime.prototype, 'planning', async () => {
    calls.push('plan')
    return ok('{}')
  })
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    calls.push(o.access)
    if (o.access === 'read') return ok('提案です')
    return ok(JSON.stringify({ ops: [], answer: '編集しました' }))
  })
  await agents.start({ ...request, prompt: '動画の提案だけお願い' })
  await agents.start({ ...request, prompt: '承認した制作案をもとに制作してください。\n短い動画を作って' })
  assert.deepEqual(calls, ['init', 'read', 'init', 'workspace'])
  calls.length = 0
  const r = { ...request, prompt: '解説動画を作って 12秒' }
  const { preview } = await agents.start({ ...r, compare: true })
  assert.deepEqual(calls, ['plan'])
  const result = await agents.start({ ...r, choice: { token: preview.token, index: 2 } })
  assert.deepEqual(calls, ['plan', 'init', 'workspace'])
  assert.equal(result.production.selected.name, preview.options[2].name)
  assert.equal(result.production.selected.seconds, 12)
  assert.equal(db.jobs.length, 0)
  assert.equal(active(db.get(project)).clips.length, 0)
})
test('Invalid director data is never passed to the editor and local options vary by purpose', () => {
  const names = new Set<string>()
  for (const q of [
    'サービスの紹介動画',
    '解説動画',
    '一人称のリアルな映像',
    '商品CM',
    '写真でなんか作って',
  ]) {
    const d = design(q, [], JSON.stringify({ recommended: 0, ops: [{ op: 'remove' }], options: [] }))
    assert.equal(d.source, 'local')
    assert.ok(!JSON.stringify(d).includes('remove'))
    assert.equal(new Set(d.options.map(v => v.beats[0].action)).size, 3)
    names.add(d.options[0].name)
  }
  assert.equal(names.size, 5)
})

test('A change of mind after approving a proposal wins and a plan then make request can proceed', () => {
  const approval =
    '承認した制作案をもとに制作してください。\n\n以前の依頼は提案だけ。今回は朝日から始める。'
  const original = approval.split('\n\n')[1]
  assert.equal(holdForProposal(approval, { original, instructions: '' }), false)
  assert.equal(
    holdForProposal('承認した制作案をもとに制作してください。\n\n今回は提案だけ。編集しないで'),
    true,
  )
  assert.equal(holdForProposal(approval + '\n編集しないで', { original, instructions: '' }), true)
  assert.equal(
    holdForProposal(approval + '\n\n追加の指示を優先してください。\n今回は提案だけ', {
      original,
      instructions: '今回は提案だけ',
    }),
    true,
  )
  assert.equal(holdForProposal(approval + '\n\n追加の指示を優先してください。\n今回は提案だけ'), true)
  assert.equal(
    holdForProposal(
      'Produce the video using the approved plan.\n\nShot 1\n\nPrioritize these revisions.\nDon’t edit yet',
    ),
    true,
  )
  for (const text of [
    'まず企画してから制作まで任せます',
    'まず構成案を考えてから制作して',
    '提案から制作までお願い',
  ]) {
    assert.equal(holdForProposal(text), false, text)
  }
})

test('Only an exact approval of the latest saved proposal can quote the earlier stop instruction', async t => {
  const { agents, request, db, project } = photo(t)
  const original = '依頼は提案だけ。場面は花畑です。'
  const prompt = '承認した制作案をもとに制作してください。\n\n' + original
  const calls: string[] = []
  t.mock.method(Runtime.prototype, 'init', async () => {})
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    calls.push(o.access)
    return ok(o.access === 'read' ? original : JSON.stringify({ ops: [], answer: '編集済み' }))
  })
  await agents.start({ ...request, prompt: '提案だけ' })
  const latest = () => db.sessions(project)[0].messages.at(-1)!.requestId!
  const first = latest()
  await agents.start({ ...request, prompt })
  await agents.start({ ...request, prompt, approvedProposal: { requestId: first, instructions: '' } })
  const revision = '今は編集しないで'
  await agents.start({
    ...request,
    prompt: prompt + '\n\n追加の指示を優先してください。\n' + revision,
    approvedProposal: { requestId: latest(), instructions: revision },
  })
  assert.deepEqual(calls, ['read', 'read', 'read', 'read'])
  await agents.start({ ...request, prompt, approvedProposal: { requestId: latest(), instructions: '' } })
  assert.equal(calls.at(-1), 'workspace')
})
test('The restricted planner drops writer capabilities, checks revocation and closes once on cancellation or timeout', async t => {
  const { db, project } = photo(t)
  const task = {
    id: id(),
    session: id(),
    project,
    status: 'running',
    message: '',
    date: 0,
    kind: 'direct',
    preview: true,
  }
  const options: Turn = {
    model: 'test',
    effort: 'high',
    prompt: 'X',
    network: true,
    thread: 'prior',
    access: 'full',
    onThread: () => assert.fail('unexpected thread'),
  }
  for (const mode of ['ok', 'timeout', 'abort', 'revoke', 'bad-init']) {
    let closes = 0,
      calls = 0,
      consent = true
    class Planner extends Runtime {
      protected planningTimeout = 35
      protected openPlanner() {
        return {
          init: async () => {
            if (mode === 'bad-init') throw Error('init failed')
          },
          run: async (o: Turn) => {
            calls++
            assert.equal(o.network, false)
            assert.equal(o.access, 'read')
            assert.ok(o.ephemeral)
            assert.equal(o.thread, undefined)
            assert.equal(o.onThread, undefined)
            if (mode === 'revoke') consent = false
            if (mode === 'abort') this.stop()
            if (mode === 'abort' || mode === 'timeout') return new Promise<never>(() => {})
            return ok('concept')
          },
          close: () => {
            closes++
          },
        } as Pick<Client, 'init' | 'run' | 'close'>
      }
    }
    const c = new Planner(db, { ...task }, db.root, () => {})
    const result = c.planning({
      ...options,
      validate: () => {
        if (!consent) throw Error('revoked')
      },
    })
    if (mode === 'ok') assert.equal((await result).text, 'concept')
    else
      await assert.rejects(
        result,
        mode === 'revoke'
          ? /revoked/
          : mode === 'timeout'
            ? /制限時間/
            : mode === 'bad-init'
              ? /init failed/
              : /停止|abort/i,
      )
    assert.equal(calls, mode === 'bad-init' ? 0 : 1)
    assert.equal(closes, 1)
  }
})

test('A double choice and a queued outdated preview cannot modify a later version', async t => {
  const { agents, request, db, project } = photo(t)
  const local = { ...request, localAd: true }
  const { preview } = await agents.start({ ...local, compare: true })
  agents.paused = true
  const chosen = { ...local, choice: { index: 1, token: preview.token } }
  const pending = agents.start(chosen)
  await assert.rejects(agents.start(chosen), /実行中|比較/)
  db.save({ ...db.get(project), name: '手動で新しい版' }, '手動変更')
  agents.control('', 'resume')
  await assert.rejects(pending, /比較|変わりました/)
  assert.equal(db.projects().length, 1)
  assert.equal(active(db.get(project)).clips.length, 0)
  assert.equal(db.jobs.length, 0)
})

test('An instruction received during planning is transferred to the production turn and saved once', async t => {
  const { agents, request, db, project } = photo(t)
  const update = 'タイトルは雪。無音でお願いします'
  t.mock.method(Runtime.prototype, 'init', async () => {})
  t.mock.method(Runtime.prototype, 'planning', async () => {
    const task = [...agents.running.keys()][0]
    await agents.control(task, 'steer', { project, session: request.session, text: update })
    return ok('{}')
  })
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.ok(o.prompt.endsWith(update))
    assert.ok(!o.prompt.includes('アプリで編集可能な伴奏'))
    return ok(
      JSON.stringify({
        answer: '編集',
        ops: [{ op: 'add', kind: 'image', track: 0, len: 450, asset: 'picture' }],
      }),
    )
  })
  const result = await agents.start({ ...request, prompt: 'なんか作って' })
  assert.ok(!active(result.doc).clips.some(c => c.kind === 'audio'))
  assert.equal(db.sessions(project)[0].messages.filter(m => m.text === update).length, 1)
})

test('A no-music revision accepted by the active writer also stops the later local accompaniment', async t => {
  const { agents, request, db, project } = photo(t)
  const update = 'BGMなしで'
  let sent = 0
  t.mock.method(Runtime.prototype, 'init', async function (this: Runtime) {
    Reflect.set(this, 'client', {
      steer: async (text: string) => {
        assert.equal(text, update)
        sent++
      },
      close() {},
    })
  })
  t.mock.method(Runtime.prototype, 'planning', async () => ok('{}'))
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.match(o.prompt, /アプリで編集可能な伴奏/)
    const task = [...agents.running.keys()][0]
    await agents.control(task, 'steer', { project, session: request.session, text: update })
    return ok(
      JSON.stringify({
        answer: '編集',
        ops: [{ op: 'add', kind: 'image', track: 0, len: 450, asset: 'picture' }],
      }),
    )
  })
  const result = await agents.start({ ...request, prompt: 'なんか作って' })
  assert.equal(sent, 1)
  assert.ok(!active(result.doc).clips.some(c => c.kind === 'audio'))
  assert.equal(db.sessions(project)[0].messages.filter(m => m.text === update).length, 1)
})
test('When the user stops production during planning, do not run a writer or apply changes', async t => {
  const { agents, request, db, project } = photo(t)
  const run = t.mock.method(Runtime.prototype, 'run', async () => ok('unexpected'))
  t.mock.method(Runtime.prototype, 'init', async () => {})
  t.mock.method(Runtime.prototype, 'planning', async () => {
    const task = [...agents.running.keys()][0]
    await assert.rejects(
      Promise.resolve(
        agents.control(task, 'steer', { project, session: request.session, text: 'やっぱり提案だけ' }),
      ),
      /停止/,
    )
    return ok('{}')
  })
  await assert.rejects(agents.start({ ...request, prompt: 'なんか作って' }))
  assert.equal(run.mock.callCount(), 0)
  assert.equal(active(db.get(project)).clips.length, 0)
})
test('A conditional underscore respects source audio, silence and user-supplied content', t => {
  const { db } = photo(t)
  const image = db.book.assets.picture
  const plan = selectedNote(design('なんか作って', [image]))
  assert.equal(canUnderscore('なんか作って', [image], plan), true)
  for (const s of [
    'BGMは自分で入れます',
    '写真だけ',
    '音楽は不要',
    '無音',
    '映像だけ',
    '原音を生かして',
    'do not add sound',
  ])
    assert.equal(canUnderscore(s, [image], plan), false, s)
  assert.equal(canUnderscore('なんか作って', [{ ...image, kind: 'video' }], plan), false)
  assert.equal(underscore(plan, 3).length, 3 * 44100 * 2 + 44)
  const notes = (sound: string) => underscore({ ...plan, selected: { ...plan.selected, sound } }, 3)
  assert.notDeepEqual(notes('静かなピアノの単音'), notes('静かなピアノにクリック音'))
  assert.deepEqual(notes('静かなピアノの単音'), notes('静かなピアノの単音'))
})
test('A source which has disappeared cannot generate a blank ad', async t => {
  const { agents, request, db, project } = photo(t)
  fs.unlinkSync(db.assetPath(db.book.assets.picture))
  await assert.rejects(agents.start({ ...request, localAd: true }), /写真を読み込めません/)
  assert.equal(active(db.get(project)).clips.length, 0)
})
