import { parse } from 'csv-parse/sync'
import { stringify } from 'csv-stringify/sync'
import {
  newProject,
  newTrack,
  active,
  clip,
  end,
  checkClipAssets,
  parseProject,
  type Assets,
  type Kind,
  type Project,
  type Seq,
} from '../shared/model'
import { type Table } from '../shared/extension'

const limit = 50000
const channels = ['x', 'y', 'w', 'h', 'volume', 'size'] as const
const fields = ['speed', 'offset'] as const
const media = new Set(['image', 'audio', 'video', 'model'])
const supported = ['text', 'subtitle', 'image', 'audio', 'video', 'model', 'shape']
const rowsFor = (schema: Table, text: string): Record<string, unknown>[] => {
  if (!text || Buffer.byteLength(text) > 8e6) throw Error('空ではない8 MB以内の表を選択してください')
  const source = text.replace(/^\uFEFF/, '')
  const rows =
    schema.format === 'json'
      ? JSON.parse(source)
      : parse(source, {
          delimiter: schema.format === 'tsv' ? '\t' : ',',
          skip_empty_lines: true,
          columns: (columns: string[]) => {
            if (
              columns.some(k => !k || ['__proto__', 'constructor', 'prototype'].includes(k)) ||
              new Set(columns).size !== columns.length
            )
              throw Error('列名の空白や重複を確認してください')
            return columns
          },
          max_record_size: 500000,
        })
  if (!Array.isArray(rows) || !rows.length || rows.length > limit) throw Error('1～50,000件の行が必要です')
  if (rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
    throw Error('各行に列名と値を指定してください')
  return rows
}
export function readTable(
  schema: Table,
  text: string,
  assets: Assets,
  options: Pick<Seq, 'w' | 'h' | 'fps' | 'name'>,
): Project {
  if (schema.kind !== 'importer') throw Error('読み込み用の拡張を選んでください')
  const d = newProject(options.name, options.w, options.h, options.fps),
    s = active(d)
  const rows = rowsFor(schema, text)
  if (schema.target === 'timeline') s.tracks = []
  const tracks = new Map<string, string>()
  const convert = (v: number) =>
    Math.round(schema.unit === 'frames' ? v : (v * s.fps) / (schema.unit === 'milliseconds' ? 1000 : 1))
  for (const [i, row] of rows.entries()) {
    const issue = (label: string) => Error(i + 1 + '行目 ／ ' + label)
    const get = (k: keyof Table['columns']) => {
      const name = schema.columns[k]
      if (!name || !Object.hasOwn(row, name)) return undefined
      const v = row[name]
      if (v == null) return undefined
      if (typeof v !== 'string' && typeof v !== 'number') throw issue(name + ' の値を確認してください')
      return String(v)
    }
    const num = (k: keyof Table['columns']) => {
      const v = get(k)
      if (
        !v?.trim() ||
        !Number.isFinite(Number(v)) ||
        (schema.unit === 'frames' && ['start', 'end'].includes(k) && !Number.isInteger(Number(v)))
      )
        throw issue((schema.columns[k] || k) + ' は数値が必要です')
      return Number(v)
    }
    const start = convert(num('start')),
      name = get('name')?.trim()
    if (start < 0) throw issue('開始時刻が負です')
    if (schema.target === 'markers') {
      if (!name) throw issue('マーカーの名前がありません')
      s.markers.push({ f: start, name })
      continue
    }
    const stop = convert(num('end'))
    if (stop <= start) throw issue('終了時刻は開始時刻より後にしてください')
    const kind = (schema.target === 'timeline' ? get('kind') : schema.target) as Kind
    if (!supported.includes(kind)) throw issue('未対応の種類です ／ ' + (kind || '空白'))
    const key = get('asset')?.trim()
    const asset = key && Object.hasOwn(assets, key) ? assets[key] : undefined
    if (media.has(kind) && (!asset || asset.kind !== kind || asset.playback))
      throw issue('同じ種類の登録済み素材IDが必要です')
    let track = s.tracks[0]?.id
    if (schema.target === 'timeline') {
      const label = get('track')?.trim() || '読み込み'
      if (!tracks.has(label)) {
        if (tracks.size >= 256) throw issue('レイヤー数が256を超えています')
        const t = newTrack(label)
        s.tracks.push(t)
        tracks.set(label, t.id)
      }
      track = tracks.get(label)!
    }
    const c = clip(s, kind, track, start, media.has(kind) ? asset : undefined)
    c.len = stop - start
    if (name) c.name = name
    if (['text', 'subtitle'].includes(kind)) {
      const value = get('text')
      if (value == null) throw issue('本文の列がありません')
      c.p.text = value
    }
    for (const k of fields) if (get(k)?.trim()) c[k] = num(k)
    for (const k of channels) if (get(k)?.trim()) c.p[k] = num(k)
    const paint = get('color')
    if (paint) {
      if (!/^#[a-f0-9]{6}$/i.test(paint)) throw issue('色は #RRGGBB 形式で指定してください')
      c.p.color = paint
    }
    if (
      c.len > 1e8 ||
      c.speed < 0.0625 ||
      c.speed > 16 ||
      c.offset < 0 ||
      ['w', 'h', 'size'].some(p => c.p[p] != null && Number(c.p[p]) <= 0)
    )
      throw issue('長さ、速度、サイズを確認してください')
    checkClipAssets(c, assets)
    s.clips.push(c)
  }
  return parseProject(d, new Set(Object.keys(assets)))
}

export function writeTable(schema: Table, s: Seq) {
  if (schema.kind !== 'exporter') throw Error('書き出し用の拡張を選んでください')
  const convert = (n: number) =>
    schema.unit === 'frames'
      ? n
      : Number(((n * (schema.unit === 'milliseconds' ? 1000 : 1)) / s.fps).toFixed(8))
  type Value = string | number | boolean | undefined
  const columns = Object.entries(schema.columns)
  const rows: Record<string, Value>[] = []
  function add(data: Record<string, Value>) {
    rows.push(Object.fromEntries(columns.map(([k, name]) => [name, data[k] ?? ''])))
  }
  let skipped = 0
  if (schema.target === 'markers') {
    for (const m of [...s.markers].sort((a, b) => a.f - b.f))
      add({ name: m.name, start: convert(m.f), kind: 'marker' })
  } else {
    const grouped = new Map(s.tracks.map(t => [t.id, [] as typeof s.clips]))
    for (const c of s.clips) grouped.get(c.track)?.push(c)
    for (const t of s.tracks)
      for (const c of grouped.get(t.id)!.sort((a, b) => a.start - b.start)) {
        if (schema.target !== 'timeline' && schema.target !== c.kind) continue
        if (!supported.includes(c.kind)) {
          skipped++
          continue
        }
        add({
          kind: c.kind,
          track: t.name,
          start: convert(c.start),
          end: convert(end(c)),
          name: c.name,
          asset: c.asset,
          offset: c.offset,
          speed: c.speed,
          text: ['text', 'subtitle'].includes(c.kind) ? c.p.text : '',
          color: c.p.color,
          ...Object.fromEntries(channels.map(k => [k, c.p[k]])),
        })
      }
  }
  if (!rows.length) throw Error('このシーケンスに対象の項目がありません')
  const text =
    schema.format === 'json'
      ? JSON.stringify(rows, null, 2)
      : stringify(rows, {
          bom: true,
          header: true,
          columns: columns.map(([, n]) => n),
          escape_formulas: true,
          delimiter: schema.format === 'tsv' ? '\t' : ',',
        })
  return { text, rows: rows.length, skipped }
}
