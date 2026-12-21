import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { withClient } from './codex'
import { bin, run } from './media'
import type { Prefs } from '../shared/model'
export const localApps = ['audio-studio', 'blender'] as const
export type AppName = (typeof localApps)[number]
function executable(file: string) {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}
function runner() {
  return ['/opt/homebrew/bin/uvx', path.join(os.homedir(), '.local/bin/uvx'), '/usr/local/bin/uvx'].find(
    executable,
  )
}
export function setupState(p: Prefs) {
  return {
    uv: !!runner(),
    voice: executable('/usr/bin/say') && executable(bin(p, 'ffmpeg')),
    captions: executable(bin(p, 'whisper')) && fs.existsSync(bin(p, 'whisperModel')),
    codex: executable(bin(p, 'codex')),
    blender: executable(bin(p, 'blender')),
    ffmpeg: executable(bin(p, 'ffmpeg')) && executable(bin(p, 'ffprobe')),
  }
}
export async function guardName(p: Prefs, name: string) {
  let list
  try {
    list = JSON.parse(
      (await run(bin(p, 'codex'), ['mcp', 'list', '--json'], undefined, 12000)).out.toString(),
    )
    if (!Array.isArray(list) || list.some(v => typeof v.name !== 'string')) throw Error()
  } catch {
    throw Error('既存MCPの登録内容を確認できないため追加を中止しました')
  }
  if (list.some(v => v.name.toLowerCase() === name.toLowerCase())) throw Error('既存名を上書きできません')
}
export function setupCommand(name: AppName, action: 'register' | 'prepare', uv: string) {
  if (!localApps.includes(name) || !['register', 'prepare'].includes(action))
    throw Error('未対応の接続先です')
  const audio = name === 'audio-studio'
  const pkg = audio ? ['--python', '3.11', 'audio-studio-mcp@1.3.1'] : ['mcp-for-blender@2.6.7']
  return action === 'register'
    ? ['mcp', 'add', name, '--', uv, ...pkg]
    : [...pkg, audio ? 'setup' : 'install-addon']
}
let busy = false
export async function setupLocal(
  prefs: Prefs | (() => Prefs),
  name: AppName,
  action: 'register' | 'prepare',
  confirm: (message: string, detail: string, yes: string) => Promise<boolean>,
) {
  const current = () => (typeof prefs === 'function' ? prefs() : prefs)
  const p = current()
  if (busy) throw Error('接続設定を処理中です')
  if (!p.network) throw Error('設定でネットアクセスをオンにしてください')
  const uv = runner()
  if (!uv) throw Error('先に uv を導入してください')
  const args = setupCommand(name, action, uv)
  const register = action === 'register',
    cmd = register ? bin(p, 'codex') : uv
  busy = true
  try {
    if (register) await guardName(p, name)
    const effect = register
      ? 'Codex共通の接続先に追加します。初回接続で外部パッケージを取得・実行します。ほかのCodexセッションでも利用できます。'
      : name === 'blender'
        ? 'Blenderのアドオンをインストールまたは更新します。既存のアドオンが置き換わる場合があります。'
        : '音声モデルをダウンロードして初期設定します。数GBの空きと、配布元での利用条件への同意が必要な場合があります。'
    if (
      !(await confirm(
        name + '　' + (register ? '接続先を登録しますか？' : 'セットアップしますか？'),
        effect + '\n\n' + [cmd, ...args].join(' '),
        register ? '登録する' : 'セットアップ',
      ))
    )
      return false
    if (!current().network || runner() !== uv || (register && cmd !== bin(current(), 'codex')))
      throw Error('設定が変わりました')
    if (register) await guardName(p, name)
    try {
      await run(cmd, args, undefined, register ? 20000 : 900000)
    } catch {
      throw Error(
        register
          ? '登録できませんでした。Codexの設定を確認してください。'
          : '準備を完了できませんでした。空き容量と配布元の手順をご確認ください。',
      )
    }
    return true
  } finally {
    busy = false
  }
}
export function blenderReply(res: any) {
  if (res?.isError) return 'offline'
  try {
    const d = JSON.parse(res.content.find((x: any) => x.type === 'text').text)
    if (d.up_to_date === false || d.update) return 'outdated'
    if (d.protocol_version && d.blender_version) return 'ready'
  } catch {}
  return 'offline'
}
export async function probeLocal(p: Prefs, cwd: string, name: AppName) {
  if (!localApps.includes(name)) throw Error('未対応の接続先です')
  return withClient(p, cwd, async c => {
    const threadId = await c.openTools()
    const row = (await c.mcp(threadId, name)).find(v => v.name === name)
    if (!row) return 'missing'
    if (name === 'audio-studio') return row.tools.includes('generate_audio') ? 'listed' : 'offline'
    if (!row.tools.includes('get_addon_status'))
      return row.tools.includes('get_scene_info') ? 'listed' : 'offline'
    const res = await c.rpc(
      'mcpServer/tool/call',
      { threadId, server: name, tool: 'get_addon_status', arguments: {} },
      18000,
    )
    return blenderReply(res)
  })
}
