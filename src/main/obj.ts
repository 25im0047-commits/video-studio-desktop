import fs from 'node:fs'
import path from 'node:path'
import { type Asset } from '../shared/model'
import { textureLine, type MaterialFile } from '../shared/obj'

function selected(base: string, name: string, files: string[]) {
  const value = name
    .trim()
    .replace(/^"(.*)"$|^'(.*)'$/, '$1$2')
    .replaceAll('\\', '/')
  if (!value || /^[\w+-]+:/.test(value) || value.includes('\0')) return
  let decoded = value
  try {
    decoded = decodeURIComponent(value)
  } catch {
    /* percent may be a literal in a filename */
  }
  const paths = [path.resolve(path.dirname(base), value), path.resolve(path.dirname(base), decoded)]
  const target = files.find(f => paths.includes(f))
  if (target && fs.lstatSync(target).isFile()) return target
}
export async function objLinks(
  file: string,
  managed: string,
  files: string[],
  load: (file: string) => Promise<Asset>,
) {
  const list: MaterialFile[] = [],
    missing = new Set<string>()
  const lines = (await fs.promises.readFile(managed, 'utf8')).matchAll(/^[ \t]*mtllib[ \t]+([^\r\n]+)/gim)
  const done = new Map<string, Asset>()
  const resolve = async (target: string) => {
    if (!done.has(target)) done.set(target, await load(target))
    return done.get(target)!
  }
  for (const m of lines) {
    const single = selected(file, m[1], files)
    const names = single ? [m[1]] : m[1].match(/"[^"]*"|'[^']*'|\S+/g) || []
    for (const name of names) {
      const lib = selected(file, name, files)
      if (!lib || !/\.mtl$/i.test(lib)) {
        missing.add(path.basename(name))
        continue
      }
      if (fs.statSync(lib).size > 16e6) throw Error('MTLファイルが大きすぎます')
      const a = await resolve(lib)
      const source = await fs.promises.readFile(lib, 'utf8')
      const maps: Record<string, string> = {}
      for (const [i, line] of source.split(/\r?\n/).entries()) {
        const t = textureLine(line)
        if (!t) continue
        const match = selected(lib, t.uri, files)
        if (!match || !/\.(jpe?g|png|webp|avif|bmp|tiff?|heic)$/i.test(match)) {
          missing.add(path.basename(t.uri))
          continue
        }
        const tex = await resolve(match)
        maps[i] = tex.derived || tex.id
      }
      list.push({ file: a.id, maps })
    }
  }
  return { materialFiles: list, missing: [...missing].slice(0, 30) }
}
