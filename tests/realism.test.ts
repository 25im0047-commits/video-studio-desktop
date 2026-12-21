import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realismBrief } from '../src/main/realism'
const short = '森林のなかを一人称視点で歩いているリアルな動画'
test('短い森林依頼に検品、森林、歩行の条件を補う', () => {
  for (const q of [short, '実写風の森を一人称で散歩', 'Realistic forest walk POV']) {
    const b = realismBrief(q, 'direct', 'full')
    for (const t of [
      'Metal',
      '樹皮4K',
      '苔',
      '1.58m',
      '代表3地点',
      '画像として開いて',
      'タイムライン',
      '書き出し',
    ])
      assert.ok(b.includes(t), t)
  }
})
test('風景・移動方法を混ぜない', () => {
  const b = realismBrief('夜の街を歩く一人称の写実的な動画', 'direct', 'full')
  assert.match(b, /代表3地点/)
  assert.doesNotMatch(b, /樹皮/)
  assert.doesNotMatch(
    realismBrief('森林をドローンで撮影したようなリアルな動画', 'direct', 'full'),
    /目線高/,
  )
})
test('相談、読み取り、限定編集、他スタイルはそのまま', () => {
  for (const mode of ['plan', 'fix', 'image', 'reference'])
    assert.equal(realismBrief(short, mode, 'full'), '')
  assert.equal(realismBrief(short, 'direct', 'read'), '')
  for (const q of [
    short + 'の字幕だけ直して',
    short + 'のプロンプトがほしい',
    '森を歩くアニメ調の動画',
    '森を歩くリアルタイム動画',
    '森を歩くリアルな動画は作らない',
    'タイトルを変更',
  ])
    assert.equal(realismBrief(q, 'direct', 'full'), '')
})
test('複数の場所と写実化の再依頼', () => {
  const scenes = ['森林を歩く｜一人称視点', '街中・石畳', '海岸・波打ち際', '雪山', '室内・廊下']
  for (const q of [
    '各場所を一人称視点で歩いているリアルな動画',
    '悪くはないけど、もっとリアル感を意識してほしい',
    '森林以外をもっとリアルにして',
  ]) {
    const b = realismBrief(q, 'direct', 'full', scenes)
    for (const t of ['建物ごと', '引き波', '圧雪', '蝶番', '3Dから作り直す'])
      assert.ok(b.includes(t), q + t)
    if (q.includes('以外')) assert.doesNotMatch(b, /樹皮/)
  }
  const more = '追加でシームレスに繋がるように、街中、海岸、雪山、室内などの世界を歩くどうが'
  assert.match(realismBrief(more, 'direct', 'full', [], [short]), /引き波/)
  assert.equal(realismBrief(more, 'direct', 'full'), '')
  assert.doesNotMatch(realismBrief('海岸をもっとリアルに', 'direct', 'full', scenes), /圧雪|樹皮|蝶番/)
})
test('未知の場所にも個別設計と試写を適用し、既存の森林条件を移さない', () => {
  for (const request of [
    '塩の結晶でできた地下聖堂を歩くリアルな動画',
    '土星の輪の下を飛ぶ実写風映像',
    '本物そっくりの軌道エレベーターのシーン',
    'リアルな鍾乳洞',
    '発光する菌糸の洞窟をリアルにして',
    '巨大な時計の内部を一人称で通り抜ける',
    '琥珀の採掘場を歩く動画',
    'Photorealistic footage of a hydroponic laboratory',
  ]) {
    const s = realismBrief(request, 'direct', 'workspace', ['森林を歩く｜一人称視点'])
    assert.match(s, /個別設計/, request)
    assert.match(s, /代表3地点/)
    assert.doesNotMatch(s, /樹皮4K/)
  }
  assert.match(realismBrief('次は地下の貯水槽', 'direct', 'full', [], [short]), /個別設計/)
  assert.doesNotMatch(realismBrief('次は地下の貯水槽を空撮', 'direct', 'full', [], [short]), /目線高/)
})
test('限定依頼や別スタイルを写実制作に変えない', () => {
  for (const request of [
    '鍾乳洞を一人称で歩く水彩画風の動画',
    'アニメ調の港を歩く動画',
    'リアルな鍾乳洞の動画の音量だけ変えて',
    'リアルな声のナレーション',
    '一人称で歩くゲームを作る',
    '動画を分析してリアルに見えるか教えて',
    'リアルな砂丘の動画を作らないで',
  ])
    assert.equal(realismBrief(request, 'direct', 'full'), '', request)
})
test('短い場所の指定でも2案を比較し、特定の場所を押し付けない', () => {
  for (const prompt of [
    '夜の京都',
    '水族館のトンネルを進む',
    'おまかせでいい感じに',
    'すごい動画作って',
    '薄暗い旧市街の天文台を進む',
    '早朝の廃駅の動画',
  ]) {
    const b = realismBrief(prompt, 'direct', 'full')
    assert.match(b, /異なる2案/, prompt)
    assert.match(b, /CPU描画へ自動移行しない/)
    if (!prompt.includes('水族館')) assert.doesNotMatch(b, /えら蓋/)
  }
  for (const prompt of [
    '京都の動画の音量を下げて',
    '水族館ってどんな感じ？',
    '海岸のアニメ動画',
    '森で流すBGM作って',
    '砂漠の動画に字幕を追加して',
    '京都の写真を探して',
    '夜景のカットを削除して',
    '街中から京都にタイトル変更',
  ]) {
    assert.equal(realismBrief(prompt, 'direct', 'full'), '', prompt)
  }
})

import { editTiming } from '../src/ui/editTiming'
test('新しい場所の短い指定に描画基準を補い、相談や除外対象を保つ', () => {
  for (const q of [
    '巨大な製鉄所',
    '琥珀色の大伽藍',
    'オーロラの見える氷河',
    '廃船の中を進む',
    '雨上がりの天体観測ドーム',
    'A flooded salt mine',
    '貯水槽の動画を作って',
  ]) {
    assert.match(realismBrief(q, 'direct', 'workspace'), /個別設計/, q)
  }
  for (const q of [
    'この動画の評価',
    '遊園地について説明して',
    'テロップの追加',
    '映像を編集',
    '音楽を作って',
    'リアルな画像だけ',
    '朝の山の写真を探して',
    'add title',
    '宇宙港の映像を分析して',
  ]) {
    assert.equal(realismBrief(q, 'direct', 'full'), '', q)
  }
  const brief = realismBrief('今回の砂漠と水族館以外の4つをリアルに作り直して', 'direct', 'full', [
    '夕日の砂漠',
    '巨大水槽のトンネル',
    '京都の路地',
    '朝霧の森林',
    '鍾乳洞',
    '遊園地',
  ])
  assert.match(brief, /「砂漠と水族館」は対象外/)
  assert.doesNotMatch(brief, /風紋|えら蓋/)
  for (const detail of ['樹皮4K', '敷居', '石筍', '観覧車']) assert.ok(brief.includes(detail), detail)
})
test('表示範囲の変更を重複や取りこぼしなく最大50体に分担し3秒以内に収める', () => {
  for (const n of [0, 1, 2, 3, 4, 7, 11, 24, 50, 124, 245, 246, 250, 500, 1000, 3000]) {
    const tasks = editTiming(n)
    assert.equal(tasks.length === 0, n === 0)
    if (n > 1) assert.ok(tasks.length >= 2)
    if (n >= 246) assert.equal(tasks.length, 50)
    assert.ok(tasks.length <= 50)
    let next = 0
    for (const task of tasks) {
      assert.equal(task.first, next)
      assert.ok(task.end > task.first)
      assert.ok(task.duration < 3000 && task.delay + task.step * (task.end - task.first) < task.duration)
      next = task.end
    }
    assert.equal(next, n)
  }
})
