import type { Receipt } from './management'
import type { Job } from './model'

export const movie = (format: string) => ['mp4', 'mov', 'webm', 'gif'].includes(format)
export function fileComponent(input: string, fallback = '動画') {
  const value = input
    .normalize('NFC')
    .replace(/[\/\\:\x00-\x1f\x7f%]/g, '_')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[.\s]+$/, '')
  let result = ''
  for (const c of value) {
    if (new TextEncoder().encode(result + c).length > 206) break
    result += c
  }
  return result || fallback
}
export function movieName(
  pattern: string,
  project: string,
  section: string,
  version: number,
  date: number,
  w: number,
  h: number,
) {
  const dt = new Date(date)
  const values: Record<string, string> = {
    project,
    section: section || '単発動画',
    version: 'v' + String(version).padStart(2, '0'),
    date: [
      dt.getFullYear(),
      String(dt.getMonth() + 1).padStart(2, '0'),
      String(dt.getDate()).padStart(2, '0'),
    ].join('-'),
    resolution: w + 'x' + h,
  }
  return fileComponent(
    pattern.replace(/\{(project|section|date|version|resolution)\}/g, (_, k) => values[k]),
  )
}
export function sameDelivery(a: Receipt, b: Receipt) {
  return a.hash === b.hash && a.name === b.name && a.folder === b.folder && a.directory === b.directory
}
export function gallery(jobs: Job[], receipts: Record<string, Receipt>) {
  const seen = new Set<string>()
  return [...jobs]
    .sort((a, b) => b.date - a.date)
    .filter(j => {
      const r = receipts[j.id]
      if (
        !r ||
        r.state !== 'ready' ||
        j.state !== 'done' ||
        r.hash !== j.info?.hash ||
        !movie(j.opt.format)
      )
        return false
      const token = JSON.stringify([r.directory, r.folder, r.name])
      if (seen.has(token)) return false
      seen.add(token)
      return true
    })
}
