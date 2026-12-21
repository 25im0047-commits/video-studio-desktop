import { z } from 'zod'
import { type Entry, type Assets, checkClipAssets, clipSchema, parseProject } from './model'

const key = z
  .string()
  .min(1)
  .max(80)
  .regex(/^(?!(?:__proto__|constructor|prototype)$)[^\r\n\t\u0000]+$/)
const columns = z.enum([
  'name',
  'kind',
  'start',
  'end',
  'text',
  'asset',
  'track',
  'x',
  'y',
  'w',
  'h',
  'size',
  'color',
  'volume',
  'offset',
  'speed',
])
const table = z
  .object({
    kind: z.enum(['importer', 'exporter']),
    format: z.enum(['csv', 'tsv', 'json']),
    unit: z.enum(['frames', 'seconds', 'milliseconds']),
    target: z.enum(['subtitle', 'text', 'timeline', 'markers']),
    columns: z.partialRecord(columns, key),
  })
  .strict()
  .superRefine((data, ctx) => {
    const c = data.columns,
      names = Object.values(c)
    const problem = (message: string) => ctx.addIssue({ code: 'custom', message })
    if (!c.start || (data.target !== 'markers' && !c.end)) problem('開始列と終了列を指定してください')
    if (
      (data.target === 'markers' && !c.name) ||
      (['text', 'subtitle'].includes(data.target) && !c.text) ||
      (data.target === 'timeline' && !c.kind)
    )
      problem('種類、名前またはテキスト列が必要です')
    if (new Set(names).size !== names.length) problem('同じ列名を複数の項目には使えません')
  })
const search = z
  .object({
    kind: z.literal('search').default('search'),
    endpoint: z
      .string()
      .max(1200)
      .refine(raw => {
        try {
          const u = new URL(raw)
          return (
            u.protocol === 'https:' &&
            !u.port &&
            !u.username &&
            !u.password &&
            !u.hash &&
            !u.hostname.includes('{') &&
            !u.hostname.includes('}') &&
            raw.split('{query}').length === 2 &&
            !Array.from(u.searchParams.keys()).some(k =>
              /token|secret|pass|signature|api.?key|auth/i.test(k),
            )
          )
        } catch {
          return false
        }
      }, '検索語 {query} を含む公開HTTPSのURLが必要です'),
  })
  .strict()
// A local generator has a fixed request shape. No arbitrary headers, command line or file path.
const generator = z
  .object({
    kind: z.literal('generator'),
    output: z.enum(['image', 'model', 'audio']),
    format: z.enum(['png', 'jpg', 'webp', 'glb', 'stl', 'wav', 'mp3', 'flac']),
    endpoint: z
      .string()
      .max(360)
      .refine(raw => {
        if (!/^http:\/\/127\.0\.0\.1:\d{4,5}\/[a-zA-Z0-9_-][a-zA-Z0-9_/-]*$/.test(raw)) return false
        try {
          const u = new URL(raw)
          return Number(u.port) >= 1024 && Number(u.port) <= 65535 && raw === u.href
        } catch {
          return false
        }
      }, '127.0.0.1のポートとパスを指定してください'),
    license: z.string().trim().min(1).max(240).optional(),
  })
  .strict()
  .refine(
    v =>
      ({ image: ['png', 'jpg', 'webp'], audio: ['wav', 'mp3', 'flac'], model: ['glb', 'stl'] })[
        v.output
      ].includes(v.format),
    '生成物と形式が一致しません',
  )
export type Generator = z.infer<typeof generator>
export type Table = z.infer<typeof table>
export const adapterSchema = z.union([table, search, generator])
export type Adapter = z.infer<typeof adapterSchema>
const header = z
  .object({
    studio: z.literal(1),
    type: z.enum(['preset', 'template', 'brand', 'material', 'extension']),
    name: z.string().trim().min(1).max(140),
    data: z.unknown(),
  })
  .strict()
const color = z.string().regex(/^#[a-f\d]{6}$/i)
const unit = z.number().min(0).max(1)
const coat = z
  .object({
    color,
    paint: z.boolean().optional(),
    roughness: unit.optional(),
    metalness: unit.optional(),
    transmission: unit.optional(),
    coat: unit.optional(),
    sheen: unit.optional(),
    anisotropy: unit.optional(),
    alpha: unit.optional(),
    emission: z.number().min(0).max(20).optional(),
    texture: z.string().max(80).optional(),
    pattern: z.enum(['', 'wood', 'cloth']).optional(),
  })
  .strict()
const note = z.string().max(20000).optional()
const brand = z
  .object({
    color,
    colors: note,
    font: note,
    fontAsset: note,
    copy: note,
    rules: note,
    style: note,
    logo: note,
    product: note,
    model: note,
    music: note,
    intro: note,
    outro: note,
  })
  .strict()
export type Manifest = Pick<Entry, 'name' | 'type' | 'data'> & { studio: 1 }
export function parseManifest(value: unknown, assets: Assets): Manifest {
  const m = header.parse(value)
  if (m.type === 'extension') return { ...m, data: adapterSchema.parse(m.data) }
  if (m.type === 'template') {
    const doc = parseProject(m.data, new Set(Object.keys(assets)))
    for (const seq of doc.sequences) for (const c of seq.clips) checkClipAssets(c, assets)
    return { ...m, data: doc }
  }
  if (m.type === 'preset') {
    const c = clipSchema.parse(m.data)
    if (['image', 'video', 'audio', 'model'].includes(c.kind) && !c.asset)
      throw Error('参照する素材が必要です')
    checkClipAssets(c, assets)
    if (c.kind === 'code' && !c.code?.trim()) throw Error('演出コードが空です')
    return { ...m, data: c }
  }
  const data = m.type === 'brand' ? brand.parse(m.data) : coat.parse(m.data)
  const roles: Record<string, string> = {
    logo: 'image',
    product: 'image',
    fontAsset: 'font',
    model: 'model',
    music: 'audio',
    intro: 'video',
    outro: 'video',
    texture: 'image',
  }
  for (const [k, expected] of Object.entries(roles)) {
    const v = (data as Record<string, unknown>)[k]
    if (v && (typeof v !== 'string' || assets[v]?.kind !== expected))
      throw Error(k + ' の参照先がありません。先に同じ素材を追加してください')
  }
  return { ...m, data }
}
export function parseAdapter(entry: Entry) {
  if (entry.type !== 'extension' || entry.trash) throw Error('拡張機能を有効にしてください')
  return adapterSchema.parse(entry.data)
}
export function describe(m: Pick<Entry, 'data' | 'type'>) {
  if (m.type === 'extension') {
    const a = adapterSchema.parse(m.data)
    if (a.kind === 'search') return '素材検索 · ' + a.endpoint
    if (a.kind === 'generator')
      return (
        { image: '画像', audio: '音声', model: '3Dモデル' }[a.output] +
        '生成 · ' +
        a.format.toUpperCase() +
        ' · ' +
        a.endpoint
      )
    const target = { markers: 'マーカー', subtitle: '字幕', text: 'テキスト', timeline: '編集表' }[a.target]
    return (
      target + 'の' + (a.kind === 'importer' ? '読み込み' : '書き出し') + ' · ' + a.format.toUpperCase()
    )
  }
  return { material: '3Dマテリアル', template: 'テンプレート', preset: '演出', brand: 'ブランド' }[m.type]
}
export const examples: Manifest[] = [
  {
    studio: 1,
    type: 'extension',
    name: '字幕表 → タイムライン',
    data: {
      kind: 'importer',
      format: 'csv',
      unit: 'seconds',
      target: 'subtitle',
      columns: { start: 'in', end: 'out', text: 'subtitle' },
    },
  },
  {
    studio: 1,
    type: 'extension',
    name: 'タイムライン → 字幕表',
    data: {
      kind: 'exporter',
      format: 'csv',
      unit: 'seconds',
      target: 'subtitle',
      columns: { start: 'in', end: 'out', text: 'subtitle' },
    },
  },
  {
    studio: 1,
    type: 'extension',
    name: '編集表を書き出す',
    data: {
      kind: 'exporter',
      format: 'json',
      unit: 'frames',
      target: 'timeline',
      columns: {
        track: 'track',
        kind: 'kind',
        start: 'start',
        end: 'end',
        name: 'name',
        text: 'text',
        asset: 'asset',
        x: 'x',
        y: 'y',
        w: 'width',
        h: 'height',
        size: 'size',
        color: 'color',
        speed: 'speed',
        volume: 'volume',
        offset: 'offset',
      },
    },
  },
  {
    studio: 1,
    type: 'extension',
    name: 'ローカル画像生成',
    data: { kind: 'generator', output: 'image', format: 'png', endpoint: 'http://127.0.0.1:8910/image' },
  },
]
