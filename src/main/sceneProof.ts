import { capture } from './sceneReview'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { sampleFilter, samples, sceneWarnings, compareFrames } from './sceneMotion'

// Standalone, same-turn aid for the production worker. Never executed by the app from a writable folder.
const [a, b, c, clip] = process.argv.slice(2)
const dir = fs.realpathSync('.')
const refIndex = process.argv.indexOf('--reference')
const reference = refIndex < 0 ? [] : source(process.argv[refIndex + 1], true)
const moving = !process.argv.includes('--locked')
const detailIdx = process.argv.indexOf('--detail')
const detail =
  detailIdx < 0 ? undefined : { still: process.argv[detailIdx + 1], clip: process.argv[detailIdx + 2] }
function source(name: string, still = false) {
  if (
    !name ||
    path.basename(name) !== name ||
    !fs.lstatSync(name).isFile() ||
    fs.lstatSync(name).nlink !== 1 ||
    !(still ? /\.(jpg|jpeg|png)$/i : /\.(mov|mp4|m4v)$/i).test(name)
  )
    throw Error('作業直下の静止画3枚と短い試写動画を指定してください')
  return [
    '-protocol_whitelist',
    'file',
    '-format_whitelist',
    still ? 'image2' : 'mov,mp4,m4a,3gp,3g2,mj2',
    ...(still ? ['-f', 'image2', '-pattern_type', 'none'] : []),
    '-i',
    path.join(dir, name),
  ]
}
function ff(args: string[]) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { timeout: 25000, maxBuffer: 10e6 })
}
const stills = [a, b, c].map(name => source(name, true))
const raw = ['-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1']
const proof = stills.map(input => samples(ff([...input, '-vf', sampleFilter, '-frames:v', '1', ...raw]))[0])
const motion = samples(ff([...source(clip), '-vf', 'fps=12,' + sampleFilter, '-frames:v', '9', ...raw]))
const notes = [...sceneWarnings(proof, false), ...sceneWarnings(motion, moving)]
if (detail) {
  const still = samples(ff([...source(detail.still, true), '-vf', sampleFilter, '-frames:v', '1', ...raw]))
  notes.push(...sceneWarnings([...still, ...proof.slice(1, 2)], false))
  if (detail.clip !== clip) {
    const sequence = samples(
      ff([...source(detail.clip), '-vf', 'fps=12,' + sampleFilter, '-frames:v', '9', ...raw]),
    )
    notes.push(...sceneWarnings(sequence, moving).map(n => '見せ場 ' + n))
    if (sequence.length < 5) notes.push('見せ場の連続コマが不足しています')
  }
}
if (motion.length < 5) notes.push('試写を0.5秒以上用意してください')
if (moving && proof.some((v, i) => i > 0 && compareFrames(v, proof[i - 1]).difference < 0.35))
  notes.push('代表地点の画像が重複していないか確認')
const filters = stills.map(
  (_, i) =>
    '[' +
    i +
    ':v]scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[s' +
    i +
    ']',
)
filters.push(
  '[s0][s1][s2]hstack=inputs=3[stills]',
  '[3:v]fps=12,scale=256:144:force_original_aspect_ratio=decrease,pad=256:144:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,tile=6x1[motion]',
)
if (reference.length) {
  // The second view is the matched viewpoint. Put both crops side by side.
  const crop =
    'scale=max(iw\\,512):max(ih\\,288):force_original_aspect_ratio=increase,crop=512:288,setsar=1,format=yuv420p'
  filters.push(
    '[4:v]split=2[full][detail]',
    '[full]scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[ref]',
    '[detail]' + crop + '[refdetail]',
    (detail ? '[5:v]' : '[1:v]') + crop + '[middetail]',
    '[ref][refdetail][middetail]hstack=inputs=3[compare]',
    '[compare][stills][motion]vstack=inputs=3[out]',
  )
} else filters.push('[stills][motion]vstack=inputs=2[out]')
if (detail) {
  const i = reference.length ? 5 : 4
  const crop = 'scale=max(iw\\,512):max(ih\\,288):force_original_aspect_ratio=increase,crop=512:288:'
  const suffix = ',setsar=1,format=yuv420p'
  filters[filters.length - 1] = filters[filters.length - 1].replace('[out]', '[base]')
  filters.push(
    '[' + i + ':v]split=3[left][whole][right]',
    '[left]' + crop + '0:(ih-oh)/2' + suffix + '[a]',
    '[whole]scale=512:288:force_original_aspect_ratio=decrease,pad=512:288:(ow-iw)/2:(oh-ih)/2' +
      suffix +
      '[b]',
    '[right]' + crop + 'iw-ow:(ih-oh)/2' + suffix + '[c]',
    '[a][b][c]hstack=inputs=3[close]',
    '[' +
      (i + 1) +
      ':v]fps=12,scale=256:144:force_original_aspect_ratio=decrease,pad=256:144:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,tile=6x1[focus]',
    '[base][close][focus]vstack=inputs=3[out]',
  )
}
const sheet = ff([
  ...stills.flat(),
  ...source(clip),
  ...reference,
  ...(detail ? [...source(detail.still, true), ...source(detail.clip)] : []),
  '-filter_complex',
  filters.join(';'),
  '-map',
  '[out]',
  '-frames:v',
  '1',
  '-c:v',
  'mjpeg',
  '-q:v',
  '2',
  '-f',
  'image2pipe',
  'pipe:1',
])
if (!sheet.length) throw Error('比較画像を作成できません')
const file = 'proof-' + Date.now() + '.jpg'
fs.writeFileSync(file, sheet, { flag: 'wx', mode: 0o600 })
const shotIndex = process.argv.indexOf('--shot')
const receipt =
  shotIndex < 0
    ? undefined
    : capture(
        process.argv[shotIndex + 1],
        [a, b, c],
        clip,
        file,
        reference.length ? process.argv[refIndex + 1] : undefined,
        notes,
        detail,
      )
console.log(
  JSON.stringify({
    receipt,
    file,
    layout: detail
      ? (reference.length ? '上段は実写・資料中央・見せ場中央。' : '比較写真なし。') +
        '代表3地点と中盤の動き、見せ場の左端・全体・右端と連続試写。'
      : reference.length
        ? '上段は実写資料全体、資料の中央、試作中盤の中央。中段は代表3地点、下段は試写6コマ。'
        : '上段は代表3地点、下段は試写6コマ。資料の比較なし。',
    notes: [...new Set(notes)],
    review:
      '画像と原寸の近景を開き、素材の反復、接地、奥行き、遮蔽の変化、視差を目視確認。検出なしでも品質を保証しない。',
  }),
)
