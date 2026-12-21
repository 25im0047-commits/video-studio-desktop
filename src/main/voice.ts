import fs from 'node:fs'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { bin, environment, importMedia } from './media'
import { Store, atomic } from './store'
import { id, clamp, type Asset } from '../shared/model'
type Style = { id: number; name: string; speaker: string }
export class VoiceEngine {
  proc?: ChildProcess
  url = ''
  version = ''
  styles: Style[] = []
  busy = false
  constructor(public db: Store) {}
  async request(route: string, body?: any): Promise<Response> {
    if (!this.proc?.pid || this.proc.exitCode != null || this.proc.signalCode)
      throw Error('VOICEVOX が停止しました')
    const r = await fetch(this.url + route, {
      method: body !== undefined ? 'POST' : 'GET',
      redirect: 'error',
      body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(route === '/version' ? 1100 : 180000),
    })
    if (!r.ok) throw Error('VOICEVOX HTTP ' + r.status)
    return r
  }
  async start() {
    const executable = bin(this.db.prefs, 'voicevox')
    if (!executable || !fs.existsSync(executable))
      throw Error('外部ツール設定でVOICEVOX ENGINEのrunを選択してください')
    const srv = createServer()
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    const addr = srv.address()
    if (!addr || typeof addr === 'string') {
      srv.close()
      throw Error('音声処理用のポートを確保できません')
    }
    const port = addr.port
    await new Promise<void>(resolve => srv.close(() => resolve()))
    this.url = 'http://127.0.0.1:' + port
    const proc = (this.proc = spawn(
      executable,
      [
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--cpu_num_threads',
        '3',
        '--disable_mutable_api',
        '--output_log_utf8',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], cwd: path.dirname(executable), env: environment() },
    ))
    let err = ''
    proc.stderr!.on('data', b => (err = (err + String(b)).slice(-260)))
    proc.on('error', e => (err = e.message))
    for (let i = 0; i < 150; i++) {
      await wait(220)
      if (!proc.pid || proc.exitCode != null || proc.signalCode)
        throw Error('VOICEVOX を起動できません ' + err)
      try {
        this.version = await (await this.request('/version')).json()
        break
      } catch {}
    }
    if (!this.version) throw Error('VOICEVOX が応答しません')
    const speakers: any[] = await (await this.request('/speakers')).json()
    this.styles = speakers.flatMap(v =>
      v.styles.map((s: any) => ({ id: s.id, name: s.name, speaker: v.name })),
    )
    return this.styles
  }
  async speak(text: string, style: number, speed: number): Promise<Asset> {
    const selected = this.styles.find(v => v.id === style)
    if (!selected) throw Error('話者を選択してください')
    if (!text.trim() || text.length > 1500) throw Error('読み上げ文章は1〜1500文字で指定してください')
    const query = await (
      await this.request('/audio_query?' + new URLSearchParams({ text, speaker: String(style) }), null)
    ).json()
    Object.assign(query, {
      speedScale: clamp(speed, 0.5, 2),
      prePhonemeLength: 0.045,
      postPhonemeLength: 0.095,
      outputSamplingRate: 48000,
      outputStereo: false,
    })
    const result = await this.request('/synthesis?speaker=' + style, query)
    const wave = Buffer.from(await result.arrayBuffer())
    if (wave.subarray(0, 4).toString() !== 'RIFF') throw Error('音声を読み出せませんでした')
    const raw = this.db.path('cache', id() + '.wav'),
      credit = 'VOICEVOX:' + selected.speaker
    try {
      atomic(raw, wave)
      const a = await importMedia(this.db, raw, [], {
        name: text.slice(0, 32),
        folder: 'ナレーション',
        author: credit,
        credit,
        license: 'VOICEVOX・各音声ライブラリ利用規約',
        url: 'https://voicevox.hiroshiba.jp/term/',
        conditions: '各音声ライブラリの規約を確認し、クレジットを表示',
        note: JSON.stringify({ style: selected.name, speed, version: this.version }),
      })
      atomic(this.db.path('library', a.id + '-voice.json'), {
        credit,
        style,
        version: this.version,
        text,
        query,
        hash: a.id,
      })
      return a
    } finally {
      if (fs.existsSync(raw)) fs.unlinkSync(raw)
    }
  }
  async close() {
    const p = this.proc
    if (p?.pid && p.exitCode == null && !p.signalCode) {
      const end = once(p, 'exit').catch(() => {})
      p.kill('SIGTERM')
      await Promise.race([end, wait(6000, undefined, { ref: false })])
      if (p.exitCode == null && !p.signalCode) throw Error('VOICEVOXの終了確認待ち ／ ' + p.pid)
    }
    this.proc = undefined
    this.version = ''
  }
  async use<T>(fn: (v: VoiceEngine) => Promise<T>) {
    if (this.busy) throw Error('ナレーションを処理中です')
    this.busy = true
    try {
      await this.start()
      return await fn(this)
    } finally {
      try {
        await this.close()
      } finally {
        this.busy = false
      }
    }
  }
}
