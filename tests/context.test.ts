import { test, type TestContext } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { Store, atomic } from '../src/main/store'
import {
  resolveContext,
  threadFor,
  authorizeEdits,
  ensureAuthorized,
  operationalSources,
} from '../src/main/context'
import { handoff } from '../src/main/handoff'
import {
  changeMemory,
  changeNote,
  collectMemory,
  enableSectionLearning,
  references,
} from '../src/main/knowledge'
import { active, clip, id, newProject, type Session } from '../src/shared/model'
import { baseContext } from '../src/shared/management'
import { importMedia } from '../src/main/media'
import { prepareChanges } from '../src/shared/scope'

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-context-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const db = new Store(dir),
    m = db.management
  const add = (name: string, section?: string) => {
    const d = db.save(newProject(name), '', true)
    if (section) m.move(d.id, section)
    return d
  }
  const media = (p: string, name: string, bytes?: string) => {
    const f = path.join(dir, id() + '.srt')
    atomic(f, bytes || name)
    return m.scoped(p, 'ai', () => importMedia(db, f, [], { name, note: name + '-memo' }))
  }
  const say = (p: string, ...lines: string[]) =>
    db.updateSession(p, {
      id: id(),
      name: 'chat',
      messages: lines.map(text => ({ role: 'user', text, date: Date.now(), mode: 'direct' })),
    })
  const a = m.section('create', { value: { name: 'アトリエ', rules: 'KITE-93111' } }).sections[0]
  const b = m.section('create', { value: { name: '事務室', rules: 'TIDE-73811' } }).sections[1]
  const p = add('A', a.id),
    q = add('B', b.id)
  return { dir, db, m, add, a, b, p, q, media, say }
}
test('完全新規、継承、個別指定で許可済み情報だけを組み立て、別作品の会話・素材・記憶は含めない', async t => {
  const { db, m, a, b, p, q, add, media, say } = fixture(t)
  const prev = add('KITE-previous', a.id),
    fresh = add('independent')
  say(prev.id, 'NEVER-RAW-MESSAGE')
  const aOnly = await media(prev.id, 'KITE-hidden')
  const shared = await media(prev.id, 'KITE-permitted')
  const bOnly = await media(q.id, 'TIDE-hidden')
  const foreign = await media(q.id, 'TIDE-permitted')
  for (const [k, v] of [
    [prev.id, shared.id],
    [q.id, foreign.id],
  ]) {
    m.share({ ids: [v], project: k, scope: 'project', action: 'section' })
  }
  changeMemory(db, { action: 'save', text: 'GLOBAL-GUIDE' })
  changeMemory(db, { action: 'save', text: 'KITE-memo', section: a.id })
  changeMemory(db, { action: 'save', text: 'TIDE-memo', section: b.id })
  const raw = (d: typeof p) => JSON.stringify(resolveContext(db, d).payload)
  const pre = raw(p)
  assert.match(pre, /KITE-permitted/)
  assert.match(pre, /KITE-previous/)
  assert.match(pre, /KITE-memo/)
  assert.match(pre, /GLOBAL-GUIDE/)
  assert.doesNotMatch(pre, /KITE-hidden|TIDE-|NEVER-RAW-MESSAGE/)
  assert(!pre.includes(aOnly.id))
  assert.doesNotMatch(raw(q), /KITE-/)
  assert.doesNotMatch(raw(fresh), /KITE-|TIDE-|GLOBAL-GUIDE/)
  assert.throws(() => resolveContext(db, p, [bOnly.id]), /添付/)
  m.setContext(p.id, { ...baseContext(), mode: 'choose', sections: [b.id] })
  assert.match(raw(p), /TIDE-permitted/)
  assert.doesNotMatch(raw(p), /TIDE-hidden|TIDE-memo|KITE-|GLOBAL-GUIDE/)
  m.setContext(p.id, { ...baseContext(), mode: 'choose', assets: [bOnly.id] })
  const x = resolveContext(db, p, [bOnly.id])
  assert.equal(x.attachments[0].id, bOnly.id)
  assert.doesNotMatch(JSON.stringify(x.payload), /TIDE-hidden-memo|TIDE-73811|KITE-|GLOBAL-GUIDE/)
  m.setContext(p.id, baseContext())
  assert.doesNotMatch(raw(p), /TIDE-|KITE-|GLOBAL-GUIDE/)
})
test('同じ素材の別名を混ぜず、処理中の共有解除、新旧セッションの混同、無許可の編集を防ぐ', async t => {
  const { dir, db, m, p, q, media } = fixture(t)
  const a = await media(p.id, 'OPEN', 'abc'),
    copy = await media(q.id, 'PRIVATE', 'abc')
  assert.equal(copy.id, a.id)
  const b = await media(q.id, 'OTHER', 'def')
  db.book.assets[b.id].kind = 'image'
  db.saveBook()
  const x = resolveContext(db, p, [a.id])
  assert.doesNotMatch(JSON.stringify(x.payload), /OTHER|PRIVATE/)
  const ops = [{ op: 'add', kind: 'image', track: 1, len: 30, start: 0, asset: b.id }]
  assert.throws(() => prepareChanges(p, ops, authorizeEdits(db, x.assets, []), { type: 'all' }))
  const s: Session = { id: id(), name: 'v', messages: [], thread: id() }
  assert.equal(threadFor(p.id, s, x.preview.fingerprint), undefined)
  s.binding = { project: p.id, session: s.id, thread: s.thread!, fingerprint: x.preview.fingerprint }
  assert.equal(threadFor(q.id, s, x.preview.fingerprint), undefined)
  assert.equal(threadFor(p.id, s, x.preview.fingerprint), s.thread)
  assert.equal(threadFor(p.id, { ...s, id: id() }, x.preview.fingerprint), undefined)
  db.updateSession(p.id, s)
  m.setContext(p.id, baseContext())
  assert.throws(() => ensureAuthorized(db, p, [a.id], x), /変わりました/)
  m.setContext(p.id, { ...baseContext(), mode: 'inherit' })
  const next = new Store(dir)
  assert.equal(
    threadFor(p.id, next.sessions(p.id)[0], resolveContext(next, p).preview.fingerprint),
    undefined,
  )
  const y = resolveContext(db, p, [a.id])
  m.share({ ids: [a.id], project: q.id, scope: 'project', action: 'unproject', target: p.id })
  assert.throws(() => ensureAuthorized(db, p, [a.id], y))
  assert.throws(() => resolveContext(db, p, [a.id]))
})
test('ブランドの依存ファイルと現行の使用素材を維持し、選択外のプリセットを参照しない', async t => {
  const { db, m, p, q, media } = fixture(t)
  const a = await media(p.id, 'logo'),
    b = await media(q.id, 'inner')
  db.book.assets[a.id].kind = 'image'
  db.book.assets[b.id].kind = 'image'
  db.book.assets[a.id].companions = [b.id]
  db.saveBook()
  const brand = db.entry({
    id: id(),
    name: 'color',
    type: 'brand',
    data: { logo: a.id },
    date: 1,
    version: 0,
  })
  const s = active(p)
  const preset = m.scoped(q.id, 'entry', () =>
    db.entry({
      id: id(),
      name: 'DO-NOT-PASS',
      type: 'preset',
      data: clip(s, 'image', s.tracks[0].id, 0, a),
      version: 0,
      date: 2,
    }),
  )
  const x = resolveContext(db, { ...p, brand: brand.id })
  assert.equal(x.preview.files.length, 2)
  assert(x.assets[b.id])
  assert.doesNotMatch(JSON.stringify(x.payload), /DO-NOT-PASS|inner-memo/)
  m.setContext(p.id, { ...baseContext(), mode: 'choose', entries: [preset.id] })
  assert(resolveContext(db, p).preview.entries.some(e => e.id === preset.id))
})
test('削除済み候補が戻らず、一度きりの背景色や台本が全体の好みに昇格しない', t => {
  const { db, add, say } = fixture(t)
  const first = add('初回'),
    second = add('シリーズ2'),
    third = add('シリーズ3')
  const request = '字幕を大きくして'
  say(first.id, '今回の背景をピンクにして', request, request)
  changeNote(db, {
    project: first.id,
    action: 'save',
    kind: 'script',
    text: '今後はBGMを下げて。登場人物はナギ。',
  })
  assert.equal(collectMemory(db, true).memories.length, 0)
  say(second.id, request)
  const pending = collectMemory(db, true).memories[0]
  assert.equal(pending.status, 'pending')
  assert.equal(pending.origin, 'inferred')
  assert.equal(pending.sources.length, 2)
  assert.doesNotMatch(pending.text, /ピンク|ナギ|BGM/)
  say(third.id, request)
  const automatic = collectMemory(db, true).memories[0]
  assert.equal(automatic.automatic, true)
  assert.equal(automatic.status, 'active')
  say(third.id, '字幕を小さく')
  assert.equal(collectMemory(db, true).memories[0].status, 'off')
  changeMemory(db, { action: 'remove', id: pending.id })
  assert.deepEqual(collectMemory(db, true).memories, [])
})
test('明示・課題解決の出典を残し、承認前・無効・削除済みの知見を入力から外す', t => {
  const { db, m, p, q, say } = fixture(t)
  say(p.id, '今後は字幕を大きくしてください')
  changeNote(db, {
    action: 'save',
    project: p.id,
    kind: 'solution',
    text: '字幕の画面外を解消。非公開のヒント。',
  })
  const next = collectMemory(db)
  assert.equal(next.memories.length, 2)
  const item = next.memories.find(v => v.origin === 'technique')!
  assert.deepEqual(item.sources, [p.id])
  assert.doesNotMatch(item.text, /非公開/)
  assert.equal(resolveContext(db, p).preview.memories.length, 0)
  changeMemory(db, { action: 'approve', id: item.id })
  assert.equal(resolveContext(db, p).preview.memories.length, 1)
  assert.equal(resolveContext(db, q).preview.memories.length, 0)
  m.setContext(q.id, { ...baseContext(), mode: 'choose', memories: [item.id] })
  const prior = resolveContext(db, q)
  assert.equal(prior.preview.memories[0].id, item.id)
  changeMemory(db, { action: 'off', id: item.id })
  assert.throws(() => ensureAuthorized(db, q, [], prior))
  assert.equal(m.data.context[q.id].memories.length, 0)
  changeMemory(db, { action: 'remove', id: item.id })
  assert.equal(collectMemory(db).memories.length, 1)
})
test('共通ファイルは先頭の有効な出典とハッシュだけを検査し更新を検知する', t => {
  const { dir } = fixture(t)
  assert.deepEqual(operationalSources(dir), [])
  atomic(path.join(dir, 'AGENTS.md'), 'DO NOT EXPORT')
  const previous = operationalSources(dir)
  assert(!JSON.stringify(previous).includes('DO NOT EXPORT'))
  atomic(path.join(dir, 'AGENTS.override.md'), 'override')
  assert.notEqual(operationalSources(dir)[0].sha, previous[0].sha)
})

test('Section learning migrates known references, preserves compatible history and respects opt-out', t => {
  const { db, m, p, q, a, b, add, dir } = fixture(t)
  const other = add('Also A', a.id)
  const original = resolveContext(db, p)
  const text = 'この動画を参考にして https://www.youtube.com/watch?v=abc123&si=tracking'
  const session: Session = {
    id: id(),
    name: 'reference',
    messages: [
      { role: 'user', text, context: original.trace, date: 1 },
      { role: 'assistant', text: 'done', date: 2 },
      { role: 'user', text: '参考 https://example.org/unknown', date: 3 },
    ],
  }
  db.updateSession(p.id, session)
  enableSectionLearning(db)
  const after = resolveContext(db, p)
  assert.equal(m.data.memories.length, 1)
  assert.equal(m.data.memories[0].section, a.id)
  assert.equal(m.data.memories[0].text, '参考URL（ユーザー指定） https://www.youtube.com/watch?v=abc123')
  assert.equal(resolveContext(db, other).preview.memories.length, 1)
  assert.equal(resolveContext(db, q).preview.memories.length, 0)
  assert.equal(resolveContext(db, p, [], baseContext()).preview.memories.length, 0)
  assert.equal(handoff(session.messages, after.trace, '続き', p.rev, after.compatible)[0].instruction, text)
  const seen = { ...session.messages[0], context: after.trace }
  changeMemory(db, { action: 'remove', id: m.data.memories[0].id })
  assert.equal(collectMemory(db).memories.length, 0)
  const revoked = resolveContext(db, p)
  assert.equal(handoff([seen], revoked.trace, '続き', p.rev, revoked.compatible).length, 0)
  m.move(p.id, b.id)
  assert.equal(collectMemory(db).memories.length, 0)
  m.policy({ ...m.data.policy, autoMemory: false })
  const reopened = new Store(dir)
  enableSectionLearning(reopened)
  assert.equal(reopened.management.data.policy.autoMemory, false)
})
test('References exclude signed, local, credentialed and explicitly private links', () => {
  for (const url of [
    'https://localhost/path',
    'http://127.0.0.1/foo',
    'https://example.org/?token=123',
    'https://user:pass@example.org/foo',
    'https://example.org/?X-Amz-Signature=123',
  ]) {
    assert.deepEqual(references('参考にして ' + url), [])
  }
  assert.deepEqual(references('参考 https://example.org/?article=7&utm_source=ad#intro'), [
    'https://example.org/?article=7#intro',
  ])
  assert.deepEqual(references('今回だけ参考にして https://example.com/'), [])
  assert.deepEqual(references('https://example.com/movie'), ['https://example.com/movie'])
})
test('並行制作中に別作品を登録しても元の参照だけ保持し、参照の取り消しは拒否する', t => {
  const { db, m, p, a, b, add } = fixture(t)
  const sibling = add('以前の作品', a.id)
  const prior = resolveContext(db, p)
  const next = add('制作待ち')
  const queued = resolveContext(db, next)
  m.move(next.id, a.id)
  ensureAuthorized(db, next, [], queued)
  assert.equal(queued.payload.works.length, 0)
  ensureAuthorized(db, p, [], prior)
  for (let i = 0; i < 6; i++) add('追加' + i, a.id)
  ensureAuthorized(db, p, [], prior)
  assert.ok(!prior.payload.works.some(x => x.id === next.id))
  m.move(sibling.id, b.id)
  assert.throws(() => ensureAuthorized(db, p, [], prior))
  m.move(next.id, b.id)
  assert.throws(() => ensureAuthorized(db, next, [], queued))
})
