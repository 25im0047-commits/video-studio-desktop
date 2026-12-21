import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { get } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import fs from 'node:fs'
import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import { type Rights, id } from '../shared/model'
import { Store, checkSpace } from './store'
import { importMedia, kindOf } from './media'

function publicIP(ip: string) {
  if (isIP(ip) !== 4) return false
  const [a, b] = ip.split('.').map(Number)
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 172 && b >= 16 && b < 32) &&
    !(a === 192 && (b === 168 || b === 0)) &&
    !(a === 169 && b === 254) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 198 && [18, 19].includes(b))
  )
}
function isThumbnail(u: URL) {
  return (
    ['https://thumb.wikimedia.org', 'https://upload.wikimedia.org'].includes(u.origin) &&
    u.pathname.startsWith('/wikipedia/commons/thumb/')
  )
}
async function download(url: string, redirects = 0, thumbnail = false): Promise<IncomingMessage> {
  const u = new URL(url)
  if (thumbnail && !isThumbnail(u)) throw Error('縮小画像を取得できません')
  if (u.protocol !== 'https:' || u.port || u.username || u.password || redirects > 4)
    throw Error('公開されているHTTPSの素材URLを指定してください')
  const a = await lookup(u.hostname, { family: 4 })
  if (!publicIP(a.address)) throw Error('ローカルアドレスは使用できません')
  const r = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = get(
      u,
      {
        family: 4,
        lookup: (_host, _opts, cb) => cb(null, a.address, 4),
        headers: {
          'User-Agent': 'VideoStudioDesktop/1.0 (personal desktop media editor; Wikimedia Commons search)',
        },
      },
      resolve,
    )
    req.once('error', reject)
    req.setTimeout(30000, () => req.destroy(Error('ダウンロードがタイムアウトしました')))
  })
  if (r.statusCode! >= 300 && r.statusCode! < 400 && r.headers.location) {
    r.resume()
    return download(new URL(r.headers.location, u).toString(), redirects + 1, thumbnail)
  }
  if (r.statusCode === 429) {
    r.resume()
    const value = r.headers['retry-after']
    const seconds = value
      ? Math.ceil(/^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000)
      : 0
    throw Error(
      '配布元が取得を制限しています（HTTP 429）。' +
        (seconds > 0
          ? seconds + ' 秒以上たってから再試行してください。'
          : '時間をおいて再試行してください。'),
    )
  }
  if (r.statusCode !== 200) {
    r.resume()
    throw Error('取得できません ／ HTTP ' + r.statusCode)
  }
  return r
}
// Only short-lived identifiers for Commons thumbnails cross the renderer boundary.
const thumbnails = new Map<string, { url: string; expires: number; image?: Promise<string> }>()
function registerThumbnail(url?: string) {
  if (!url || !isThumbnail(new URL(url))) return
  const key = id()
  for (const [k, item] of thumbnails)
    if (item.expires <= Date.now() || thumbnails.size >= 48) thumbnails.delete(k)
  thumbnails.set(key, { url, expires: Date.now() + 10 * 60 * 1000 })
  return key
}
async function readThumbnail(url: string) {
  const response = await download(url, 0, true)
  try {
    const mime = response.headers['content-type']?.split(';')[0] || ''
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw Error('縮小画像がありません')
    const chunks: Buffer[] = []
    let n = 0
    for await (const chunk of response) {
      n += chunk.length
      if (n > 1024 * 1024) throw Error('縮小画像の上限を超えました')
      chunks.push(chunk)
    }
    return 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64')
  } finally {
    response.destroy()
  }
}
export function previewMedia(key: string) {
  const item = thumbnails.get(key)
  if (!item || item.expires <= Date.now()) throw Error('素材を再検索してください')
  return (item.image ??= readThumbnail(item.url).catch(e => {
    item.image = undefined
    throw e
  }))
}
export async function searchMedia(q: string, endpoint?: string, type?: string, proof = false) {
  if (!endpoint && type && ['bitmap', 'drawing', 'video', 'audio', '3d'].includes(type))
    q = q.trim() + ' filetype:' + type
  if (!q.trim()) return []
  const target = endpoint
    ? endpoint.replace('{query}', encodeURIComponent(q))
    : 'https://commons.wikimedia.org/w/api.php?' +
      new URLSearchParams({
        action: 'query',
        format: 'json',
        ...(proof && q.startsWith('File:')
          ? { titles: q }
          : {
              generator: 'search',
              gsrsearch: q,
              gsrnamespace: '6',
              gsrlimit: '16',
            }),
        prop: 'imageinfo',
        iiprop: 'url|size|extmetadata|mime',
        iiurlwidth: proof ? '960' : '300',
      })
  const r = await download(target)
  let data = ''
  r.setEncoding('utf8')
  for await (const chunk of r) {
    data += chunk
    if (data.length > 4e6) {
      r.destroy()
      throw Error('検索結果の上限を超えました')
    }
  }
  const json = JSON.parse(data)
  if (json?.error) throw Error(String(json.error.info || '検索に失敗しました').slice(0, 240))
  if (endpoint) {
    if (!Array.isArray(json)) throw Error('プロバイダーの形式を確認してください')
    return json.slice(0, 60).map(x => ({
      name: String(x.name),
      direct: String(x.direct),
      url: String(x.url || x.direct),
      author: String(x.author || '不明').slice(0, 600),
      license: String(x.license || '不明').slice(0, 600),
      commercial: String(x.commercial || '不明').slice(0, 600),
      credit: String(x.credit || '不明').slice(0, 600),
      conditions: String(x.conditions || '不明').slice(0, 1200),
      bytes: typeof x.bytes === 'number' ? x.bytes : undefined,
    }))
  }
  const clean = (v: any) =>
    String(v || '')
      .replace(/<[^>]*>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600) || '不明'
  return Object.values(json.query?.pages || {})
    .sort((a: any, b: any) => a.index - b.index)
    .flatMap((p: any) => {
      const info = p.imageinfo?.[0]
      if (!info || kindOf(path.extname(new URL(info.url).pathname).slice(1).toLowerCase()) === 'file')
        return []
      const m = info.extmetadata
      return [
        {
          name: p.title.slice(5),
          thumbnail: registerThumbnail(info.thumburl),
          width: info.width,
          height: info.height,
          mime: info.mime === 'application/ogg' && info.width && info.height ? 'video/ogg' : info.mime,
          bytes: info.size,
          url: info.descriptionurl,
          direct: info.url,
          author: clean(m?.Artist?.value),
          license: clean(m?.LicenseShortName?.value),
          conditions: clean(m?.LicenseUrl?.value),
          commercial: '不明',
          credit:
            m?.AttributionRequired?.value === 'true'
              ? '必要'
              : m?.AttributionRequired?.value === 'false'
                ? '不要'
                : '不明',
        },
      ]
    })
}
export async function fetchMedia(db: Store, src: string, meta: Rights & { name?: string }) {
  const url = new URL(src),
    ext = path.extname(url.pathname).slice(1).toLowerCase()
  if (kindOf(ext) === 'file' || ['blend', 'stp', 'step'].includes(ext))
    throw Error('対応する素材ファイルの直接URLが必要です')
  const r = await download(src),
    expected = Number(r.headers['content-length'] || 0)
  const temp = db.path('cache', id() + '.' + ext)
  try {
    checkSpace(db.root, expected * 2)
    let n = 0
    await pipeline(
      r,
      new Transform({
        transform(b, _, cb) {
          n += b.length
          if (n % 4194304 < b.length)
            try {
              checkSpace(db.root, n + 10000000)
            } catch (e) {
              cb(e as Error)
              return
            }
          cb(null, b)
        },
      }),
      fs.createWriteStream(temp, { flags: 'wx' }),
    )
    const a = await importMedia(db, temp, [], {
      name: meta.name || decodeURIComponent(path.basename(url.pathname)),
      folder: '外部素材',
      url: meta.url || src,
      author: meta.author,
      license: meta.license || '不明',
      credit: meta.credit || '不明',
      commercial: meta.commercial || '不明',
      conditions: meta.conditions,
    })
    return a
  } finally {
    r.destroy()
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
  }
}
