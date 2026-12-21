import { test } from 'node:test'
import assert from 'node:assert/strict'
import { width, height, sceneWarnings, samples, compareFrames } from '../src/main/sceneMotion'
const n = width * height
const noise = Buffer.alloc(n)
let seed = 314
for (let i = 0; i < n; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  noise[i] = seed >>> 24
}
function move(x: number, split = false) {
  return Buffer.from(noise.map((_, i) => noise[(i + n - (split && i % width < width / 2 ? -x : x)) % n]))
}
test('同じ方向への平行移動と別方向の移動を区別する', () => {
  assert.equal(compareFrames(noise, move(2)).uniformTranslation, true)
  assert.equal(compareFrames(noise, move(2, true)).uniformTranslation, false)
  assert.match(sceneWarnings([noise, move(2), move(4)], true).join(), /視差/)
  assert.deepEqual(sceneWarnings([noise, move(2, true), move(4, true)], true), [])
})
test('定点、静止、露出、デコード不足を区別する', () => {
  const same = [noise, noise, noise]
  assert.deepEqual(sceneWarnings(same, false), [])
  assert.match(sceneWarnings(same, true).join(), /動きがほぼ/)
  assert.match(sceneWarnings([Buffer.alloc(n), Buffer.alloc(n, 255)], true).join(), /白飛び.*黒つぶれ/)
  assert.match(sceneWarnings(samples(Buffer.alloc(n - 1)), true).join(), /不足/)
})
