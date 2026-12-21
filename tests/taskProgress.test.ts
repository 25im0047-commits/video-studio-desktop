import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trackTask, progressAt } from '../src/ui/taskProgress'

const task = {
  project: 'a',
  session: 'chat',
  kind: 'direct',
  id: 'run',
  date: 1,
  message: '接続中',
  status: 'running',
}
test('queue time is not production time and a new run in the same chat starts fresh', () => {
  const waiting = trackTask({ ...task, status: 'waiting' }, undefined, 0, 1)
  assert.equal(progressAt(waiting, 70000).percent, undefined)
  const first = trackTask(task, waiting, 0, 70000)
  assert.equal(progressAt(first, 70000).percent, 5)
  const next = trackTask({ ...task, id: 'new' }, first, 0, 150000)
  assert.equal(progressAt(next, 150000).percent, 5)
})
test('task snapshot retains progress even after the stage label changes and a chat remounts', () => {
  const first = trackTask({ ...task, startedAt: 5000, message: 'Audio Studio' }, undefined, 0, 60000)
  const snapshot = trackTask(task, first, 0, 69000)
  assert.equal(snapshot.startedAt, 5000)
  const before = progressAt(first, 60000).percent
  const after = progressAt(snapshot, 69000).percent
  assert.ok(before !== undefined && after !== undefined && after >= before)
  assert.equal(progressAt(snapshot, 69000).elapsed, 64)
  assert.equal(progressAt(trackTask({ ...task, status: 'done' }, snapshot)).percent, undefined)
})
test('drawing uses frame counts, shows staleness, and waits for the final join', () => {
  const drawing = {
    ...task,
    scenery: true,
    draw: { phase: 'render' as const, saved: 12, total: 30, updated: 1, shot: 1, shots: 2, eta: 0 },
  }
  assert.equal(progressAt(drawing, 1000).percent, 40)
  assert.equal(progressAt(drawing, 35000).percent, undefined)
  drawing.draw.saved = 30
  assert.equal(progressAt(drawing, 1000).percent, 99)
  assert.equal(progressAt({ ...drawing, draw: { ...drawing.draw, phase: 'done' } }, 1000).percent, 100)
})
