// The transport has no Store, renderer or shell access. Only the owning app can consume a request.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { secretLike } from '../shared/providers'
import { holdForProposal } from '../shared/creative'
import { photoAd, privatePhotos } from '../shared/product'

export const jobId = z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine(v => !secretLike(v) && !v.includes('\0'), 'キーや無効な文字を含めないでください')
export const jobSchema = z.strictObject({
  engine: z
    .enum(['timeline', 'photo_ad', 'chatgpt'])
    .describe(
      'timeline: direct local editable cuts. photo_ad: offline photo ad. chatgpt: plan and produce using ChatGPT, sends prompt and relevant media to Codex; only with permission.',
    ),
  prompt: text(8000)
    .optional()
    .describe('For chatgpt and photo_ad only. Omit for timeline and supply shots instead.'),
  title: text(100).optional(),
  files: z
    .array(text(2048))
    .max(48)
    .optional()
    .describe('Absolute local paths to media supplied for this task, in order. No URLs.'),
  format: z.enum(['16:9', '9:16', '1:1']).optional(),
  fps: z.enum(['24', '30', '60']).optional(),
  shots: z
    .array(
      z.strictObject({
        file: z.number().int().min(0).optional(),
        text: text(300).optional(),
        seconds: z.number().min(0.2).max(600).optional(),
        offset: z.number().min(0).max(86400).optional(),
        mute: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(120)
    .optional()
    .describe(
      'timeline only. Ordered shots with zero-based file index and/or title text. For text only omit file.',
    ),
  music: z.number().int().min(0).optional().describe('timeline only. Optional audio file index.'),
  preview: z
    .boolean()
    .optional()
    .describe(
      'Only on explicit request: temporary low resolution preview of the first 30s. No final export.',
    ),
  requestId: jobId.optional().describe('Optional stable UUID for idempotent retries.'),
})
export type Spec = z.infer<typeof jobSchema>
export const frames = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080] }
export const defaultAd = 'この商品のかっこいい広告作って'
export function validateRequest(raw: unknown) {
  const spec = jobSchema.parse(raw),
    files = spec.files || [],
    q = spec.prompt || ''
  if (Buffer.byteLength(JSON.stringify(spec)) > 256 * 1024) throw Error('依頼が大きすぎます')
  if (holdForProposal(q)) throw Error('提案のみ、承認待ちの依頼です。制作は開始しません。')
  if (!q && !files.length && !spec.shots) throw Error('依頼または素材が必要です')
  if (spec.engine !== 'timeline' && (spec.shots || spec.music !== undefined))
    throw Error('カット指定はtimeline専用です')
  if (spec.engine === 'chatgpt' && privatePhotos(q))
    throw Error('端末内のみの依頼にはtimelineまたはphoto_adを使ってください')
  const attachments = path.join(os.homedir(), '.codex', 'attachments') + '/'
  const kinds = files.map(f => {
    const visible = f.startsWith(attachments) ? f.slice(attachments.length) : f
    if (!path.isAbsolute(f) || path.resolve(f) !== f || visible.split('/').some(s => s.startsWith('.')))
      throw Error('指定した素材の通常の絶対パスが必要です')
    if (/\.(png|webp|jpe?g|tiff?|bmp|gif|heic|avif)$/i.test(f)) return 'image'
    if (/\.(mov|mp4|m4v|mkv|avi|webm)$/i.test(f)) return 'video'
    if (/\.(wav|aac|m4a|mp3|ogg|aiff?|flac)$/i.test(f)) return 'audio'
    throw Error('写真・映像・音声ファイルを指定してください')
  })
  if (spec.engine === 'photo_ad' && !photoAd(q || defaultAd, 'direct', 'all', 0, kinds))
    throw Error('写真広告には同じ商品の写真1〜12枚と5〜60秒の広告の制作依頼を指定してください')
  if (spec.engine === 'timeline') {
    if (q) throw Error('timelineはshotsで指定してください。自由文の制作はchatgptを使用してください')
    if (spec.music !== undefined && kinds[spec.music] !== 'audio')
      throw Error('BGMの番号を確認してください')
    if (!spec.shots && !kinds.some(k => k !== 'audio')) throw Error('映像素材またはカット指定が必要です')
    for (const s of spec.shots || []) {
      if (s.file === undefined ? !s.text : !['video', 'image'].includes(kinds[s.file]))
        throw Error('カットの素材番号か文字を確認してください')
      if (s.offset && (s.file === undefined || kinds[s.file] !== 'video'))
        throw Error('開始位置は動画にのみ指定できます')
    }
  }
  return spec
}
export type Result = {
  id: string
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  message: string
  updated: number
  pid?: number
  ownerStarted?: string
  projectId?: string
  title?: string
  clips?: number
  seconds?: number
  preview?: string
  previewError?: string
  stage?: string
}
export const terminal = (s: Result) => !['queued', 'running'].includes(s.state)
export function directory(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = fs.lstatSync(dir)
  if (!st.isDirectory() || st.uid !== process.getuid!() || st.mode & 0o077)
    throw Error('依頼の保存場所を確認してください')
  return dir
}
// Darwin sys/fcntl.h. Kernel releases these locks even on process death.
// Never unlink lock files: all contenders must lock the same inode.
export function lockProfile(profile: string, name: 'dispatch' | 'writer') {
  if (process.platform !== 'darwin') throw Error('macOS専用です')
  const c = fs.constants,
    O_EXLOCK = 0x20
  return fs.openSync(
    path.join(directory(path.join(profile, 'ChatRequests')), name + '.lock'),
    c.O_NOFOLLOW | c.O_CREAT | c.O_RDWR | c.O_NONBLOCK | O_EXLOCK,
    0o600,
  )
}
export function readBounded(f: string) {
  const fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const s = fs.fstatSync(fd)
    if (
      !s.isFile() ||
      s.uid !== process.getuid!() ||
      s.nlink !== 1 ||
      s.size > 256 * 1024 ||
      s.mode & 0o077
    )
      throw Error('依頼ファイルの形式が不正です')
    const b = Buffer.alloc(s.size)
    if (fs.readSync(fd, b, 0, b.length, 0) !== s.size) throw Error('読み込みに失敗しました')
    return JSON.parse(b.toString('utf8'))
  } finally {
    fs.closeSync(fd)
  }
}
const digest = (s: Spec) => createHash('sha256').update(JSON.stringify(s)).digest('hex')
export function jobFolder(profile: string, id: string) {
  return path.join(directory(path.join(profile, 'ChatRequests')), jobId.parse(id))
}
export function writeResult(folder: string, s: Result) {
  const f = path.join(folder, 'status.json'),
    tmp = f + '.' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600, flag: 'wx' })
  fs.renameSync(tmp, f)
}
export function submit(profile: string, raw: unknown) {
  const spec = validateRequest(raw),
    id = spec.requestId || randomUUID(),
    folder = jobFolder(profile, id)
  const tmp = fs.mkdtempSync(path.join(path.dirname(folder), '.submit-'))
  try {
    fs.writeFileSync(path.join(tmp, 'request.json'), JSON.stringify(spec), { mode: 0o600 })
    fs.writeFileSync(path.join(tmp, 'digest.json'), JSON.stringify(digest(spec)), { mode: 0o600 })
    writeResult(tmp, { id, state: 'queued', message: '受付待ち', updated: Date.now() })
    try {
      fs.renameSync(tmp, folder)
      return { id, fresh: true }
    } catch (e) {
      if (!fs.existsSync(folder)) throw e
      if (readBounded(path.join(directory(folder), 'digest.json')) !== digest(spec))
        throw Error('同じ依頼IDに異なる内容は指定できません')
      return { id, fresh: false }
    }
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true })
  }
}
export function startedAt(pid: number) {
  try {
    return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
      encoding: 'utf8',
      env: { LC_ALL: 'C', TZ: 'UTC' },
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return undefined
  }
}
export function status(profile: string, id: string): Result {
  const folder = jobFolder(profile, id)
  if (!fs.existsSync(folder)) throw Error('依頼IDが見つかりません')
  const s: Result = readBounded(path.join(directory(folder), 'status.json'))
  if (s.id !== id) throw Error('依頼IDが一致しません')
  if (s.state === 'queued' && Date.now() - s.updated > 30000)
    return {
      ...s,
      state: 'interrupted',
      message: '受付未確認。旧版を終了し、新版の接続を確認してください。',
    }
  if (s.state === 'running' && s.pid) {
    try {
      process.kill(s.pid, 0)
      if (s.ownerStarted && Date.now() - s.updated > 30000) {
        const now = startedAt(s.pid)
        if (now && now !== s.ownerStarted) throw Error('PID reused')
      }
    } catch {
      return { ...s, state: 'interrupted', message: '処理が中断されました。自動で再実行しません。' }
    }
  }
  return s
}
export function claim(profile: string, id: string) {
  const dir = jobFolder(profile, id),
    s = status(profile, id)
  if (s.state !== 'queued') return
  const f = path.join(dir, 'request.json'),
    p = path.join(dir, 'claimed.json')
  fs.renameSync(f, p)
  try {
    const spec = validateRequest(readBounded(p))
    if (readBounded(path.join(dir, 'digest.json')) !== digest(spec)) throw Error('依頼内容が変更されました')
    return spec
  } finally {
    fs.unlinkSync(p)
  }
}
