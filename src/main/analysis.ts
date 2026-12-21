import { spawn } from 'node:child_process'
import readline from 'node:readline'
import fs from 'node:fs'
import { atomic, join, type Store } from './store'
import { bin, inspect, ff, environment, localInput } from './media'

type Mark = { n: number; time: number; score: number }
export function sceneStats() {
  const changes: Mark[] = [],
    windows: Mark[] = [],
    recent: number[] = []
  let n = 0,
    time = 0,
    diff = 0,
    frames = 0,
    windowStart = 0
  function emit() {
    if (!recent.length) return
    const score = recent.reduce((a, b) => a + b, 0) / recent.length
    if (score >= 0.5) {
      windows.push({
        score,
        n: Math.max(0, n - Math.floor(recent.length / 2)),
        time: (windowStart + time) / 2,
      })
      if (windows.length > 300) windows.sort((a, b) => b.score - a.score).splice(120)
    }
    recent.length = 0
  }
  function parse(line: string) {
    if (line.startsWith('frame:')) {
      const x = line.match(/^frame:(\d+).*pts_time:\s*([\d.eE+-]+)/)
      if (!x) return
      n = Number(x[1])
      time = Number(x[2])
      frames = n + 1
    }
    if (line.startsWith('lavfi.scd.mafd=')) diff = Number(line.split('=')[1])
    if (!line.startsWith('lavfi.scd.score=')) return
    const score = Number(line.split('=')[1])
    if (score >= 3) {
      changes.push({ n, time, score })
      if (changes.length > 256) changes.sort((a, b) => b.score - a.score).splice(100)
    }
    if (!recent.length) windowStart = time
    recent.push(score > 7 ? 0 : diff)
    if (time - windowStart >= 0.24) emit()
  }
  function result() {
    emit()
    const best = (all: Mark[], max: number, gap: number) => {
      const picks: Mark[] = []
      for (const x of all.sort((a, b) => b.score - a.score)) {
        if (picks.every(y => Math.abs(y.time - x.time) > gap)) picks.push(x)
        if (picks.length === max) break
      }
      return picks.sort((a, b) => a.n - b.n)
    }
    const cuts = best(changes, 6, 0.13),
      motion = best(windows, 3, 0.6)
    return {
      frames,
      changes: changes
        .sort((a, b) => a.time - b.time)
        .slice(0, 60)
        .map(m => m.time),
      cuts,
      motion,
    }
  }
  return { parse, result }
}
// Read a bounded amount of diagnostics. The process streams one short record per
// decoded frame so hour-long reference material does not become a large buffer.
async function scan(db: Store, file: string, sound: boolean, signal?: AbortSignal) {
  const stats = sceneStats()
  const args = [
    '-hide_banner',
    '-nostdin',
    '-nostats',
    '-xerror',
    ...localInput(file),
    '-map',
    '0:v:0',
    ...(sound ? ['-map', '0:a:0'] : []),
    '-vf',
    'scale=192:-2,scdet=t=7,metadata=mode=print:file=-',
    ...(sound
      ? ['-af', 'silencedetect=n=-45dB:d=0.35,ebur128=peak=true:framelog=verbose,volumedetect']
      : []),
    '-f',
    'null',
    '-',
  ]
  const proc = spawn(bin(db.prefs, 'ffmpeg'), args, {
    env: environment(),
    signal,
    timeout: 3600000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const lines = readline.createInterface({ input: proc.stdout })
  let err = ''
  lines.on('line', stats.parse)
  proc.stderr.on('data', b => {
    err = (err + b.toString()).slice(-36000)
  })
  await new Promise<void>((resolve, reject) => {
    proc.on('error', reject)
    proc.on('close', code =>
      code === 0 ? resolve() : reject(Error('動画解析に失敗しました ／ ' + err.slice(-480))),
    )
  })
  const levels = err
    .split('\n')
    .filter(x => /volume:|silence_start|silence_end|^\s*(I:|LRA:|Peak:)/.test(x))
    .map(x =>
      x
        .split('] ')
        .at(-1)
        ?.trim()
        .replace(/^Peak:/, 'True peak:'),
    )
    .slice(-50)
  return { ...stats.result(), levels }
}
export async function analyze(
  db: Store,
  file: string,
  where: string,
  audioInput: boolean,
  signal?: AbortSignal,
) {
  const probe = await inspect(db.prefs, file, signal),
    secs = Number(probe.format.duration)
  const stream = probe.streams.find((v: any) => v.codec_type === 'video')
  if (!Number.isFinite(secs) || secs <= 0 || !stream) throw Error('解析できる動画を選んでください')
  const sound = probe.streams.some((v: any) => v.codec_type === 'audio')
  const { frames, changes, levels, cuts, motion } = await scan(db, file, sound, signal)
  if (!frames) throw Error('確認用フレームを抽出できません')
  const portrait = stream.height > stream.width,
    filter = portrait
      ? 'scale=288:512:force_original_aspect_ratio=decrease,pad=288:512:(ow-iw)/2:(oh-ih)/2'
      : 'scale=512:320:force_original_aspect_ratio=decrease,pad=512:320:(ow-iw)/2:(oh-ih)/2'
  const attachments: { type: string; path: string }[] = [],
    sheets: { file: string; frames: number[]; columns: number }[] = []
  const unique = (numbers: number[]) =>
    Array.from(new Set(numbers.filter(i => i >= 0 && i < frames))).sort((a, b) => a - b)
  const samples = unique(Array.from({ length: 20 }, (_, i) => Math.round((i * (frames - 1)) / 19)))
  const near = unique(cuts.flatMap(c => [c.n - 1, c.n]))
  const dt = Math.max(1, Math.round((0.06 * frames) / secs))
  const moving = unique(motion.flatMap(m => [m.n - dt, m.n, m.n + dt]))
  for (const [name, indices, columns] of [
    ['contact.jpg', samples, portrait ? 5 : 4],
    ['cuts.jpg', near, portrait ? 4 : 2],
    ['motion.jpg', moving, 3],
  ] as const) {
    if (!indices.length) continue
    const jpg = join(where, name),
      cols = Math.min(columns, indices.length)
    const select = indices.map(n => 'eq(n,' + n + ')').join('+')
    await ff(
      db.prefs,
      [
        '-y',
        ...localInput(file),
        '-map',
        '0:v:0',
        '-vf',
        "select='" +
          select +
          "'," +
          filter +
          ',tile=' +
          cols +
          'x' +
          Math.ceil(indices.length / cols) +
          ':padding=3',
        '-frames:v',
        '1',
        '-q:v',
        '2',
        jpg,
      ],
      signal,
      3600000,
    )
    if (!fs.existsSync(jpg)) throw Error('確認用フレームが見つかりません')
    attachments.push({ type: 'localImage', path: jpg })
    sheets.push({ file: name, frames: indices, columns: cols })
  }
  if (sound && audioInput) {
    const audio = join(where, 'sound.wav')
    await ff(
      db.prefs,
      ['-y', ...localInput(file), '-map', '0:a:0', '-t', '60', '-ac', '1', '-ar', '24000', audio],
      signal,
    )
    attachments.push({ type: 'localAudio', path: audio })
  }
  const summary = {
    method:
      '時系列' +
      samples.length +
      'コマ' +
      (near.length ? '・カット候補前後' + near.length + 'コマ' : '') +
      (moving.length ? '・動きの大きい箇所' + moving.length + 'コマ' : '') +
      (sound ? '・音量と無音区間とトゥルーピーク' : '') +
      (sound && audioInput ? '・音声先頭最大60秒' : ''),
    secs,
    frames,
    sheets,
    changes,
    motion,
    levels,
    probe,
  }
  atomic(join(where, 'analysis.json'), summary)
  return { summary, attachments }
}
