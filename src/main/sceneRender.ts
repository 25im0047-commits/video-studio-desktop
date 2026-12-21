// Bundled command for Codex to run in the request folder. Never launched by the editor.
import fs from 'node:fs'
import path from 'node:path'
import {
  digest,
  drawer,
  shotKey,
  checkReview,
  inspection,
  delivery,
  previewRecord,
  type Shot,
} from './sceneReview'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import type { Drawing } from './drawProgress'
const id = path.basename(process.cwd()).replace(/^work-/, '')
const parent = process.ppid
const children = new Set<ChildProcess>()
let stopped = false,
  slow = false,
  problem = ''
const status: Drawing = { phase: 'probe', total: 0, saved: 0, shot: 1, shots: 0, eta: 0, updated: 0 }
function publish(phase: Drawing['phase']) {
  status.phase = phase
  status.updated = Date.now()
  const temp = '.progress-' + randomUUID()
  fs.writeFileSync(temp, JSON.stringify({ id, ...status }), { flag: 'wx' })
  fs.renameSync(temp, 'studio-progress.json')
}
function interrupt() {
  stopped = true
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL')
  }, 900).unref()
}
function check() {
  if (stopped || process.ppid !== parent || fs.existsSync('studio-closed')) {
    stopped = true
    throw Error('制作を停止しました')
  }
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, interrupt)
const timer = setInterval(() => {
  if (!stopped && (process.ppid !== parent || fs.existsSync('studio-closed'))) interrupt()
}, 160)
const cfg = JSON.parse(fs.readFileSync('shots.json', 'utf8'))
const strict =
  fs.existsSync('studio-realism.json') &&
  JSON.parse(fs.readFileSync('studio-realism.json', 'utf8')).version === 2
function replaceRecord(name: string, value: unknown) {
  const tmp = '.record-' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 })
  fs.renameSync(tmp, name)
}
const {
  width,
  height,
  fps,
  shots,
}: {
  width: number
  height: number
  fps: number
  shots: Shot[]
} = cfg
const valid = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max
function verify(file: string, n: number) {
  try {
    if (!fs.lstatSync(file).isFile()) return false
    const v = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-of', 'json', file],
        { timeout: 7000, stdio: ['ignore', 'pipe', 'ignore'] },
      ).toString(),
    ).streams
    const [num, den] = v[0].avg_frame_rate.split('/').map(Number)
    return (
      v.length === 1 &&
      v[0].codec_name === 'h264' &&
      v[0].width === width &&
      v[0].height === height &&
      num === fps * den &&
      Number(v[0].nb_frames) === n
    )
  } catch {
    return false
  }
}
function spawnTool(program: string, args: string[]) {
  const p = spawn(program, args, { stdio: 'pipe' })
  children.add(p)
  p.stderr.on('data', d => {
    problem = (problem + d).slice(-400)
  })
  const done = new Promise<void>((resolve, reject) => {
    p.on('error', err => {
      problem = err.message
    })
    p.on('close', code => {
      children.delete(p)
      if (code === 0) resolve()
      else reject(Error(problem || program + ' failed'))
    })
  })
  return { p, done }
}
function drawRequest(name: string, start: number, n: number): [string, string[]] {
  const args = [name, start, n, width, height, fps].map(String)
  return shots.find(s => s.name === name)?.renderer === 'eevee'
    ? ['/usr/bin/python3', ['-I', '-B', 'studio-eevee.py', ...args]]
    : ['./draw', args]
}
async function encode(name: string, start: number, n: number, out: string) {
  check()
  const draw = spawnTool(...drawRequest(name, start, n))
  const enc = spawnTool('ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-n',
    '-f',
    'rawvideo',
    '-pixel_format',
    'bgra',
    '-video_size',
    width + 'x' + height,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    '-an',
    '-c:v',
    'h264_videotoolbox',
    '-b:v',
    '24M',
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(fps),
    '-bf',
    '0',
    '-video_track_timescale',
    String(fps * 1000),
    out,
  ])
  const timeout = setTimeout(
    () => {
      slow = true
      interrupt()
    },
    Math.min(30000, 7000 + n * 600),
  )
  let bytes = 0
  draw.p.stdout.on('data', d => {
    bytes += d.length
  })
  const actions = [draw.done, enc.done, pipeline(draw.p.stdout, enc.p.stdin)]
  try {
    await Promise.all(actions)
    check()
    if (bytes !== width * height * 4 * n || !verify(out, n))
      throw Error('出力のフレーム数・寸法・fpsを確認してください')
  } catch (err) {
    const aborted = stopped
    interrupt()
    await Promise.allSettled(actions)
    if (!aborted) stopped = false
    throw err
  } finally {
    clearTimeout(timeout)
  }
}
async function run() {
  check()
  const sampleIndex = process.argv.indexOf('--sample')
  const rejectIndex = process.argv.indexOf('--reject')
  const rendering = process.argv.includes('--render')
  if (rejectIndex >= 0 && (sampleIndex >= 0 || rendering)) throw Error('修正待ちの指定は単独で行います')
  if (sampleIndex >= 0 && rendering) throw Error('試写と本描画は別に実行してください')
  if (
    !valid(width, 16, 4096) ||
    !valid(height, 16, 4096) ||
    width % 2 ||
    height % 2 ||
    !valid(fps, 1, 120) ||
    !Array.isArray(shots) ||
    !valid(shots.length, 1, 100)
  )
    throw Error('shots.jsonのサイズ・fps・カット数を確認してください')
  const names = new Set()
  const plan = shots.map(s => {
    if (
      typeof s.name !== 'string' ||
      !/^[a-z][a-z0-9_]{0,39}$/.test(s.name) ||
      names.has(s.name) ||
      !valid(s.frames, 1, 100000) ||
      !Array.isArray(s.inputs) ||
      s.inputs.length > 128
    )
      throw Error('カット指定が不正です')
    names.add(s.name)
    status.total += s.frames
    const key = shotKey(cfg, s, drawer(s))
    const reviewed = fs.existsSync('studio-realism.json') || fs.existsSync(s.name + '.location.json')
    if (rendering && reviewed) checkReview(s.name, key)
    const unchanged = () => {
      if (
        key !== shotKey(cfg, s, drawer(s)) ||
        JSON.stringify(cfg) !== JSON.stringify(JSON.parse(fs.readFileSync('shots.json', 'utf8')))
      )
        throw Error(s.name + ' の入力が処理中に変わりました。再試写してください')
    }
    const dir = '.parts-' + key
    if (!fs.existsSync(dir)) fs.mkdirSync(dir)
    if (!fs.lstatSync(dir).isDirectory()) throw Error('保存先が不正です')
    return { ...s, dir, unchanged, reviewed, key }
  })
  if (status.total > 1000000) throw Error('フレーム数が多すぎます')
  status.shots = shots.length
  if (rejectIndex >= 0) {
    const s = plan.find(s => s.name === process.argv[rejectIndex + 1])
    const reason = process.argv[rejectIndex + 2]?.trim()
    if (!strict || !s || !reason || reason.length < 4) throw Error('--reject カット名 "修正する問題"')
    const last = s.name + '.preview.json'
    const record =
      fs.existsSync(last) && fs.lstatSync(last).isFile() && fs.statSync(last).size < 2048
        ? JSON.parse(fs.readFileSync(last, 'utf8'))
        : undefined
    replaceRecord(s.name + '.redo.json', {
      ...(record?.key === s.key ? record : {}),
      key: s.key,
      reason: reason.slice(0, 500),
    })
    console.log('修正待ちです。入力を修正して再試写してください')
    return
  }
  if (sampleIndex >= 0) {
    const s = plan.find(x => x.name === process.argv[sampleIndex + 1])
    if (!s) throw Error('shots.json の試写カット名を確認してください')
    const ref = process.argv.indexOf('--reference')
    const prefix = s.name + '-' + randomUUID().slice(0, 8)
    const first = Math.floor(s.frames * 0.025)
    const stills: string[] = []
    const clip = prefix + '-motion.mp4'
    const inspect = inspection(s.name, s.frames, fps)
    const indexes = [first, Math.floor(s.frames / 2), s.frames - 1 - first]
    if (inspect) indexes.push(inspect.focus)
    for (const index of indexes) {
      const file = prefix + '-' + stills.length + '.jpg'
      check()
      const bgra = execFileSync(...drawRequest(s.name, index, 1), {
        timeout: 15000,
        maxBuffer: width * height * 4 + 1024,
      })
      if (bgra.length !== width * height * 4) throw Error('試写フレームの寸法が一致しません')
      execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-n',
          '-f',
          'rawvideo',
          '-pixel_format',
          'bgra',
          '-video_size',
          width + 'x' + height,
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-q:v',
          '1',
          file,
        ],
        { input: bgra, timeout: 8000 },
      )
      stills.push(file)
    }
    const detail = inspect ? stills.pop() : undefined
    const n = Math.min(s.frames, Math.ceil(fps * 0.75))
    await encode(s.name, Math.floor((s.frames - n) / 2), n, clip)
    const close = inspect?.separate ? prefix + '-focus.mp4' : clip
    if (inspect?.separate) await encode(s.name, inspect.start, inspect.count, close)
    s.unchanged()
    const sheet = execFileSync(
      process.execPath,
      [
        'scene-proof.cjs',
        ...stills,
        clip,
        '--shot',
        s.name,
        ...(detail ? ['--detail', detail, close] : []),
        ...(ref < 0 ? [] : ['--reference', process.argv[ref + 1]]),
        ...(process.argv.includes('--locked') ? ['--locked'] : []),
      ],
      { encoding: 'utf8', timeout: 50000 },
    )
    check()
    const preview = JSON.parse(sheet)
    if (strict) replaceRecord(s.name + '.preview.json', previewRecord(s.name, preview.receipt))
    console.log(JSON.stringify({ stills, clip, detail, close, inspect, ...preview }))
    return
  }
  let estimate = 0
  const work = []
  for (const [index, s] of plan.entries()) {
    status.shot = index + 1
    publish('probe')
    const pieces = []
    let pending = 0
    const chunk = s.renderer === 'eevee' ? Math.min(24, fps * 2) : fps * 2
    for (let start = 0; start < s.frames; start += chunk) {
      const n = Math.min(chunk, s.frames - start),
        file = s.dir + '/' + start + '.mp4'
      const ok =
        verify(file, n) &&
        fs.existsSync(file + '.sha') &&
        fs.lstatSync(file + '.sha').isFile() &&
        fs.statSync(file + '.sha').size === 64 &&
        fs.readFileSync(file + '.sha', 'utf8') === digest(file)
      if (ok) status.saved += n
      else pending += n
      pieces.push({ file, start, n, ok })
    }
    let seconds = 0
    if (pending) {
      const sample = Math.min(12, s.frames)
      const temp = s.dir + '/' + randomUUID() + '.mp4'
      const time = Date.now()
      try {
        await encode(s.name, Math.floor((s.frames - sample) / 2), sample, temp)
      } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp)
      }
      seconds = (Date.now() - time) / 1000 / sample
      estimate += seconds * pending
      console.log(s.name, Math.round(seconds * 1000), 'ms/frame (probe)')
    }
    work.push({ s, pieces, seconds })
  }
  status.eta = Math.ceil(estimate)
  if (estimate > 1800 || work.some(w => w.seconds > 0.85)) {
    slow = true
    throw Error('長時間の描画を保留。描画方式を再検討してください')
  }
  publish('ready')
  console.log('estimate', status.eta, 'seconds, saved', status.saved, '/', status.total)
  if (!rendering) return
  const began = Date.now()
  const initial = status.saved
  for (const [i, { s, pieces }] of work.entries()) {
    status.shot = i + 1
    publish('render')
    const file = s.name + '.mp4'
    if (fs.existsSync(file)) {
      if (
        !fs.lstatSync(file).isFile() ||
        !fs.existsSync(s.dir + '/final.sha') ||
        !fs.lstatSync(s.dir + '/final.sha').isFile() ||
        fs.statSync(s.dir + '/final.sha').size !== 64 ||
        digest(file) !== fs.readFileSync(s.dir + '/final.sha', 'utf8') ||
        !verify(file, s.frames)
      )
        throw Error('同名ファイルを保護しました。別のカット名を使ってください')
      if (pieces.every(p => p.ok)) {
        if (strict) {
          s.unchanged()
          replaceRecord(s.name + '.delivery.json', delivery(cfg, s, s.key))
        }
        continue
      }
    }
    const disk = fs.statfsSync('.')
    if (disk.bavail * disk.bsize < 320e6 + (8e6 * s.frames) / fps)
      throw Error('編集素材の空き容量が足りません')
    for (const part of pieces) {
      check()
      if (part.ok) continue
      const temp = s.dir + '/' + randomUUID() + '.mp4'
      try {
        await encode(s.name, part.start, part.n, temp)
        check()
        if (s.reviewed) s.unchanged()
        const hash = digest(temp)
        fs.renameSync(temp, part.file)
        const receipt = temp + '.sha'
        fs.writeFileSync(receipt, hash, { flag: 'wx' })
        fs.renameSync(receipt, part.file + '.sha')
        status.saved += part.n
        const elapsed = (Date.now() - began) / 1000
        status.eta = Math.ceil((elapsed * (status.total - status.saved)) / (status.saved - initial))
        publish('render')
        if (status.eta + elapsed > 1800) {
          slow = true
          throw Error('再計測で30分を超えたため保留')
        }
      } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp)
      }
    }
    check()
    if (fs.existsSync(file)) continue
    const list = s.dir + '/' + randomUUID() + '.txt',
      tmp = s.dir + '/' + randomUUID() + '.mp4'
    fs.writeFileSync(list, pieces.map(p => 'file ' + path.basename(p.file)).join('\n'), { flag: 'wx' })
    try {
      const concat = spawnTool('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-n',
        '-protocol_whitelist',
        'file',
        '-f',
        'concat',
        '-safe',
        '1',
        '-i',
        list,
        '-c',
        'copy',
        tmp,
      ])
      const deadline = setTimeout(interrupt, 30000)
      try {
        await concat.done
      } finally {
        clearTimeout(deadline)
      }
      check()
      if (!verify(tmp, s.frames)) throw Error('結合後の検証に失敗しました')
      if (s.reviewed) {
        s.unchanged()
        checkReview(s.name, s.key)
      }
      const receipt = tmp + '.sha'
      fs.writeFileSync(receipt, digest(tmp), { flag: 'wx' })
      fs.renameSync(receipt, s.dir + '/final.sha')
      fs.linkSync(tmp, file)
      fs.unlinkSync(tmp)
      if (strict) replaceRecord(s.name + '.delivery.json', delivery(cfg, s, s.key))
    } finally {
      fs.unlinkSync(list)
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    }
  }
  status.eta = 0
  publish('done')
}
run()
  .catch(err => {
    publish(slow ? 'slow' : stopped ? 'stopped' : 'error')
    console.error(slow ? '描画を保留しました' : stopped ? '停止しました' : err.message)
    process.exitCode = 1
  })
  .finally(() => clearInterval(timer))
