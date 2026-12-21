import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { objLinks } from '../src/main/obj'
import { textureLine, materialText, materialList } from '../src/shared/obj'
import { type Asset } from '../src/shared/model'

test('OBJの関連ファイルは一緒に選択したものだけを使い、空白やURLエンコードを処理する', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-obj-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const names = ['sample.obj', 'one library.mtl', 'sky blue.png', 'local.png', 'other.mtl']
  const [obj, mtl, tex, other, lib] = names.map(v => path.join(dir, v))
  fs.writeFileSync(obj, 'mtllib "one library.mtl" other.mtl\nv 0 0 0')
  const src =
    'newmtl one\nmap_Kd -clamp on -s 2 3 sky%20blue.png\nmap_Ks "sky blue.png"\nmap_bump local.png\nnorm https://example.invalid/norm.png\nmap_d file:///other.png'
  fs.writeFileSync(mtl, src)
  for (const file of [tex, other, lib]) fs.writeFileSync(file, 'fixture')
  const seen: string[] = []
  const load = async (file: string) => {
    seen.push(file)
    return { id: file === mtl ? 'a' : 'b', derived: file === tex ? 'tex' : undefined } as Asset
  }
  const r = await objLinks(obj, obj, [obj, mtl, tex], load)
  assert.deepEqual(seen, [mtl, tex])
  assert.deepEqual(r.materialFiles, [{ file: 'a', maps: { 1: 'tex', 2: 'tex' } }])
  assert.deepEqual(r.missing, ['local.png', 'norm.png', 'other.png', 'other.mtl'])
  const text = materialText(src, r.materialFiles[0])
  assert.match(text, /map_Kd -s 2 3 1 studio:\/\/app\/media\/tex\/original/)
  assert.doesNotMatch(text, /local\.png|https:|file:|sky/)
})
test('MTLの互換読込と、指定オプションの変換', () => {
  assert.deepEqual(textureLine('bump -bm 0.1 -o 0.5 0.5 "a b.jpg"'), {
    key: 'bump',
    options: ['-bm', '0.1', '-o', '0.5', '0.5', '0'],
    uri: 'a b.jpg',
  })
  const hash = 'a'.repeat(64)
  assert.deepEqual(materialList({ ext: 'obj', note: 'mtl:' + hash } as Asset), [{ file: hash, maps: {} }])
  assert.deepEqual(materialList({ ext: 'obj', note: 'mtl:../x' } as Asset), [])
})
