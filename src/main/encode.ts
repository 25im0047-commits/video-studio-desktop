import fs from 'node:fs'
import path from 'node:path'
import { type Asset, type Seq, type ExportOpt, type Clip, clamp, end } from '../shared/model'
import { audible, evalKeys } from '../shared/edit'
import { Store } from './store'
import { inspect, run, bin, localInput } from './media'
import { formats } from '../shared/formats'
export { formats } from '../shared/formats'
export function validate(o: ExportOpt, enc: string[]) {
  if (!formats[o.format]?.includes(o.codec) || !enc.includes(o.codec))
    throw Error('この形式のエンコーダーは使用できません')
  if (o.alpha && !['qtrle', 'prores_ks', 'libvpx-vp9', 'png'].includes(o.codec))
    throw Error('透過に対応しない形式です')
  if (
    !Number.isFinite(o.fps) ||
    o.fps < 1 ||
    o.fps > 240 ||
    ![o.w, o.h].every(n => Number.isInteger(n) && n >= 16 && n <= 8192 && n % 2 === 0)
  )
    throw Error('縦横は16〜8192の偶数、FPSは1〜240で指定してください')
  if (
    !Number.isInteger(o.start) ||
    !Number.isInteger(o.end) ||
    o.start < 0 ||
    o.start >= o.end ||
    o.end > 1e8
  )
    throw Error('出力範囲を確認してください')
  if (
    ![o.bitrate, o.audioRate, o.quality].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  )
    throw Error('品質の指定が無効です')
  if (!['none', 'aac', 'pcm_s16le', 'libopus', 'libmp3lame'].includes(o.audio))
    throw Error('音声形式を確認してください')
}
export const audioOnly = (o: ExportOpt) => o.format === 'wav' || o.format === 'mp3'
// A linear chain of nested if() calls exhausts libavutil's expression parser.
// A balanced expression keeps depth logarithmic. Include key boundaries and
// sample the easing curve between them, coalescing constant spans.
function automation(c: Clip, s: Seq, start: number, prop: 'pan' | 'volume') {
  const k = c.keys[prop],
    low = prop === 'pan' ? -1 : 0,
    high = prop === 'pan' ? 1 : 16
  if (!k?.length) return String(clamp(Number(c.p[prop] ?? (prop === 'pan' ? 0 : 1)), low, high))
  const lo = start - c.start + c.phase,
    hi = c.len + c.phase
  const pts: { t: number; v: number }[] = [],
    frames = new Set<number>([lo, hi])
  const add = (f: number) => {
    const v = +clamp(evalKeys(k, f, !!c.p.repeat), low, high).toFixed(6),
      t = +((f - lo) / s.fps).toFixed(8)
    if (pts.at(-1)?.t === t) return
    if (pts.length >= 2 && pts.at(-1)!.v === v && pts.at(-2)!.v === v) pts.pop()
    pts.push({ v, t })
  }
  for (let x = lo; x < hi; x += Math.max(s.fps / 50, (hi - lo) / 4000)) frames.add(x)
  for (let i = 0; i < k.length; i++) {
    const f = k[i].f
    if (f > lo && f < hi) {
      frames.add(f)
      if (k[i - 1]?.e === 'hold') frames.add(Math.max(lo, f - s.fps / 48000))
    }
  }
  Array.from(frames)
    .sort((a, b) => a - b)
    .forEach(add)
  function range(left: number, right: number): string {
    const a = pts[left],
      b = pts[right]
    if (right - left <= 1)
      return a.v === b.v
        ? String(a.v)
        : a.v +
            '+(' +
            +(b.v - a.v).toFixed(6) +
            ')*clip((t-' +
            a.t +
            ')/' +
            +(b.t - a.t).toFixed(8) +
            ',0,1)'
    const mid = (left + right) >> 1
    return 'if(lt(t,' + pts[mid].t + '),' + range(left, mid) + ',' + range(mid, right) + ')'
  }
  return '(' + range(0, pts.length - 1) + ')'
}
export function audioGraph(db: Store, s: Seq, opt: ExportOpt, count: number, initial: number) {
  const args: string[] = [],
    nodes: string[] = [],
    labels: string[] = [],
    length = count / opt.fps
  const samples = Math.round(length * 48000)
  let index = initial
  if (['gif', 'png'].includes(opt.format) || (!audioOnly(opt) && opt.audio === 'none'))
    return { args, nodes, output: [] }
  for (const c of s.clips) {
    const a: Asset = db.book.assets[c.asset || '']
    if (!a?.audio || !audible(s, c) || c.start >= opt.end || end(c) <= opt.start) continue
    const st = Math.max(c.start, opt.start),
      delay = Math.round(((st - opt.start) / s.fps) * 48000),
      len = (Math.min(end(c), opt.end) - st) / s.fps
    const source = c.offset + ((st - c.start) * c.speed) / s.fps
    const pan = clamp(Number(c.p.pan || 0), -1, 1),
      left = pan > 0 ? Math.cos(pan * Math.PI * 0.5) : 1,
      right = pan < 0 ? Math.cos(pan * Math.PI * 0.5) : 1
    if (c.p.loop) args.push('-stream_loop', '-1')
    args.push(...localInput(db.assetPath(a)))
    const chain = [
      'aresample=48000',
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      'atrim=start=' + source + ':duration=' + len * c.speed,
      'asetpts=PTS-STARTPTS',
      'asetrate=' + Math.round(48000 * c.speed),
      'aresample=48000',
      'pan=stereo|c0=' + left.toFixed(8) + '*c0|c1=' + right.toFixed(8) + '*c1',
    ]
    const offset = (st - c.start) / s.fps,
      fadeIn = Number(c.p.fadeIn),
      fadeOut = Number(c.p.fadeOut)
    let volume = automation(c, s, st, 'volume')
    if (fadeIn > 0) volume += '*min(1,(t+' + offset + ')/' + fadeIn + ')'
    if (fadeOut > 0) volume += '*max(0,min(1,(' + (c.len / s.fps - offset) + '-t)/' + fadeOut + '))'
    if (c.keys.pan?.length) {
      const p = automation(c, s, st, 'pan')
      chain.pop()
      chain.push("aeval='val(0)*cos(max(0," + p + ')*PI/2)|val(1)*cos(min(0,' + p + ")*PI/2)':c=stereo")
    }
    // adelay can emit silence with no usable PTS. Recreate the clock *before*
    // padding and trimming, or the first silent packets disappear from the mix.
    chain.push(
      'asetnsamples=n=240:p=0',
      "volume='" + volume + "':eval=frame",
      'adelay=' + delay + 'S:all=1',
      'asetpts=N/SR/TB',
      'apad=whole_len=' + samples,
      'atrim=end_sample=' + samples,
    )
    nodes.push('[' + index + ':a:0]' + chain.join(',') + '[a' + index + ']')
    labels.push('[a' + index + ']')
    index++
  }
  if (!labels.length) {
    if (audioOnly(opt)) throw Error('選択範囲に有効な音声がありません')
    return { args, nodes, output: [] }
  }
  nodes.push(
    labels.join('') +
      'amix=inputs=' +
      labels.length +
      ':duration=longest:normalize=0,atrim=end_sample=' +
      samples +
      ',asetpts=N/SR/TB[mix]',
  )
  const codec = audioOnly(opt)
    ? opt.codec
    : opt.format === 'webm'
      ? 'libopus'
      : opt.format === 'mov' && opt.audio === 'pcm_s16le'
        ? 'pcm_s16le'
        : 'aac'
  return {
    args,
    nodes,
    output: [
      '-map',
      '[mix]',
      '-c:a',
      codec,
      ...(codec === 'pcm_s16le' ? [] : ['-b:a', clamp(opt.audioRate, 32, 320) + 'k']),
      '-ar',
      '48000',
    ],
  }
}
export function encodeArgs(db: Store, s: Seq, o: ExportOpt, file: string, count: number) {
  const video = !audioOnly(o)
  const { args, nodes, output } = audioGraph(db, s, o, count, video ? 1 : 0)
  const cmd = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n']
  if (video)
    cmd.push(
      '-f',
      'rawvideo',
      '-framerate',
      String(o.fps),
      '-pixel_format',
      'rgba',
      '-video_size',
      o.w + 'x' + o.h,
      '-i',
      'pipe:0',
    )
  cmd.push(...args)
  if (nodes.length) cmd.push('-filter_complex', nodes.join(';'))
  if (video) {
    cmd.push('-map', '0:v:0', '-c:v', o.codec, '-threads', '3')
    const bitrate = o.bitrate ? ['-b:v', o.bitrate + 'k'] : []
    switch (o.codec) {
      case 'libx264':
        cmd.push(
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          ...(bitrate.length ? bitrate : ['-crf', String(o.quality)]),
        )
        break
      case 'h264_videotoolbox':
      case 'hevc_videotoolbox':
        cmd.push(
          '-pix_fmt',
          'yuv420p',
          '-b:v',
          (o.bitrate || Math.round(o.w * o.h * o.fps * 0.00015)) + 'k',
        )
        break
      case 'libvpx-vp9':
        cmd.push(
          '-pix_fmt',
          o.alpha ? 'yuva420p' : 'yuv420p',
          '-row-mt',
          '1',
          '-cpu-used',
          '4',
          '-b:v',
          o.bitrate ? o.bitrate + 'k' : '0',
          '-crf',
          String(o.quality),
        )
        break
      case 'prores_ks':
        cmd.push('-profile:v', o.alpha ? '4' : '3', '-pix_fmt', o.alpha ? 'yuva444p10le' : 'yuv422p10le')
        break
      case 'qtrle':
        cmd.push('-pix_fmt', 'argb')
        break
      case 'gif':
        cmd.push(
          '-vf',
          'split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1',
          '-loop',
          '0',
        )
        break
    }
    if (o.codec === 'hevc_videotoolbox') cmd.push('-tag:v', 'hvc1')
    if (['mp4', 'mov'].includes(o.format)) cmd.push('-movflags', '+faststart')
  }
  cmd.push(...output, file)
  return { cmd, audio: output.length > 0 }
}
export function rate(text: string) {
  const [n, d] = String(text).split('/').map(Number)
  return n / (d || 1)
}
export async function verify(
  db: Store,
  file: string,
  o: ExportOpt,
  count: number,
  audio: boolean,
  signal?: AbortSignal,
) {
  const png = o.format === 'png',
    f = png ? file.replace('%06d', '000001') : file
  if (!fs.statSync(f).size) throw Error('空の出力です')
  const q = await inspect(db.prefs, f, signal)
  const v = q.streams.find((t: any) => t.codec_type === 'video'),
    a = q.streams.find((t: any) => t.codec_type === 'audio')
  if (!audioOnly(o) && (!v || v.width !== o.w || v.height !== o.h))
    throw Error('解像度が設定と一致しません')
  if (audio && !a) throw Error('音声ストリームがありません')
  const tolerance = Math.max(0.07, 1.2 / o.fps)
  if (
    !png &&
    (!Number.isFinite(Number(q.format.duration)) ||
      Math.abs(Number(q.format.duration) - count / o.fps) > tolerance)
  )
    throw Error('出力の長さが設定と一致しません')
  if (v && !png && o.format !== 'gif' && Math.abs(rate(v.avg_frame_rate) - o.fps) > 0.05)
    throw Error('フレームレートが一致しません')
  if (v && v.nb_frames && !png && o.format !== 'gif' && +v.nb_frames !== count)
    throw Error('映像フレーム数が一致しません')
  if (
    a &&
    (Math.abs(Number(a.start_time || 0)) > tolerance ||
      (a.duration && Math.abs(Number(a.duration) - count / o.fps) > tolerance))
  )
    throw Error('音声と映像の長さが一致しません')
  const { err } = await run(
    bin(db.prefs, 'ffmpeg'),
    [
      '-nostdin',
      '-v',
      'info',
      '-xerror',
      ...(png ? ['-framerate', String(o.fps)] : []),
      ...localInput(file, png),
      ...(v ? ['-vf', 'blackdetect=d=0.15:pix_th=0.08,freezedetect=n=-55dB:d=1.5'] : []),
      ...(a ? ['-af', 'volumedetect'] : []),
      '-f',
      'null',
      '-',
    ],
    signal,
    3600000,
  )
  const frames = v ? Number([...err.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1]) : 0
  if (v && o.format !== 'gif' && frames !== count)
    throw Error('デコード数が不足しています ' + frames + ' / ' + count)
  const warnings = err
    .split('\n')
    .filter(v => /black_start|freeze_start|freeze_end/.test(v))
    .map(v => v.split('] ').at(-1))
    .slice(0, 40)
  const peak = err.match(/max_volume: ([-0-9.]+) dB/)?.[1],
    mean = err.match(/mean_volume: ([-0-9.]+) dB/)?.[1]
  if (peak && Number(peak) >= -0.1) warnings.push('最大音量が0 dB付近です')
  return {
    w: v?.width,
    h: v?.height,
    fps: v ? (png ? o.fps : rate(v.avg_frame_rate)) : 0,
    frames,
    duration: png ? count / o.fps : Number(q.format.duration),
    audio: a?.codec_name,
    codec: v?.codec_name,
    bytes: png
      ? fs
          .readdirSync(path.dirname(f))
          .filter(n => /^frame-\d+\.png$/.test(n))
          .reduce((sum, name) => sum + fs.statSync(path.join(path.dirname(f), name)).size, 0)
      : Number(q.format.size),
    peak,
    mean,
    warnings,
    decoded: true,
  }
}
