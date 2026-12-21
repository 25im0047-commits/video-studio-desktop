// Original, deterministic instrumental and impact stems. One grid drives the cuts and envelopes.
export function score(
  seconds: number,
  beats: number,
  style: string,
  fx: boolean,
  cuts = [0, 4, 12, 16, 20, 24],
  layout = '',
) {
  const rate = 44100,
    n = Math.round(rate * seconds),
    out = Buffer.alloc(44 + n * 2)
  out.write('RIFF')
  out.writeUInt32LE(out.length - 8, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * 2, 40)
  const tau = Math.PI * 2,
    step = seconds / beats,
    bold = style === 'pulse',
    soft = style === 'linen' || style === 'silk',
    glass = layout === 'salon',
    breakbeat = layout === 'sound' || layout === 'sprint',
    keys = layout === 'home' || layout === 'table',
    transpose =
      (
        { home: 5, table: 9, desk: -2, sound: -3, sprint: 2, salon: 0, editorial: 7 } as Record<
          string,
          number
        >
      )[layout] || 0
  const chords = soft
    ? [
        [0, 7, 11, 14],
        [-3, 4, 7, 12],
        [-5, 2, 6, 9],
        [-7, 0, 4, 9],
      ]
    : [
        [0, 3, 7, 14],
        [-4, 3, 7, 10],
        [-2, 5, 10, 14],
        [-5, 2, 7, 10],
      ]
  const waves = new Float32Array(n)
  let seed = 937,
    prev = 0
  function hit(at: number, dur: number, f: (t: number) => number) {
    const start = Math.round(at * rate),
      end = Math.min(n, start + Math.round(dur * rate))
    for (let i = Math.max(0, start); i < end; i++) {
      const t = (i - start) / rate
      waves[i] += f(t) * Math.min(1, (i - start) / 60, (end - i) / 500)
    }
  }
  function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const y = seed / 2147483648 - 1,
      d = y - prev
    prev = y
    return d
  }
  const hz = (pitch: number) =>
    (style === 'silk' ? 46.25 : style === 'studio' ? 61.74 : 55) * tau * 2 ** ((pitch + transpose) / 12)
  if (fx) {
    for (const k of cuts) {
      const at = (k * seconds) / 32
      if (glass || keys) {
        const bell = hz((glass ? 48 : 36) + [0, 7, 12, 4, 7][cuts.indexOf(k) % 5])
        hit(
          at,
          1.9,
          t => 0.075 * (Math.sin(bell * t) + 0.23 * Math.sin(bell * 2.61 * t)) * Math.exp(-3 * t),
        )
        hit(at - 0.23, 0.38, t => noise() * 0.016 * Math.exp(-75 * (t - 0.18) ** 2))
        continue
      }
      hit(at - 0.28, 0.48, t => noise() * 0.045 * Math.exp(-130 * (t - 0.28) ** 2))
      hit(at, 0.62, t => 0.24 * Math.sin(tau * (47 * t + 3.6 * (1 - Math.exp(-36 * t)))) * Math.exp(-9 * t))
      hit(at, 0.09, t => noise() * 0.09 * Math.exp(-100 * t))
    }
  } else if (layout === 'felt' || layout === 'interface') {
    // Anchor the motif to the selected storyboard's phrase boundaries.
    // A sparse piano take and a click-driven UI demo should not share a loop.
    const ui = layout === 'interface'
    cuts.forEach((marker, index) => {
      const at = (seconds * marker) / 32
      const span = (seconds * ((cuts[index + 1] ?? 32) - marker)) / 32
      const chord = chords[index % chords.length]
      const key = (start: number, pitch: number, level: number) => {
        const f = hz(pitch)
        hit(
          start,
          Math.min(4, span + 1.2),
          t =>
            level *
            (Math.sin(f * t) +
              0.31 * Math.sin(f * 2.003 * t) * Math.exp(-1.8 * t) +
              0.13 * Math.sin(f * 3.012 * t) * Math.exp(-3 * t) +
              0.18 * Math.sin(f * 1.004 * t)) *
            Math.exp(-(ui ? 2.4 : 1.45) * t),
        )
      }
      key(at, chord[0] + (ui ? 12 : 24), 0.31)
      key(at + 0.032, chord[2] + 24, 0.21)
      if (ui && index > 0) {
        hit(at, 0.048, t => (0.16 * noise() + 0.23 * Math.sin(tau * 1220 * t)) * Math.exp(-110 * t))
        hit(at + 0.052, 0.055, t => 0.14 * Math.sin(tau * 860 * t) * Math.exp(-92 * t))
      }
      const notes = ui ? [3, 1, 2, 1, 0, 1] : [3, 1, 2]
      const count = Math.max(1, Math.min(14, Math.round(span / (ui ? 0.52 : 1.35))))
      for (let i = 1; i < count; i++) {
        const pitch = chord[notes[(i - 1 + index) % notes.length]] + 24 + (ui && i % 3 === 1 ? 12 : 0)
        key(at + (span * i) / count, pitch, ui ? 0.17 : 0.21)
      }
    })
  } else {
    for (let b = 0; b < beats; b++) {
      const at = b * step,
        last = b >= beats - 2,
        chord = chords[Math.floor((b * 4) / beats)],
        root = hz(chord[0])
      if (layout === 'sound' && b === Math.floor(beats * 0.75) - 1) continue
      if (b % 4 === 0)
        for (const p of chord) {
          const f = hz(p + 24)
          hit(
            at,
            step * 5,
            t =>
              0.042 *
              (Math.sin(f * t) + 0.65 * Math.sin(f * 1.003 * t)) *
              Math.min(1, t * 8) *
              Math.exp(-t * 0.95),
          )
        }
      if (breakbeat && b % 4 === 2) {
        const f = hz(chord[0] + 12)
        hit(at + step * 0.67, step * 0.32, t => 0.135 * Math.sin(f * t) * Math.exp(-9 * t))
      }
      if (b % 2 === 0 || (bold && b % 4 !== 3))
        hit(
          at,
          step * 0.98,
          t => 0.19 * (Math.sin(root * t) + 0.3 * Math.sin(root * 2 * t)) * Math.exp(-t * 3),
        )
      if (keys && b % 4 === 2) {
        const f = hz(chord[2] + 24)
        hit(
          at,
          1.75,
          t =>
            0.115 *
            (Math.sin(f * t) + 0.24 * Math.sin(f * t * 2.002) + 0.08 * Math.sin(f * t * 3.006)) *
            Math.exp(-2.4 * t),
        )
      }
      if ((b % 2 === 0 || (!soft && !breakbeat)) && style !== 'silk' && !keys)
        hit(
          at,
          0.35,
          t => 0.25 * Math.sin(tau * (52 * t + 2.4 * (1 - Math.exp(-42 * t)))) * Math.exp(-16 * t),
        )
      if (!last) {
        if (b % 2 === 1 && !soft) hit(at, 0.14, t => noise() * 0.046 * Math.exp(-28 * t))
        hit(at + step * 0.5, 0.12, t => noise() * (soft ? 0.012 : 0.03) * Math.exp(-42 * t))
        if (b % 4 !== 3 && (!glass || b % 2 === 0))
          for (const delay of [0, 0.75, 1.5]) {
            const f = hz(chord[[1, 3, 2, 1, 0, 2, 1, 3][b % 8]] + (soft ? 36 : 24))
            hit(
              at + step * (delay + (b % 4 === 2 ? 0.5 : 0)),
              1.7,
              t =>
                (0.115 / (1 + delay * 4)) *
                (Math.sin(f * t) + 0.23 * Math.sin(f * 2.006 * t)) *
                Math.exp(-(bold ? 8 : 4) * t),
            )
          }
      }
    }
  }
  // Calibrate the generated stem only, before the user's level control.
  // Transients are deliberately peak matched, not boosted to fill their silence.
  let energy = 0,
    peak = 0
  for (const v of waves) {
    energy += v * v
    peak = Math.max(peak, Math.abs(v))
  }
  const rms = Math.sqrt(energy / Math.max(1, n))
  const gain = fx ? Math.min(5, 0.46 / Math.max(peak, 0.001)) : Math.min(4.5, 0.202 / Math.max(rms, 0.001))
  for (let i = 0; i < n; i++) {
    const x = waves[i] * gain
    // Leave the body of each note linear. Smooth only very high coincident peaks.
    const sample =
      Math.abs(x) < 0.52 ? x : Math.sign(x) * (0.52 + 0.17 * Math.tanh((Math.abs(x) - 0.52) / 0.17))
    const fade = Math.min(1, i / 220, (n - 1 - i) / (rate * 0.45))
    out.writeInt16LE(Math.round(32767 * sample * fade), 44 + i * 2)
  }
  return out
}
