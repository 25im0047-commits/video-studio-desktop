import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { region, toggleFace } from '../src/render/surface'
test('STL相当の頂点重複とUV分割。直角の境を越えず、角度指定で全体に拡張する', () => {
  for (const g of [new T.BoxGeometry(), new T.BoxGeometry().toNonIndexed()]) {
    assert.deepEqual(region(g, 0, 0), [0, 1])
    assert.equal(region(g, 7, 45).length, 2)
    assert.equal(region(g, 1, 91).length, 12)
    assert.deepEqual(region(g, -1, 180), [])
  }
})
test('座標の一点だけで接する別面、非多様体エッジ、離れた面に広がらない', () => {
  const g = new T.BufferGeometry()
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      [
        0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1, 0, 1, 2, 0,
        2, 2, 0, 9, 9, 0, 9, 10, 0, 10, 10, 0,
      ],
      3,
    ),
  )
  assert.deepEqual(region(g, 1, 180), [1])
  assert.deepEqual(toggleFace([1, 2], 1, true), [2])
  assert.deepEqual(toggleFace([1, 2], 3, true), [3, 1, 2])
  assert.deepEqual(toggleFace([1, 2], 3, false), [3])
})
