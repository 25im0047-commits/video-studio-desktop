import test from 'node:test'
import assert from 'node:assert/strict'
import { newSeq, clip } from '../src/shared/model'
import {
  parseCues,
  encodeCues,
  captionList,
  narrationCues,
  timelineNarration,
} from '../src/shared/captions'
test('WebVTTの時刻、省略された時、装飾、字幕ID、エスケープ、24時間以降を保持', () => {
  const v =
    '\uFEFFWEBVTT\r\n\r\nNOTE ignore this\r\n00:00.000 --> 00:02.000\r\nignore\r\n\r\nchapter-2\r\n01:20.900 --> 01:22.160 position:50%\r\n<v A><i>1 &lt; 3</i></v>\r\n行2\r\n\r\n29:10:42.700 --> 29:10:43.500\r\nありがとう\r\n\r\n00:12.000 --> 00:11.000\r\n逆順'
  const cues = parseCues(v)
  assert.equal(cues.length, 2)
  assert.deepEqual(cues[0], { start: 80.9, stop: 82.16, text: '1 < 3\n行2' })
  assert.deepEqual(parseCues(encodeCues(cues)), cues)
  assert.match(encodeCues(cues), /29:10:42,700/)
})
test('読み上げ原稿はタイムラインの開始、トリム、再生速度、ループを反映', () => {
  const s = newSeq(1920, 1080, 60),
    track = s.tracks[0].id
  const c = clip(s, 'audio', track, 90)
  Object.assign(c, { asset: 'audio', offset: 0.48, speed: 1.5, len: 111 })
  const voice = { duration: 2, text: '一秒間に表示する、映像のコマ数のこと。' }
  c.p.loop = true
  const out = parseCues(timelineNarration(s, { audio: voice }, [c]))
  assert.deepEqual(
    out.map(q => [Math.round(q.start * s.fps), Math.round(q.stop * s.fps), q.text]),
    [
      [90, 151, voice.text],
      [151, 201, voice.text],
    ],
  )
  c.p.loop = false
  assert.equal(captionList(s, narrationCues(voice), track, 90, c, 2)[0].len, 61)
  c.offset = 3
  assert.equal(timelineNarration(s, { audio: voice }, [c]), '')
  c.p.loop = true
  c.offset = 400.48
  assert.equal(parseCues(timelineNarration(s, { audio: voice }, [c])).length, 2)
})
test('長い読み上げを文節で分け、絵文字のつながりと終了を保つ', () => {
  const text = '手順を確認します。' + '👩‍🎨'.repeat(27) + '\nひとつずつ、見てみましょう。'
  const cues = narrationCues({ text, duration: 13.825 }, true)
  assert.equal(cues.map(c => c.text).join(''), text.replace('\n', ''))
  assert.equal(cues.length, 4)
  assert.equal(cues[1].text, '👩‍🎨'.repeat(24))
  assert.equal(cues.at(-1)!.stop, 13.825)
})
