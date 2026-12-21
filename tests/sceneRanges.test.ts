import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newProject, active, clip } from '../src/shared/model'
import { sceneRanges } from '../src/main/sceneRanges'
test('preview segments start at playhead, wrap and invalidate just changed visuals', () => {
  const s = active(newProject('preview', 1920, 1080, 60))
  for (let i = 0; i < 9; i++) s.clips.push({ ...clip(s, 'code', s.tracks[0].id, i * 600), len: 600 })
  const prior = sceneRanges(s, 4801)
  assert.equal(prior.length, 18)
  assert.equal(prior[0].start, 4800)
  s.clips[0].code = 'changed'
  const after = sceneRanges(s, 4801)
  assert.deepEqual(
    after.filter((v, i) => v.key !== prior[i].key).map(v => v.start),
    [0, 300],
  )
  s.bg = '#aaaaaa'
  assert.notEqual(sceneRanges(s, 4801)[0].key, after[0].key)
  s.clips = []
  assert.deepEqual(sceneRanges(s, 0), [])
})
