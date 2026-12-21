import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

// This path comes only from the signed bundle (or the local development build).
const helper = __dirname.includes('/app.asar/')
  ? path.join(process.resourcesPath, '..', 'MacOS', 'studio-disk')
  : path.resolve(__dirname, __dirname.endsWith('/dist') ? '.' : '../../dist', 'studio-disk')
const run = promisify(execFile)
export const nativeDisk = () => process.platform === 'darwin' && fs.existsSync(helper)
export type SpaceInfo = { privateBytes: number; clone: string; shared: boolean; plain: boolean }

export async function streamInfo(paths: string[]): Promise<(SpaceInfo | undefined)[]> {
  if (!paths.length || !nativeDisk()) return []
  const results: (SpaceInfo | undefined)[] = []
  for (let i = 0; i < paths.length; i += 1000) {
    const files = paths.slice(i, i + 1000)
    if (files.some(s => !path.isAbsolute(s) || s.includes('\0'))) throw Error('読み取れないパスです')
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 30000 })
        let out = ''
        child.once('error', reject)
        child.stdin.once('error', reject)
        child.stdout.setEncoding('utf8').on('data', text => (out += text))
        child.once('close', code =>
          code === 0 ? resolve(out) : reject(new Error('使用量を取得できません')),
        )
        child.stdin.end(files.join('\0') + '\0')
      })
      const lines = data.trimEnd().split('\n')
      if (lines.length !== files.length) throw Error()
      for (const line of lines) {
        const [size, clone, shared, plain] = line.split(' ')
        results.push(
          Number(size) >= 0
            ? {
                privateBytes: Number(size),
                clone,
                shared: shared === '1' && clone !== '0',
                plain: plain === '1',
              }
            : undefined,
        )
      }
    } catch {
      results.push(...files.map(() => undefined))
    }
  }
  return results
}
export function fingerprint(file: string) {
  const st = fs.lstatSync(file, { bigint: true })
  if (!st.isFile()) throw Error('通常ファイルを選択してください')
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/')
}
// The caller owns a unique, previously nonexistent destination. The helper never overwrites.
export async function cloneNew(src: string, dest: string) {
  if (!nativeDisk()) return false
  try {
    await run(helper, ['clone', src, dest], { timeout: 30000 })
  } catch (e) {
    if (fs.lstatSync(dest, { throwIfNoEntry: false })) throw Error('保存先にすでにファイルがあります')
    return false
  }
  const st = await fs.promises.lstat(dest)
  if (!st.isFile()) throw Error('複製対象が変更されました')
  await fs.promises.chmod(dest, 0o600)
  return true
}
export async function duplicateOperation(
  action: 'exchange' | 'attributes' | 'compatible',
  a: string,
  b: string,
) {
  if (!nativeDisk()) throw Error('APFSが必要です')
  await run(helper, [action, a, b], { timeout: 30000 })
}
export async function moveNew(src: string, dest: string) {
  if (nativeDisk()) {
    try {
      await run(helper, ['move', src, dest], { timeout: 30000 })
      return
    } catch (e: any) {
      const code = e.code === 17 ? 'EEXIST' : e.code === 18 ? 'EXDEV' : e.code
      throw Object.assign(
        Error(code === 'EEXIST' ? '同名のファイルがあります' : '保存先へ移動できません'),
        { code },
      )
    }
  }
  await fs.promises.link(src, dest)
  await fs.promises.unlink(src)
}
export async function copyNew(src: string, dest: string) {
  if (!(await cloneNew(src, dest))) {
    await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL)
    await fs.promises.chmod(dest, 0o600)
  }
}
