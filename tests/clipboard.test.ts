import assert from 'node:assert/strict'
import test from 'node:test'
import { active, clip, newProject, newSeq, parseProject } from '../src/shared/model'
import { pasteClips, captureClips } from '../src/shared/clipboard'
import { cutFor } from '../src/shared/transition'
function example() {
  const source = newSeq(1920, 1080, 60),
    c = clip(source, 'text', source.tracks[0].id, 95)
  c.len = 80
  c.keys.x = [
    { f: 0, v: 100, e: 'linear' },
    { f: 60, v: 400, e: 'in' },
  ]
  c.group = 'intro'
  const b = clip(source, 'code', source.tracks[2].id, 125)
  b.len = 120
  b.group = 'intro'
  source.clips = [c, b]
  return source
}
test('複数レイヤーのコピーはレイヤー間隔、秒数、キー、コード座標、グループを保つ', () => {
  const src = example(),
    snapshot = structuredClone(src),
    dest = newProject('Half', 960, 540, 30),
    s = active(dest)
  const selection = captureClips(src, src.clips)!
  src.clips[0].len = 1
  const keys = pasteClips(s, selection, s.tracks[2].id, 100)
  assert.equal(s.tracks.length, 5)
  assert.deepEqual(
    s.clips.map(c => c.id),
    keys,
  )
  const [a, b] = s.clips
  assert.equal(a.start, 100)
  assert.equal(a.len, 40)
  assert.equal(b.start, 115)
  assert.equal(b.len, 60)
  assert.equal(a.track, s.tracks[2].id)
  assert.equal(b.track, s.tracks[4].id)
  assert.equal(a.keys.x[1].v, 200)
  assert.equal(a.keys.x[1].f, 30)
  assert.deepEqual(b.codeSpace, { w: 1920, h: 1080, fps: 60 })
  assert.equal(a.group, b.group)
  assert.ok(a.group && a.group !== 'intro')
  pasteClips(s, selection, s.tracks[0].id, 350)
  assert.notEqual(a.group, s.clips[2].group)
  assert.deepEqual(
    selection.source.clips.map(c => c.len),
    snapshot.clips.map(c => c.len),
  )
  parseProject(dest)
})
test('貼り付け範囲にロックがあれば一部だけを追加しない', () => {
  const src = example(),
    dest = newSeq()
  dest.tracks[2].locked = true
  const before = structuredClone(dest)
  assert.throws(() => pasteClips(dest, captureClips(src, src.clips)!, dest.tracks[0].id, 0), /ロック/)
  assert.deepEqual(dest, before)
})
test('元の映像を含む切り替えの貼り付け先は新しいトラックを参照する', () => {
  const src = newSeq()
  const a = clip(src, 'shape', src.tracks[1].id, 0),
    b = clip(src, 'text', a.track, 60),
    fx = clip(src, 'transition', src.tracks[0].id, 52)
  a.len = 60
  fx.len = 16
  Object.assign(fx.p, { between: true, transitionTrack: a.track })
  src.clips = [a, b, fx]
  const dest = newSeq()
  pasteClips(dest, captureClips(src, src.clips, a.track)!, dest.tracks[3].id, 11)
  const pair = cutFor(dest, dest.clips[2])
  assert.equal(pair?.at, 71)
  assert.equal(pair?.track, dest.tracks[3].id)
  assert.equal(dest.clips[2].track, dest.tracks[2].id)
})
