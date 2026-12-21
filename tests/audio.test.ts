import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Store, atomic } from '../src/main/store'
import { ff, importMedia, localInput } from '../src/main/media'
import { encodeArgs } from '../src/main/encode'
import { newSeq, clip, exportDefaults } from '../src/shared/model'
import { visibleAt, audible, paintMaterial } from '../src/shared/edit'

test('長い音量カーブ、パン、範囲書き出しで音声位置と左右の信号を保持', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-volume-')),
    db = new Store(dir)
  try {
    const tone = path.join(dir, 'tone.wav'),
      out = path.join(dir, 'mix.wav')
    await ff(db.prefs, ['-f', 'lavfi', '-i', 'sine=sample_rate=48000:frequency=1000:duration=16', tone])
    const a = await importMedia(db, tone)
    const s = newSeq(320, 180, 30),
      c = clip(s, 'audio', s.tracks[0].id, 0, a)
    c.keys.volume = [0, 50, 120, 180, 260, 384, 480].map((f, i) => ({ f, e: 'smooth', v: i === 2 ? 0 : 1 }))
    c.keys.pan = [
      { f: 0, e: 'hold', v: -1 },
      { f: 150, e: 'hold', v: 1 },
      { f: 290, e: 'hold', v: 0 },
    ]
    s.clips.push(c)
    const o = { ...exportDefaults(s, false), start: 30, format: 'wav', codec: 'pcm_s16le' }
    const { cmd } = encodeArgs(db, s, o, out, 450)
    const i = cmd.indexOf('-filter_complex'),
      file = path.join(dir, 'mix.txt')
    assert.ok(i >= 0 && cmd[i + 1].length > 8192)
    atomic(file, cmd[i + 1])
    cmd.splice(i, 2, '-/filter_complex', file)
    await ff(db.prefs, cmd)
    const { out: b } = await ff(db.prefs, [...localInput(out), '-f', 'f32le', 'pipe:1'])
    const samples = new Float32Array(b.buffer, b.byteOffset, b.length / 4)
    assert.equal(samples.length, 15 * 48000 * 2)
    function peak(frame: number, ch: number) {
      const i = (frame - 30) * 1600 * 2
      let value = 0
      for (let j = 0; j < 960; j += 2) value = Math.max(value, Math.abs(samples[i + j + ch]))
      return value
    }
    assert.ok(peak(48, 0) > 0.07 && peak(48, 1) < 1e-5)
    assert.ok(peak(120, 0) < 0.0002 && peak(120, 1) < 1e-5)
    assert.ok(peak(190, 0) < 1e-5 && peak(190, 1) > 0.07)
    assert.ok(peak(420, 0) > 0.07 && peak(420, 1) > 0.07)
    s.tracks[0].hidden = true
    assert.equal(audible(s, c), false)
    assert.deepEqual(visibleAt(s, 60), [])
    assert.throws(() => encodeArgs(db, s, o, out, 450), /音声/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('全体の塗り替えと部品別設定は分解キーや他の質感を保持', () => {
  const s = newSeq(),
    c = clip(s, 'scene', s.tracks[0].id, 0)
  c.parts = { 0: { color: '#ffffff', roughness: 0.5, dy: 0.5 }, 1: { color: '#505050', spin: 20 } }
  paintMaterial(c, -1, { color: '#112233' })
  assert.equal(c.parts[0].color, undefined)
  assert.equal(c.parts[0].roughness, 0.5)
  assert.equal(c.p.color, '#112233')
  paintMaterial(c, 1, { color: '#00ff00' }, true)
  assert.equal(c.parts[1].color, '#00ff00')
  assert.equal(c.parts[1].spin, 20)
  assert.equal(c.parts[0].dy, 0.5)
})
