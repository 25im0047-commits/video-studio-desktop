import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { objLinks } from './obj'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { Store, atomic, checkSpace, read, sha } from './store'
import { type Asset, type Prefs, type Rights, id, clamp } from '../shared/model'
const asrRoot = __dirname.includes('/app.asar/')
  ? path.join(process.resourcesPath, 'asr')
  : path.resolve(__dirname, '../resources/asr')
export const paths: Record<string, string> = {
  voicevox: path.join(os.homedir(), 'Development/AI/video-studio/runtime/voicevox/macos-arm64/run'),
  ffmpeg:
    fs.existsSync('/opt/homebrew/bin/ffmpeg') || !fs.existsSync('/usr/local/bin/ffmpeg')
      ? '/opt/homebrew/bin/ffmpeg'
      : '/usr/local/bin/ffmpeg',
  ffprobe:
    fs.existsSync('/opt/homebrew/bin/ffprobe') || !fs.existsSync('/usr/local/bin/ffprobe')
      ? '/opt/homebrew/bin/ffprobe'
      : '/usr/local/bin/ffprobe',
  blender: '/Applications/Blender.app/Contents/MacOS/Blender',
  codex: '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  cad: path.join(os.homedir(), 'Development/Tools/build123d-cad/.venv/bin/python'),
  whisper: path.join(asrRoot, 'whisper-cli'),
  whisperModel: path.join(asrRoot, 'ggml-base-q5_1.bin'),
}
export const bin = (p: Prefs, k: string) => p.paths[k] || paths[k]
export function environment() {
  const out = {
    ...process.env,
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:' + (process.env.PATH || ''),
  } as NodeJS.ProcessEnv
  for (const k of Object.keys(out))
    if (/API_KEY|TOKEN|SECRET|^CODEX_|^ELECTRON_|^NODE_OPTIONS/.test(k)) delete out[k]
  return out
}
export function run(cmd: string, args: string[], signal?: AbortSignal, timeout = 120000, limit = 32e6) {
  return new Promise<{ out: Buffer; err: string }>((resolve, reject) => {
    const proc = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: environment(),
      signal,
      timeout,
    })
    let err = '',
      n = 0
    const out: Buffer[] = []
    proc.stdout.on('data', b => {
      n += b.length
      if (n > limit) proc.kill()
      else out.push(b)
    })
    proc.stderr.on('data', b => {
      err = (err + b.toString()).slice(-20000)
    })
    proc.on('error', reject)
    proc.on('close', code =>
      code === 0 && n <= limit
        ? resolve({ out: Buffer.concat(out), err })
        : reject(Error(path.basename(cmd) + ' ／ ' + (err.slice(-600) || '中断または出力超過'))),
    )
  })
}
// Only standalone local media. Keep playlist, concat and network demuxers out of every decoder.
export const demuxers =
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,mpegvideo,wav,mp3,aac,aiff,caf,flac,ogg,apng,gif,gif_pipe,png_pipe,jpeg_pipe,bmp_pipe,webp_pipe,tiff_pipe'
export function checkMediaHeader(file: string) {
  const f = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    if (!fs.fstatSync(f).isFile()) throw Error('通常ファイルを選択してください')
    const b = Buffer.alloc(4096)
    const n = fs.readSync(f, b, 0, b.length, 0),
      prefix = b.subarray(0, n).toString().trimStart()
    if (
      /^(?:#EXTM3U|#EXT-X-|ffconcat\s|\[playlist\]|<\?xml|<MPD\b|<SmoothStreamingMedia|<asx\b)/i.test(
        prefix,
      )
    )
      throw Error('再生リストや外部参照を含む形式は使用できません')
  } finally {
    fs.closeSync(f)
  }
}
export function localInput(file: string, sequence = false) {
  if (!path.isAbsolute(file) || file.includes('\0')) throw Error('ローカル素材が必要です')
  if (sequence && path.basename(file) !== 'frame-%06d.png') throw Error('連番のパスが不正です')
  const still = !sequence && /\.(?:jpg|jpeg|png|tiff?|webp|bmp)$/i.test(file)
  return [
    '-protocol_whitelist',
    'file',
    '-format_whitelist',
    sequence || still ? 'image2' : demuxers,
    ...(still ? ['-f', 'image2', '-pattern_type', 'none'] : []),
    '-i',
    file,
  ]
}
export const ff = async (p: Prefs, args: string[], signal?: AbortSignal, timeout?: number) =>
  run(bin(p, 'ffmpeg'), ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], signal, timeout)
export const inspect = async (p: Prefs, file: string, signal?: AbortSignal) => {
  checkMediaHeader(file)
  const result = JSON.parse(
    (
      await run(
        bin(p, 'ffprobe'),
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration,size,format_name:stream=codec_type,codec_name,width,height,duration,avg_frame_rate,nb_frames,sample_rate,channels,pix_fmt,start_time:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=alpha_mode',
          '-of',
          'json',
          ...localInput(file),
        ],
        signal,
      )
    ).out.toString(),
  )
  if (
    !result.streams?.some(
      (s: any) =>
        (s.codec_type === 'video' && s.width && s.height) || (s.codec_type === 'audio' && s.sample_rate),
    )
  )
    throw Error('再生可能なストリームがありません')
  return result
}
export function kindOf(ext: string): Asset['kind'] {
  for (const [type, list] of Object.entries({
    image: 'png jpeg jpg heic heif gif bmp avif webp svg tiff tif',
    audio: 'aif aiff wav flac mp3 ogg oga m4a aac opus caf',
    video: 'mp4 mov webm ogv mkv m4v avi mpg mpeg mts',
    model: 'glb gltf obj stl fbx 3mf blend step stp',
    font: 'otf ttf woff woff2',
    texture: 'hdr exr',
    srt: 'srt vtt',
  }))
    if (list.split(' ').includes(ext)) return type as Asset['kind']
  return 'file'
}
export async function tools(p: Prefs) {
  const list: Record<string, any> = {}
  for (const k of Object.keys(paths)) list[k] = fs.existsSync(bin(p, k))
  if (list.ffmpeg)
    try {
      const { out } = await run(bin(p, 'ffmpeg'), ['-hide_banner', '-encoders'])
      list.encoders = out
        .toString()
        .split('\n')
        .map(line => line.match(/^\s*[VA]\S+\s+([\w-]+)/)?.[1])
        .filter(Boolean)
    } catch {
      list.ffmpeg = false
    }
  return list
}
export async function waveform(p: Prefs, file: string, duration: number, signal?: AbortSignal) {
  const rate = Math.max(50, Math.min(12000, Math.round(4e6 / Math.max(1, duration))))
  const { out } = await ff(
    p,
    [...localInput(file), '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'],
    signal,
    300000,
  )
  const samples = new Float32Array(out.buffer, out.byteOffset, Math.floor(out.length / 4)),
    wave: number[] = [],
    n = Math.max(1, Math.ceil(samples.length / 640))
  let peak = 0
  for (let i = 0; i < samples.length; i += n) {
    let v = 0
    for (let k = i; k < Math.min(i + n, samples.length); k++) v = Math.max(v, Math.abs(samples[k]))
    wave.push(+v.toFixed(4))
    peak = Math.max(peak, v)
  }
  return { wave, peak }
}
export async function thumb(db: Store, a: Asset) {
  const file = db.assetPath(a)
  if (a.kind === 'image' || a.kind === 'video') {
    const f = db.cache(a.id, 'jpg')
    if (!fs.existsSync(f)) {
      const args = [
        ...localInput(file),
        ...(a.duration ? ['-ss', String(Math.min(12, a.duration * 0.27))] : []),
        '-frames:v',
        '1',
        '-vf',
        'scale=360:260:force_original_aspect_ratio=decrease',
        '-q:v',
        '4',
        f,
      ]
      await ff(db.prefs, args)
    }
    a.thumb = !!fs.statSync(f, { throwIfNoEntry: false })?.size
  }
}
// Proxies are disposable. A full-resolution playback master is a persistent asset,
// including an alpha-preserving WebM for RGBA and a sample-rate aware PCM file.
function isAlpha(video: any) {
  const px = String(video?.pix_fmt || '')
  return /^(?:yuva|rgba|argb|bgra|abgr|gbrap|ya\d|pal8)/.test(px) || video?.tags?.alpha_mode === '1'
}
const vp9 = [
  '-c:v',
  'libvpx-vp9',
  '-pix_fmt',
  'yuva420p',
  '-auto-alt-ref',
  '0',
  '-b:v',
  '0',
  '-crf',
  '12',
  '-row-mt',
  '1',
  '-threads',
  '3',
  '-cpu-used',
  '4',
]
async function playback(db: Store, a: Asset, video: any, audio: any) {
  const isAudio = a.kind === 'audio'
  const src = db.assetPath(a),
    px = String(video?.pix_fmt || '')
  if (!video && !isAudio) return
  const normalVideo = ['yuv420p', 'yuvj420p'].includes(px) && video.codec_name === 'h264' && !a.alpha
  if (isAudio) {
    if (
      (['m4a', 'mp3', 'flac', 'ogg'].includes(a.ext) &&
        ['aac', 'flac', 'mp3', 'opus', 'vorbis'].includes(audio.codec_name)) ||
      (a.ext === 'wav' &&
        ['pcm_u8', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le'].includes(audio.codec_name))
    )
      return
  } else {
    if (a.kind !== 'video') return
    if (
      a.ext === 'webm' &&
      ['vp8', 'vp9', 'av1'].includes(video.codec_name) &&
      (!audio || ['vorbis', 'opus'].includes(audio.codec_name))
    )
      return
    if (
      a.ext === 'mp4' &&
      normalVideo &&
      (!audio || audio.codec_name === 'aac' || audio.codec_name === 'mp3')
    )
      return
  }
  const ext = isAudio ? 'wav' : a.alpha ? 'webm' : 'mp4'
  const tmp = db.path('cache', id() + '.playback.' + ext)
  try {
    const seconds = a.duration || 1
    checkSpace(
      db.root,
      Math.min(20e9, seconds * (isAudio ? 384000 : Math.max(300000, (a.w || 1920) * (a.h || 1080) * 0.2))),
    )
    const enc = isAudio
      ? ['-map', '0:a:0', '-vn', '-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2']
      : [
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-sn',
          '-dn',
          ...(a.alpha
            ? [...vp9, '-c:a', 'libopus', '-b:a', '192k']
            : [
                ...(normalVideo
                  ? ['-c:v', 'copy']
                  : [
                      '-vf',
                      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
                      '-c:v',
                      'libx264',
                      '-pix_fmt',
                      'yuv420p',
                      '-preset',
                      'veryfast',
                      '-threads',
                      '3',
                      '-crf',
                      '14',
                    ]),
                '-c:a',
                audio?.codec_name === 'aac' ? 'copy' : 'aac',
                '-b:a',
                '256k',
                '-movflags',
                '+faststart',
              ]),
        ]
    await ff(db.prefs, [...localInput(src), ...enc, '-map_metadata', '-1', tmp], undefined, 3600000)
    const q = await inspect(db.prefs, tmp)
    const frame = q.streams.find((s: any) => s.codec_type === 'video')
    if (!isAudio && (!frame || frame.width < (a.w || 0) || frame.height < (a.h || 0)))
      throw Error('変換で解像度が低下しました')
    if (a.audio && !q.streams.some((s: any) => s.codec_type === 'audio'))
      throw Error('変換後の音声がありません')
    if (a.duration && Math.abs(+q.format.duration - a.duration) > 0.25 && a.ext !== 'gif')
      throw Error('変換前後の長さが一致しません')
    const { key, existing } = await db.ingest(tmp, ext)
    if (key === a.id) return
    if (!existing)
      db.book.assets[key] = {
        name: a.name + ' · 再生用',
        folder: '変換データ',
        original: a.id,
        playback: true,
        date: a.date,
        id: key,
        bytes: fs.statSync(tmp).size,
        kind: a.kind,
        ext,
        w: frame?.width,
        h: frame?.height,
        duration: +q.format.duration,
        audio: a.audio,
        channels: q.streams.find((v: any) => v.codec_type === 'audio')?.channels,
        alpha: a.alpha,
        author: a.author,
        credit: a.credit,
        license: a.license,
        commercial: a.commercial,
        conditions: a.conditions,
        url: a.url,
      }
    a.derived = key
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}
export async function proxy(db: Store, a: Asset, signal?: AbortSignal) {
  if (a.kind !== 'video') throw Error('動画素材を選んでください')
  checkSpace(db.root, (a.duration || 0) * 400000)
  const ext = a.alpha ? 'webm' : 'mp4',
    f = db.cache(a.id, ext),
    temp = db.path('cache', id() + '.tmp.' + ext)
  try {
    if (!fs.existsSync(f)) {
      await ff(
        db.prefs,
        [
          ...(a.alpha && a.ext === 'webm' ? ['-c:v', 'libvpx-vp9'] : []),
          ...localInput(db.assetPath(a)),
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          "scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          ...(a.alpha
            ? [...vp9, '-c:a', 'libopus']
            : [
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '22',
                '-pix_fmt',
                'yuv420p',
                '-c:a',
                'aac',
                '-movflags',
                '+faststart',
              ]),
          temp,
        ],
        signal,
        3600000,
      )
      fs.renameSync(temp, f)
    }
    a.proxy = true
    db.saveBook()
    return a
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
  }
}
function selectedSibling(from: string, uri: string, files: string[]) {
  if (!/\.(?:bin|webp|jpe?g|png|ktx2|avif)$/i.test(uri)) throw Error('未対応のGLTF関連ファイルです')
  const f = path.resolve(path.dirname(from), decodeURIComponent(uri))
  if (!files.includes(f) || !fs.lstatSync(f).isFile())
    throw Error('関連ファイルも一緒に選択してください ／ ' + uri)
  return fs.readFileSync(f)
}
async function modelConversion(db: Store, a: Asset, src: string, files: string[]) {
  const ext = a.ext,
    file = db.assetPath(a),
    tmp = db.path(
      'cache',
      id() + (['step', 'stp'].includes(ext) ? '.stl' : ext === 'gltf' ? '.gltf' : '.glb'),
    )
  try {
    if (ext === 'blend') {
      const expr =
        'import bpy,sys;bpy.ops.export_scene.gltf(filepath=sys.argv[-1],export_format="GLB",export_cameras=False,export_lights=False)'
      await run(
        bin(db.prefs, 'blender'),
        [
          '--background',
          '--factory-startup',
          '--disable-autoexec',
          file,
          '--python-exit-code',
          '5',
          '--python-expr',
          expr,
          '--',
          tmp,
        ],
        undefined,
        240000,
      )
    } else if (ext === 'step' || ext === 'stp') {
      await run(
        bin(db.prefs, 'cad'),
        [
          '-I',
          '-B',
          '-c',
          'from build123d import import_step,export_stl;import sys;export_stl(import_step(sys.argv[1]),sys.argv[2],tolerance=0.05)',
          file,
          tmp,
        ],
        undefined,
        240000,
      )
    } else if (ext === 'gltf') {
      const gltf = JSON.parse(fs.readFileSync(file, 'utf8'))
      let change = false
      for (const b of [...(gltf.buffers || []), ...(gltf.images || [])])
        if (b.uri && !b.uri.startsWith('data:')) {
          const type =
            (
              { jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', png: 'image/png' } as Record<
                string,
                string
              >
            )[path.extname(b.uri).slice(1).toLowerCase()] || 'application/octet-stream'
          const raw = selectedSibling(src, b.uri, files)
          const sibling = path.resolve(path.dirname(src), decodeURIComponent(b.uri))
          const child = await importMedia(db, sibling, [], { folder: '3D 関連ファイル' })
          if (child.id !== createHash('sha256').update(raw).digest('hex'))
            throw Error('関連ファイルが変更されました')
          ;(a.companions ??= []).push(child.id)
          b.uri = 'data:' + type + ';base64,' + raw.toString('base64')
          change = true
        }
      if (!change) return
      atomic(tmp, gltf)
    } else return
    const b = await importMedia(db, tmp, [], {
      name: a.name + ' · 変換',
      original: a.id,
      folder: '変換データ',
    })
    a.derived = b.id
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}
export async function importMedia(
  db: Store,
  file: string,
  files: string[] = [],
  meta: Rights & { name?: string; folder?: string; original?: string; note?: string } = {},
): Promise<Asset> {
  const result = await ingestMedia(db, file, files, meta)
  db.management.register(result, { ...meta, name: meta.name || path.basename(file) })
  const scope = db.management.current
  return scope ? db.management.presentation(result, scope.project || '', scope.section) : result
}
export async function ingestMedia(
  db: Store,
  file: string,
  files: string[],
  meta: Rights & { name?: string; folder?: string; original?: string; note?: string },
): Promise<Asset> {
  const ext = path.extname(file).toLowerCase().slice(1) || 'bin',
    kind = kindOf(ext)
  if (!/^[a-z0-9]{1,12}$/.test(ext)) throw Error('不明な拡張子です')
  if (['video', 'image', 'audio'].includes(kind) && ext !== 'svg') checkMediaHeader(file)
  const { key, existing } = await db.ingest(file, ext)
  if (existing && ext === 'obj' && files.some(x => /\.mtl$/i.test(x))) {
    const links = await objLinks(file, db.assetPath(existing), files, p =>
      importMedia(db, p, [], { folder: '3D 関連ファイル' }),
    )
    if (
      links.materialFiles.length &&
      JSON.stringify(links.materialFiles) !== JSON.stringify(existing.materialFiles)
    ) {
      const tag = createHash('sha256').update(JSON.stringify(links.materialFiles)).digest('hex')
      const tmp = db.cache(id(), 'obj')
      try {
        atomic(
          tmp,
          Buffer.concat([
            Buffer.from('# VIDEO STUDIO material ' + tag + '\n'),
            fs.readFileSync(db.assetPath(existing)),
          ]),
        )
        const changed = await db.ingest(tmp, 'obj')
        if (changed.existing) return changed.existing
        const next = {
          ...existing,
          ...links,
          id: changed.key,
          original: existing.id,
          name: existing.name.slice(0, 130) + ' · 材質違い',
          date: Date.now(),
          bytes: fs.statSync(tmp).size,
        }
        db.book.assets[next.id] = next
        db.saveBook()
        return next
      } finally {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      }
    }
  }
  if (existing) {
    if (!existing.derived && existing.ext === 'gltf') {
      await modelConversion(db, existing, file, files)
      db.saveBook()
    }
    return existing
  }
  const a: Asset = {
      ...meta,
      id: key,
      kind,
      ext,
      name: (meta.name || path.basename(file)).slice(0, 146),
      bytes: fs.statSync(file).size,
      date: Date.now(),
    },
    src = db.assetPath(a)
  if (['video', 'image', 'audio'].includes(kind) && ext !== 'svg') {
    try {
      const probe = await inspect(db.prefs, src)
      const video = probe.streams.find((s: any) => s.codec_type === 'video'),
        audio = probe.streams.find((s: any) => s.codec_type === 'audio')
      // Commons also serves Theora video as application/ogg. Check the streams, not the suffix.
      if (ext === 'ogg' && video && !video.disposition?.attached_pic) a.kind = 'video'
      if (['webm', 'mp4'].includes(ext) && audio && (!video || video.disposition?.attached_pic))
        a.kind = 'audio'
      if (
        (a.kind === 'video' && !video) ||
        (a.kind === 'image' && !video) ||
        (a.kind === 'audio' && !audio)
      )
        throw Error('素材の内容と拡張子が一致しません')
      if (video) {
        const rot = Math.abs(video.side_data_list?.[0]?.rotation || 0) === 90
        a.w = rot ? video.height : video.width
        a.h = rot ? video.width : video.height
      }
      a.audio = !!audio
      if (audio?.channels) a.channels = audio.channels
      if (kind !== 'image' || (ext === 'gif' && Number(probe.format.duration) > 0)) {
        a.duration = Number(probe.format.duration || video?.duration || 0)
        if (ext === 'gif' && a.duration && Number(video.nb_frames || 2) > 1) a.kind = 'video'
      }
      if (a.audio)
        try {
          Object.assign(a, await waveform(db.prefs, src, a.duration || 0))
        } catch {
          a.note = '波形を取得できませんでした'
        }
      if (a.kind === 'video') a.alpha = isAlpha(video)
      if (a.kind === 'audio' || a.kind === 'video') await playback(db, a, video, audio)
      if (a.kind === 'video' && db.prefs.proxy) await proxy(db, a)
      if (kind === 'image' && ['heic', 'heif', 'tiff', 'tif'].includes(ext)) {
        const f = db.path('cache', id() + '.png')
        try {
          await run('/usr/bin/sips', ['-s', 'format', 'png', src, '--out', f])
          a.derived = (await importMedia(db, f, [], { name: a.name + ' · PNG', original: a.id })).id
        } finally {
          if (fs.existsSync(f)) fs.unlinkSync(f)
        }
      }
    } catch (e) {
      throw Error(a.name + ' を解析できません ／ ' + String(e))
    }
    try {
      await thumb(db, a)
    } catch {
      /* image fallback is provided by the renderer */
    }
  } else if (kind === 'model') {
    if (ext === 'obj')
      Object.assign(
        a,
        await objLinks(file, src, files, p => importMedia(db, p, [], { folder: '3D 関連ファイル' })),
      )
    await modelConversion(db, a, file, files)
  }
  db.book.assets[key] = a
  db.saveBook()
  return a
}
export async function speech(db: Store, text: string, voice: string, rate: number) {
  if (!text.trim() || text.length > 8000) throw Error('読み上げる文章を入力してください')
  const raw = db.path('cache', id() + '.aiff'),
    wav = db.path('cache', id() + '.wav')
  try {
    await run('/usr/bin/say', [
      '-v',
      voice || 'Kyoko',
      '-r',
      String(clamp(rate, 70, 450)),
      '-o',
      raw,
      '--',
      text,
    ])
    await ff(db.prefs, [...localInput(raw), '-ar', '48000', wav])
    const a = await importMedia(db, wav, [], {
      name: text.slice(0, 28) + ' · ' + voice,
      folder: 'ナレーション',
      author: 'macOS ' + voice,
    })
    const file = db.path('library', a.id + '-voice.json')
    if (!fs.existsSync(file)) atomic(file, { voice, rate, text, hash: a.id, platform: 'macOS' })
    return a
  } finally {
    for (const f of [raw, wav]) if (fs.existsSync(f)) fs.unlinkSync(f)
  }
}
export async function speechTexts(db: Store, assets: Asset[]) {
  const result: Record<string, { duration: number; text: string }> = {}
  for (const a of assets) {
    if (!a.audio || !a.duration) continue
    const file = db.path('library', a.id + '-voice.json')
    if (!fs.existsSync(file) || fs.statSync(file).size > 24e6) continue
    const info = read<{ text: string; hash: string } | null>(file, null)
    if (info?.hash !== a.id || typeof info.text !== 'string' || info.text.length > 8000) continue
    if ((await sha(db.assetPath(a))) !== a.id)
      throw Error(a.name + ' の音声が変更されています。整合性を確認してください')
    result[a.id] = { text: info.text, duration: a.duration }
  }
  return result
}
export async function transcribe(db: Store, a: Asset, signal?: AbortSignal, lang = 'auto', hint = '') {
  if (!a.audio) throw Error('音声を含む素材を選んでください')
  if (
    !['ja', 'auto', 'en', 'zh', 'ko', 'fr', 'de', 'es'].includes(lang) ||
    typeof hint !== 'string' ||
    hint.length > 400
  )
    throw Error('認識言語またはヒントを確認してください')
  const input = db.path('cache', id() + '.wav')
  try {
    await ff(
      db.prefs,
      [...localInput(db.assetPath(a)), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', input],
      signal,
    )
    await run(
      bin(db.prefs, 'whisper'),
      [
        '-m',
        bin(db.prefs, 'whisperModel'),
        '-l',
        lang,
        ...(hint.trim() ? ['--prompt', hint.trim()] : []),
        '-osrt',
        '-of',
        input,
        '-f',
        input,
      ],
      signal,
      3600000,
    )
    return fs.readFileSync(input + '.srt', 'utf8')
  } finally {
    for (const f of [input, input + '.srt']) if (fs.existsSync(f)) fs.unlinkSync(f)
  }
}
