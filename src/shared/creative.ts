import type { Scope, Seq } from './model'

export type StoryBeat = {
  at: number // seconds, relative to the start of the new cut
  action: string
  file?: number // zero-based index in the original attachment list, never a path
  line?: string
}
export type Concept = {
  name: string
  audience: string
  idea: string
  look: string
  sound: string
  beats: StoryBeat[]
  color: string
  seconds: number
  style: 'detail' | 'rhythm' | 'story'
}
export type Direction = {
  options: Concept[]
  recommended: number
  reason: string
  source: 'codex' | 'local'
}
export type CreativePreview = Direction & {
  token: string
  until: number
  frames?: Record<string, string> // compact cutouts indexed by preview-only alias
  sequences?: Seq[] // no production files, editable clones never leave this preview
}
export type ProductionNote = Pick<Direction, 'source' | 'reason'> & {
  selected: Concept
  automatic: boolean
}

export const materialPrompt = 'この素材を活かして、いい感じの動画を作って'
export function approvedBrief(q: string) {
  return /^(?:承認した制作案をもとに制作してください。|Produce (?:it |the video )?(?:based on|from|using) the approved)/i.test(
    q.trim(),
  )
}
// Interpret the user's request before choosing an engine. Neither file contents nor the
// generated plan may elevate a non-editing request to an editing one.
export type ApprovedProposal = { requestId: string; instructions: string }
export function holdForProposal(
  text: string,
  approved?: { original: string; instructions: string },
): boolean {
  // Only the exact proposal previously shown by the app can be quoted as history.
  // Current comments and modifications to the body are always actionable.
  if (approved?.original.trim() && typeof approved.instructions === 'string') {
    const extra = approved.instructions.trim()
    for (const [heading, priority] of [
      ['承認した制作案をもとに制作してください。', '追加の指示を優先してください。'],
      ['Produce the video using the approved plan.', 'Prioritize these revisions.'],
    ]) {
      if (
        text.trim() ===
        heading + '\n\n' + approved.original.trim() + (extra ? '\n\n' + priority + '\n' + extra : '')
      )
        return holdForProposal(extra)
    }
  }
  const normalized = text.normalize('NFKC').replace(/[’‘]/g, "'").trim().toLowerCase()
  const q = normalized.replace(
    /(?:まず(?:は)?|最初に)(?:企画|構成案?|提案)(?:を)?(?:し|作っ|考え|出し)?て(?:から|、)?(?:そのまま|続けて)?(?:制作|編集|実装|作っ)/g,
    '制作',
  )
  return /(?:提案|企画|構成案?|台本|絵コンテ|アイデア|案出し|相談|プラン|プロンプト|アドバイス|回答|説明)(?:を|は|が|の)?(?:だけ|のみ|まで)|(?:動画|広告|映像|編集|生成|制作|実装)(?:を|の)?(?:始め|開始し|行わ|進め)(?:ない|ず)|(?:動画|編集|生成|制作|実装)(?:は|に)?(?:ストップ|やめて|しなくていい)|(?:まず(?:は)?|一旦|最初に).{0,16}(?:提案|企画|構成案|台本|相談)(?!から.{0,16}(?:制作|編集|作っ))|(?:確認|承認|許可|合意|返事|ok)(?:を得|して|す|が出|さ|をもら|され|を待|の後|なし|が必|まで|後|前)|(?:制作|製作|作成|編集|生成|実装|反映|変更)(?:するの|は|を|し|も|に)?(?:しない|せず|禁止|不要|まだ|待|やめ|しな|ないで|ストップ)|(?:作ら|つくら|作成し|いじら|変え|編集し|生成し|進め|触ら)(?:ない|ず)|作って(?:は(?:いけ|だめ)|ほしくない)|(?:まだ|今は).{0,10}(?:作ら|やら|編集|制作|作成|生成|待)|(?:plan|suggestions?|proposals?|ideas?|storyboard) only|(?:only|just) (?:plan|suggest|propose|give me ideas)|no (?:edits?|editing|changes|production|generation)\b|(?:don't|do not|never) (?:edit|make|create|generate|start|produce)|wait for (?:my )?(?:approval|confirmation)|before (?:creating|editing|producing)/i.test(
    q,
  )
}
export function planFirst(q: string, mode: string, scope: Scope, activeClips: number, files: number) {
  if (mode !== 'direct' || activeClips || !['all', 'scene'].includes(scope?.type) || !q.trim()) return false
  if (holdForProposal(q) || approvedBrief(q)) return false
  const s = q.normalize('NFKC')
  if (
    /再開|続き|作り直し|修正|だけ変更|作り方|どうや|教えて|相談|できる[?の]|(?:動画|映像|広告)にしない|(?:3Dモデル|音声|画像)(?:のみ|だけ)|\?\s*$/i.test(
      s,
    )
  )
    return false
  return (
    /作[っり成]|つく[っり]|生成して|制作|製作|動画化|映像化|動画に|編集して|仕上げ|まとめて|動画$|映像$|(?:make|create|produce|build|cut|edit|design)\b/i.test(
      s,
    ) ||
    (files > 0 &&
      /おまかせ|お任せ|任せる|お願い|いい感|良い感|かっこよく|なんか|適当に|任せた|好きに|surprise me/i.test(
        s,
      ))
  )
}
export function canCompare(q: string, mode: string, scope: Scope, activeClips: number, files: number) {
  return (
    planFirst(q, mode, scope, activeClips, files) &&
    !/(?:3Dモデル|立体モデル).{0,12}(?:回転|一周|だけ|のみ)/i.test(q.normalize('NFKC'))
  )
}
export function withoutWords(q: string) {
  return /(?:文字|テロップ|字幕|コピー|テキスト).{0,8}(?:なし|無し|不要|入れない|使わない|入れず)|no (?:text|captions)|without text/i.test(
    q,
  )
}
export function audioChoice(q: string) {
  const silent = /無音|(?<!効果)音声?(?:は|も)?(?:不要|なし|無し)|silent|no audio|音を入れない/i.test(q)
  return {
    music:
      !silent &&
      !/BGM.{0,5}(?:なし|無し|不要|いらない|入れない)|no music|音楽.{0,4}(?:なし|無し|不要|入れない)/i.test(
        q,
      ),
    fx: !silent && !/効果音.{0,4}(?:なし|無し|不要|入れない)|no sfx/i.test(q),
  }
}
