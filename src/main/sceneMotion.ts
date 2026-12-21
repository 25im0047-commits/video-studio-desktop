// Small luminance samples are diagnostics, never a photorealism score.
export const width = 192,
  height = 108
export const sampleFilter = 'scale=192:108:flags=area,format=gray'
const length = width * height
export function frameStats(a: Buffer) {
  if (a.length !== length) throw Error('確認フレームを取得できません')
  let black = 0,
    white = 0
  for (const v of a) {
    if (v <= 3) black++
    if (v >= 252) white++
  }
  return { black: black / length, white: white / length }
}
export function compareFrames(a: Buffer, b: Buffer) {
  frameStats(a)
  frameStats(b)
  // Compare local shifts in textured blocks. Ignore ambiguous, flat and occluded patches.
  let diff = 0
  for (let i = 0; i < length; i++) diff += Math.abs(a[i] - b[i])
  const shifts: number[] = []
  for (let y = 10; y < height - 10; y += 12)
    for (let x = 10; x < width - 10; x += 12) {
      let min = 255,
        max = 0
      for (let j = -3; j <= 3; j++)
        for (let i = -3; i <= 3; i++) {
          const v = a[(y + j) * width + x + i]
          min = Math.min(min, v)
          max = Math.max(max, v)
        }
      if (max - min < 32) continue
      let best = Infinity,
        next = Infinity,
        shift = 0
      for (let dy = -5; dy <= 5; dy++)
        for (let dx = -5; dx <= 5; dx++) {
          let error = 0
          for (let j = -3; j <= 3; j++)
            for (let i = -3; i <= 3; i++) {
              const k = (y + j) * width + x + i
              error += Math.abs(a[k] - b[k + dy * width + dx])
            }
          if (error < best) {
            next = best
            best = error
            shift = dy * width + dx
          } else if (error < next) next = error
        }
      if (best < 49 * 14 && best < next * 0.8) shifts.push(shift)
    }
  const counts = new Map<number, number>()
  for (const shift of shifts) counts.set(shift, 1 + (counts.get(shift) || 0))
  const dominant = [...counts].sort((a, b) => b[1] - a[1])[0]
  return {
    difference: diff / length,
    tracked: shifts.length,
    uniformTranslation: shifts.length >= 24 && dominant[0] !== 0 && dominant[1] / shifts.length > 0.94,
  }
}
export function sceneWarnings(frames: Buffer[], moving: boolean) {
  const stats = frames.map(frameStats)
  const shifts = frames.slice(1).map((f, i) => compareFrames(frames[i], f))
  const notes: string[] = []
  if (frames.length < 2) notes.push('動きを比較するフレーム不足')
  if (stats.some(s => s.white > 0.35)) notes.push('大きな白飛びの可能性')
  if (stats.some(s => s.black > 0.5)) notes.push('広い黒つぶれの可能性')
  if (moving && shifts.length >= 2) {
    if (shifts.every(v => v.difference < 0.35)) notes.push('試写区間で動きがほぼ検出されません')
    if (shifts.every(v => v.uniformTranslation)) notes.push('画面全体が同じ方向に移動。近景の視差を確認')
  }
  return notes
}
export function samples(data: Buffer) {
  const frames: Buffer[] = []
  for (let i = 0; i + length <= data.length; i += length) frames.push(data.subarray(i, i + length))
  return frames
}
