import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { route, digest, shotKey, capture, checkReview } from '../src/main/sceneReview'
import { locationWorkflow } from '../src/main/realism'

test('場所の名前に依存せず距離・物性と変形から制作条件を分ける', () => {
  const near = route({ features: ['moving', 'built', 'wet', 'custom'], nearMeters: 0.55 })
  assert.equal(near.texture, '4K')
  assert.match(near.method, /メッシュ/)
  assert.match(near.steps.join(''), /水膜/)
  assert.match(near.steps.join(''), /固定部/)
  assert.equal(route({ features: ['relief'], nearMeters: 3 }).texture, '2K')
  const far = route({ features: ['volume'], nearMeters: 80 })
  assert.equal(far.texture, '1K')
  assert.match(far.method, /地形/)
  assert.match(route({ features: ['rig'], nearMeters: 1 }).method, /Blender/)
  assert.throws(() => route({ features: [], nearMeters: -1 }))
  assert.doesNotMatch(locationWorkflow(false), /fetch_asset/)
})

test('試写・写真・材質・バイナリの変更は再確認が必要。未調査・警告未対応を保留', () => {
  const cwd = process.cwd()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-proof-'))
  try {
    process.chdir(tmp)
    const put = (f: string, x: unknown) => fs.writeFileSync(f, JSON.stringify(x))
    const shot = { name: 'lock', frames: 45, inputs: ['cam.json'] }
    const cfg = { width: 480, height: 270, fps: 30, shots: [shot] }
    put('shots.json', cfg)
    const loc = {
      subject: '閘門のハンドル',
      light: '朝の斜光と反射',
      features: ['moving', 'wet'],
      nearMeters: 1.4,
      sources: [],
      modelSearch: '手動で動く既存品は不適合',
      materialSearch: '素材は持ち込み限定',
    }
    put('lock.location.json', loc)
    const stills = ['a.jpg', 'b.jpg', 'c.jpg']
    for (const f of [
      'draw',
      'cam.json',
      'scene.metal',
      'lock.mesh',
      'color.jpg',
      'normal.jpg',
      'rough.png',
      'ref.jpg',
      ...stills,
      'proof-1.jpg',
      'motion.mp4',
    ])
      put(f, f)
    put('lock.surfaces.json', [{ maps: ['color.jpg', 'normal.jpg', 'rough.png'] }])
    const proof = (ref?: string) =>
      capture('lock', stills, 'motion.mp4', 'proof-1.jpg', ref, ['近景の確認'])
    assert.throws(() => proof(), /noReference/)
    assert.throws(() => proof('ref.jpg'), /referenceSource/)
    put('lock.location.json', { ...loc, noAssets: '手元に適合品がないため専用の形状を制作' })
    const meta = { file: 'ref.jpg', author: 'Example', url: 'https://example.org/lock', license: 'CC0' }
    put('ref.jpg.json', { ...meta, sha: 'old' })
    assert.throws(() => proof('ref.jpg'), /一致/)
    put('ref.jpg.json', { ...meta, sha: digest('ref.jpg') })
    const review = {
      proof: proof('ref.jpg'),
      defect: '輪郭の欠け',
      correction: '再メッシュ化',
      remaining: '遠景は簡略',
      near: '金属の摩耗を確認',
      motion: '視差を確認',
    }
    const key = () => shotKey(cfg, shot, digest('draw'))
    const ready = () => checkReview('lock', key())
    assert.throws(ready, /review.json/)
    put('lock.review.json', review)
    assert.throws(ready, /警告/)
    const done = { ...review, warningCheck: '目視で確認済み' }
    put('lock.review.json', done)
    assert.throws(ready, /目視/)
    put('lock.review.json', { ...done, ready: true })
    ready()
    for (const f of [
      'cam.json',
      'scene.metal',
      'draw',
      'lock.mesh',
      'normal.jpg',
      'color.jpg',
      'rough.png',
      'ref.jpg',
      'a.jpg',
      'proof-1.jpg',
      'motion.mp4',
    ]) {
      const old = fs.readFileSync(f)
      fs.appendFileSync(f, 'x')
      assert.throws(ready, /再試写/, f)
      fs.writeFileSync(f, old)
    }
    cfg.fps = 60
    assert.throws(ready, /再試写/)
    cfg.fps = 30
    put('lock.location.json', loc)
    assert.throws(ready, /出典/)
    fs.unlinkSync('color.jpg')
    fs.symlinkSync('cam.json', 'color.jpg')
    assert.throws(key, /作業直下/)
  } finally {
    process.chdir(cwd)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('通信しない制作では場所別設計だけ可能。終了後も検索しない', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-scout-'))
  try {
    const cmd = buildSync({
      entryPoints: ['src/main/sceneScout.ts'],
      platform: 'node',
      bundle: true,
      write: false,
    })
    fs.writeFileSync(path.join(cwd, 'scout.cjs'), cmd.outputFiles[0].contents)
    const run = (...args: string[]) =>
      execFileSync(process.execPath, ['scout.cjs', ...args], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    fs.writeFileSync(path.join(cwd, 'studio-realism.json'), '{"network":false}')
    fs.writeFileSync(
      path.join(cwd, 'well.location.json'),
      JSON.stringify({ subject: '取水用の井戸', light: '朝日の反射光', features: ['wet'], nearMeters: 2 }),
    )
    assert.match(run('--plan', 'well'), /2K/)
    assert.throws(() => run('well', 'water well'), /無効/)
    fs.writeFileSync(path.join(cwd, 'studio-realism.json'), '{"network":true}')
    assert.throws(() => run('well', 'https://example.org/'), /short public/)
    fs.writeFileSync(path.join(cwd, 'studio-closed'), 'done')
    assert.throws(() => run('well', 'water well'), /無効/)
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})
