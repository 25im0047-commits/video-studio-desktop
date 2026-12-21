import { type Clip, type Seq, clip, end } from './model'

export interface Cue {
  start: number
  stop: number
  text: string
}
export interface SpeechText {
  duration: number
  text: string
}

// Internal times here are fractional seconds. Quantize both boundaries only once, at placement.
const seconds = (v: string) => v.split(':').reduce((n, x) => n * 60 + Number(x.replace(',', '.')), 0)
export function parseCues(input: string): Cue[] {
  const result: Cue[] = []
  for (const block of input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n[ \t]*\n+/)) {
    if (/^(?:NOTE|STYLE|REGION|WEBVTT)(?:\s|$)/.test(block)) continue
    const m = block.match(
      /^(?:[^\n]*\n)?[ \t]*((?:\d+:)?\d\d:\d\d[,.]\d+)[ \t]*-->[ \t]*((?:\d+:)?\d\d:\d\d[,.]\d+)[^\n]*\n([\s\S]+)/,
    )
    if (!m) continue
    const start = seconds(m[1]),
      stop = seconds(m[2])
    const text = m[3]
      .replace(
        /<\/?(?:[bui]|c(?:\.[\w-]+)*|ruby|rt|v|lang|font)(?:\s[^>\n]*)?>|<(?:(?:\d+:)?\d\d:\d\d\.\d+)>/gi,
        '',
      )
      .replace(
        /&(?:amp|lt|gt|nbsp);/g,
        x => ({ '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&amp;': '&' })[x]!,
      )
      .trim()
    if (text && stop > start && Number.isFinite(stop)) result.push({ start, stop, text })
  }
  return result
}
function stamp(v: number) {
  const n = Math.round(v * 1000)
  const pad = (x: number, len = 2) => String(Math.floor(x)).padStart(len, '0')
  return (
    pad(n / 3600000) + ':' + pad((n / 60000) % 60) + ':' + pad((n / 1000) % 60) + ',' + pad(n % 1000, 3)
  )
}
export function encodeCues(cues: Cue[]) {
  return [...cues]
    .sort((a, b) => a.start - b.start)
    .map(({ start, stop, text }, i) =>
      [
        i + 1,
        stamp(start) + ' --> ' + stamp(stop),
        text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
        '',
      ].join('\n'),
    )
    .join('\n')
}
export function captionList(
  s: Seq,
  cues: Cue[],
  track: string,
  offset = 0,
  source?: Clip,
  sourceSeconds = 0,
): Clip[] {
  const result: Clip[] = []
  const speed = source?.speed || 1,
    trim = source?.offset || 0
  const loop = source?.p.loop && sourceSeconds > 0 ? sourceSeconds : 0
  const count = source && loop ? Math.ceil(((trim % loop) + (source.len * speed) / s.fps) / loop) : 1
  if (count * cues.length > 50000 || count > 50000) throw Error('字幕が多すぎます。区間を短くしてください')
  for (let i = 0; i < count; ++i) {
    const frame = (v: number) =>
      offset + Math.round(((v + (loop ? i * loop - (trim % loop) : -trim)) * s.fps) / speed)
    for (const cue of cues) {
      const raw = frame(cue.start),
        start = Math.max(raw, offset)
      const stop = Math.min(source ? end(source) : 1e8, Math.max(raw + 1, frame(cue.stop)))
      if (stop <= start || start > 1e8) continue
      const c = clip(s, 'subtitle', track, start)
      c.len = stop - start
      c.p.text = cue.text
      c.name = Array.from(cue.text.replace(/\s+/g, ' ')).slice(0, 45).join('') || '字幕'
      result.push(c)
    }
  }
  return result
}
export function subtitles(
  s: Seq,
  text: string,
  track: string,
  offset = 0,
  source?: Clip,
  sourceSeconds = 0,
) {
  return captionList(s, parseCues(text), track, offset, source, sourceSeconds)
}
export function srt(s: Seq) {
  return encodeCues(
    s.clips
      .filter(c => c.kind === 'subtitle')
      .map(c => ({ start: c.start / s.fps, stop: end(c) / s.fps, text: String(c.p.text) })),
  )
}
// Short utterances keep their original boundaries. Long scripts use punctuation and
// grapheme-weighted timing. These are estimates, editable in the SRT preview.
export function narrationCues({ text, duration }: SpeechText, vertical = false): Cue[] {
  if (!(duration > 0 && Number.isFinite(duration)) || !text.trim()) return []
  const max = vertical ? 24 : 36
  const glyphs = [...new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text.trim())].map(
    x => x.segment,
  )
  const pieces: string[] = []
  for (let pos = 0; pos < glyphs.length;) {
    let at = pos
    let width = 0,
      last = 0
    while (at < glyphs.length) {
      const g = glyphs[at]
      if (g === '\n') {
        at++
        break
      }
      width += /^[\x20-\x7e]$/.test(g) ? 0.55 : 1
      if (width > max && !/^[、。,.!！?？]$/.test(g)) {
        if (last > pos + max * 0.32) at = last
        break
      }
      ++at
      if (/[。！？?!]/.test(g) || (g === '.' && /\s/.test(glyphs[at] || ''))) break
      if (/[\s、，,]/.test(g)) last = at
    }
    const part = glyphs.slice(pos, at).join('').trim()
    if (part) pieces.push(part)
    pos = at
  }
  const lengths = pieces.map(p => Array.from(p).length)
  const total = lengths.reduce((n, x) => n + x, 0)
  let n = 0
  return pieces.map((text, i) => {
    const start = (n * duration) / total
    n += lengths[i]
    return { start, stop: (n * duration) / total, text }
  })
}
export function timelineNarration(s: Seq, voices: Record<string, SpeechText>, sources: Clip[]) {
  const cues: Cue[] = []
  for (const c of sources) {
    const v = c.asset && voices[c.asset]
    if (!v) continue
    for (const item of captionList(s, narrationCues(v, s.h > s.w), 'preview', c.start, c, v.duration)) {
      if (cues.length >= 50000) throw Error('字幕が多すぎます。区間を短くしてください')
      cues.push({ start: item.start / s.fps, stop: end(item) / s.fps, text: String(item.p.text) })
    }
  }
  return encodeCues(cues)
}
