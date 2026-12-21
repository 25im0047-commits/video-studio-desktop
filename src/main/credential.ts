import { spawn } from 'node:child_process'
import path from 'node:path'
import type { Readable } from 'node:stream'
import type { Platform } from './openai'
export function promptKey(platform: Platform) {
  const helper = __dirname.includes('/app.asar/')
    ? path.join(process.resourcesPath, '..', 'MacOS', 'studio-credential')
    : path.join(__dirname, 'studio-credential')
  return new Promise<void>((resolve, reject) => {
    const child = spawn(helper, [], {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      env: { LANG: 'ja_JP.UTF-8' },
    })
    const chunks: Buffer[] = []
    const stream = child.stdio[3] as Readable
    stream.on('data', (chunk: Buffer) => chunks.push(chunk))
    stream.on('error', () => reject(Error('登録を中止しました')))
    child.once('error', () => reject(Error('入力画面を開けませんでした')))
    child.once('close', code => {
      const bytes = Buffer.concat(chunks)
      try {
        if (code !== 0) throw Error('入力を確認してください')
        if (bytes.length) platform.key(bytes.toString('utf8').trim())
        resolve()
      } catch (e) {
        reject(e)
      } finally {
        bytes.fill(0)
        for (const chunk of chunks) chunk.fill(0)
      }
    })
  })
}
