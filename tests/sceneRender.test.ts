import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { build } from 'esbuild'
import { execFileSync, spawn } from 'node:child_process'
import { readDrawing, watchDrawing } from '../src/main/drawProgress'
import { setTimeout as wait } from 'node:timers/promises'
function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'work-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('描画の検証と停止時に最後の確定分を取得', t => {
  const dir = fixture(t),
    job = path.basename(dir).slice(5)
  const file = path.join(dir, 'studio-progress.json')
  const data = {
    id: job,
    phase: 'render',
    saved: 60,
    total: 120,
    shot: 1,
    shots: 2,
    eta: 9,
    updated: Date.now(),
  }
  for (const patch of [
    { saved: 130 },
    { eta: '1' },
    { shot: 0 },
    { phase: 'done' },
    { phase: 'x' },
    { id: 'other' },
    { updated: Date.now() + 10000 },
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...data, ...patch }))
    assert.equal(readDrawing(dir, job), undefined)
  }
  fs.writeFileSync(file, '{')
  assert.equal(readDrawing(dir, job), undefined)
  fs.writeFileSync(file, JSON.stringify(data))
  const controller = new AbortController()
  let count = 0
  watchDrawing(dir, job, controller.signal, s => (count = s.saved))
  controller.abort()
  assert.equal(count, 60)
  assert.equal(fs.readFileSync(path.join(dir, 'studio-closed'), 'utf8'), job)
  fs.renameSync(file, file + '1')
  fs.symlinkSync(file + '1', file)
  assert.equal(readDrawing(dir, job), undefined)
})
test(
  '停止してから同じ断片を検証して再開。入力変更・破損・既存出力を保護',
  { skip: process.platform !== 'darwin', timeout: 28000 },
  async t => {
    const cwd = fixture(t)
    const local = (f: string) => path.join(cwd, f)
    const result = await build({
      entryPoints: ['src/main/sceneRender.ts'],
      bundle: true,
      platform: 'node',
      write: false,
    })
    fs.writeFileSync(local('scene-render.cjs'), result.outputFiles[0].contents)
    fs.writeFileSync(local('scene.metal'), 'a')
    fs.writeFileSync(
      local('shots.json'),
      JSON.stringify({
        width: 160,
        height: 90,
        fps: 30,
        shots: [{ name: 'test', frames: 135, inputs: [] }],
      }),
    )
    fs.writeFileSync(
      local('draw'),
      `#!/usr/bin/env node
const fs=require('node:fs'),[name,start,n,w,h]=process.argv.slice(2)
fs.appendFileSync("calls",start+":"+n+"\\n")
if(+start===60&&+n===60&&!fs.existsSync("resume")){
fs.writeFileSync("pid",String(process.pid))
setInterval(()=>{},500)
}else for(let i=0;i<+n;i++)process.stdout.write(Buffer.alloc(w*h*4,Number(start)+i+45))`,
      { mode: 0o700 },
    )
    const cmd = ['scene-render.cjs', '--render']
    const p = spawn(process.execPath, cmd, { cwd, stdio: 'ignore' })
    const exit = new Promise(r => p.once('close', r))
    for (let i = 0; i < 260 && !fs.existsSync(local('pid')) && p.exitCode === null; i++) await wait(30)
    const progress = () => JSON.parse(fs.readFileSync(local('studio-progress.json'), 'utf8'))
    fs.writeFileSync(local('studio-closed'), 'stop')
    assert.equal(await exit, 1)
    assert.equal(progress().saved, 60)
    assert.equal(progress().phase, 'stopped')
    const pid = Number(fs.readFileSync(local('pid'), 'utf8'))
    assert.throws(() => process.kill(pid, 0))
    assert.ok(!fs.existsSync(local('test.mp4')))
    fs.unlinkSync(local('studio-closed'))
    fs.writeFileSync(local('resume'), '')
    const run = (args = cmd) => execFileSync(process.execPath, args, { cwd, timeout: 8000, stdio: 'pipe' })
    run()
    assert.equal(progress().phase, 'done')
    assert.equal(progress().saved, 135)
    assert.equal(
      fs
        .readFileSync(local('calls'), 'utf8')
        .split('\n')
        .filter(row => row === '0:60').length,
      1,
    )
    const bytes = execFileSync(
      'ffmpeg',
      ['-v', 'error', '-i', 'test.mp4', '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'],
      { cwd },
    )
    assert.equal(bytes.length, 135)
    for (let i = 0; i < 135; i++) assert.ok(Math.abs(bytes[i] - i - 45) <= 3)
    const part = fs.readdirSync(cwd).find(f => f.startsWith('.parts-'))!
    const segment = local(part + '/60.mp4')
    const corrupted = fs.readFileSync(segment)
    corrupted[corrupted.length >> 1] ^= 8
    fs.writeFileSync(segment, corrupted)
    run()
    assert.equal(
      fs
        .readFileSync(local('calls'), 'utf8')
        .split('\n')
        .filter(row => row === '60:60').length,
      3,
    )
    fs.writeFileSync(local('test.mesh'), 'mesh')
    run(['scene-render.cjs'])
    assert.equal(progress().saved, 0)
    fs.unlinkSync(local('test.mesh'))
    fs.writeFileSync(local('scene.metal'), 'b')
    assert.throws(() => run(), /同名ファイル/)
    assert.equal(progress().saved, 0)
    assert.ok(fs.existsSync(local('test.mp4')))
  },
)

import { Agents } from '../src/main/agent'
import { Store } from '../src/main/store'
import { Runtime } from '../src/main/runtime'
import { newProject, id } from '../src/shared/model'
import type { Turn } from '../src/main/codex'
test('直前の分割保存の記録は明示的な再開要求・同一会話・同じ許可範囲だけに渡る', async t => {
  const db = new Store(fixture(t))
  const project = db.save(newProject('demo'), '', true).id
  const agent = new Agents(db, () => {})
  agent.mayUseFull = () => true
  const session = id()
  const args = {
    project,
    session,
    mode: 'direct' as const,
    scope: { type: 'all' },
    fileIds: [],
    model: 'test',
    effort: 'low',
    access: 'full' as const,
  }
  const tools = {
    __VS_SCENE_PROOF__: 'proof',
    __VS_SCOUT__: 'scout',
    __VS_MATERIALS__: { 'studio-pbr.h': 'texture binding', 'scene_assets.py': 'model loader' },
    __VS_RENDER_TOOL__: 'render',
    __VS_METAL_HOST__: 'host',
    __VS_LOOKS__: { 'sand.metal': 'YWJj' },
  }
  Object.assign(globalThis, tools)
  t.after(() => {
    for (const key of Object.keys(tools)) delete (globalThis as any)[key]
  })
  let original = ''
  const turns: string[] = []
  t.mock.method(Runtime.prototype, 'init', async () => {})
  t.mock.method(Runtime.prototype, 'run', async function (this: Runtime, o: Turn) {
    turns.push(o.prompt)
    if (turns.length === 1) {
      const task = agent.tasks()[0]
      original = task.id
      const root = db.projectPath(project, 'ai', session, 'work-' + original)
      assert.equal(fs.readFileSync(path.join(root, 'sand.metal'), 'utf8'), 'abc')
      assert.equal(fs.readFileSync(path.join(root, 'scene-render.cjs'), 'utf8'), 'render')
      assert.equal(fs.readFileSync(path.join(root, 'scene-scout.cjs'), 'utf8'), 'scout')
      assert.equal(fs.readFileSync(path.join(root, 'studio-pbr.h'), 'utf8'), 'texture binding')
      assert.equal(fs.readFileSync(path.join(root, 'scene_assets.py'), 'utf8'), 'model loader')
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(root, 'studio-realism.json'), 'utf8')).network,
        db.prefs.network,
      )
      assert.match(o.prompt, /node scene-render.cjs --render/)
      assert.match(o.prompt, /node scene-scout.cjs --plan/)
      assert.match(o.prompt, /node scene-render.cjs --sample/)
      fs.writeFileSync(
        path.join(root, 'studio-progress.json'),
        JSON.stringify({
          id: original,
          phase: 'render',
          saved: 60,
          total: 120,
          shot: 1,
          shots: 1,
          eta: 8,
          updated: Date.now(),
        }),
      )
      this.stop()
      throw Error('stop')
    }
    return { model: 'test', effort: 'low', images: [], text: JSON.stringify({ answer: '継続', ops: [] }) }
  })
  await assert.rejects(agent.start({ ...args, prompt: '砂丘の動画' }), /stop/)
  assert.equal(db.sessions(project)[0].drawing?.job, original)
  await agent.start({ ...args, prompt: '中断した描画を再開して' })
  assert.ok(turns[1].includes(original))
  await agent.start({ ...args, prompt: '砂丘の動画を新しく作って' })
  assert.ok(!turns[2].includes(original))
  await agent.start({ ...args, session: id(), prompt: '同じ動画を再開して' })
  assert.ok(!turns[3].includes(original))
  assert.equal(db.jobs.length, 0)
})
