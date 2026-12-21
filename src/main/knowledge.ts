import { createHash } from 'node:crypto'
import { id } from '../shared/model'
import { memorySchema, type ManagementData, type Memory, type ProductionNote } from '../shared/management'
import { rotateContext } from './management'
import type { Store } from './store'

export function changeNote(
  db: Store,
  x: {
    action: 'save' | 'remove'
    id?: string
    project: string
    kind: ProductionNote['kind']
    text: string
  },
) {
  const d = db.get(x.project)
  return db.management.change(m => {
    const prev = m.notes.find(n => n.id === x.id && n.project === d.id)
    if (x.id && !prev) throw Error('制作記録が見つかりません')
    if (x.action === 'remove' && prev) m.notes = m.notes.filter(n => n !== prev)
    else if (x.action === 'save') {
      if (!x.text?.trim()) throw Error('内容を入力してください')
      const item = {
        id: prev?.id || id(),
        kind: x.kind,
        project: d.id,
        time: Date.now(),
        revision: d.rev,
        text: x.text.trim(),
      }
      m.notes = [item, ...m.notes.filter(n => n !== prev)]
    } else throw Error('操作を選択してください')
    rotateContext(m, d.id)
  })
}
type MemoryUpdate = {
  action: 'save' | 'approve' | 'off' | 'remove'
  id?: string
  text?: string
  section?: string
  origin?: Memory['origin']
  sources?: string[]
}
const signature = (text: string, section?: string) =>
  createHash('sha256')
    .update(JSON.stringify([section || '', text.trim().normalize('NFKC')]))
    .digest('hex')
function forget(m: ManagementData, v: Memory) {
  const key = signature(v.text, v.section)
  if (!m.ignored.includes(key)) m.ignored.push(key)
  for (const [p, c] of Object.entries(m.context)) {
    if (c.memories.includes(v.id)) {
      c.memories = c.memories.filter(k => k !== v.id)
      rotateContext(m, p)
    }
  }
}
export function changeMemory(db: Store, x: MemoryUpdate) {
  return db.management.change(m => {
    const prev = m.memories.find(v => v.id === x.id)
    if (x.id && !prev) throw Error('記憶がありません')
    if (x.action === 'remove' && prev) {
      forget(m, prev)
      m.memories = m.memories.filter(v => v !== prev)
      return
    }
    if (x.action === 'off' && prev) {
      prev.status = 'off'
      prev.automatic = false
      prev.updated = Date.now()
      forget(m, prev)
      return
    }
    if (x.action === 'approve' && prev) {
      if (prev.section && !m.sections.some(s => s.id === prev.section))
        throw Error('保存する範囲を選び直してください')
      prev.status = 'active'
      prev.automatic = false
      prev.updated = Date.now()
      return
    }
    if (x.action !== 'save') throw Error('操作を選択してください')
    const item = memorySchema.parse({
      id: prev?.id || id(),
      text: x.text,
      section: x.section || undefined,
      origin: prev?.origin || x.origin || 'explicit',
      status: prev?.status || 'active',
      sources: prev?.sources || x.sources || [],
      automatic: false,
      updated: Date.now(),
    })
    if (item.section && !m.sections.some(s => s.id === item.section))
      throw Error('セクションを選択してください')
    if (item.sources.some(k => !db.docs.has(k))) throw Error('出典を確認してください')
    if (
      m.memories.some(
        v => v !== prev && signature(item.text, item.section) === signature(v.text, v.section),
      )
    )
      throw Error('同じ記憶がすでにあります')
    if (prev && (prev.section !== item.section || prev.text !== item.text)) forget(m, prev)
    m.memories = [item, ...m.memories.filter(v => v !== prev)]
  })
}

// A fixed vocabulary intentionally keeps character names, raw prompts, stories
// and one-off colors out of automatic preferences. Source text stays local.
type Rule = { topic: string; matches: RegExp; text: string }
const preferences: Rule[] = [
  {
    topic: 'size',
    matches:
      /(?:字幕|テロップ)(?:を|は|の文字を|もう少し|もっと|少し|かなり|が小さいので|、|\s){0,6}(?:大き|拡大|読みやすく)|larger (?:subtitles|captions)/iu,
    text: '字幕は大きめにして、縮小表示でも読めるか確認する。',
  },
  {
    topic: 'size',
    matches:
      /(?:字幕|テロップ)(?:を|は|もっと|もう少し|少し|\s){0,5}(?:小さ|縮小)|smaller (?:subtitles|captions)/iu,
    text: '字幕は小さめにし、映像を隠さないようにする。',
  },
  {
    topic: 'music',
    matches:
      /(?:BGM|音楽|伴奏)(?:は|を|の音量を|もう少し|もっと|少し|\s){0,6}(?:下げ|抑え|小さ|控えめ|静か)|quieter (?:music|background)/iu,
    text: 'ナレーションが聞き取れるように、BGMの音量を控えめにする。',
  },
  {
    topic: 'music',
    matches: /(?:BGM|音楽)(?:を|は|の音量を|少し|\s){0,4}(?:上げ|大きく|強く)/iu,
    text: 'BGMは存在感が出る音量にして、声と重なる部分を試聴する。',
  },
  {
    topic: 'space',
    matches: /(?:余白|マージン)(?:を|は|もう少し|もっと|\s){0,4}(?:広|増|多|取|とって)|more padding/iu,
    text: '画面端まで十分に余白を取り、文字や図が切れないようにする。',
  },
  {
    topic: 'motion',
    matches:
      /(?:動き|アニメーション|演出)(?:を|は|もう少し|もっと|\s){0,5}(?:控えめ|減ら|抑え|穏やか|ゆっくり)/iu,
    text: '動きを控えめにし、注目させたい箇所だけを動かす。',
  },
  {
    topic: 'pace',
    matches: /(?:テンポ|切り替え)(?:を|は|もう少し|もっと|\s){0,5}(?:速|早|上げ|よく)/iu,
    text: 'テンポよくカットを切り替える。',
  },
  {
    topic: 'pace',
    matches: /(?:テンポ|切り替え)(?:を|は|もう少し|もっと|\s){0,5}(?:遅|落と|ゆっくり)/iu,
    text: '切り替えをゆっくりにして、構図を見せる時間を取る。',
  },
]
const techniques: Rule[] = [
  {
    topic: 'safe',
    matches: /はみ出|見切|文字切れ|画面外|切れて|clipp(?:ed|ing)|off.screen|overflow/iu,
    text: '最長の字幕と移動の両端で表示範囲を測り、画面端に余白を残して改行や文字サイズを調整する。',
  },
  {
    topic: 'sync',
    matches: /同期|音ズレ|音ずれ|ずれ|タイミング|sync|遅延/iu,
    text: '読み上げの開始と終了を波形で確認し、同じフレーム基準で字幕を合わせる。',
  },
  {
    topic: 'light',
    matches: /照明|ライト|陰影|暗すぎ|lighting|shadow/iu,
    text: '主光源で立体感を作り、補助光で暗部を調整してから白飛びと黒つぶれを再確認する。',
  },
  {
    topic: 'voice',
    matches: /聞き取|聞こえ|音量|聴き取|BGM|loudness/iu,
    text: 'ナレーション単体と音楽を重ねた状態を聴き比べ、声を隠す区間だけ音楽を下げる。',
  },
  {
    topic: 'camera',
    matches: /カメラ|ズーム|寄り|カット割|camera|zoom/iu,
    text: 'カメラ移動の始点と終点を先に決め、被写体の輪郭が収まるか途中のフレームでも確認する。',
  },
]
const intent =
  /(?:今後|これから|以後|いつも|毎回|すべての動画|このシリーズでは|共通ルール|標準に|覚えて|デフォルト|always|from now on)/iu
const temporary =
  /今回(?:だけ|限り|の動画|は)|この動画(?:だけ|では)|このカット[はの]|一度だけ|just this|only this/iu
const negation = /(?:しない|ないで|やめ|禁止|不要|せず|なくて|やめて|don.t|never)/iu
// Only user-supplied references. Never open a URL or infer that it was viewed.
export function references(text: string) {
  if (
    (!/^\s*https?:\/\/\S+\s*$/i.test(text) &&
      !/参考|参照|お手本|見本|リファレンス|参考元|reference|inspiration|みたいに|を見て/i.test(text)) ||
    /共有しない|保存しない|覚えない|記憶しない|参考にしない|今回だけ|非公開|private|don't remember/i.test(
      text,
    )
  )
    return []
  const urls = new Set<string>()
  for (const hit of text.matchAll(/https?:\/\/[^\s<>"「」『』【】、。！？\u3000-\u9fff]+/gi)) {
    try {
      const u = new URL(hit[0].replace(/[.,;:)\]）]+$/, ''))
      if (
        u.username ||
        u.password ||
        !u.hostname.includes('.') ||
        u.hostname.endsWith('.local') ||
        /^\d+(\.\d+){3}$/.test(u.hostname) ||
        u.href.length > 1400 ||
        /token|password|secret|signature|auth=|key=|[?&#](?:pass|pwd|code|session|sig|access|credential|jwt|ticket|sso|sid|x-amz-[^=]+)=|\/invite\/|sk-proj-/i.test(
          decodeURIComponent(u.href),
        )
      )
        continue
      for (const k of [...u.searchParams.keys()])
        if (/^(utm_.*|si|gclid|fbclid|igsh|igshid|mc_eid)$/i.test(k)) u.searchParams.delete(k)
      urls.add(u.href)
    } catch {
      continue
    }
  }
  return [...urls]
}
export function enableSectionLearning(db: Store) {
  const m = db.management
  if (m.data.policy.sectionLearning !== undefined) return
  m.policy({ ...m.data.policy, autoMemory: true, sectionLearning: true })
  collectMemory(db, true)
}
type Hit = { rule: Rule; section?: string; explicit: boolean; technique: boolean; sources: Set<string> }
export function candidates(db: Store) {
  const m = db.management.data
  const hits = new Map<string, Hit>()
  for (const d of db.projects()) {
    if (d.status === 'trash') continue
    const section = m.membership[d.id]
    const add = (rule: Rule, explicit = false, technique = false, scope: string | undefined = section) => {
      const key = signature(rule.text, scope)
      const hit = hits.get(key) || { rule, section: scope, explicit, technique, sources: new Set<string>() }
      hit.sources.add(d.id)
      hit.explicit ||= explicit
      hits.set(key, hit)
    }
    const notes = m.notes.filter(v => v.project === d.id)
    const prompts = db.sessions(d.id).flatMap(s =>
      s.messages
        .filter(v => v.role === 'user' && v.mode !== 'fix' && v.mode !== 'image')
        .filter(
          v =>
            !m.policy.sectionLearning ||
            (!!section &&
              v.context?.mode === 'inherit' &&
              v.context.sources[0] === d.id &&
              v.context.sources[1] === section),
        )
        .map(v => v.text),
    )
    if (section && m.policy.sectionLearning)
      for (const prompt of prompts) {
        for (const url of references(prompt))
          add({ topic: 'reference:' + url, text: '参考URL（ユーザー指定） ' + url, matches: /$^/ }, true)
      }
    for (const text of [
      ...prompts,
      ...notes.filter(v => v.kind === 'accepted' || v.kind === 'memo').map(v => v.text),
    ]) {
      if (m.policy.sectionLearning && !section) continue
      for (const sentence of text.normalize('NFKC').split(/[。!?！？\n]/u)) {
        if (sentence.length > 250 || temporary.test(sentence) || negation.test(sentence)) continue
        for (const rule of preferences)
          if (rule.matches.test(sentence)) {
            const all = /すべての動画|全作品|全体共通|どのプロジェクト|all projects/i.test(sentence)
            add(rule, intent.test(sentence) || all, false, all && !m.policy.sectionLearning ? '' : section)
          }
      }
    }
    if (m.policy.sectionLearning && !section) continue
    const solutions = notes.filter(v => v.kind === 'solution')
    const problems = notes.filter(v => v.kind === 'problem')
    for (const rule of techniques) {
      if (
        solutions.some(v => rule.matches.test(v.text)) ||
        (solutions.length && problems.some(v => rule.matches.test(v.text)))
      )
        add(rule, false, true)
    }
    const jobs = db.jobs.filter(j => j.project === d.id)
    for (const child of jobs) {
      const parent = jobs.find(v => v.id === child.parent)
      if (
        !child.review?.passed ||
        child.review.hash !== child.info?.hash ||
        !parent?.review ||
        parent.review.passed ||
        parent.review.hash !== parent.info?.hash ||
        !Array.isArray(parent.review.issues)
      )
        continue
      for (const issue of parent.review.issues)
        for (const rule of techniques) if (rule.matches.test(String(issue))) add(rule, false, true)
    }
  }
  return [...hits.values()].map(hit => ({
    ...hit,
    conflict: [...hits.values()].some(
      o =>
        o !== hit &&
        (o.section || '') === (hit.section || '') &&
        o.rule.topic === hit.rule.topic &&
        o.technique === hit.technique,
    ),
  }))
}
export function collectMemory(db: Store, auto = db.management.data.policy.autoMemory) {
  const found = candidates(db),
    m = db.management.data
  const newItems: Memory[] = [],
    disable: string[] = [],
    promote: string[] = []
  for (const { rule, technique, section, explicit, sources, conflict } of found) {
    const key = signature(rule.text, section)
    const old = m.memories.find(v => signature(v.text, v.section) === key)
    if (old?.automatic && conflict) disable.push(old.id)
    if (m.ignored.includes(key) || (!explicit && !technique && sources.size < 2) || conflict) continue
    const automatic = auto && (explicit || sources.size >= 3)
    if (old) {
      if (old.status === 'pending' && automatic) promote.push(old.id)
      continue
    }
    newItems.push({
      id: id(),
      text: rule.text,
      section: section || undefined,
      sources: [...sources],
      origin: technique ? 'technique' : explicit ? 'explicit' : 'inferred',
      status: automatic ? 'active' : 'pending',
      automatic,
      updated: Date.now(),
    })
  }
  if (!newItems.length && !disable.length && !promote.length) return m
  return db.management.change(next => {
    for (const v of next.memories) {
      if (disable.includes(v.id)) {
        v.status = 'off'
        forget(next, v)
        v.updated = Date.now()
      } else if (promote.includes(v.id)) {
        v.status = 'active'
        v.automatic = true
        v.updated = Date.now()
        v.sources = [
          ...found.find(h => signature(h.rule.text, h.section) === signature(v.text, v.section))!.sources,
        ]
      }
    }
    next.memories.unshift(...newItems)
  })
}
export function learnAfterEdit(db: Store) {
  if (!db.management.data.policy.autoMemory) return
  collectMemory(db, true)
}
