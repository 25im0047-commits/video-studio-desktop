import { tr } from './locale'
import { z } from 'zod'

export const kinds = [
  'video',
  'image',
  'audio',
  'text',
  'subtitle',
  'shape',
  'model',
  'scene',
  'camera',
  'light',
  'effect',
  'transition',
  'adjust',
  'code',
] as const
export type Kind = (typeof kinds)[number]
export const labels: Record<Kind, string> = {
  video: '動画',
  image: '画像',
  audio: '音声',
  text: 'テキスト',
  subtitle: '字幕',
  shape: '図形',
  model: '3Dモデル',
  scene: '3Dシーン',
  camera: 'カメラ',
  light: '照明',
  effect: 'エフェクト',
  transition: 'トランジション',
  adjust: '調整',
  code: 'コード',
}
export const id = (): string => crypto.randomUUID()
const ident = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const tag = z.string().trim().min(1).max(150)
const num = z.number().finite().min(-1e8).max(1e8)
const frame = z.number().int().min(0).max(100_000_000)
const fields = z.record(
  z.string().regex(/^(?!(?:constructor|prototype|__proto__)$)[\w.-]{1,100}$/),
  z.union([num, z.boolean(), z.string().max(50000)]),
)
export type Values = z.infer<typeof fields>
export const eases = {
  linear: '一定',
  in: '加速',
  out: '減速',
  smooth: '加速・減速',
  spring: 'スプリング',
  bounce: 'バウンス',
  hold: '保持',
  bezier: 'ベジェ',
}
export const keySchema = z.object({
  f: frame,
  v: num,
  e: z.enum(Object.keys(eases) as [keyof typeof eases, ...(keyof typeof eases)[]]).default('smooth'),
  curve: z.tuple([num, num, num, num]).optional(),
})
export type Key = z.infer<typeof keySchema>
const keys = z.record(
  z.string().regex(/^(?!(?:constructor|prototype|__proto__)$)[a-zA-Z0-9_.-]{1,100}$/),
  z.array(keySchema).max(10000),
)
export const parameter = z.object({
  key: ident.refine(k => !['__proto__', 'constructor', 'prototype'].includes(k)),
  label: tag,
  type: z.enum(['range', 'number', 'color', 'text', 'checkbox', 'select', 'asset', 'vector', 'curve']),
  min: num.optional(),
  max: num.optional(),
  step: num.optional(),
  options: z.array(z.string()).optional(),
})
export type Param = z.infer<typeof parameter>
export const trackSchema = z.object({
  id: ident,
  name: tag,
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  mute: z.boolean().optional(),
  solo: z.boolean().optional(),
})
export type Track = z.infer<typeof trackSchema>
export const clipSchema = z.object({
  id: ident,
  track: ident,
  kind: z.enum(kinds),
  name: tag,
  start: frame,
  len: frame.min(1),
  asset: ident.optional(),
  offset: num.min(0).default(0),
  phase: num.default(0),
  speed: num.min(0.0625).max(16).default(1),
  codeSpace: z.object({ w: num.positive(), h: num.positive(), fps: z.number().min(1).max(240) }).optional(),
  sourceLayout: z
    .object({ w: frame.min(16).max(8192), h: frame.min(16).max(8192), fps: z.number().min(1).max(240) })
    .optional(),
  group: ident.optional(),
  locked: z.boolean().optional(),
  p: fields,
  keys: keys.default({}),
  code: z.string().max(400000).optional(),
  params: z.array(parameter).max(128).optional(),
  parts: z.record(z.string().regex(/^\d{1,8}$/), fields).optional(),
  faces: z.record(z.string().regex(/^\d{1,8}:\d{1,9}$/), z.string().regex(/^#[\da-fA-F]{6}$/)).optional(),
})
export type Clip = z.infer<typeof clipSchema>
export const seqSchema = z.object({
  id: ident,
  name: tag,
  w: frame.min(16).max(8192),
  h: frame.min(16).max(8192),
  fps: z.number().min(1).max(240),
  bg: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  tracks: z.array(trackSchema).min(1).max(256),
  clips: z.array(clipSchema).max(50000),
  markers: z.array(z.object({ f: frame, name: tag })),
  range: z.tuple([frame, frame]).optional(),
})
export type Seq = z.infer<typeof seqSchema>
export const schema = z.object({
  schema: z.literal(2),
  id: ident,
  rev: frame,
  name: tag,
  created: frame.or(z.number().int().positive()),
  updated: z.number().int(),
  status: z.enum(['active', 'archive', 'trash']).default('active'),
  tags: z.array(tag).default([]),
  active: ident,
  sequences: z.array(seqSchema).min(1),
  brand: ident.optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  notes: z.string().max(50000).optional(),
  render: fields.optional(),
})
export type Project = z.infer<typeof schema>
export function parseProject(input: unknown, assets?: Set<string>): Project {
  const data = structuredClone(input) as Project
  if (Number(data.schema) === 1) {
    data.schema = 2
    data.active ??= data.sequences[0]?.id
    for (const s of data.sequences) {
      s.markers ??= []
      for (const c of s.clips) c.keys ??= {}
    }
  }
  const doc = schema.parse(data)
  if (!doc.sequences.some(s => s.id === doc.active)) throw Error('選択シーケンスがありません')
  function unique(list: { id: string }[]) {
    if (new Set(list.map(v => v.id)).size !== list.length) throw Error('IDの重複があります')
  }
  unique(doc.sequences)
  for (const s of doc.sequences) {
    unique(s.tracks)
    unique(s.clips)
    if (s.range && s.range[0] >= s.range[1]) throw Error('範囲の終了は開始より後にしてください')
    const tracks = new Set(s.tracks.map(t => t.id))
    for (const c of s.clips) {
      if (!tracks.has(c.track)) throw Error('参照先レイヤーがありません')
      if (['video', 'image', 'model', 'audio'].includes(c.kind) && !c.asset) throw Error('素材が未指定です')
      if (assets) for (const k of refs(c)) if (!assets.has(k)) throw Error('未登録の素材 ' + k)
      for (const a of Object.values(c.keys)) {
        a.sort((x, y) => x.f - y.f)
        if (a.some((k, i) => i && k.f === a[i - 1].f)) throw Error('同じ位置に複数のキーがあります')
      }
    }
  }
  return doc
}
export interface Rights {
  url?: string
  author?: string
  license?: string
  commercial?: string
  credit?: string
  conditions?: string
}
export interface Asset extends Rights {
  id: string
  name: string
  kind: 'image' | 'video' | 'audio' | 'model' | 'font' | 'texture' | 'srt' | 'file'
  ext: string
  bytes: number
  date: number
  duration?: number
  w?: number
  h?: number
  audio?: boolean
  channels?: number
  wave?: number[]
  peak?: number
  thumb?: boolean
  proxy?: boolean
  alpha?: boolean
  playback?: boolean
  tags?: string
  folder?: string
  star?: boolean
  derived?: string
  original?: string
  note?: string
  materialFiles?: import('./obj').MaterialFile[]
  missing?: string[]
  companions?: string[]
}
export type Assets = Record<string, Asset>
export type Entry = {
  id: string
  type: 'brand' | 'preset' | 'template' | 'material' | 'extension'
  name: string
  version: number
  date: number
  data: any
  trash?: boolean
}
export type Book = { assets: Assets; entries: Entry[] }
export type Prefs = {
  language: 'ja' | 'en'
  theme: 'system' | 'dark' | 'light'
  w: number
  h: number
  fps: number
  model: string
  effort: string
  reviewModel: string
  reviewEffort: string
  autoReview: boolean
  autoFix: boolean
  limit: number
  parallel: number
  fullAccess: boolean
  guided?: boolean
  network: boolean
  autosave: number
  historyDays: number
  quality: number
  paths: Record<string, string>
  shortcut: Record<string, string>
  backup: boolean
  versions: boolean
  updateDir?: string
  proxy: boolean
  scope: string
}
export const defaults: Prefs = {
  language: 'ja',
  theme: 'system',
  w: 1920,
  h: 1080,
  fps: 60,
  model: '',
  effort: '',
  reviewModel: '',
  reviewEffort: '',
  autoReview: false,
  autoFix: false,
  limit: 0,
  parallel: 0,
  fullAccess: true,
  network: true,
  autosave: 1,
  historyDays: 90,
  quality: 0.5,
  paths: {},
  shortcut: { split: 'b', marker: 'm', group: 'g', fit: 'f' },
  backup: true,
  versions: true,
  proxy: false,
  scope: 'all',
}
export type Model = {
  id: string
  label: string
  efforts: string[]
  default: string
  primary: boolean
  inputs: string[]
}
export type Session = {
  drawing?: { job: string; rev: number; scope: string; fingerprint: string }
  id: string
  name: string
  thread?: string
  binding?: { project: string; session: string; fingerprint: string; thread: string }
  messages: {
    role: string
    localAd?: boolean
    production?: import('./creative').ProductionNote
    provider?: 'codex' | 'api'
    requestId?: string
    text: string
    date: number
    files?: string[]
    context?: {
      mode: string
      fingerprint: string
      digest: string
      sources: string[]
      assets: string[]
      memories: string[]
    }
    job?: string
    mode?: string
    scope?: Scope
    model?: string
    effort?: string
    revision?: number
    project?: string
  }[]
  model?: string
  effort?: string
}
export type Scope = { type: string; ids?: string[]; track?: string; range?: [number, number]; key?: string }
export type ExportOpt = {
  scope?: Scope
  w: number
  h: number
  fps: number
  start: number
  end: number
  format: string
  codec: string
  quality: number
  bitrate: number
  audio: string
  audioRate: number
  alpha: boolean
  review: boolean
  folder?: string
}
export type Job = {
  id: string
  project: string
  rev: number
  name: string
  date: number
  state: string
  progress: number
  opt: ExportOpt
  file?: string
  error?: string
  info?: any
  review?: any
  pastReviews?: { id: string; checksum: string }[]
  purpose?: 'manual' | 'production' | 'preview' | 'test'
  customName?: string
  conversation?: string
  requestId?: string
  deliveryError?: string
  completed?: number
  snapshotHash?: string
  parent?: string
  pid?: number
  fileError?: string
  checking?: boolean
  pruned?: boolean
}
export type Current = {
  management: import('./management').ManagementData
  movieRoot: string
  free: number
  posters?: string[]
  projects: Project[]
  book: Book
  prefs: Prefs
  root: string
  jobs: Job[]
  verification?: boolean
  version: string
  issues: string[]
  importedMovies?: number
  tools: Record<string, any>
  update?: { file: string; version: string }
}
export const active = (d: Project) => d.sequences.find(s => s.id === d.active)!
export function refs(c: Clip) {
  return [
    c.asset,
    c.p.texture,
    c.p.hdri,
    c.p.fontAsset,
    ...(c.params || []).filter(x => x.type === 'asset').map(x => c.p[x.key]),
    ...Object.values(c.parts || {}).map(x => x.texture),
  ].filter((v): v is string => typeof v === 'string' && !!v)
}
export function checkClipAssets(c: Clip, assets: Assets) {
  const expect = (key: unknown, kind: string) => {
    if (key == null || key === '') return
    if (typeof key !== 'string' || !Object.hasOwn(assets, key) || assets[key].kind !== kind)
      throw Error('「' + c.name + '」の素材の種類を確認してください（' + kind + '）')
  }
  if (['video', 'image', 'audio', 'model'].includes(c.kind)) expect(c.asset, c.kind)
  else if (c.asset) throw Error('この種類のクリップには直接素材を割り当てられません')
  expect(c.p.hdri, 'texture')
  expect(c.p.texture, 'image')
  expect(c.p.fontAsset, 'font')
  for (const part of Object.values(c.parts || {})) expect(part.texture, 'image')
  for (const p of c.params || []) if (p.type === 'asset') expect(c.p[p.key], 'image')
}
export const brandRefs = (data: any) =>
  ['logo', 'product', 'model', 'music', 'intro', 'outro', 'fontAsset']
    .map(k => data?.[k])
    .filter((v): v is string => !!v && typeof v === 'string')
export function dependencyIds(assets: Assets, initial: string[]) {
  const all = new Set(initial)
  for (const key of all) {
    const a = assets[key]
    if (a?.derived) all.add(a.derived)
    if (a?.original) all.add(a.original)
    if (a?.ext === 'obj' && !a.materialFiles && /^mtl:[a-f\d]{64}$/.test(a.note || ''))
      all.add(a.note!.slice(4))
    for (const m of a?.materialFiles || []) {
      all.add(m.file)
      for (const k of Object.values(m.maps)) all.add(k)
    }
    for (const k of a?.companions || []) all.add(k)
  }
  return all
}
export const clamp = (n: number, a: number, b: number) => Math.min(Math.max(n, a), b)
export const end = (c: Clip) => c.start + c.len
export const duration = (s: Seq) => s.clips.reduce((n, c) => Math.max(n, end(c)), 0)
export const media = (key: string, variant = 'original') => 'studio://app/media/' + key + '/' + variant
export function codeTime(f: number, fps: number) {
  const n = Math.max(0, Math.round(f)),
    t = Math.floor(n / fps)
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60, n - Math.ceil(t * fps - 1e-8)]
    .map(v => String(v).padStart(2, '0'))
    .join(':')
}
export function size(b: number) {
  return b >= 1073741824
    ? (b / 1073741824).toFixed(2) + ' GB'
    : b >= 1048576
      ? (b / 1048576).toFixed(1) + ' MB'
      : Math.ceil(b / 1024) + ' KB'
}
export const date = (ms: number) =>
  new Date(ms).toLocaleString(globalThis.document?.documentElement.lang === 'en' ? 'en-US' : 'ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const newTrack = (name: string): Track => ({ id: id(), name })
export function newSeq(w = 1920, h = 1080, fps = 60, name = tr('シーケンス 1')): Seq {
  return {
    id: id(),
    name,
    w,
    h,
    fps,
    bg: '#101115',
    tracks: ['タイトル', '映像 2', '映像 1', 'オーディオ'].map(tr).map(newTrack),
    clips: [],
    markers: [],
  }
}
export function newProject(name: string, w = 1920, h = 1080, fps = 60): Project {
  const seq = newSeq(w, h, fps)
  return {
    id: id(),
    name,
    schema: 2,
    rev: 0,
    created: Date.now(),
    updated: Date.now(),
    active: seq.id,
    sequences: [seq],
    tags: [],
    status: 'active',
  }
}
export const defaultCode =
  'const {count,color}=p;\nctx.fillStyle=color;\nfor(let i=0;i<count;i++){\n  const a=i*Math.PI*2/count+t*.6;\n  const r=h*(.26+.08*Math.sin(a*4+t*3));\n  ctx.beginPath();ctx.arc(w/2+r*Math.cos(a),h/2+r*Math.sin(a),h*.012,0,Math.PI*2);ctx.fill();\n}'
export function clip(s: Seq, kind: Kind, track: string, start: number, asset?: Asset): Clip {
  const sub = kind === 'subtitle',
    text = sub || kind === 'text',
    ratio = (asset?.w || s.w) / (asset?.h || s.h),
    w = Math.min(s.w, s.h * ratio)
  const p: Values = {
    x: s.w / 2,
    y: s.h * (sub ? 0.85 : 0.5),
    w: text ? s.w * 0.86 : kind === 'shape' ? s.w * 0.32 : w,
    h: text ? s.h * 0.18 : kind === 'shape' ? s.h * 0.28 : w / ratio,
    opacity: 1,
    rotation: 0,
    scale: 1,
    volume: 1,
    pan: 0,
    fadeIn: 0,
    fadeOut: 0,
    blend: 'source-over',
    color: kind === 'shape' ? '#7563fa' : '#ffffff',
  }
  if (text)
    Object.assign(p, {
      text: tr(sub ? '字幕' : 'テキスト'),
      size: Math.round(Math.min(s.w, s.h) * (sub ? 0.055 : 0.092)),
      font: 'Hiragino Sans',
      weight: 700,
      align: 'center',
      outline: sub ? 4 : 0,
      stroke: '#121219',
      tracking: 0,
    })
  if (kind === 'shape') Object.assign(p, { shape: 'rect', radius: 16 })
  if (['scene', 'model', 'light', 'camera'].includes(kind))
    Object.assign(p, {
      yaw: 0,
      pitch: 0,
      roll: 0,
      turn: 0,
      azimuth: 22,
      elevation: 12,
      distance: 3.5,
      fov: 35,
      light: 3.2,
      lightX: 4,
      lightY: 5,
      ambient: 1.1,
      lightColor: '#fff4e5',
      roughness: 0.33,
      metalness: 0.27,
      color: '#e7e6ef',
      paint: kind === 'scene',
      geometry: 'knot',
      explode: 0,
      shadow: true,
    })
  if (kind === 'adjust' || kind === 'effect')
    Object.assign(p, { fx: kind === 'effect' ? 'glow' : 'grade', amount: 0.6 })
  if (kind === 'transition') Object.assign(p, { fx: 'wipe', amount: 1, color: '#100e20' })
  const c: Clip = {
    id: id(),
    kind,
    track,
    start: Math.max(0, Math.round(start)),
    name: asset?.name?.slice(0, 145) || tr(labels[kind]),
    asset: asset?.id,
    len: Math.max(1, Math.round((asset?.duration || (kind === 'transition' ? 0.7 : sub ? 2 : 4)) * s.fps)),
    p,
    offset: 0,
    speed: 1,
    phase: 0,
    keys: {},
  }
  if (kind === 'code') {
    c.code = defaultCode
    c.params = [
      { key: 'count', label: '粒子数', type: 'range', min: 3, max: 400, step: 1 },
      { key: 'color', label: '色', type: 'color' },
    ]
    c.p.count = 56
    c.p.color = '#a79aff'
  }
  return c
}
// Compare the editable content, after the same normalization used by save(). UUIDs and array
// order matter, JSON object key order and absent optional fields do not.
export function exportIdentity(d: Project) {
  const normalized = parseProject(d)
  return JSON.stringify([normalized.id, active(normalized)], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(k => [k, value[k]]),
        )
      : value,
  )
}
export function exportDefaults(s: Seq, review: boolean): ExportOpt {
  return {
    w: s.w,
    h: s.h,
    fps: s.fps,
    start: 0,
    end: duration(s),
    format: 'mp4',
    codec: 'libx264',
    quality: 17,
    bitrate: 0,
    audio: 'aac',
    audioRate: 192,
    alpha: false,
    review,
  }
}
