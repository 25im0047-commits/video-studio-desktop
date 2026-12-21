// Only called by the turn-local scout, after its explicit network check.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createHash } from 'node:crypto'

export function terrarium(rgb: Uint8Array) {
  if (rgb.length !== 256 * 256 * 3) throw Error('標高画像の大きさが不正です')
  const height = Buffer.alloc(256 * 256 * 4)
  for (let i = 0; i < 256 * 256; i++) {
    const h = rgb[3 * i] * 256 + rgb[3 * i + 1] + rgb[3 * i + 2] / 256 - 32768
    if (h < -12000 || h > 10000) throw Error('標高データの範囲外です')
    height.writeFloatLE(h, 4 * i)
  }
  return height
}

async function tile(url: string) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok || !response.body) throw Error('標高データを取得できません ' + response.status)
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = response.body.getReader()
  for (;;) {
    const { value: bytes, done } = await reader.read()
    if (done) break
    if ((length += bytes.length) > 512 * 1024) {
      await reader.cancel()
      throw Error('標高画像が大きすぎます')
    }
    chunks.push(bytes)
  }
  const input = Buffer.concat(chunks)
  if (
    input.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
    input.readUInt32BE(16) !== 256 ||
    input.readUInt32BE(20) !== 256 ||
    input[24] !== 8 ||
    input[25] !== 2
  )
    throw Error('Terrarium RGB画像が必要です')
  return terrarium(
    execFileSync(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        '-max_pixels',
        '65536',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { input, timeout: 6000, maxBuffer: 256 * 1024 },
    ),
  )
}

export async function terrain(args: string[], allowed: () => boolean) {
  const [name, ...coords] = args
  const [z, x, y, nx = 1, ny = 1] = coords.map(Number)
  if (
    !/^[a-z][a-z0-9_]{0,39}$/.test(name || '') ||
    coords.length < 3 ||
    coords.length > 5 ||
    !coords.every(n => /^\d{1,6}$/.test(n)) ||
    z < 1 ||
    z > 15 ||
    nx < 1 ||
    nx > 3 ||
    ny < 1 ||
    ny > 3 ||
    x + nx > 2 ** z ||
    y + ny > 2 ** z
  )
    throw Error('--terrain 名前 zoom x y [横1〜3] [縦1〜3]、公開地域のタイル番号に限る')
  const filename = name + '.dem'
  if (fs.existsSync(filename) || fs.existsSync(filename + '.json'))
    throw Error('標高データの同名ファイルがあります')
  const size = 2 ** z
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + ny / 2)) / size)))
  const meters = (Math.cos(latitude) * 40075016.686) / size / 256
  const width = nx * 256,
    height = ny * 256
  const out = Buffer.alloc(16 + width * height * 4)
  out.write('DEM1')
  out.writeUInt32LE(width, 4)
  out.writeUInt32LE(height, 8)
  out.writeFloatLE(meters, 12)
  const sources = []
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!allowed()) throw Error('この作業では標高の取得は無効です')
      const url =
        'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' +
        z +
        '/' +
        (x + i) +
        '/' +
        (y + j) +
        '.png'
      const data = await tile(url)
      sources.push(url)
      for (let line = 0; line < 256; line++)
        data.copy(out, 16 + 4 * ((256 * j + line) * width + 256 * i), line * 1024, (line + 1) * 1024)
    }
  if (!allowed()) throw Error('標高の取得を終了しました')
  const meta = {
    filename,
    width,
    height,
    meters,
    sources,
    sha: createHash('sha256').update(out).digest('hex'),
    terms: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    note: 'Mapzen Terrain Tiles / AWS Open Data. 対象地域の出典・利用条件を確認し、加工内容と併せて記録する。北が上。中央緯度での概算間隔。',
  }
  fs.writeFileSync(filename + '.json', JSON.stringify(meta, null, 2), { flag: 'wx', mode: 0o600 })
  fs.writeFileSync(filename, out, { flag: 'wx', mode: 0o600 })
  console.log(JSON.stringify(meta))
}
