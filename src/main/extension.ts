import { request } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { z } from 'zod'
import fs from 'node:fs'
import { type Store, atomic, checkSpace, safe } from './store'
import { type Adapter, parseAdapter, parseManifest, type Generator } from '../shared/extension'
import { active, id, type Asset, type Entry, type Seq } from '../shared/model'
import { readTable, writeTable } from './table'
import { importMedia } from './media'

export function readSelected(file: string, limit = 8e6) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || !stat.size || stat.size > limit)
    throw Error('ファイルの種類と大きさを確認してください')
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
}
export function manifestFrom(db: Store, text: string) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 8e6)
    throw Error('8 MB以内の拡張ファイルを指定してください')
  try {
    return parseManifest(JSON.parse(text), db.book.assets)
  } catch (e) {
    if (e instanceof SyntaxError) throw Error('JSON形式を確認してください ／ ' + e.message.slice(0, 160))
    if (e instanceof z.ZodError)
      throw Error(
        '拡張の設定が不正です ／ ' +
          e.issues
            .slice(0, 3)
            .map(x => x.path.join('.') + ' ' + x.message)
            .join('、'),
      )
    throw e
  }
}
export function installManifest(db: Store, text: string) {
  const m = manifestFrom(db, text)
  return db.entry({ type: m.type, name: m.name, data: m.data, id: id(), version: 1, date: Date.now() })
}
export function getExtension(db: Store, key: string): { spec: Adapter; entry: Entry } {
  const entry = db.book.entries.find(e => e.id === safe(key))
  if (!entry) throw Error('拡張機能が見つかりません')
  return { spec: parseAdapter(entry), entry }
}
export function searchEndpoint(db: Store, key?: string) {
  if (!key) return
  const { spec } = getExtension(db, key)
  if (spec.kind !== 'search') throw Error('素材検索の接続先を選んでください')
  return spec.endpoint
}
export function importTable(
  db: Store,
  key: string,
  text: string,
  options: Pick<Seq, 'w' | 'h' | 'fps' | 'name'>,
) {
  const { spec } = getExtension(db, key)
  if (spec.kind !== 'importer') throw Error('読み込み用の拡張を選んでください')
  const d = readTable(spec, text, db.book.assets, options)
  return db.save(d, '', true)
}
export function exportTable(db: Store, key: string, project: string, rev: number) {
  const { spec } = getExtension(db, key)
  if (spec.kind !== 'exporter') throw Error('書き出し用の拡張を選んでください')
  const d = db.get(project)
  if (d.rev !== rev) throw Error('プロジェクトの最新版を選び直してください')
  const { text, rows, skipped } = writeTable(spec, active(d))
  const leaf = 'edit-' + project.slice(0, 8) + '-v' + d.rev + '-' + id().slice(0, 8) + '.' + spec.format
  checkSpace(db.root, Buffer.byteLength(text))
  const file = db.path('exports', leaf)
  atomic(file, text)
  return { rows, skipped, leaf, file }
}

const types: Record<Generator['format'], string[]> = {
  png: ['image/png'],
  jpg: ['image/jpeg'],
  webp: ['image/webp'],
  glb: ['model/gltf-binary'],
  stl: ['model/stl'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp3: ['audio/mpeg'],
  flac: ['audio/flac', 'audio/x-flac'],
}
function inspectBytes(file: string, format: Generator['format']) {
  const fd = fs.openSync(file, 'r')
  const data = Buffer.alloc(128)
  try {
    fs.readSync(fd, data, 0, 128, 0)
  } finally {
    fs.closeSync(fd)
  }
  const is = (s: string, at = 0) => data.subarray(at, at + s.length).equals(Buffer.from(s))
  const length = fs.statSync(file).size
  const good = {
    png: data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    jpg: data[0] === 255 && data[1] === 216 && data[2] === 255,
    webp: is('RIFF') && is('WEBP', 8),
    glb: is('glTF') && data.readUInt32LE(4) === 2 && data.readUInt32LE(8) === length && is('JSON', 16),
    stl: length >= 84 && (84 + data.readUInt32LE(80) * 50 === length || is('solid ')),
    wav: is('RIFF') && is('WAVE', 8),
    mp3: is('ID3') || (data[0] === 255 && (data[1] & 224) === 224),
    flac: is('fLaC'),
  }
  if (!good[format]) throw Error('返されたファイルの内容が登録した形式と一致しません')
}
// POST to the exact registered loopback path. Never send project files, follow redirects,
// interpret a file path returned by the service, or start/stop the user's local server.
export async function generateLocal(
  db: Store,
  key: string,
  prompt: string,
  name: string,
  signal: AbortSignal,
): Promise<Asset> {
  const { spec, entry } = getExtension(db, key)
  if (spec.kind !== 'generator') throw Error('生成ツールを選んでください')
  if (!db.prefs.network) throw Error('ネットアクセスが無効です')
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000)
    throw Error('生成する内容を8,000字以内で入力してください')
  const body = Buffer.from(
    JSON.stringify({ prompt: prompt.trim(), format: spec.format, output: spec.output }),
  )
  const url = new URL(spec.endpoint),
    max = 256 * 1024 ** 2
  signal = AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)])
  signal.throwIfAborted()
  const result = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: url.port,
        path: url.pathname,
        method: 'POST',
        agent: false,
        signal,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.byteLength,
          Accept: types[spec.format].join(', '),
        },
      },
      resolve,
    )
    req.once('error', reject)
    req.end(body)
  })
  const tmp = db.cache(id(), spec.format)
  try {
    if (result.statusCode !== 200)
      throw Error('ローカルツールが生成できませんでした ／ HTTP ' + result.statusCode)
    const type = result.headers['content-type']?.split(';')[0].trim().toLowerCase()
    if (!type || !types[spec.format].includes(type))
      throw Error('生成物の種類が一致しません ／ ' + (type || '種類不明'))
    const expected = Number(result.headers['content-length'] || 0)
    if (expected > max) throw Error('1回の生成は256 MiB以内です')
    checkSpace(db.root, expected * 2)
    let total = 0
    await pipeline(
      result,
      new Transform({
        transform(chunk, _, done) {
          total += chunk.length
          if (total > max) {
            done(Error('1回の生成は256 MiB以内です'))
            return
          }
          try {
            if (total % 4194304 < chunk.length) checkSpace(db.root, total + 12000000)
          } catch (e) {
            done(e as Error)
            return
          }
          done(null, chunk)
        },
      }),
      fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 }),
      { signal },
    )
    signal.throwIfAborted()
    inspectBytes(tmp, spec.format)
    if (!db.prefs.network || JSON.stringify(getExtension(db, key).spec) !== JSON.stringify(spec))
      throw Error('拡張の設定が変わったため受け取りを中止しました')
    return await importMedia(db, tmp, [], {
      name: name.trim().slice(0, 130) || entry.name,
      author: entry.name,
      folder: 'ローカル生成',
      license: spec.license || '不明',
      commercial: '不明',
      credit: '不明',
      note: prompt.trim(),
    })
  } finally {
    result.destroy()
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}
