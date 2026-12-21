import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const run = promisify(execFile)

// Electron locks profiles, not shared library paths. Check executable names
// across profiles without reading arguments, environment or open documents.
export function otherStudio(list: string, self: number) {
  return list.split('\n').some(line => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line)
    return !!match && Number(match[1]) !== self && match[2].endsWith('/Contents/MacOS/VIDEO STUDIO')
  })
}
export async function runningStudio() {
  if (process.platform !== 'darwin') return false
  const args = ['-U', String(process.getuid!()), '-ww', '-o', 'pid=,comm=']
  const ps = await run('/bin/ps', args, { timeout: 8000, maxBuffer: 4 * 1024 * 1024 })
  return otherStudio(ps.stdout, process.pid)
}
