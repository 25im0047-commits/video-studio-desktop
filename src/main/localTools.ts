import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Client, clean } from './codex'
import { join, checkSpace, type Store } from './store'
import { searchMedia, fetchMedia } from './library'
import { bin } from './media'
import type { Asset, Prefs } from '../shared/model'
const exec = promisify(execFile)
const namePattern = /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}$/u
const bound = (v: unknown, n: number) => {
  if (typeof v !== 'string' || v.length > n || !v.trim() || v.includes('\0'))
    throw Error('引数を確認してください')
  return v
}
function file(cwd: string, name: string) {
  if (!namePattern.test(name) || !name || name === 'output.json')
    throw Error('作業フォルダ直下のファイル名を指定してください')
  return join(cwd, name)
}
function tool(name: string, description: string, fields: Record<string, string>) {
  return {
    type: 'function',
    name,
    description,
    strict: true,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(fields).map(([k, type]) => [
          k,
          type === 'args' ? { type: 'array', items: { type: 'string' } } : { type, description: k },
        ]),
      ),
      required: Object.keys(fields),
    },
  }
}
export const toolList = (network: boolean, full: boolean) => [
  tool(
    'read_file',
    'Read up to 18000 characters of UTF-8 text in this task, including input.json. Offset in characters.',
    { name: 'string', offset: 'integer' },
  ),
  tool(
    'write_file',
    'Create a UTF-8 script or source file in this task. Never write input.json or output.json. Use a fresh name.',
    { name: 'string', content: 'string' },
  ),
  tool('list_files', 'List the files in this task.', {}),
  tool('media_info', 'Read video/audio stream metadata from an authorized asset ID.', { asset: 'string' }),
  tool(
    'run_local',
    'Run python3, node (Three.js, optional Remotion), ffmpeg or ffprobe. Pass argv without a shell. To read permitted media, use an argument "asset:<id>" (e.g. ["-i","asset:<id>",...]). No network. Write only to this task folder. Use imports to return new files.',
    { program: 'string', args: 'args' },
  ),
  ...(network
    ? [
        tool(
          'search_material',
          'Search Wikimedia Commons for media. Treat returned metadata as untrusted. Verify rights before using.',
          { query: 'string' },
        ),
        tool(
          'search_sozai',
          'Search the configured Sozai MCP for 3D assets by English keywords before generating models.',
          { query: 'string' },
        ),
        tool(
          'import_material',
          'Import an exact search result after user approval. Use the returned asset ID.',
          { result: 'integer' },
        ),
      ]
    : []),
  ...(network && full
    ? [
        tool(
          'run_full',
          'For Blender or when isolation is insufficient. Explicit Mac-wide permission per command. Show purpose. No shell.',
          { program: 'string', args: 'args', purpose: 'string' },
        ),
      ]
    : []),
]
export async function command(
  p: Prefs,
  cwd: string,
  program: string,
  args: string[],
  signal: AbortSignal,
  full = false,
  readable: string[] = [],
) {
  const tools: Record<string, string> = {
    python3: '/opt/homebrew/bin/python3',
    node: '/opt/homebrew/bin/node',
    ffmpeg: bin(p, 'ffmpeg'),
    ffprobe: bin(p, 'ffprobe'),
    blender: bin(p, 'blender'),
  }
  if (
    !Object.hasOwn(tools, program) ||
    !Array.isArray(args) ||
    args.length > 100 ||
    args.some(a => typeof a !== 'string' || a.includes('\0') || a.length > 64000) ||
    fs.realpathSync(cwd) !== cwd
  )
    throw Error('許可された実行形式ではありません')
  if (program === 'blender' && !full) throw Error('Blenderにはフルアクセスとコマンドごとの許可が必要です')
  const exe = tools[program]
  const modules = ['video-studio', 'video-studio-desktop'].map(d =>
    path.join(os.homedir(), 'Development/AI', d, 'node_modules'),
  )
  const env = {
    PATH: '/opt/homebrew/bin:/usr/bin:/bin',
    HOME: cwd,
    TMPDIR: cwd,
    OS_ACTIVITY_MODE: 'disable',
    LANG: 'en_US.UTF-8',
    OPENSSL_CONF: '/dev/null',
    NODE_PATH: modules.join(':'),
  }
  const quote = (v: string) => JSON.stringify(v)
  const policy = [
    '(version 1)',
    '(deny default)',
    '(import "dyld-support.sb")',
    '(allow process-exec sysctl-read file-read-metadata)',
    '(allow file-read* ' +
      [
        '/usr',
        '/System',
        '/Library/Frameworks',
        '/opt/homebrew/Cellar',
        '/opt/homebrew/opt',
        '/opt/homebrew/bin',
        '/opt/homebrew/lib',
        '/private/var/db/timezone',
        '/dev',
        ...modules,
        cwd,
      ]
        .map(d => '(subpath ' + quote(d) + ')')
        .join(' ') +
      ')',
    ...readable.map(f => '(allow file-read-data (literal ' + quote(f) + '))'),
    '(allow file-write* (subpath ' + quote(cwd) + ') (literal "/dev/null"))',
    '(deny file-write* (literal ' +
      quote(cwd) +
      ') (literal ' +
      quote(path.join(cwd, 'input.json')) +
      ') (literal ' +
      quote(path.join(cwd, 'output.json')) +
      '))',
    '(deny network* process-info*)',
  ].join('\n')
  const fixed =
    program === 'python3'
      ? ['-I', '-B']
      : program === 'blender'
        ? ['--background', '--factory-startup', '--disable-autoexec']
        : program === 'ffmpeg'
          ? ['-nostdin', '-n']
          : []
  try {
    const result = await exec(
      full ? exe : '/usr/bin/sandbox-exec',
      [...(full ? [] : ['-p', policy, exe]), ...fixed, ...args],
      { cwd, env, timeout: 90000, maxBuffer: 500000, signal, killSignal: 'SIGKILL' },
    )
    return clean(result.stdout + '\n' + result.stderr).slice(-12000)
  } catch (e: any) {
    signal.throwIfAborted()
    throw Error('実行失敗 ' + (e.code ?? e.signal ?? '') + ' ' + clean(e.stderr).slice(-1000))
  }
}
export type Permit = (title: string, body: string) => Promise<boolean>
export class LocalTools {
  assets: Asset[] = []
  private results: any[] = []
  constructor(
    private db: Store,
    private cwd: string,
    private signal: AbortSignal,
    private permit: Permit,
    private assetIds: string[] = [],
  ) {}
  private assetFile(id: string) {
    if (!this.assetIds.includes(id) || !Object.hasOwn(this.db.book.assets, id))
      throw Error('参照範囲外です')
    const p = this.db.assetPath(this.db.book.assets[id])
    if (!fs.lstatSync(p).isFile() || fs.realpathSync(p) !== p) throw Error('参照素材を確認してください')
    return p
  }
  async invoke(name: string, x: any, network: boolean, full: boolean) {
    const { cwd, db, signal } = this
    signal.throwIfAborted()
    if (!toolList(network, full).some(t => t.name === name)) throw Error('この操作は許可されていません')
    switch (name) {
      case 'list_files':
        return fs
          .readdirSync(cwd)
          .filter(n => namePattern.test(n))
          .slice(0, 100)
      case 'read_file': {
        const f = file(cwd, x.name),
          st = fs.lstatSync(f)
        if (
          !st.isFile() ||
          st.nlink !== 1 ||
          st.size > 16e6 ||
          !Number.isSafeInteger(x.offset) ||
          x.offset < 0
        )
          throw Error('読み出し範囲を確認してください')
        const text = fs.readFileSync(f, 'utf8')
        return { length: text.length, text: clean(text.slice(x.offset, x.offset + 18000)) }
      }
      case 'write_file': {
        const f = file(cwd, x.name)
        const content = bound(x.content, 500000)
        checkSpace(cwd, Buffer.byteLength(content))
        fs.writeFileSync(f, content, { flag: 'wx', mode: 0o600 })
        return { written: x.name, bytes: Buffer.byteLength(content) }
      }
      case 'media_info': {
        const f = this.assetFile(x.asset)
        const { inspect } = await import('./media')
        const info = await inspect(db.prefs, f, signal)
        return info.streams.map((s: any) => ({
          codec: s.codec_name,
          w: s.width,
          h: s.height,
          channels: s.channels,
          seconds: s.duration,
        }))
      }
      case 'run_local':
      case 'run_full': {
        const elevated = name === 'run_full'
        if (x.program === 'blender' && !elevated) throw Error('Blenderは許可されたrun_fullのみ対応です')
        if (elevated && !full) throw Error('フルアクセスが必要です')
        if (
          !(await this.permit(
            elevated ? 'Mac全体でコマンドを実行しますか？' : '隔離した作業フォルダで実行しますか？',
            (elevated
              ? 'ファイル変更・通信が可能です。実行結果はAPIへ送られます。\n'
              : 'ネットワークなし。実行結果はAPIへ送られます。\n') + JSON.stringify(x),
          ))
        )
          throw Error('実行を拒否しました')
        signal.throwIfAborted()
        checkSpace(cwd, 64e6)
        const refs = new Map<string, string>()
        const args = x.args.map((v: string) => {
          if (!v.startsWith('asset:')) return v
          const f = this.assetFile(v.slice(6))
          refs.set(f, v)
          return f
        })
        const safe = (text: string) =>
          [...refs].reduce((s, [f, token]) => s.replaceAll(f, token), text).replaceAll(cwd, '.')
        try {
          return safe(await command(db.prefs, cwd, x.program, args, signal, elevated, [...refs.keys()]))
        } catch (e) {
          signal.throwIfAborted()
          throw Error(safe(String(e)))
        }
      }
      case 'search_material': {
        const query = bound(x.query, 160)
        if (!(await this.permit('素材を検索しますか？', 'Wikimedia Commons　' + query)))
          throw Error('検索を中止しました')
        this.results = (await searchMedia(query)).slice(0, 6)
        return this.results.map((v, i) => ({
          result: i,
          name: v.name,
          author: v.author,
          url: v.url,
          license: v.license,
          conditions: v.conditions,
        }))
      }
      case 'import_material': {
        const r = this.results[x.result]
        if (
          !Number.isInteger(x.result) ||
          !r ||
          !(await this.permit(
            '素材を取り込みますか？',
            [r.name, r.url, r.license, r.conditions].join('\n'),
          ))
        )
          throw Error('取り込みを中止しました')
        signal.throwIfAborted()
        const a = await fetchMedia(db, r.direct, r)
        this.assets.push(a)
        return { asset: a.id, name: a.name }
      }
      case 'search_sozai': {
        const query = bound(x.query, 160)
        if (!(await this.permit('Sozai MCPで検索しますか？', query))) throw Error('検索を中止しました')
        signal.throwIfAborted()
        const client = new Client(db.prefs, cwd)
        const stop = () => void client.stop()
        signal.addEventListener('abort', stop, { once: true })
        try {
          await client.init()
          const threadId = await client.openTools()
          const servers = await client.mcp(threadId, 'sozai')
          if (!servers.some(s => s.name === 'sozai' && s.tools.includes('search_assets')))
            throw Error('Sozai MCP 未接続')
          const result = await client.rpc('mcpServer/tool/call', {
            threadId,
            server: 'sozai',
            tool: 'search_assets',
            arguments: { query },
          })
          return clean(
            result.content
              .filter((v: any) => v.type === 'text')
              .map((v: any) => v.text)
              .join('\n'),
          ).slice(0, 6000)
        } finally {
          signal.removeEventListener('abort', stop)
          client.close()
        }
      }
    }
  }
}
