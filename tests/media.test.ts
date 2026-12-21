import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Store } from '../src/main/store'
import { ff, run, importMedia, inspect, localInput, demuxers } from '../src/main/media'
test('ローカル素材の形式制限とリストの事前拒否', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-media-')),
    db = new Store(root)
  let requests = 0
  const server = createServer((_, r) => {
    requests++
    r.end('test')
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const link = 'http://127.0.0.1:' + addr.port + '/unused'
    const sentinel = path.join(root, 'nested.wav')
    fs.writeFileSync(sentinel, 'unused')
    fs.utimesSync(sentinel, 1, 1)
    for (const [i, data] of [
      '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:1,\n' + link + '\n#EXT-X-ENDLIST\n',
      'ffconcat version 1.0\nfile nested.wav\n',
      '\uFEFF[playlist]\nFile1=' + link,
    ].entries()) {
      for (const ext of ['mp4', 'jpg']) {
        const file = path.join(root, i + '.' + ext)
        fs.writeFileSync(file, data)
        await assert.rejects(importMedia(db, file), /再生リスト/)
        assert.equal(Object.keys(db.book.assets).length, 0)
        await assert.rejects(inspect(db.prefs, file))
      }
    }
    assert.equal(requests, 0)
    assert.equal(fs.statSync(sentinel).atimeMs, 1000)
    assert.deepEqual(localInput(sentinel), [
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      demuxers,
      '-i',
      sentinel,
    ])
    assert.throws(() => localInput(link))
    assert.throws(() => localInput(sentinel, true))
    assert.ok(
      !demuxers
        .split(',')
        .some(t => ['hls', 'dash', 'concat', 'image2', 'sdp', 'rtsp', 'webm_dash_manifest'].includes(t)),
    )
  } finally {
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
test('画像、動画、音声を実ファイルで読む', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-formats-')),
    db = new Store(root)
  try {
    for (const ext of [
      'png',
      'jpg',
      'webp',
      'gif',
      'mp4',
      'webm',
      'mov',
      'wav',
      'mp3',
      'flac',
      'aiff',
      'm4a',
    ]) {
      const f = path.join(root, 'a.' + ext)
      const audio = ['wav', 'mp3', 'flac', 'aiff', 'm4a'].includes(ext),
        image = ['png', 'jpg', 'webp'].includes(ext)
      if (ext === 'webp') await run('cwebp', ['-quiet', path.join(root, 'a.png'), '-o', f])
      else
        await ff(db.prefs, [
          '-f',
          'lavfi',
          '-i',
          audio ? 'sine=duration=0.55' : 'testsrc2=s=192x108:r=12:d=0.55',
          ...(image ? ['-frames:v', '1'] : []),
          f,
        ])
      const a = await importMedia(db, f)
      if (audio) {
        assert.equal(a.audio, true)
        assert.ok(a.wave?.length)
      } else {
        assert.equal(a.w, 192)
        assert.equal(a.h, 108)
        assert.ok(a.thumb, ext)
      }
    }
    assert.deepEqual(await db.integrity(), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('原本の保持と再生用の変換、キャッシュ削除後もフル解像度を維持', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-compat-')),
    db = new Store(root)
  const { newProject, active, clip, dependencyIds } = await import('../src/shared/model')
  const { proxy } = await import('../src/main/media')
  const { sha } = await import('../src/main/store')
  try {
    const doc = newProject('変換テスト'),
      s = active(doc)
    const big = path.join(root, 'master.mov'),
      tiny = path.join(root, 'alpha.mov'),
      voice = path.join(root, 'sound.caf')
    await ff(db.prefs, [
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=1920x1080:r=24:d=0.45',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=0.45',
      '-c:v',
      'prores_ks',
      '-threads',
      '2',
      '-profile:v',
      '2',
      '-pix_fmt',
      'yuv422p10le',
      '-c:a',
      'pcm_s16le',
      big,
    ])
    await ff(db.prefs, [
      '-f',
      'lavfi',
      '-i',
      'color=red@0.35:s=320x180:r=30:d=0.4,format=rgba',
      '-c:v',
      'qtrle',
      tiny,
    ])
    await ff(db.prefs, ['-f', 'lavfi', '-i', 'sine=duration=0.6', voice])
    const raw = await importMedia(db, big),
      alpha = await importMedia(db, tiny),
      snd = await importMedia(db, voice)
    assert.ok(raw.derived && alpha.derived && snd.derived)
    for (const a of [raw, alpha, snd]) {
      assert.ok(a.kind === 'video' || a.kind === 'audio')
      s.clips.push(clip(s, a.kind, s.tracks[0].id, 0, a))
      const b = db.book.assets[a.derived!]
      assert.ok(dependencyIds(db.book.assets, [a.id]).has(b.id))
      assert.equal(b.original, a.id)
      assert.ok(b.playback)
      assert.equal(a.audio, b.audio)
      assert.equal(b.w, a.w)
      assert.equal(b.h, a.h)
      if (a.kind === 'video') await proxy(db, a)
    }
    assert.equal(db.book.assets[snd.derived].ext, 'wav')
    assert.equal(db.book.assets[alpha.derived].ext, 'webm')
    const { out } = await ff(db.prefs, [
      '-c:v',
      'libvpx-vp9',
      ...localInput(db.variant(alpha.id, 'converted')),
      '-vf',
      'alphaextract',
      '-frames:v',
      '1',
      '-pix_fmt',
      'gray',
      '-f',
      'rawvideo',
      'pipe:1',
    ])
    assert.equal(out.length, 320 * 180)
    assert.ok(out.every(v => v === 89))
    assert.equal((await inspect(db.prefs, db.variant(raw.id, 'proxy'))).streams[0].width, 960)
    db.save(doc, '', true)
    const released = db.clearCache()
    assert.ok(released > 0)
    const later = new Store(root)
    for (const a of [raw, alpha, snd]) {
      assert.equal(later.book.assets[a.id].proxy, undefined)
      assert.ok(fs.existsSync(later.variant(a.id, 'converted')))
      assert.ok(!later.stats().unused.includes(a.derived!))
    }
    assert.equal((await inspect(later.prefs, later.variant(raw.id, 'converted'))).streams[0].width, 1920)
    assert.equal(await sha(big), raw.id)
    assert.equal(await sha(tiny), alpha.id)
    assert.deepEqual(await later.integrity(), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
test('OggとWebMは実ストリームで音声・映像を区別し、別ファイルに変換しても出典を保持する', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-stream-type-')),
    db = new Store(root)
  try {
    // Only for fixture creation. The import, conversion and checks use the configured tools.
    const tools = {
      ...db.prefs,
      paths: fs.existsSync('/usr/local/bin/ffmpeg') ? { ffmpeg: '/usr/local/bin/ffmpeg' } : db.prefs.paths,
    }
    const encoders = (
      await run(tools.paths.ffmpeg || '/opt/homebrew/bin/ffmpeg', ['-hide_banner', '-encoders'])
    ).out.toString()
    for (const kind of ['ogg', 'ogv', 'audio.ogg', 'audio.webm']) {
      const video = !kind.startsWith('audio')
      const f = path.join(root, 'test.' + kind)
      await ff(tools, [
        '-f',
        'lavfi',
        '-i',
        video ? 'testsrc2=s=320x180:r=25:d=0.8' : 'sine=d=0.8',
        ...(video
          ? ['-an', '-c:v', encoders.includes('libtheora') ? 'libtheora' : 'libvpx']
          : ['-vn', '-c:a', encoders.includes('libvorbis') ? 'libvorbis' : 'libopus']),
        f,
      ])
      const a = await importMedia(db, f, [], {
        url: 'https://example.org/source',
        license: 'test only',
        commercial: '不明',
        author: 'Test',
      })
      assert.equal(a.kind, video ? 'video' : 'audio')
      assert.ok(a.duration! > 0)
      if (video) {
        assert.ok(a.derived)
        const b = db.book.assets[a.derived]
        assert.equal(b.ext, 'mp4')
        assert.equal(b.author, 'Test')
        assert.equal(b.license, 'test only')
        assert.equal(b.url, a.url)
        assert.equal((await inspect(db.prefs, db.assetPath(b))).streams[0].width, 320)
      }
    }
    assert.deepEqual(await db.integrity(), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
test('macOSのHEIC静止画を取り込んで編集用PNGを作る', { skip: process.platform !== 'darwin' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-heic-')),
    db = new Store(root)
  try {
    const base = path.join(root, 'base.png'),
      file = path.join(root, 'camera.heic')
    await ff(db.prefs, ['-f', 'lavfi', '-i', 'testsrc2=s=320x240', '-frames:v', '1', base])
    await run('/usr/bin/sips', ['-s', 'format', 'heic', base, '--out', file])
    const a = await importMedia(db, file)
    assert.equal(a.w, 320)
    assert.equal(a.h, 240)
    assert.ok(a.derived)
    assert.equal(db.book.assets[a.derived].ext, 'png')
    assert.deepEqual(await db.integrity(), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
