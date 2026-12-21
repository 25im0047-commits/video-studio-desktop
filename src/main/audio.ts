import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { Client, type Signal } from './codex'
import { type Store, read } from './store'
import { importMedia } from './media'
import { clamp } from '../shared/model'
export type AudioRequest = {
  prompt: string
  type: string
  duration: number
  bpm?: number
  seed?: number
  name: string
  idea?: string
}
export function audioOutput(file: string, home = os.homedir()) {
  return (
    ['Development/Tools/audio-studio-mcp/outputs', 'AudioStudio'].some(dir =>
      file.startsWith(path.join(home, dir) + path.sep),
    ) &&
    /\.(wav|mp3|flac)$/i.test(file) &&
    path.resolve(file) === file
  )
}
export class AudioStudio {
  client?: Client
  lastSeed?: number
  constructor(
    public db: Store,
    public emit: Signal,
  ) {}
  async create(args: AudioRequest) {
    if (this.client) throw Error('Audio Studioで別の音声を生成中です')
    if (!args.prompt.trim() || !['music', 'instrument', 'sfx', 'raw'].includes(args.type))
      throw Error('音の説明と種類を指定してください')
    this.lastSeed = undefined
    const db = this.db,
      c = (this.client = new Client(db.prefs, db.path('cache')))
    const stage = (message: string) => this.emit('sound', message)
    let ready = false
    try {
      stage('Audio Studio に接続中')
      await c.init()
      const threadId = await c.openTools()
      const mcp = (await c.mcp(threadId, 'audio-studio')).find(x => x.name === 'audio-studio')
      if (!mcp?.tools.includes('generate_audio'))
        throw Error(mcp?.error || 'audio-studio の generate_audio が見つかりません')
      ready = true
      c.notify = (event, v) => {
        if (event.includes('progress')) stage(String(v.message || '生成中').slice(0, 120))
      }
      const input = {
        audio_type: args.type,
        prompt: args.prompt,
        original_idea: args.idea || args.prompt,
        title: args.name.replace(/[^\p{L}0-9_-]+/gu, '-').slice(0, 48) || 'studio-sound',
        duration_seconds: clamp(args.duration, 1, 380),
        bpm: args.bpm || undefined,
        seed: args.seed ?? -1,
        variations: 1,
        steps: 8,
        cfg: 1,
      }
      stage('ローカルで音声を生成中')
      const res = await c.rpc(
        'mcpServer/tool/call',
        { threadId, server: 'audio-studio', tool: 'generate_audio', arguments: input },
        1800000,
      )
      const text =
        res.content
          ?.filter((v: any) => v.type === 'text')
          .map((v: any) => v.text)
          .join('') || ''
      if (res.isError) throw Error(text.slice(0, 400))
      const data = JSON.parse(text),
        out =
          data.path ||
          data.candidates?.[0]?.path ||
          data.files?.[0]?.path ||
          data.outputs?.[0]?.path ||
          data.results?.[0]?.path
      if (typeof out !== 'string')
        throw Error('音声の出力先を取得できませんでした ／ ' + Object.keys(data).join(', '))
      const file = fs.realpathSync(out)
      if (!audioOutput(file) || !fs.statSync(file).isFile())
        throw Error('Audio Studioの出力先を確認してください')
      c.controller.signal.throwIfAborted()
      const metaFile = file + '.json'
      let seed = args.seed
      try {
        const st = fs.lstatSync(metaFile)
        if (st.isFile() && st.size < 2e6) {
          const actual = read<{ seed: number } | null>(metaFile, null)?.seed
          if (typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0) seed = actual
        }
      } catch {
        /* The WAV is authoritative. Some engines omit the optional sidecar. */
      }
      this.lastSeed = seed
      stage('生成音声をライブラリに登録中')
      const a = await importMedia(db, file, [], {
        folder: 'Audio Studio',
        author: 'Audio Studio / Stable Audio',
        license: 'Stable Audio 3 · モデルの利用条件',
        url: 'https://huggingface.co/stabilityai/stable-audio-3-optimized/blob/main/LICENSE.md',
        commercial: '商用目的でのモデル利用は登録と収益等の条件を確認してください',
        note: JSON.stringify({ ...input, seed }),
        name: args.name || path.basename(file),
      })
      this.emit('book', db.book)
      return a
    } finally {
      if (ready && !c.closed)
        await c
          .rpc(
            'mcpServer/tool/call',
            { threadId: c.thread, server: 'audio-studio', tool: 'unload_models', arguments: {} },
            20000,
          )
          .catch(() => {})
      c.close()
      delete this.client
      stage('')
    }
  }
}
