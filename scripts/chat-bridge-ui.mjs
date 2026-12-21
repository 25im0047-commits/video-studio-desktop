// Exercise a real MCP process against a freshly isolated signed QA build.
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import readline from 'node:readline'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { studio, qaOptions } from './ui.mjs'
assert(process.argv.includes('--packaged'))
const tag = 'bridge-ui-' + Date.now(),
  dir = path.resolve('.vs-tests', tag)
fs.mkdirSync(dir, { mode: 0o700 })
const opts = qaOptions(dir)
const binary = opts.executablePath
assert(binary.includes('/build/qa-'))
const tool = path.resolve(binary, '../../Resources/video-studio.cjs')
const cli = spawn(process.execPath, [tool, 'mcp'], {
  env: { ...process.env, VS_CHAT_QA: dir },
  stdio: ['pipe', 'pipe', 'inherit'],
})
let next = 0
const pending = new Map()
readline.createInterface({ input: cli.stdout }).on('line', l => {
  const v = JSON.parse(l)
  pending.get(v.id)?.(v)
})
const send = o => cli.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n')
function rpc(method, params) {
  const id = ++next
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(Error('MCP timeout ' + method)), 35000)
    pending.set(id, v => {
      clearTimeout(timer)
      pending.delete(id)
      v.error ? rej(Error(v.error.message)) : res(v.result)
    })
    send({ method, params, id })
  })
}
async function toolCall(name, args = {}) {
  const r = await rpc('tools/call', { name: 'video_studio_' + name, arguments: args })
  if (r.isError) throw Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
const wait = async id => toolCall('status', { id, waitSeconds: 25 })
const doc = id => JSON.parse(fs.readFileSync(path.join(dir, 'Desktop/projects', id, 'project.json')))
const present = () =>
  execFileSync('/bin/ps', ['-Aww', '-o', 'comm='], { encoding: 'utf8' }).split('\n').includes(binary)
try {
  console.log(tag)
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'vs-qa', version: '1' },
  })
  send({ method: 'notifications/initialized' })
  const tools = (await rpc('tools/list', {})).tools
  assert.equal(tools.length, 5)
  assert.equal((await toolCall('check')).export, false)
  assert(!present())
  await assert.rejects(toolCall('create', { engine: 'timeline', files: ['https://example.com/a.mp4'] }))
  await assert.rejects(toolCall('create', { engine: 'chatgpt', prompt: '提案だけお願い' }))
  const first = {
    engine: 'timeline',
    title: '通し確認',
    requestId: randomUUID(),
    shots: [
      { text: 'One', seconds: 1 },
      { text: 'Two', seconds: 1 },
    ],
    preview: true,
  }
  const [a, b] = await Promise.all([toolCall('create', first), toolCall('create', first)])
  assert.equal(a.id, b.id)
  const s = await wait(a.id)
  assert.equal(s.state, 'completed', JSON.stringify(s))
  assert.equal(s.seconds, 2)
  assert(fs.existsSync(s.preview), JSON.stringify(s))
  assert.equal(doc(s.projectId).sequences[0].clips.length, 2)
  assert.equal(fs.readdirSync(path.join(dir, 'Desktop/projects')).length, 1)
  await assert.rejects(toolCall('create', { ...first, title: 'changed' }))
  for (let i = 0; i < 30 && present(); i++) await delay(200)
  assert(!present(), 'background worker should close')
  console.log('closed start, MCP negotiation, validation, idempotency, explicit preview, shutdown passed')
  const photo = process.argv.find(v => v.startsWith('--photo='))?.slice(8)
  if (photo) {
    const pair = await Promise.all([
      toolCall('create', {
        engine: 'photo_ad',
        format: '9:16',
        files: [photo],
        title: '商品広告',
        preview: true,
      }),
      toolCall('create', { engine: 'timeline', files: [photo], title: 'サンプル' }),
    ])
    const third = await toolCall('create', { engine: 'timeline', shots: [{ text: 'never produce' }] })
    const cancel = await toolCall('cancel', { id: third.id })
    assert.equal(cancel.state, 'cancelled', JSON.stringify(cancel))
    assert(!cancel.projectId)
    const results = await Promise.all(pair.map(p => wait(p.id)))
    const owners = results.map(
      v => JSON.parse(fs.readFileSync(path.join(dir, 'profile', 'ChatRequests', v.id, 'status.json'))).pid,
    )
    assert.equal(owners[0], owners[1])
    assert(
      results.every(x => x.state === 'completed'),
      JSON.stringify(results),
    )
    assert(results[0].clips > 4 && results[0].seconds === 15 && fs.existsSync(results[0].preview))
    assert.equal(doc(results[0].projectId).sequences[0].w, 1080)
    for (let i = 0; i < 30 && present(); i++) await delay(200)
    assert(!present())
    console.log('concurrent requests and offline photo ad passed')
  }
  await studio(
    tag,
    async ({ page, sel, data, app }) => {
      assert.equal((await toolCall('check')).owner, 'connected')
      const input = sel('.startComposer textarea')
      await input.fill('入力中の指示を残す')
      const prior = await data()
      const r = await toolCall('create', {
        engine: 'timeline',
        title: '別のチャットから',
        shots: [{ text: 'direct', seconds: 2 }],
      })
      const done = await wait(r.id)
      assert.equal(done.state, 'completed')
      assert(!done.preview)
      assert.equal(await input.inputValue(), '入力中の指示を残す')
      const after = await data()
      assert.equal(after.projects.length, prior.projects.length + 1)
      assert.deepEqual(after.jobs, prior.jobs)
      for (const d of prior.projects)
        assert.deepEqual(
          after.projects.find(a => a.id === d.id),
          d,
        )
      assert((await toolCall('open', { id: r.id })).opened)
      await page.getByText('別のチャットから', { exact: true }).first().waitFor()
      assert.equal(
        await app.evaluate(
          ({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length,
        ),
        1,
      )
      console.log('editor running, draft preserved, no export, explicit project open passed')
    },
    opts,
  )
} finally {
  cli.stdin.end()
  cli.kill()
}
