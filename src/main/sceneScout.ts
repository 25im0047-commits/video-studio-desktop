// Executed by the production agent, never by the editor on data supplied by a project.
import { plan } from './sceneReview'
import { terrain } from './sceneTerrain'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { previewMedia, searchMedia } from './library'

async function scout() {
  const [name, ...words] = process.argv.slice(2)
  if (name === '--plan') {
    console.log(JSON.stringify(plan(words[0])))
    return
  }
  const marker = 'studio-realism.json'
  const allowed = () =>
    !(
      fs.existsSync('studio-closed') ||
      !fs.lstatSync(marker).isFile() ||
      fs.statSync(marker).size > 1024 ||
      JSON.parse(fs.readFileSync(marker, 'utf8')).network !== true
    )
  if (!allowed()) throw Error('この作業では外部写真の検索は無効です')
  if (name === '--terrain') return terrain(words, allowed)
  const q = words.join(' ').trim()
  if (
    !/^[a-z][a-z0-9_]{0,39}$/.test(name) ||
    !q ||
    q.length > 120 ||
    /[\\/@|=?#\x00-\x1f]|https?:|sk-|bearer/i.test(q)
  )
    throw Error('Specify a shot name and short public keywords or one Commons File: title')
  const disk = fs.statfsSync('.')
  if (disk.bavail * disk.bsize < 64e6) throw Error('Not enough room for photo references')
  const candidates = await searchMedia(q, undefined, undefined, true)
  let count = 0
  for (const item of candidates) {
    if (count === 3 || fs.existsSync('studio-closed')) break
    if (
      !('thumbnail' in item) ||
      !item.thumbnail ||
      !/^image\/jpeg$/i.test(item.mime) ||
      !/^(CC0|CC BY(?:-SA)? [1-4]\.0|Public domain)$/i.test(item.license) ||
      (item.credit !== '不要' && item.author === '不明')
    )
      continue
    let url
    try {
      url = await previewMedia(item.thumbnail)
    } catch (e) {
      if (String(e).includes('HTTP 429')) break
      console.error(String(e))
      continue
    }
    if (fs.existsSync('studio-closed')) break
    if (!url.startsWith('data:image/jpeg;base64,')) continue
    const image = Buffer.from(url.split(',')[1], 'base64')
    if (image.length < 4 || image.readUInt16BE(0) !== 0xffd8) continue
    const sha = createHash('sha256').update(image).digest('hex')
    const file = name + '-ref-' + sha.slice(0, 12) + '.jpg'
    const record = {
      file,
      sha,
      title: item.name,
      url: item.url,
      author: item.author,
      license: item.license,
      terms: item.conditions,
      purpose: 'comparison only',
    }
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, image, { flag: 'wx', mode: 0o600 })
      fs.writeFileSync(file + '.json', JSON.stringify(record, null, 2), { flag: 'wx', mode: 0o600 })
    } else if (
      !fs.lstatSync(file).isFile() ||
      !fs.lstatSync(file + '.json').isFile() ||
      createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== sha
    )
      throw Error('Reference name conflict')
    console.log(JSON.stringify(record))
    count++
    if (count < 3 && !q.startsWith('File:')) await new Promise(r => setTimeout(r, 450))
  }
  if (!count) throw Error('No usable comparison photo. Try a broader term or File:Exact title.jpg')
}
scout().catch(e => {
  console.error(String(e))
  process.exitCode = 1
})
