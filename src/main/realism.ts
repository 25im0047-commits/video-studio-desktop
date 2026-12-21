// Derived production settings only. No cross-project prompts, reference frames or paths.
export function realismBrief(
  request: string,
  mode: string,
  access: string,
  clips: string[] = [],
  history: string[] = [],
) {
  if (mode !== 'direct' || access === 'read') return ''
  const q = request.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
  const creatingScenery =
    /(?:背景|風景|場面|新しいカット|ロケーション).{0,18}(?:生成|描画|作って|追加)|(?:create|generate|render|add) (?:a |the )?(?:new |realistic )*(?:scene|landscape|background)/.test(
      q,
    )
  if (
    !creatingScenery &&
    /(?:商品|製品|サービス)(?:の|を)?(?:紹介|宣伝|販促|プロモーション)|(?:使い方|仕組み|違い|やり方)(?:を|の)?(?:説明|解説)|(?:説明|解説|プロモーション|商品広告|販促)映像|製品デモ|(?:^|\b)(?:product (?:demo|video|ad|film)|explainer|tutorial|edit (?:the |my |this |these )*(?:footage|clips?|video))\b/.test(
      q,
    )
  )
    return ''
  if (
    /(?:持ち込(?:み|んだ)|手持ち|添付(?:した)?|読み込んだ|自分|自前|既存|この|手元)(?:の)?(?:素材|実写|映像|動画|写真).{0,28}(?:つな|繋|編集|切り取|トリミング|トリム|色(?:だけ|味|調整|補正|を)|明るさ|カラー(?:グレーディング|補正)|並べ|カット|短く|だけ|のみ)|(?:解説|商品紹介|製品紹介|チュートリアル|ec|広告)(?:用の?|の)?(?:動画|映像)/.test(
      q,
    ) &&
    !creatingScenery
  )
    return ''
  const realistic =
    /リアル(?!タイム)|写実|実写|本物そっくり|現実感|フォトリアリ|realistic|photoreal|lifelike/
  const follow =
    /今度は|次は|もお願い|引き続き|追加|続き|続け|同じ|繋が|つなが|ほかの場所|他の場所|各場所|各場面/
  const prior =
    history
      .slice(-5)
      .map(t => t.normalize('NFKC').toLowerCase())
      .reverse()
      .find(t => realistic.test(t) || /アニメ調|ローポリ|イラスト調/.test(t)) || ''
  const inherited =
    follow.test(q) && realistic.test(prior) && !/不要|しない|アニメ調|ローポリ|イラスト調/.test(prior)
  const moving =
    /歩[くいきこ]|歩行|散歩|散策|探索|探検|巡る|旅する|見渡す|進む|徒歩|ウォーキング|walk|hiking|explor|通り抜け|移動撮影|飛び回|飛行|空撮|ドローン|潜る|泳[いぐ]|走[るりっ]|滑走|ride through|flythrough/
  const firstPerson = /一人称|主観視点|自分の目線|人の視点|pov|first[ -]person/
  const film = /動画|どうが|映像|ムービー|カット|シーン|撮影|video|footage|film/
  const natural =
    (firstPerson.test(q) || (film.test(q) && !follow.test(q))) &&
    moving.test(q) &&
    !/ゲーム|モーションロゴ|アニメ|漫画|イラスト|ファンタジー|抽象|水彩|セル画|画風|立ち絵/.test(q)
  const destination =
    /森|草原|山頂|砂丘|鍾乳洞|洞窟|砂漠|遊園地|水族館|海中|海底|海岸|海辺|夜景|街並|街中|屋上|路地|京都|渋谷|空港|廃墟|神社|ホテル|美術館|雪景色|湖畔|駅前|海沿い|温泉街|トンネル|水中|庭園|滝壺|廃駅|旧市街|台地|天文台|渓谷|草原|高原|空中|砂浜|寺院|港町|遊歩道|時計塔|アーケード|地下街|歩道橋|市場|温室|水辺|波打ち際|forest|aquarium|desert|cityscape/
  // A destination can be completely new. Match scenic requests by construction,
  // leaving questions, existing edits and explicit styles to their own modes.
  const scenic =
    !clips.length &&
    /^(?=.{2,64}$)(?:(?:夜明け|朝焼け|夕暮れ|真夜中|雨上がり|霧の中|雪の降る|昼下がり|早朝|日没|明け方|夜|朝)の.+|.+(?:の風景|の景色|を進む|を見渡す|の中|からの眺め|の奥|を通り抜ける|の上空)|.+(?:風景|景観|ロケーション)(?:を作って|を撮って|でお願い)?|.+(?:動画|映像)(?:にして|作って|お願い|を作成)|(?:pov|a walk through|walking through|cinematic) .+)[!。]*$/.test(
      q,
    )
  // A short noun phrase can be an unfamiliar or invented place name. In that
  // case the agent must decide whether it describes a setting before acting.
  const subject =
    !clips.length &&
    /^(?:[ぁ-んァ-ヺ一-龯々ー・]{0,28}[ァ-ヺ一-龯々ー]{2,}|[a-z][a-z -]{2,45})(?:でお願い)?[。!]*$/.test(
      q,
    ) &&
    !/お願い|変更|削除|登録|素材|編集|分割|複製|設定|保存|修正|文字|音声|音楽|音量|効果音|チャット|ナレーション|テロップ|字幕|タイトル|クレジット|画像|写真|台本|案内|企画|相談|構成|確認|概要|停止|中断|再開|キャンセル|ズーム|トランジション|プロジェクト|カット|(?:制作|生成|作成)(?:して)?$|(?:^| )(?:edit|trim|remove|music|audio|image|photo|prompt|title|add|cut|text|captions?|export|review|help|undo|hello|thanks|stop|cancel|anime|cartoon)(?: |$)/.test(
      q,
    )
  const loose =
    !follow.test(q) &&
    !/静止画|写真を|写真だけ|探して|タイトル変更|用の音|音源|bgm(?:を|作)|字幕変更|書き出し|プロンプト|方法|直して|動かさない|編集|この素材|この動画|トリム|削除|切り取|差し替|要約|評価|作り方|教えて|解説|説明|ですか|[?？]|スタイル|アニメ|漫画|ゲーム|イラスト|抽象|ロゴ|水彩|アート|字幕を|音楽を|について|音量|ナレーションを/.test(
      q,
    ) &&
    (scenic ||
      subject ||
      (!clips.length &&
        (/(?:を|の中を|の中で|に沿って)(?:ゆっくり)?(?:歩く|進む|飛ぶ|走る|泳ぐ|見渡す|散歩)/.test(q) ||
          /^.{1,38}の(?:動画|映像)(?:を?(?:作って|お願い|制作して))?[!。]*$/.test(q))) ||
      (destination.test(q) && (q.length < 34 || film.test(q) || moving.test(q))) ||
      (film.test(q) &&
        /おまかせ|お任せ|かっこいい|綺麗|きれい|美しい|すごい|いい感じ|映画みたい|シネマティック/.test(
          q,
        )) ||
      (/^(?:おまかせ|お任せ)(?:で|でいい感じに|で作って)?[。!]*$/.test(q) && !clips.length))
  if (!loose && !realistic.test(q) && !inherited && !natural && !/cg感.{0,10}(?:消|減ら|抑|なく)/.test(q))
    return ''
  if (
    /リアルタイム|(?:アニメ|イラスト|漫画|油絵|水彩|粘土|模型|ミニチュア|ゲーム)(?:調|風|っぽく)|(?:書き出し|トリミング|カット編集|つなぎ|接続|速度|再生速度|音量|タイミング)(?:のみ|だけ)|写実(?:的)?(?:さ|感)?(?:は|に)?(?:不要|なし|しない)|アニメ風|漫画風|トゥーン|水彩画|ピクセルアート|デフォルメ|(?:音声|音楽|ナレーション|効果音|bgm|字幕|テロップ|タイトル|フォント|色調|色味|音質|声|セリフ)(?:だけ|のみ|をもっと|をより|をリアル)|(?:画像|静止画|写真)(?:だけ|のみ)|(?:動画|映像)(?:を|の)(?:分析|評価|要約|解説)|プロンプト(?:を|が|だけ)|(?:分析|解説|説明)して/.test(
      q,
    )
  )
    return ''
  if (
    /リアル(?:さ)?(?:は|に|な)?(?:不要|しない|いらない)|実写風?には?しない|ローポリ|アニメ調|ドット絵|絵本風|イラスト調|作らない|制作しない|生成しない|相談だけ|提案だけ|プロンプト.{0,6}(?:欲しい|ほしい|考え|教え|作)|(?:字幕|音声|色味|テロップ|尺|タイトル|音楽|カメラ)(?:の変更|の修正)?(?:のみ|だけ)|(?:だけ|のみ)(?:を|変更|修正)|\b(?:cartoon|low.poly)\b/.test(
      q,
    )
  )
    return ''
  const places = [
    [
      /水族館|海底|海中|水中|aquarium/,
      '水中では深さに応じて赤い光が減衰する。岩に沿わせた集光模様、逆光の微粒子、ガラスの継ぎ目の二重反射を弱く重ねる。魚族ごとの体高、えら蓋、背びれ、胸びれ、尾柄から遅れて振れる尾、光る鱗を作る。横切る群れを前後でずらし、ガラスと魚の衝突を検査。',
    ],
    [
      /鍾乳洞|洞窟|cave/,
      '洞窟は水滴の落ちる位置から石筍と鍾乳石の組を作る。湿った石灰の細い成長縞、乾いた割れ目、暗部に反射する足元の低い照明。歩道の外側で岩のスケールが大きく開ける構図。',
    ],
    [
      /砂漠|砂丘|desert/,
      '砂丘の稜線で風上の緩斜面と風下の崩落面を分け、稜線に沿う斜光と稜線を横切る細かい砂の流れを作る。足元の風紋は風向・勾配で変える。',
    ],
    [
      /京都|町家/,
      '町家は敷居の摩耗、格子の奥の建具、瓦と軒裏の断面、暖簾の繊維まで寄れる設計。曲がった路地の先から別の町並みを見せる。提灯を光源ごと白飛びさせない。',
    ],
    [
      /遊園地|amusement park/,
      '遊園地は乗降口、看板の背面や支持材、実際に乗れる寸法の座席、塗膜の傷から経年を見せる。観覧車は軸とゴンドラの回転を分離し鉛直を保つ。',
    ],

    [
      /街|路地|都市|都会|市街|石畳|alley|cityscape|street/,
      '街路では建物ごとに間口・奥行き・階高を設計。窓を壁から掘り込み、枠の面取り、厚いガラス越しの暗い室内と視点で変化する反射を作る。同形の窓や植木鉢を等間隔に並べない。石畳に目地の深さ、排水勾配、壁際の汚れと接地影を付ける。',
    ],
    [
      /海岸|浜辺|砂浜|海辺|波打|海沿い|ビーチ|海を|beach|coast|shore/,
      '海岸では地形の高低で汀線を決める。うねりが浅瀬で崩れ、泡が分岐して砂へ走り、引き波の後に濡れた砂の反射が残る時間差を作る。白い帯を平行移動させない。岩は砂に埋め、岸壁の地層と侵食を輪郭にも出す。',
    ],
    [
      /雪山|雪道|雪原|雪景|アルプス|氷河|snow|alpine/,
      '雪山では尾根・谷・岩肌の露出を勾配と風向きに結び付ける。山頂を同じ尖り方にしない。粉雪、圧雪、吹きだまりを分け、木の根元の窪みや岩の雪庇を立体化。針葉樹は枝ぶりと着雪量に差を作り、雪面の白飛びを防ぐ。',
    ],
    [
      /室内|屋内|廊下|回廊|部屋|ホール|interior|corridor|hallway/,
      '室内では実寸の建具、巾木、蝶番、取手、目地、縁の面取りを作る。窓外の景色と窓枠の厚みを持たせ、窓光の減衰と壁からの反射光、柱の足元の陰、床の磨耗によって変わる反射を確認。白く発光する窓や均質な鏡面床を避ける。',
    ],
  ] as const
  const woods = /森林|森|林道|樹海|木立|竹林|雑木林|ジャングル|forest|woodland|jungle/
  const known = (t: string) => woods.test(t) || places.some(([re]) => re.test(t))
  const exceptForest = /森林?以外|森林?は(?:そのまま|変更しない|残)/.test(q)
  const exception = q.match(
    /(?:^|[。!、]\s*)(?:あと)?(?:今回の|この|さっきの)?([^。!]{1,60}?)以外(?:の|を|は|も)/,
  )
  const preserve = exception?.[1]
  const omit = preserve?.split(/と|、|・|及び|や|,|\s/).filter(Boolean) ?? []
  const excluded = (v: string) => omit.some(s => v.includes(s) || (s === '水族館' && /水槽/.test(v)))
  const explicit = (exception ? q.replace(exception[0], '') : q).replace(
    /森林?以外|森林?は(?:そのまま|変更しない|残す)/g,
    '',
  )
  const refine =
    /もっと|さらに|修正|作り直|リアルに|リアル感|写実的に|cg感|各場所|各場面|それ以外|以外/.test(q)
  const context = clips
    .filter(c => !excluded(c))
    .join(' ')
    .toLowerCase()
  // A named new destination must never inherit the previous set, even if it has no preset.
  const newScene =
    film.test(explicit) ||
    moving.test(explicit) ||
    /を(?:もっと|さらに|より)?リアルに|を写実的に/.test(explicit)
  const referBack =
    /各場所|各場面|それ以外|この動画|この映像|全カット|各カット/.test(q) || exceptForest || !!preserve
  const infer = refine && (referBack || (!newScene && !known(explicit))) && clips.length > 0
  const scene = infer ? context : explicit
  const forest = !exceptForest && woods.test(scene)
  const guides = places.filter(([re]) => re.test(scene)).map(([, guide]) => guide)
  const camera = /ドローン|俯瞰|空撮|固定カメラ|車載|三人称|定点|aerial/.test(q)
    ? ''
    : q + (infer ? ' ' + context : '') + (inherited ? ' ' + prior : '')
  const pov = firstPerson.test(camera)
  const walk = /歩[くいきこ]|歩行|散歩|散策|徒歩|ウォーキング|walk|hiking/.test(camera)
  const visual =
    loose ||
    film.test(q) ||
    moving.test(q) ||
    firstPerson.test(q) ||
    /風景|情景|景色|世界|空間|ロケーション|景観|landscape|scene|location/.test(q)
  if (
    !visual &&
    !inherited &&
    !known(explicit) &&
    !(refine && clips.length) &&
    !/を(?:もっと|さらに|より)?(?:リアル|写実的)に/.test(q) &&
    !/(?:リアルな|写実的な|実写風の|photorealistic ).{1,55}$/.test(q)
  )
    return ''
  if (
    !visual &&
    /ロゴ|音声|字幕|タイトル|アバター|イラスト|写真|静止画|音楽|効果音|ナレーション|セリフ/.test(q)
  )
    return ''
  return (
    [
      subject && !known(q) && !scenic && !realistic.test(q) && !natural
        ? '短い依頼は、場所・環境の映像制作を意味する場合だけ以下の写実基準とツールを使う。別の目的なら適用しない。質問や意味が曖昧な場合は勝手に制作を始めない。'
        : '',
      '【今回の写実映像の制作基準】新規制作または写実化を依頼された範囲だけに適用。本人の明示指定・承認待ち・素材制限・既存の編集範囲を最優先。質問・部分調整だけなら再制作しない。実写と見間違える自然さを目指す。',
      '短い依頼でも、その場所の最も印象的な一瞬を決める。指定のない時間帯・天気・焦点距離・視線の動きを補い、何が手前を横切り何が新しく見えるかを設計する。本制作に進む前に低解像度で光源と構図の異なる2案を実際に試写。両案の差を見て、輪郭・視線誘導・材質が最も説得力のある案を選ぶ。利用できる実写素材が依頼と権利条件に合えば活用。模型感の残る簡易形状を完成扱いにしない。',
      'MacではC++とMetalを優先。カメラに近い物は実寸の詳細な立体モデル、高解像度の色・法線・粗さのテクスチャを使う。遠景は距離に応じて簡略化。間接光、接地影、大気遠近法、奥行きに応じた視差と光源の一貫性を保つ。',
      '各場所に該当する指示だけを適用。近景から中景まで奥行きのある3D空間を構築。画像は表面材質や遠景の照明用に限定し、風景写真全体の引き伸ばしで歩行を表現しない。場所ごとに実写資料と比較し、前景・中景・遠景で最も人工的に見える点を特定する。',
      '場所ごとに個別設計する。例示のない場所も、制作前にロケーションごとの短い設計メモを作る。実在の場所は現地の実写資料、架空の場所は似た素材や環境の実例を、許可範囲で確認。入手できなければその旨を明記し、資料にない細部を事実と断定しない。既存の別作品を無断参照しない。',
      '各メモには①その土地・時代・用途を見分ける特徴と実寸の基準、②最接近する物の縁・厚み・接合・傷や堆積の理由、③中景の配置に影響する地形・人の動線と遠景の奥行き、④主光源と周囲の反射色、⑤時間とともに何がどう動くか、⑥簡素化すると偽物に見える箇所とその検証方法を具体化する。自然物は生育や侵食、建築は構法や使用痕、水・空気は流れや光の散乱など場所ごとの因果を使う。同じ小道や同じ構図を使い回さない。',
      '近景は実写資料と照らし、画面を占める大きさに応じ2K〜4K級の素材や同等の微細な凹凸を使う。輪郭が変わる大きな凹凸は形状で作る。時間を固定してカメラだけを動かし、遮蔽物の背後に新たな面が現れるか、近くを通過する物と遠方の動きに差があるか、表面が滑らないかを点検。定点や遠景だけの画では無理に視差や前景を作らない。参考の写実性を色調や被写体のコピーで代用しない。',
      ...guides,
      preserve
        ? '「' + preserve + '」は対象外。対応する映像・参照・尺を保ち、他の対象だけを変更する。'
        : '',
      exceptForest ? '森林カットは変更しない。' : '',
      refine
        ? '既存カットの写実化では対象ごとに元映像の連続フレームを見て、輪郭、材質、光、動きの原因を切り分ける。形状や視差、反復、物理的な動きに問題があれば該当箇所を3Dから作り直す。元ソースが利用できない場合も許可範囲で再構築する。既存MP4の色補正・陰影・ノイズ追加だけで解決扱いにしない。修正前後を同じ時刻で比較し、直せなかった点も報告。対象外のカット・音声・尺・つなぎを維持。'
        : '',
      forest
        ? '森林では手前の幹を根張りから枝分かれまで立体化し、樹皮4K、葉と林床は2K以上を目安にする。実在の植生に合わせて葉の透過光、枝の陰と木漏れ日を林床の起伏に沿わせる。草、落ち葉、小石、苔を湿度・日照・踏み跡に合わせて不規則に群生させ、土の露出も残す。板状の枝葉、角張った幹、均一な草丈や繰り返す模様を避ける。'
        : 'その場所で視線に近づく物を選び、材質・風化・反射・周囲との接点を作り込む。場所に無関係な小物を足さない。',
      pov && walk
        ? '一人称歩行は目線高約1.58m、上下動の振幅約2〜3cmを出発点に、歩幅と重心移動を連動させる。数m先を見て視線を緩やかに先行させ、地形に追従し、過剰な揺れや小物への追尾を避ける。'
        : '',
      '対象の場所ごとに全編を描画する前に、実際のカメラ経路上の序盤・中盤・終盤の代表3地点で静止画を作成し、3枚とも画像として開いて確認する。近景の輪郭、質感、接地、光、反復を点検し、不自然な箇所を修正して再確認。短い連続フレームでちらつき・歪み・貫通も確認。確認できない場合は全編制作前に停止し、理由を伝える。本人が確認を希望した場合のみ承認を待つ。',
      '確認後はシーケンスの尺・縦横比・fpsに合わせる。本番解像度で先に短区間を計測。GPUが動かなければ原因を確認し、重いCPU描画へ自動移行しない。中間連番を残さずカット単位の編集素材を作り、タイムラインへの配置で終了。完成動画への書き出し・有料APIや自動AI評価は行わない。確認結果と省略した処理を短く報告。',
    ]
      .filter(Boolean)
      .join('\n') + '\n'
  )
}

// These tools run only in the agent's current working directory. This is separate
// from the optional post-production AI evaluation and from manual export.
export function scenePolicy(prompt: string, network: boolean, history: string[] = []) {
  const restricts = (q: string) =>
    /(?:ネット|外部|web|オンライン|インターネット|ダウンロード)(?:(?!使って|使い|利用して|許可|使うけど|使用して|検索して|利用可|OK|BGM|字幕|台詞|音楽|テロップ|ナレーション)[^。、!！,\n]){0,15}(?:なし|不可|禁止|使わ|行わ|しない|せず|使うな|使えない|禁じ|抜き|不要|利用しな|取得しな|ダメ|(?:使って|使用して|利用して|検索して)(?:は|も)?(?:ダメ|駄目|いけな|ほしくな))|オフライン|(?:ローカル|持ち込み|手持ち|自分の|添付)(?:の)?(?:素材|写真|動画|映像|ファイル)?(?:だけ|のみ|限定)|(?:no |without |do not (?:use |access )?|don't (?:use |access )?)(?:the |any )*(?:web|internet|external|online|network|downloads?)|offline|(?:only (?:use )?(?:my |local |attached )|(?:local|attached) (?:footage|assets?) only)/i.test(
      q.normalize('NFKC'),
    )
  const continuing =
    /再開|続[きけ]|同じ|次も|引き続き|やり直|作り直|修正|そのまま|もっと|さらに|追加|同様|resume|continue|redo|again/i.test(
      prompt,
    )
  const allowed =
    /(?:外部素材|ネット|外部検索)(?:を|の)?(?:使って(?:も)?(?:よい|いい|ok)|許可|利用可|解禁)/i
  const prior = history
    .slice(-5)
    .reverse()
    .find(t => restricts(t) || allowed.test(t))
  const restricted =
    restricts(prompt) || (continuing && !allowed.test(prompt) && !!prior && restricts(prior))
  return { version: 2, network: network && !restricted, referenceRequired: network && !restricted }
}
export function locationWorkflow(network: boolean) {
  return (
    [
      '【この作業の写実3D】場所名の登録有無を問わず、新たに描画する各カットに適用。既存素材の編集・相談には不要。単なる指示文で終えず、カットごとに次を実行。外部ファイルを実行しない。',
      'Metalで描く場合は最初に同梱のstudio-metal.mmを冒頭の手順でコンパイルし、./draw --check でGPUを確認。Metal device unavailableなら、許可された通常の実行確認手続きが使えるときだけ対象コマンドの承認を求める。拒否されたら再要求・迂回をせず、素材取得や制作に入る前に理由を伝える。設定は変えない。',
      '直射光のある屋外はfinish-example.metalのSTUDIO_SUNによる実形状の投影影を使い、太陽の方向と影の範囲を場所に合わせる。project()は動かした後のワールド座標を返し、受光率v.attr.wは直射光に掛ける。夜景・屋内は照明の位置に合わせた遮蔽を作る。',
      '1. 場所名をテンプレートに当てはめず、各カットの最接近物・背景・光・材質・動く現象を決める。例 pier.location.json は {"subject":"最接近する物と実寸","nearMeters":1.2,"light":"時間帯と主光源","features":["built","water"],"criticalFrame":48,"modelSearch":"候補と採否","materialSearch":"表面素材と採否","sources":["出典URL・作者・ライセンス"]}。criticalFrameはカット内0始まりで一番粗が出る最接近、遮蔽物を抜ける瞬間、見せ場を指定。featuresは該当するものを全て列挙。built 建築、wet 湿った面、water 水面や滝、lights 夜景や局所灯、relief 地形、plants 植生、volume 霧、interior 内部、moving 機構、glass 多層ガラス、caustics 集光、volumeLighting 体積光、rig 骨格ほか。node scene-scout.cjs --plan pier で必要な処理とchecksを確認。見せ場に必要な能力がなければ別のGPU手法を試写して計測。',
      network
        ? '2. 外部素材禁止時を除き、一般化した公開キーワードだけを送信。依頼全文、個人情報、非公開の地名・写真・パスは送らない。別々に①sozaiで最接近物のmodel ②その表面と足元のmaterial（photoreal、redistributable_only、scannedを優先）③node scene-scout.cjs pier "public location words" で実写を調査。検索が空なら公開検索で同じ被写体を探しFile:正確なファイル名.jpgでも検索可。429や取得制限時は指定の待ち時間を守り、連続再試行しない。候補を画像として開き近い光・距離を選択。Commons写真は比較専用。モデルの候補が不適合でも材質を省略せず、実寸形状を組み立てて実物由来のマップを適用。sozaiのview_assets、get_assetで確認後fetch_assetを作業フォルダ直下宛に使用。Powered by Poly Haven。予算は空き容量から算出し、手前に高解像度、遠景に小さい素材。権利未確認・有料・ログイン必須・再配布不可のものを取得しない。'
        : '2. 通信禁止。ネット検索や外部取得を行わず、今回許可されたローカル素材・写真だけを使用。各検索欄に制限を明記。',
      '3. 実際の採否と出典でlocation.jsonを更新。手持ちの比較写真ならreferenceSourceに出典と利用根拠を記録。素材なしはsources:[]とnoAssetsに理由。実写は見せ場と似た光・距離・材質のものを選ぶ。' +
        (network
          ? '検索語や類似地形も試し、写真が得られなければ未確認のまま本描画に進まず試写と理由を残す。実測地形には公開地域のタイル番号で node scene-scout.cjs --terrain range 11 393 746 1 1（名前 zoom x y 横 縦、最大3×3）。対象地域の利用条件を確認し出典を記録。'
          : '許可された写真がない場合だけnoReferenceに制限と確認できない点を記す。'),
      '立体描画にはworld-example.metalも参照。STUDIO_WORLDで深度から接地影と近距離の照り返しを補う。studioCameraのlensは焦点距離÷画面高でstudioProjectと統一。HDR空はscene_assets.environment(hdr,shot,sky_limit=2.4)で準備し、返る6方向の明るさをstudioIrradianceに渡す。空と太陽の方角を揃える。広域地形はstudio-terrain.h の studio::Terrain::load("range.dem") または自作地形をerodeで侵食し、稜線と塗り分けを照合。地形に実物由来の表面を投影する場合は縮尺・方角を合わせる。静的GLBはkit.glb(...,target_faces=12000)等で中遠景だけ軽量化。手前の輪郭は高精細を維持。水面は地形と水底を描いてSTUDIO_WATER。上から白帯を流さず、水量に合わせた複数の放物線、飛沫、studioMistの深度で隠れる水煙と局所的な泡。部材の面取り、実寸UV、角の磨耗はstudio-detail.hのstudio::Detail::block、草木や小物の配置はstudio::scatterで生育・密度と通路の除外を指定。自販機のような製品や家全体を箱1つで代用しない。建築は意匠と構造の根拠、荷重経路、部材厚と継ぎ目、雨筋・磨耗・欠け・補修履歴を場所に応じ作る。水・樹木等のない場所に無理に足さない。',
      '広い場面の遠景にも影が必要ならSTUDIO_SUNにSTUDIO_DISTANT_SUNとfloat4 studioDistantSpace(float3 p,float t)を追加し、近景と同じ光の向きで広域を覆う。必要ならSTUDIO_CASTSとbool studioCasts(World v)で飛沫を影の対象から外す。高速な水・回転だけがちらつく場合、例 pier.camera.json に {"shutterSamples":3,"shutterAngle":178} でコマ内露光を試す。通常は1回。再試写と所要時間を確認し、全カットには一律適用しない。',
      '4. scene_assets.pyの冒頭とfinish-example.metalを読んで使う。静的GLB/OBJのUV・実寸配置とPBRのマップはSurfacesで準備。原点を確認し、kit.save("pier")でpier.surfaces.jsonを保存。透過マスクの欠落に注意。studio-metal.mmの先頭のコンパイル方法で -framework MetalKit -framework ImageIO も指定。STUDIO_MATERIALS で色・法線・粗さを光へ反映し、影・間接光をシーン専用に計算。色板や一様な箱を手前に置かない。',
      '実物の形状が得られないときはstudio-curves.hも参照。手すり・配管・柱・樹根などはstudio::strokeで連続する曲面を作り、両端を継手や地面に収める。近い草や葉はstudio::leafで中央から両側を曲げ、先端を細くし、風はnormal.wの重みで先端ほど大きく。建具の貫通、段差、窓奥の空間と支持部材を斜めから確認。主要な輪郭は引きの画だけで決めない。',
      '歩く場合は視点の真下の足場、段差と頭上の余裕を全行程で確認し、足場に沿う目線と歩幅にする。水面を横切る場合は橋などが必要。直線の壁や窓枠は時間で変形させない。',
      '複雑な透過やリグ等でMetalの表現が足りずBlender 5がある場合は、該当カットだけshots.jsonの各要素に"renderer":"eevee"を指定可能。自分でこの作業内で作成したカメラ付きのpier.blendだけを使い、必要な全素材をパック。ダウンロードしたblend・外部参照・スクリプト・未対応の物理シミュレーションは禁止。EEVEE・同じfps・frame_startから必要な尺で保存し作成元もinputsに含める。同梱のstudio-eevee.py経由で同じ試写・速度確認を実施。表現できない場合は代替の制約を伝える。CPUでの長時間描画はしない。',
      '5. shots.jsonと描画用ファイル（Metalはdraw、EEVEEは同名の.blend）を用意し、全入力確定後に node scene-render.cjs --sample pier --reference pier-ref-XXX.jpg で代表3地点・見せ場の原寸・中盤と見せ場の連続試写を作成。写真が許可されない時だけ--reference以降を省略。固定は--locked。必ず画像とコマを開く。模型のような輪郭・反復・視差不足・影の浮き・水面のずれ・建物の歪み等が見えたら node scene-render.cjs --reject pier "具体的な問題" で保留し、形状や光から修正、再試写。ぼかしや霧だけで隠さない。解決困難なら未完として説明。自動AI評価なし。',
      '6. 最新の確認で pier.review.json を記録。例 {"proof":"receiptのファイル名","defect":"実写との差","correction":"修正した箇所","remaining":"残る限界","comparison":"資料と比較して直した差","near":"最接近点の形状","middle":"中景の配置","far":"遠景の距離感","motion":"視差と動き","warningCheck":"警告の調査結果","checks":{"scale":"実寸と遠近","material":"材質の対比","lighting":"光と接地","built":"建具の点検","water":"映り込みと動き"},"blockers":[],"verdict":"pass","ready":true}。checksは--planで返った全項目の実際の観察。未確認、重大な違和感が残る場合はpassにしない。--renderで作られる各カットのmp4、delivery.jsonと入力・試写ファイルは変更・移動・削除不可。新規写実動画のimportsはそのmp4名だけ。既存・持込素材はassetのIDで編集し、描画不要。',
    ].join('\n') + '\n'
  )
}
