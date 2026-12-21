import { protocol, session } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { Store, join } from './store'
import { playbackFile } from './playback'
import { sandboxPage } from '../render/code'
export function registerSchemes() {
  protocol.registerSchemesAsPrivileged(
    ['studio', 'studio-code'].map(scheme => ({
      scheme,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    })),
  )
}
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' blob: data:; frame-src studio-code:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const mime: Record<string, string> = {
  js: 'text/javascript',
  css: 'text/css',
  html: 'text/html',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  aiff: 'audio/aiff',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff2: 'font/woff2',
  glb: 'model/gltf-binary',
}
export function serve(db: Store) {
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) =>
    cb(perm === 'fullscreen' && wc.getURL().startsWith('studio://app/')),
  )
  session.defaultSession.setPermissionCheckHandler(
    (_wc, perm, origin) => perm === 'fullscreen' && origin === 'studio://app',
  )
  protocol.handle('studio-code', req => {
    if (req.url !== 'studio-code://runner/runner.html') return new Response(null, { status: 404 })
    return new Response(sandboxPage, {
      headers: {
        'Content-Type': 'text/html',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; frame-ancestors studio://app; sandbox allow-scripts",
      },
    })
  })
  protocol.handle('studio', req => {
    try {
      const url = new URL(req.url)
      if (url.host !== 'app') throw Error()
      const parts = url.pathname.slice(1).split('/')
      let file = '',
        internal = false
      if (parts[0] === 'media' && parts.length === 3) file = db.variant(parts[1], parts[2])
      else if (parts.length === 2 && parts[0] === 'preview' && /^[a-f0-9]{64}$/.test(parts[1])) {
        file = db.cache('scene-' + parts[1], 'mp4')
        if (!fs.lstatSync(file).isFile()) throw Error()
      } else if (parts[0] === 'playback' && parts.length === 2) {
        const job = db.jobs.find(v => v.id === parts[1])
        if (!job?.file || job.state !== 'done') throw Error()
        file = playbackFile(db, job)
      } else if (parts[0] === 'export' && parts.length === 2) {
        const job = db.jobs.find(v => v.id === parts[1])
        if (
          !job?.file ||
          job.opt.format === 'png' ||
          db.management.data.pruned[job.id] ||
          job.state !== 'done'
        )
          throw Error()
        const v = db.outputs.view(job)
        if (v.checking || v.fileError) throw Error()
        file = db.outputs.path(job)
      } else if (parts[0] === 'movieThumb' && parts.length === 2) {
        if (db.management.data.receipts[parts[1]]?.state !== 'ready') throw Error()
        file = db.cache('final-' + parts[1], 'jpg')
      } else if (parts[0] === 'poster') file = db.projectPath(parts[1], 'previews', 'poster.jpg')
      else if (
        parts.length === 1 &&
        /^(?:index\.html|render\.html|guide\.html|editor\.css|[A-Za-z0-9_-]+\.js|tour-(?:world|product|feature|explain|edit)\.(?:jpg|webm))$/.test(
          parts[0],
        )
      ) {
        file = join(__dirname, parts[0])
        internal = true
      } else throw Error()
      const stat = fs.statSync(file)
      if (!stat.isFile()) throw Error()
      const ext = path.extname(file).slice(1)
      const headers: Record<string, string> = {
        'Content-Type':
          !internal && ['js', 'html', 'css'].includes(ext)
            ? 'application/octet-stream'
            : mime[ext] || 'application/octet-stream',
        'Content-Security-Policy': internal
          ? csp
          : "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      }
      const range = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/)
      const start = range ? (range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]))) : 0
      const end = range?.[1] && range?.[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1
      if (start > end) return new Response(null, { status: 416 })
      if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + stat.size
      headers['Content-Length'] = String(end - start + 1)
      let body: any = null
      if (req.method !== 'HEAD') {
        const stream = fs.createReadStream(file, { start, end })
        if (!internal) {
          db.reading++
          stream.once('close', () => {
            db.reading--
          })
        }
        body = Readable.toWeb(stream)
      }
      return new Response(body, { status: range ? 206 : 200, headers })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
