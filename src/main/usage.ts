import type { AIConfig, Charge, Role } from '../shared/providers'
import { monthKey, rates, total } from '../shared/providers'
import { id } from '../shared/model'
import { atomic, read, join } from './store'
import { z } from 'zod'

export type Billing = { project: string; section: string; root: string; role: Role; repair: boolean }
export class Limit extends Error {}
const n = z.number().nonnegative().finite(),
  s = z.string()
const schema = z.array(
  z.object({
    reserved: n.optional(),
    date: n,
    id: s,
    project: s,
    section: s,
    root: s,
    role: z.enum(['edit', 'review', 'fix', 'image', 'sound']),
    repair: z.boolean(),
    state: z.enum(['pending', 'unknown', 'done', 'rejected']),
    model: s,
    org: s,
    apiProject: s,
    request: s.optional(),
    input: n,
    cached: n,
    output: n,
    usd: n,
    image: n,
    tool: n,
  }),
)
export function cost(model: string, input: number, cached: number, output: number) {
  const [a, b, c] = rates[model]
  if (![input, cached, output].every(v => Number.isSafeInteger(v) && v >= 0) || cached > input)
    throw Error('使用量の形式を確認できません')
  return ((input - cached) * a + cached * b + output * c) / 1e6
}
export class Usage {
  private file: string
  invalid = false
  rows: Charge[]
  constructor(
    dir: string,
    readonly hardLimit?: number,
  ) {
    this.file = join(dir, 'usage-v1.json')
    try {
      this.rows = schema.parse(read(this.file, []))
    } catch {
      this.rows = []
      this.invalid = true
    }
    // Crash after transmission: retain the full reservation across restarts.
    for (const r of this.rows) if (r.state === 'pending') r.state = 'unknown'
  }
  current() {
    return this.rows.filter(r => monthKey(r.date) === monthKey())
  }
  warnings(c: AIConfig) {
    const used = total(this.current()),
      w: string[] = []
    if (used >= c.monthly) w.push('月間予算に到達しました')
    else
      for (const p of [95, 80, 50])
        if (used >= (c.monthly * p) / 100) {
          w.push('月間予算の' + p + '%を超えました')
          break
        }
    if (this.rows.some(r => r.state === 'unknown')) w.push('使用量が未確定の通信は予約額を維持しています')
    return w
  }
  reserve(c: AIConfig, b: Billing, model: string, expected: number) {
    if (this.invalid) throw Error('使用記録を読み取れないためAPI送信を停止しています')
    if (!Number.isFinite(expected) || expected <= 0) throw Error('料金見積もりを確認してください')
    const month = this.current(),
      amount = Math.ceil(expected * 1e9) / 1e9
    function guard(name: string, used: number, limit: number) {
      if (Math.round(used * 1e9) + Math.round(amount * 1e9) > Math.floor(limit * 1e9))
        throw new Limit(name + 'の予算が不足しています。送信前に停止しました。')
    }
    if (this.hardLimit !== undefined)
      guard(
        '検証累計',
        total(this.rows.map(r => ({ ...r, usd: Math.max(r.usd, r.reserved ?? 0) }))),
        this.hardLimit,
      )
    guard('月間', total(month), c.monthly)
    guard(
      '作品',
      total(month.filter(r => r.project === b.project)),
      c.projects[b.project]?.budget ?? c.perProject,
    )
    guard('1依頼', total(this.rows.filter(r => r.root === b.root)), c.perRequest)
    if (b.repair) guard('自動修正', total(month.filter(r => r.repair)), c.repairs)
    const row: Charge = {
      ...b,
      reserved: amount,
      id: id(),
      date: Date.now(),
      model,
      org: c.org,
      apiProject: c.project,
      state: 'pending',
      input: 0,
      cached: 0,
      output: 0,
      image: 0,
      tool: 0,
      usd: amount,
    }
    // Synchronous read/modify/fsync in the single main process precedes every POST.
    const next = [...this.rows, row]
    atomic(this.file, next)
    this.rows = next
    return row
  }
  settle(row: Charge, state: Charge['state'], usage?: any, request?: string) {
    if (row.state !== 'pending') throw Error('処理済みの使用記録です')
    const next = { ...row, state, request }
    if (state === 'rejected') next.usd = 0
    if (state === 'done') {
      const { input_tokens: input, output_tokens: output } = usage ?? {}
      const cached = usage?.input_tokens_details?.cached_tokens ?? 0
      if (
        ![input, output, cached].every(v => Number.isSafeInteger(v) && v >= 0) ||
        cached > input ||
        input + output === 0
      )
        next.state = 'unknown'
      else {
        const image = row.model === 'gpt-image-2' ? (input * 5 + output * 30) / 1e6 : 0
        Object.assign(next, {
          input,
          cached,
          output,
          image,
          usd: image || cost(row.model, input, cached, output),
        })
      }
    }
    atomic(
      this.file,
      this.rows.map(r => (r === row ? next : r)),
    )
    Object.assign(row, next)
  }
}
