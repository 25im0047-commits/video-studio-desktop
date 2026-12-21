import fs from 'node:fs'
import { safeStorage } from 'electron'
import {
  type AIConfig,
  settingsSchema,
  defaultsAI,
  apiModels,
  type AISummary,
  total,
  monthKey,
} from '../shared/providers'
import { atomic, join, read, mkdir } from './store'
import { Usage, type Billing } from './usage'

// No CLI login, environment credentials, proxy endpoint or redirect support.
function isBillingFailure(status: number, code?: string) {
  return (
    status === 402 ||
    code === 'credit_balance_exhausted' ||
    code === 'insufficient_quota' ||
    code === 'billing_hard_limit_reached'
  )
}
export function httpProblem(status: number, code?: string, retry?: string | null) {
  if (isBillingFailure(status, code))
    return 'API残高または組織の上限に達しました。請求画面で確認後、接続テストを行ってください'
  if (status === 429)
    return (
      'APIのレート制限です。' +
      (retry && /^\d+$/.test(retry) ? retry + '秒後' : 'しばらくしてから') +
      'に再試行してください'
    )
  if (status === 401 || status === 403) return 'APIキー、組織、プロジェクトと権限を確認してください'
  if (status === 404) return '指定モデルにアクセスできません'
  return 'OpenAI API HTTP ' + status + (code && /^[a-z_]{1,60}$/.test(code) ? '（' + code + '）' : '')
}
type Secrets = Pick<typeof safeStorage, 'isEncryptionAvailable' | 'decryptString' | 'encryptString'>
export class Platform {
  private vault: string
  private preferences: string
  private lockFile: string
  private config: AIConfig
  private ids: string[] = []
  private status = ''
  private cooldown = 0
  private busy = 0
  private blocked = false
  private invalid = false
  private registered = false
  private validating = ''
  private report = ''
  private diagnosticProject = ''
  private assertReady() {
    if (this.codexOnly) throw Error('通常版はCodex専用です')
    if (this.invalid || this.usage.invalid)
      throw Error('接続設定または利用履歴が破損しています。有料APIを停止しました')
    if (this.usage.hardLimit !== undefined && !this.registered)
      throw Error('検証用キーをこの起動中に登録してください')
  }
  get checking() {
    return !!this.validating
  }
  // Only the isolated diagnostic profile, after a native consent dialog.
  async resumeValidation() {
    if (
      this.checking ||
      this.busy ||
      this.usage.hardLimit !== 1 ||
      !this.usage.rows.some(r => r.state === 'done') ||
      !fs.existsSync(this.vault)
    )
      throw Error('検証履歴と登録を確認してください')
    this.registered = true
    try {
      await this.test()
    } catch (e) {
      this.registered = false
      this.emit(this.info())
      throw e
    }
  }
  progress(message: string, project = '') {
    this.validating = message
    this.diagnosticProject = project
    this.emit(this.info())
  }
  complete(message: string) {
    this.report = message
    this.progress('')
  }
  usage: Usage
  constructor(
    dir: string,
    private emit: (s: AISummary) => void,
    private secure: Secrets = safeStorage,
    limit?: number,
    private readonly codexOnly = false,
  ) {
    const folder = mkdir(join(dir, 'OpenAI'))
    this.vault = join(folder, 'credentials.enc')
    this.preferences = join(folder, 'settings.json')
    this.lockFile = join(folder, 'blocked.json')
    this.blocked = fs.existsSync(this.lockFile)
    try {
      this.config = settingsSchema.parse(read(this.preferences, defaultsAI))
    } catch {
      this.invalid = true
      this.config = structuredClone(defaultsAI)
    }
    this.usage = new Usage(folder, limit)
    if (this.invalid || this.usage.invalid) {
      this.status = '接続設定または利用履歴の読込エラー。APIを停止中'
      this.blocked = true
      this.config = structuredClone(defaultsAI)
    }
  }
  get settings() {
    return structuredClone(this.codexOnly ? defaultsAI : this.config)
  }
  get models() {
    return apiModels(this.ids)
  }
  info(): AISummary {
    const hasKey = fs.existsSync(this.vault)
    return {
      validation:
        this.usage.hardLimit === undefined
          ? undefined
          : {
              limit: this.usage.hardLimit,
              registered: this.registered,
              running: this.checking,
              status: this.validating || this.report,
            },
      config: this.settings,
      hasKey,
      status:
        this.status || (this.blocked ? '残高・利用枠を確認' : hasKey ? '登録済み・未接続' : 'キー未登録'),
      ready: this.ids.length > 0 && !this.blocked,
      models: this.models,
      images: this.ids.includes('gpt-image-2'),
      month: monthKey(),
      amount: total(this.usage.current()),
      warnings: this.usage.warnings(this.config),
      rows: this.usage.rows.slice().reverse(),
      blocked: this.blocked,
    }
  }
  private reset() {
    this.ids = []
    this.status = ''
    this.cooldown = 0
  }
  configure(value: unknown) {
    if (this.codexOnly) throw Error('通常版はCodex専用です')
    if (this.invalid || this.usage.invalid) throw Error('設定・履歴の読込エラーを確認してください')
    const c = settingsSchema.parse(value)
    if (this.busy) throw Error('通信が終わってから変更してください')
    if (c.org !== this.config.org || c.project !== this.config.project) this.reset()
    atomic(this.preferences, c)
    this.config = c
    return this.info()
  }
  key(value: string | null) {
    if (this.codexOnly) throw Error('通常版はCodex専用です')
    if (this.busy) throw Error('APIの処理を停止してください')
    if (value === null) {
      this.registered = false
      if (fs.existsSync(this.vault)) fs.unlinkSync(this.vault)
      this.configure({
        ...this.settings,
        production: 'codex',
        review: 'codex',
        fallback: 'manual',
        sessions: {},
        projects: Object.fromEntries(
          Object.entries(this.config.projects).map(([k, p]) => [k, { budget: p.budget }]),
        ),
      })
    } else {
      if (typeof value !== 'string' || !/^sk-proj-[\w-]{20,480}$/.test(value))
        throw Error('プロジェクト用APIキーを確認してください')
      if (process.platform !== 'darwin' || !this.secure?.isEncryptionAvailable())
        throw Error('キーチェーンを利用できないため登録を中止しました')
      try {
        atomic(this.vault, this.secure.encryptString(value))
        this.registered = true
      } catch {
        throw Error('暗号化して保存できませんでした')
      }
    }
    this.reset()
    return this.info()
  }
  private headers() {
    this.assertReady()
    if (!fs.existsSync(this.vault)) throw Error('OpenAI APIキーを登録してください')
    const h: Record<string, string> = { 'Content-Type': 'application/json' }
    try {
      if (!this.secure?.isEncryptionAvailable()) throw Error()
      h.Authorization = 'Bearer ' + this.secure.decryptString(fs.readFileSync(this.vault))
    } catch {
      throw Error('キーチェーンを確認してください')
    }
    if (this.config.org) h['OpenAI-Organization'] = this.config.org
    if (this.config.project) h['OpenAI-Project'] = this.config.project
    return h
  }
  async test(signal?: AbortSignal) {
    if (this.codexOnly) throw Error('通常版はCodex専用です')
    this.busy++
    try {
      const { data } = await this.send('models', undefined, signal)
      this.ids = data.data.map((v: any) => v.id).filter((v: unknown) => typeof v === 'string')
      if (!this.models.length) throw Error('対応するAPIモデルが見つかりません')
      this.blocked = false
      if (fs.existsSync(this.lockFile)) fs.unlinkSync(this.lockFile)
      this.status = '接続済み'
      return this.info()
    } catch (e) {
      this.ids = []
      this.status = String(e).replace(/^Error: /, '')
      throw e
    } finally {
      this.busy--
      this.emit(this.info())
    }
  }
  async available(signal: AbortSignal) {
    if (this.blocked) throw Error('API残高を確認して接続テストを行ってください')
    if (!this.ids.length) await this.test(signal)
    return this.info()
  }
  private async send(
    endpoint: 'models' | 'responses' | 'images/generations',
    body?: string,
    signal?: AbortSignal,
  ) {
    const headers = this.headers()
    const timeout = AbortSignal.timeout(300000)
    const req = await fetch('https://api.openai.com/v1/' + endpoint, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }).catch(() => {
      throw Error(signal?.aborted ? '停止しました' : 'API通信を完了できませんでした')
    })
    const data: any = await req.json().catch(() => null)
    if (!req.ok) {
      const code = data?.error?.code
      if (req.status === 429 && !isBillingFailure(req.status, code))
        this.cooldown =
          Date.now() + 1000 * Math.min(3600, Math.max(1, Number(req.headers.get('retry-after')) || 60))
      if (isBillingFailure(req.status, code)) {
        this.blocked = true
        atomic(this.lockFile, { at: Date.now() })
      }
      if ([401, 403].includes(req.status)) this.ids = []
      const message = httpProblem(req.status, code, req.headers.get('retry-after'))
      this.status = message
      throw Object.assign(Error(message), {
        rejected: [400, 401, 402, 403, 404, 422, 429].includes(req.status),
      })
    }
    if (!data) throw Error('APIの応答形式を確認できません')
    const request = req.headers.get('x-request-id')
    return { data, request: request && /^[\w-]{1,128}$/.test(request) ? request : undefined }
  }
  async submit(payload: Record<string, any>, billing: Billing, estimate: number, signal: AbortSignal) {
    signal.throwIfAborted()
    this.assertReady()
    if (
      this.usage.hardLimit !== undefined &&
      (!this.checking ||
        billing.project !== this.diagnosticProject ||
        payload.model !== defaultsAI.edit.model ||
        billing.role !== 'edit')
    )
      throw Error('検証画面からのみ利用できます')
    if (this.blocked) throw Error('API利用を停止しています。残高を確認してください')
    if (Date.now() < this.cooldown)
      throw Error(
        'APIのレート制限中です。' +
          Math.ceil((this.cooldown - Date.now()) / 1000) +
          '秒後に再試行してください',
      )
    if (!this.ids.includes(payload.model)) throw Error('指定したモデルを利用できません')
    const raw = JSON.stringify(payload)
    if (/sk-(?:proj-|admin-)?[\w-]{20,}/.test(raw))
      throw Error('認証情報の可能性がある文字列を検出し、送信を中止しました')
    const row = this.usage.reserve(this.config, billing, payload.model, estimate)
    this.busy++
    try {
      this.emit(this.info())
      const { data, request } = await this.send(
        payload.model === 'gpt-image-2' ? 'images/generations' : 'responses',
        raw,
        signal,
      )
      this.usage.settle(row, 'done', data.usage, request)
      if (row.state !== 'done' || row.usd > estimate) {
        this.blocked = true
        atomic(this.lockFile, { at: Date.now() })
        throw Error('APIの使用量が見積もり範囲外です。追加リクエストを停止しました')
      }
      this.status = '接続済み'
      return data
    } catch (e: any) {
      if (row.state === 'pending') this.usage.settle(row, e?.rejected ? 'rejected' : 'unknown')
      throw e
    } finally {
      this.busy--
      this.emit(this.info())
    }
  }
}
