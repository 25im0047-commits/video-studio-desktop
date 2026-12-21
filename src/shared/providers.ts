import { z } from 'zod'
import type { Model } from './model'
export type Provider = 'codex' | 'api'
export type Role = 'edit' | 'review' | 'fix' | 'image' | 'sound'
const provider = z.enum(['codex', 'api'])
const cap = z.number().finite().min(0).max(100000)
export const secretLike = (s: string) => /(?:sk-|Bearer\s+)[a-z\d_.-]{16,}/i.test(s)
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{0,128}$/)
const key = z
  .string()
  .regex(/^[\w-]{1,181}$/)
  .refine(k => !!k && !Object.hasOwn(Object.prototype, k))
export const apiChoice = z.object({ model: z.string().regex(/^[a-zA-Z0-9_.-]{1,96}$/), effort: identifier })
export const routeSchema = z
  .object({ provider: provider.optional(), choice: apiChoice.optional(), budget: cap.optional() })
  .strict()
export type Route = z.infer<typeof routeSchema>
export const settingsSchema = z
  .object({
    org: identifier,
    project: identifier,
    production: provider,
    review: provider,
    edit: apiChoice,
    check: apiChoice,
    monthly: cap,
    perProject: cap,
    perRequest: cap,
    repairs: cap,
    fallback: z.enum(['manual', 'suggestApi', 'suggestCodex', 'auto']),
    projects: z.record(key, routeSchema),
    sessions: z.record(key, routeSchema),
  })
  .strict()
  .refine(v => !secretLike(JSON.stringify(v)), '認証情報はキー登録欄へ入力してください')
export type AIConfig = z.infer<typeof settingsSchema>
export const defaultsAI: AIConfig = {
  org: '',
  project: '',
  production: 'codex',
  review: 'codex',
  edit: { model: 'gpt-5.4-mini', effort: 'medium' },
  check: { model: 'gpt-5.4-mini', effort: 'medium' },
  monthly: 100,
  perProject: 10,
  perRequest: 1,
  repairs: 2,
  fallback: 'manual',
  projects: {},
  sessions: {},
}
export function route(c: AIConfig, project: string, session: string, role: Role) {
  const review = role === 'review',
    p = c.projects[project],
    s = c.sessions[project + '_' + session]
  return {
    provider: review ? c.review : (s?.provider ?? p?.provider ?? c.production),
    choice: review ? c.check : (s?.choice ?? p?.choice ?? c.edit),
  }
}
export type Charge = {
  reserved?: number
  id: string
  date: number
  root: string
  project: string
  section: string
  model: string
  role: Role
  repair: boolean
  state: 'pending' | 'done' | 'unknown' | 'rejected'
  input: number
  cached: number
  output: number
  image: number
  tool: number
  usd: number
  org: string
  apiProject: string
  request?: string
}
export type AISummary = {
  config: AIConfig
  models: Model[]
  hasKey: boolean
  status: string
  ready: boolean
  month: string
  amount: number
  warnings: string[]
  rows: Charge[]
  images: boolean
  blocked: boolean
  validation?: { limit: number; registered: boolean; running: boolean; status: string }
}
export const USD = (n: number) =>
  '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
// Standard USD per 1M tokens, official API pricing checked 2026-12-14.
// Expose only the intersection of live account IDs and priced multimodal models.
const normal = ['none', 'low', 'medium', 'high', 'xhigh']
const large = ['low', 'medium', 'high', 'xhigh', 'max']
export const rates: Record<string, [number, number, number, string[]]> = {
  'gpt-6.3-astra': [8, 0.4, 40, large],
  'gpt-6.2-sol': [2, 0.1, 10, large.slice(0, 4)],
  'gpt-6.1-terra': [1, 0.05, 5, normal],
  'gpt-6-luna': [0.1, 0.01, 0.5, normal],
  'gpt-5.5': [5, 0.5, 30, normal],
  'gpt-5.4': [2.5, 0.25, 15, normal],
  'gpt-5.4-mini': [0.75, 0.075, 4.5, normal],
  'gpt-5.4-nano': [0.2, 0.02, 1.25, normal],
  'gpt-4.1-mini': [0.4, 0.1, 1.6, ['default']],
  'gpt-4.1': [2, 0.5, 8, ['default']],
}
export function apiModels(ids: string[]): Model[] {
  return Object.keys(rates)
    .filter(k => ids.includes(k))
    .map(id => ({
      id,
      label: id,
      efforts: rates[id][3],
      default: rates[id][3].includes('medium') ? 'medium' : 'default',
      primary: id === defaultsAI.edit.model,
      inputs: ['text', 'image'],
    }))
}
export function monthKey(ms = Date.now()) {
  const d = new Date(ms)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
}
export const total = (rows: Charge[]) => rows.reduce((s, r) => s + Math.ceil(r.usd * 1e9 - 1e-7), 0) / 1e9
