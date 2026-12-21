import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clip, newSeq } from '../src/shared/model'
import { addCut, findCut, picturePlan } from '../src/shared/transition'

test('切り替えは同じトラックの隣接クリップだけを合成する。長さと音声を維持し、境界がなくなれば無効になる', () => {
  const s = newSeq(640, 360, 30)
  const a = clip(s, 'shape', s.tracks[2].id, 0),
    b = clip(s, 'text', s.tracks[2].id, 18),
    audio = clip(s, 'audio', s.tracks[3].id, 0)
  a.len = 18
  b.len = 3
  s.clips.push(a, b, audio)
  const pair = findCut(s, 17, 1)!
  assert.equal(pair.at, 18)
  assert.equal(findCut(s, 11, 1), undefined)
  const e = addCut(s, pair, 'fade')
  assert.equal(e.len, 14)
  assert.equal(e.start, 7)
  assert.equal(addCut(s, pair, 'slide').id, e.id)
  assert.equal(s.clips.length, 4)
  const plan = picturePlan(s, 18)
  assert.deepEqual(
    plan.map(c => c.clip.id),
    [audio.id, a.id, b.id],
  )
  assert.deepEqual(
    plan.map(c => c.frame),
    [18, 17, 18],
  )
  assert.equal(picturePlan(s, 20)[2].join!.progress, 1)
  assert.equal(picturePlan(s, 7)[2].join!.progress, 0)
  e.locked = true
  assert.throws(() => addCut(s, pair, 'glow'))
  e.locked = false
  s.tracks.find(t => t.id === e.track)!.hidden = true
  assert.equal(picturePlan(s, 18).length, 2)
  b.start = 20
  s.tracks.find(t => t.id === e.track)!.hidden = false
  assert.equal(picturePlan(s, 18).length, 1)
})
