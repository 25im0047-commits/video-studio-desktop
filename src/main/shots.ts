import fs from 'node:fs'
import { active, clip } from '../shared/model'
import { type Store, sha, atomic, join } from './store'
import { ingestMedia } from './media'
export type ShotSet = {
  source: string
  target: string
  dir: string
  hash: string
  files: string[]
  name: string
}
export async function installShots(db: Store, m: ShotSet) {
  const marker = db.path('library', 'installed-' + m.target + '.json')
  if (!db.docs.has(m.source) || fs.existsSync(marker)) return
  if (db.docs.has(m.target)) {
    atomic(marker, { id: m.target })
    return
  }
  const d = db.get(m.source),
    s = active(d)
  if ((await sha(db.projectPath(m.source, 'project.json'))) !== m.hash)
    throw Error('元のタイムラインが変更されています')
  const shots = s.clips.filter(c => c.kind === 'code').sort((a, b) => a.start - b.start)
  if (shots.length !== m.files.length) throw Error('カット数が一致しません')
  const files = m.files.map((_, i) => join(m.dir, i + 1 + '.mp4'))
  for (const [i, file] of files.entries())
    if ((await sha(file)) !== m.files[i]) throw Error('素材を照合できません ' + (i + 1))
  const proxy = db.prefs.proxy
  try {
    db.prefs.proxy = false

    for (const [i, c] of shots.entries()) {
      const a = await ingestMedia(db, files[i], [], {
        name: c.name + ' · Metal',
        note: '再生成元 ' + m.dir + '/../render.sh ' + (i + 1),
      })
      if (a.id !== m.files[i] || a.kind !== 'video') throw Error('映像を確認できません')
      s.clips[s.clips.indexOf(c)] = {
        ...clip(s, 'video', c.track, c.start, a),
        id: c.id,
        len: c.len,
        name: c.name,
      }
    }
  } finally {
    db.prefs.proxy = proxy
  }
  db.save({ ...d, id: m.target, rev: 0, status: 'active', name: m.name }, '', true)
  db.management.scoped(m.target, 'ai', () => {
    for (const k of m.files) db.management.register(db.book.assets[k])
  })
  db.management.move(m.target, db.management.data.membership[m.source])
  const ids = s.clips.flatMap(c => (c.kind === 'audio' && c.asset ? [c.asset] : []))
  if (ids.length)
    db.management.share({ ids, action: 'project', scope: 'project', project: m.source, target: m.target })
  atomic(marker, { id: m.target })
}
