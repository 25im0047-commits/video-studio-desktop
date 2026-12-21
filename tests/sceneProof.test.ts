import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSync } from 'esbuild'
import { defaults } from '../src/shared/model'
import { checkShot } from '../src/main/sceneCheck'
import { environment, ff } from '../src/main/media'

test('実ファイルで試写シートと任意の参照拡大、静止検出、取り消しを確認', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-scene-proof-'))
  try {
    const tool = buildSync({
      entryPoints: ['src/main/sceneProof.ts'],
      bundle: true,
      platform: 'node',
      write: false,
    })
    fs.writeFileSync(path.join(cwd, 'scene-proof.cjs'), tool.outputFiles[0].contents)
    const clip = path.join(cwd, 'motion.mp4')
    await ff(defaults, [
      '-f',
      'lavfi',
      '-i',
      'color=gray:s=320x240:r=30:d=2',
      '-frames:v',
      '1',
      path.join(cwd, 'a.jpg'),
      '-c:v',
      'libx264',
      clip,
    ])
    const run = (...args: string[]) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ['scene-proof.cjs', 'a.jpg', 'a.jpg', 'a.jpg', 'motion.mp4', ...args],
          { cwd, env: environment(), stdio: ['ignore', 'pipe', 'pipe'] },
        ).toString(),
      )
    const a = run()
    assert.match(a.notes.join(), /重複/)
    const b = run('--locked', '--reference', 'a.jpg')
    assert.deepEqual(b.notes, [])
    assert.match(b.layout, /資料の中央/)
    for (const result of [a, b])
      assert.equal(fs.readFileSync(path.join(cwd, result.file)).readUInt16BE(0), 0xffd8)
    assert.throws(() => run('--reference', '../a.jpg'))
    const c = new AbortController()
    assert.match((await checkShot(defaults, clip, 2, true, c.signal)).join(), /動きがほぼ/)
    c.abort()
    await assert.rejects(checkShot(defaults, clip, 2, true, c.signal), { name: 'AbortError' })
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})
