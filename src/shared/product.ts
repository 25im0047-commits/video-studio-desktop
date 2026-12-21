// Fail closed on requests to keep photos on this machine, even if the edit is not eligible.
export function privatePhotos(prompt: string) {
  const q = prompt.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  return /ローカル|端末内|オフライン|この(?:mac|パソコン|pc)(?:内|だけ)|外部.{0,12}(?:送|アップ|出|不可|禁止|なし|使わ)|(?:送信|送ら|送る|送っ|アップロード|アップ|転送|共有|クラウド|送付|通信|ネット|codex|外に出|持ち出|出さ).{0,7}(?:な[いし]|ず|禁|不可|やめ|だめ|ダメ|拒否|止|不要|ない|無し|せず)|(?:送ら|出さ)ず|offline|localonly|withoutupload|(?:no|don.t|donot|never).{0,10}(?:upload|send|share|cloud|network)|ondevice/.test(
    q,
  )
}
// Screen captures need legible UI and continuity of the workflow. A cutout
// or estimated package shape would change what the app actually shows.
export function screenBrief(q: string) {
  return /アプリ(?:ケーション)?|ソフトウェア|サービス(?:紹介|の|を|広告)|新機能|操作(?:画面|方法|手順)|画面(?:収録|録画)|スクリーンショット|スクショ|ウェブサイト|webサイト|\b(?:saas|software|app|screen ?shots?|feature launch)\b/i.test(
    q.normalize('NFKC'),
  )
}
// Use the fast path only for a new photo ad. Preserve the usual editing flow for other requests.
export function photoAd(prompt: string, mode: string, scope: string, clips: number, kinds: string[]) {
  const q = prompt.normalize('NFKC')
  return (
    !screenBrief(q) &&
    adDuration(q) >= 5 &&
    adDuration(q) <= 60 &&
    !/\d+分/.test(q) &&
    mode === 'direct' &&
    ['all', 'scene'].includes(scope) &&
    !clips &&
    kinds.length > 0 &&
    kinds.length <= 12 &&
    kinds.every(k => k === 'image') &&
    /商品.{0,10}3Dモデル|広告|CM\b|商品(?:紹介|動画|PV|プロモ)|製品(?:紹介|動画|PV|プロモ)|EC動画|プロモーション動画|\b(?:ad|commercial|promo|product video)\b/i.test(
      q,
    ) &&
    /作[っり成]|生成|制作|製作|お願い|仕上げ|つくっ|(?:広告|動画|CM|プロモ)(?:にして|にしよう|をお任せ)|(?:make|create|produce|build|design)\b/i.test(
      q,
    ) &&
    !/作成をやめ|作ってはだめ|作るか|作り方|作ってみたい|作りたいだけ|作ってほしくない|作ら|作成しな|制作しな|(?:作成|制作|編集|生成)(?:は|を)?(?:せず|しない|不要|禁止)|広告.{0,5}(?:しないで|やめて)|作って(?:はいけ|欲しくな|ほしくな)|作るな|作成不要|作れない|作る前|不要.{0,3}広告|承認|相談|提案|企画|構成だけ|台本|できる|出来る|方法|教えて|[?？]|アドバイス|解説|待って|まだ|(?:作成|制作|生成|編集)禁止|前に|(?:do not|don't) (?!upload|send|share)|plan only|Blender|ナレーション|https?:|Audio Studio|絵コンテ|プロンプト|提案のみ/i.test(
      q,
    )
  )
}
export function adDuration(prompt: string) {
  const q = prompt.normalize('NFKC')
  const m = q.match(/(\d+(?:\.\d+)?)\s*(?:秒|s(?:ec(?:onds?)?)?\b)/i)
  return m ? Number(m[1]) : 15
}
