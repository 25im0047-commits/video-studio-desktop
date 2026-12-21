import type { Session } from '../shared/model'
import { clean } from './codex'
type Message = Session['messages'][number]
type Trace = NonNullable<Message['context']>
// Keep the full conversation locally. Only complete, still-authorized turns
// from this project, thread and context are candidates for portable recall.
export function handoff(
  messages: Message[],
  trace: Trace,
  query: string,
  rev: number,
  compatible?: (previous: Trace) => boolean,
) {
  const turns: Message[][] = []
  let current: Message[] | undefined
  for (const m of messages) {
    if (m.role === 'user') {
      current = undefined
      const c = m.context
      if (
        !c ||
        (c.fingerprint !== trace.fingerprint && !compatible?.(c)) ||
        c.sources[0] !== trace.sources[0] ||
        c.assets.some(x => !trace.assets.includes(x)) ||
        c.memories.some(x => !trace.memories.includes(x)) ||
        c.sources.some(x => !trace.sources.includes(x))
      )
        continue
      if (m.revision && m.revision > rev) continue
      current = [m]
      turns.push(current)
    } else if (current && m.files?.some(x => !trace.assets.includes(x))) {
      turns.pop()
      current = undefined
    } else if (
      current &&
      (!m.project || m.project === trace.sources[0]) &&
      (!m.revision || m.revision <= rev)
    )
      current.push(m)
  }
  const terms = Array.from(
    new Set(query.toLowerCase().match(/[a-z0-9]{3,}|[一-龯ァ-ヺ]{2,}/g) || []),
  ).slice(0, 32)
  const ranked = turns
    .map((block, i) => {
      const t = block[0].text.toLowerCase(),
        importance = /必ず|決定|固定|禁止|維持|絶対|採用|しないで|always|never/i.test(t)
      const score =
        (i >= turns.length - 4 ? 100 : 0) +
        (importance ? 70 : 0) +
        (i === 0 ? 45 : 0) +
        terms.filter(x => t.includes(x)).length * 10
      return { block, i, score, importance }
    })
    .sort((a, b) => b.score - a.score || b.i - a.i)
  const selected = []
  let available = 32000
  for (const { block, i, importance, score } of ranked) {
    if (!score) continue
    const last = block.findLast(m => m.role === 'assistant' || m.role === 'error')
    const item = {
      i,
      instruction: block[0].text,
      version: last?.revision,
      result: last && clean(last.text).slice(0, 1500),
      incomplete: !last || last.role === 'error',
      tools: block
        .filter(m => m.role === 'tool')
        .slice(-3)
        .map(m => clean(m.text).slice(0, 260)),
    }
    const used = JSON.stringify(item).length
    if (available < used) {
      if (importance || i === turns.length - 1)
        throw Error('重要な制作指示が長すぎます。制作メモに整理してから続けてください')
      continue
    }
    selected.push(item)
    available -= used
  }
  return selected.sort((a, b) => a.i - b.i)
}
