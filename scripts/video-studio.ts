// Bundled as a standalone Node entry inside the signed application, never a network listener.
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { lockProfile, jobSchema, jobId, jobFolder, submit, status, terminal } from '../src/main/chatRequest'

const binary = path.resolve(__dirname, '../MacOS/VIDEO STUDIO')
const testRoot =
  /\/build\/qa-[a-zA-Z0-9]+\/VIDEO STUDIO\.app\/Contents\/Resources$/.test(__dirname) &&
  process.env.VS_CHAT_QA
const profile = testRoot
  ? path.join(testRoot, 'profile')
  : path.join(os.homedir(), 'Library/Application Support/VIDEO STUDIO')
const action = z.strictObject({ id: jobId })
const query = action.extend({ waitSeconds: z.number().int().min(0).max(30).optional() })
const version = '1.5.1'
// Only inspect the executable of the profile owner. Never read its arguments or environment.
function owner() {
  let pid: string | undefined
  try {
    pid = /-(\d+)$/.exec(fs.readlinkSync(path.join(profile, 'SingletonLock')))?.[1]
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  if (!pid) return 'closed'
  try {
    const exe = execFileSync('/bin/ps', ['-ww', '-p', pid, '-o', 'comm='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2500,
    }).trim()
    return exe === binary ? 'connected' : 'otherVersion'
  } catch {
    return 'unknown'
  }
}
function ready() {
  if (!fs.existsSync(binary)) throw Error('VIDEO STUDIO.app内の接続プログラムを指定してください')
  fs.accessSync(binary, fs.constants.X_OK)
  return {
    version,
    owner: owner(),
    app: path.resolve(__dirname, '../..'),
    engines: ['timeline', 'photo_ad', 'chatgpt'],
    export: false,
  }
}
// Serialize only startup and handoff across separate clients, never the whole job.
async function dispatch<T>(fn: () => Promise<T>) {
  for (let i = 0; i < 200; i++) {
    let fd: number
    try {
      fd = lockProfile(profile, 'dispatch')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') throw e
      await delay(65)
      continue
    }
    try {
      return await fn()
    } finally {
      fs.closeSync(fd)
    }
  }
  throw Error('別の依頼の受付中です。少し待ってから再度お試しください')
}
async function launch(arg: string) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(HOME|USER|LOGNAME|PATH|TMPDIR|SHELL|LANG|LC_.*|__CF_USER_TEXT_ENCODING)$/.test(name),
    ),
  )
  const child = spawn(binary, [...(testRoot ? ['--user-data-dir=' + profile] : []), arg], {
    env,
    stdio: 'ignore',
    detached: true,
    cwd: os.homedir(),
  })
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => resolve())
  })
  child.unref()
}
async function inspect(id: string, waitSeconds = 0) {
  const until = Date.now() + waitSeconds * 1000
  let s = status(profile, id)
  while (!terminal(s) && Date.now() < until) {
    await delay(300)
    s = status(profile, id)
  }
  const { pid: _, ownerStarted: _start, ...result } = s
  return result
}
async function run(name: string, data: unknown) {
  if (name === 'check') return ready()
  if (name === 'create') {
    ready()
    return dispatch(async () => {
      if (owner() === 'otherVersion')
        throw Error('別の版が起動しています。保存して通常終了してからお試しください')
      const { id, fresh } = submit(profile, data)
      if (fresh) {
        await launch('--studio-task=' + id)
        for (let i = 0; i < 60 && status(profile, id).state === 'queued'; i++) await delay(150)
      }
      return inspect(id)
    })
  }
  if (name === 'status') {
    const q = query.parse(data)
    return inspect(q.id, q.waitSeconds)
  }
  const { id } = action.parse(data)
  const folder = jobFolder(profile, id),
    s = status(profile, id)
  if (name === 'cancel') {
    if (terminal(s)) return inspect(id)
    try {
      fs.writeFileSync(path.join(folder, 'cancel'), '', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    return { ...(await inspect(id, 2)), cancelRequested: true }
  }
  if (name === 'open') {
    if (!s.projectId || !terminal(s)) throw Error('編集可能なプロジェクトがまだありません')
    return dispatch(async () => {
      if (owner() === 'otherVersion')
        throw Error('別の版が起動しています。保存して通常終了してからお試しください')
      const nonce = randomUUID(),
        ack = path.join(folder, 'opened-' + nonce)
      await launch('--studio-open=' + id + ':' + nonce)
      for (let i = 0; i < 90; i++) {
        await delay(150)
        if (fs.existsSync(ack)) {
          fs.unlinkSync(ack)
          return { id, projectId: s.projectId, opened: true }
        }
      }
      throw Error('新版の編集画面を確認できません。旧版を閉じてください。')
    })
  }
  throw Error('check | create | status | cancel | open | mcp')
}
const message = (e: unknown) =>
  e instanceof z.ZodError
    ? e.issues
        .map(x => x.path.join('.') + ' ' + x.code)
        .join(', ')
        .slice(0, 400)
    : e instanceof Error
      ? e.message.slice(0, 400)
      : 'リクエストが不正です'
async function main() {
  const [cmd, arg] = process.argv.slice(2)
  if (cmd === 'mcp') {
    const server = new McpServer({ name: 'video-studio', version })
    const register = (
      name: string,
      description: string,
      inputSchema: z.ZodObject,
      readOnlyHint = false,
    ) => {
      server.registerTool(
        'video_studio_' + name,
        {
          description,
          inputSchema,
          annotations: { readOnlyHint, destructiveHint: false, openWorldHint: name === 'create' },
        },
        async input => {
          try {
            return { content: [{ type: 'text', text: JSON.stringify(await run(name, input)) }] }
          } catch (e) {
            return { isError: true, content: [{ type: 'text', text: message(e) }] }
          }
        },
      )
    }
    register(
      'check',
      'Check local VIDEO STUDIO integration and available production engines without opening the editor.',
      z.strictObject({}),
      true,
    )
    register(
      'create',
      'VIDEO STUDIOで動画を新規制作する。Create an editable timeline in the background, never export. Only when asked to create, never for questions, proposals or approval waits. Prefer timeline for local clips or text you arrange, photo_ad for local product photos, chatgpt for freeform AI (uses ChatGPT allowance and may send attached media, ask if unclear). Use only explicitly supplied local media. Preview only if requested. Poll status with the returned id; never resubmit on timeout.',
      jobSchema,
    )
    register(
      'status',
      'Read progress, result project and optional short preview. Poll until terminal. Does not launch the app.',
      query,
      true,
    )
    register('cancel', 'Stop this VIDEO STUDIO request. Keeps saved data.', action)
    register('open', 'Only when asked, show this finished project in the VIDEO STUDIO editor.', action)
    await server.connect(new StdioServerTransport())
    return
  }
  const data =
    cmd === 'create'
      ? JSON.parse(fs.readFileSync(0, 'utf8'))
      : {
          id: arg,
          ...(cmd === 'status' && process.argv[4] ? { waitSeconds: Number(process.argv[4]) } : {}),
        }
  console.log(JSON.stringify(await run(cmd, data)))
}
main().catch(e => {
  console.error(JSON.stringify({ error: message(e) }))
  process.exitCode = 1
})
