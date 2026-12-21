import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newProject, active, clip } from '../src/shared/model'
import { adapterSchema, parseManifest, examples, type Table } from '../src/shared/extension'
import { readTable, writeTable } from '../src/main/table'

const settings = { w: 1080, h: 1920, fps: 29.97, name: '字幕' }
test('CSVの改行、引用符、カンマ、日本語、秒と小数FPSが往復する', () => {
  const doc = readTable(
    examples[0].data,
    '\uFEFFin,out,subtitle\r\n0,1.001,"朝,夜"\r\n1.001,4.004,"次の""場面""\n終わり"',
    {},
    settings,
  )
  const [a, b] = active(doc).clips
  assert.equal(b.start, 30)
  assert.equal(b.len, 90)
  assert.equal(b.p.text, '次の"場面"\n終わり')
  assert.equal(a.p.text, '朝,夜')
  assert.equal(a.kind, 'subtitle')
  const result = writeTable(examples[1].data, active(doc))
  assert.equal(result.rows, 2)
  const reread = readTable(examples[0].data, result.text, {}, settings)
  assert.equal(active(reread).clips[1].p.text, b.p.text)
  assert.equal(active(reread).clips[1].len, b.len)
})
test('編集表で扱う列と対応外クリップ、JSON往復、TSVマーカーと数式の無効化', () => {
  const doc = newProject('scene'),
    s = active(doc)
  const c = clip(s, 'text', s.tracks[0].id, 10)
  c.p.text = '=test'
  c.p.color = '#fe1053'
  c.p.w = 821.5
  s.clips.push(c, clip(s, 'code', s.tracks[1].id, 0))
  const schema = examples[2].data
  const result = writeTable(schema, s)
  assert.equal(result.rows, 1)
  assert.equal(result.skipped, 1)
  const read = readTable({ ...schema, kind: 'importer' }, result.text, {}, settings)
  const q = active(read).clips[0]
  assert.equal(q.p.text, '=test')
  assert.equal(q.p.color, c.p.color)
  assert.equal(q.p.w, c.p.w)
  assert.equal(q.start, 10)
  const csv = writeTable({ ...schema, format: 'csv' }, s)
  assert.match(csv.text, /'=test/)
  const markers: Table = {
    kind: 'importer',
    target: 'markers',
    format: 'tsv',
    unit: 'milliseconds',
    columns: { start: 'ms', name: '印' },
  }
  const t = readTable(markers, 'ms\t印\n1001\tマーカー', {}, settings)
  assert.equal(active(t).markers[0].f, 30)
  assert.ok(writeTable({ ...markers, kind: 'exporter' }, active(t)).text.includes('マーカー'))
})
test('壊れた表、逆転区間、未登録素材、無効な書式・接続先・秘密情報の指定で停止', () => {
  for (const source of [
    '',
    'in,out,out\n0,1,2',
    'in,out,subtitle\n3,2,逆',
    'a,b,c\n1,2,3',
    'in,out,subtitle\n1,,x',
  ])
    assert.throws(() => readTable(examples[0].data, source, {}, settings))
  assert.throws(() =>
    readTable(
      { ...examples[2].data, kind: 'importer' },
      '[{"start":0,"end":30,"kind":"audio","asset":"bad"}]',
      {},
      settings,
    ),
  )
  const model = examples[3].data
  for (const endpoint of [
    'http://localhost:8910/img',
    'https://example.org/image',
    'http://127.0.0.1:8920/img?token=x',
    'http://127.0.0.1:80/img',
  ])
    assert.throws(() => adapterSchema.parse({ ...model, endpoint }))
  assert.throws(() => adapterSchema.parse({ ...model, format: 'wav' }))
  assert.throws(() => adapterSchema.parse({ ...model, command: 'shell' }))
  assert.throws(() => adapterSchema.parse({ endpoint: 'https://example.org/?query={query}&token=x' }))
  assert.throws(() => adapterSchema.parse({ endpoint: 'https://example.org/?query=constant' }))
  assert.throws(() =>
    adapterSchema.parse({ ...examples[0].data, columns: { start: 't', end: 't', text: 'title' } }),
  )
  assert.equal(adapterSchema.parse({ endpoint: 'https://example.org/?q={query}' }).kind, 'search')
  for (const m of examples) assert.equal(parseManifest(m, {}).name, m.name)
})
test('演出・テンプレート・材質・ブランドの型と参照を検証する', () => {
  const d = newProject('新規'),
    s = active(d),
    c = clip(s, 'code', s.tracks[0].id, 0)
  s.clips.push(c)
  const parse = (type: string, data: any) => parseManifest({ studio: 1, type, data, name: '例' }, {})
  assert.equal(parse('preset', c).data.kind, 'code')
  assert.equal(parse('template', d).data.id, d.id)
  assert.equal(parse('material', { color: '#abcdef', metalness: 0.4 }).type, 'material')
  assert.equal(parse('brand', { color: '#eeeeee', font: 'Avenir Next' }).type, 'brand')
  assert.throws(() => parse('preset', { ...c, code: '' }))
  assert.throws(() => parse('material', { color: '#abcdef', roughness: -2 }))
  assert.throws(() => parse('brand', { color: '#eeeeee', logo: 'missing' }))
})
