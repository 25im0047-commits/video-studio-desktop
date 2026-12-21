import { isolatedConfig } from './context'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import readline from 'node:readline'
import path from 'node:path'
import { type Prefs, type Model } from '../shared/model'
import { bin, environment } from './media'
export const clean = (v: any) =>
  String(v ?? '')
    .replace(/(?:sk-|Bearer\s+|token[=:]\s*)[A-Za-z0-9_.-]{8,}/gi, '[非表示]')
    .slice(0, 24000)
export type Signal = (event: string, value: any) => void
export type Turn = {
  model: string
  effort: string
  prompt: string
  history?: ReturnType<typeof import('./handoff').handoff>
  thread?: string
  instructions?: string
  attachments?: any[]
  access: 'read' | 'workspace' | 'full'
  network: boolean
  onThread?: (s: string) => void
  validate?: () => void
  assetIds?: string[]
  ephemeral?: boolean
  outputSchema?: Record<string, unknown>
}
type Pending = { res: (v: any) => void; rej: (e: Error) => void; timer: NodeJS.Timeout }
export function selectModel(models: Model[], selected: string, review = false) {
  const m = selected
    ? models.find(x => x.id === selected)
    : review
      ? models.find(x => x.label.toLowerCase().replace(/[\s_.-]/g, '') === 'gpt63astra')
      : (models.find(x => x.primary) ?? models[0])
  if (!m)
    throw Error(
      (review ? '指定した確認モデル' : '指定した制作モデル') +
        'を利用できません。AI設定で選び直してください。',
    )
  return m
}
const disabledPhotoFeatures = [
  'shell_tool',
  'unified_exec',
  'shell_snapshot',
  'view_image',
  'image_generation',
  'apps',
  'plugins',
  'multi_agent',
  'multi_agent_v2',
  'code_mode',
  'in_app_local_automation',
  'in_app_browser',
]
export class Client {
  p: ChildProcessWithoutNullStreams
  controller = new AbortController()
  seq = 0
  pending = new Map<number, Pending>()
  requests = new Map<string, any>()
  thread = ''
  turn = ''
  closed = false
  interrupted = false
  private offlineServers: Record<string, { enabled: false }> = {}
  notify?: (m: string, p: any) => void
  reject?: (e: Error) => void
  constructor(
    public prefs: Prefs,
    public cwd: string,
    public emit: Signal = () => {},
    private photoOnly = false,
  ) {
    this.p = spawn(
      bin(prefs, 'codex'),
      [
        'app-server',
        '--listen',
        'stdio://',
        '-c',
        'project_doc_max_bytes=0',
        '-c',
        'memories.use_memories=false',
        '-c',
        'memories.generate_memories=false',
        ...(photoOnly ? disabledPhotoFeatures.flatMap(k => ['-c', 'features.' + k + '=false']) : []),
      ],
      {
        cwd,
        env: environment(),
        stdio: 'pipe',
      },
    )
    this.p.stderr.resume()
    this.p.stdin.on('error', () => this.fail('Codexとの接続が途切れました'))
    this.p.on('error', e => this.fail(e.message))
    this.p.on('exit', () =>
      this.fail(this.interrupted ? '停止しました' : 'Codexが終了しました。再接続してください'),
    )
    readline.createInterface({ input: this.p.stdout }).on('line', line => {
      try {
        const v = JSON.parse(line)
        if (v.id != null) {
          if (v.method) {
            this.request(v)
            return
          }
          const call = this.pending.get(v.id)
          if (!call) return
          clearTimeout(call.timer)
          this.pending.delete(v.id)
          if (v.error) call.rej(Error(clean(v.error.message)))
          else call.res(v.result)
        } else if (v.method) this.notify?.(v.method, v.params || {})
      } catch (e) {
        this.fail('Codex応答の処理に失敗しました ／ ' + clean(e))
      }
    })
  }
  private send(v: any) {
    if (!this.closed && this.p.stdin.writable) this.p.stdin.write(JSON.stringify(v) + '\n')
  }
  private fail(msg: string) {
    const err = Error(msg)
    this.closed = true
    for (const c of this.pending.values()) {
      clearTimeout(c.timer)
      c.rej(err)
    }
    this.pending.clear()
    this.reject?.(err)
  }
  rpc(method: string, params: any = {}, ms = 60000): Promise<any> {
    if (this.closed || (this.interrupted && method !== 'turn/interrupt'))
      return Promise.reject(Error('停止しました'))
    const id = ++this.seq
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rej(Error(method + ' 応答がありません'))
      }, ms)
      this.pending.set(id, { res, rej, timer })
      this.send({ method, id, params })
    })
  }
  async init() {
    await this.rpc('initialize', {
      clientInfo: { name: 'video_studio_desktop', title: 'VIDEO STUDIO', version: '1.5.1' },
      capabilities: { experimentalApi: true },
    })
    this.send({ method: 'initialized', params: {} })
    const { config } = await this.rpc('config/read', { includeLayers: false, cwd: this.cwd })
    if (this.photoOnly && disabledPhotoFeatures.some(k => config?.features?.[k] !== false))
      throw Error('商品写真専用の制限を確認できません')
    // Names alone suffice. Do not retain server addresses or credentials.
    this.offlineServers = Object.fromEntries(
      Object.keys(config?.mcp_servers || {}).map(name => [name, { enabled: false as const }]),
    )
    if (
      config?.project_doc_max_bytes !== 0 ||
      config.memories?.use_memories !== false ||
      config.memories?.generate_memories !== false
    )
      throw Error(
        'Codexのプロジェクト指示と個人記憶の設定を確認できないため、送信を中止しました。対応するCodex CLIを確認してください。',
      )
  }
  private request(v: any) {
    if (this.photoOnly) {
      this.fail('写真広告でツールを呼び出すことはできません')
      this.close()
      return
    }
    const { method, id, params: p } = v
    if (
      ![
        'item/commandExecution/requestApproval',
        'item/fileChange/requestApproval',
        'item/permissions/requestApproval',
        'item/tool/requestUserInput',
        'mcpServer/elicitation/request',
      ].includes(method) ||
      !this.notify ||
      (p.threadId && p.threadId !== this.thread)
    ) {
      this.send({ id, error: { code: -32601, message: 'VIDEO STUDIO does not grant this request' } })
      return
    }
    if (p.questions?.some((q: any) => q.isSecret)) {
      this.send({ id, error: { code: -32601, message: 'Secrets are not accepted' } })
      return
    }
    this.requests.set(String(id), v)
    const info = clean(
      [
        p.reason,
        p.command,
        p.message,
        p.grantRoot,
        p.cwd,
        p.networkApprovalContext?.host,
        p.permissions && JSON.stringify(p.permissions),
      ]
        .filter(Boolean)
        .join('\n'),
    )
    this.emit('approval', {
      id: String(id),
      method,
      info,
      questions: p.questions || [],
      server: p.serverName,
    })
  }
  approve(key: string, allow: boolean, answers: Record<string, string> = {}) {
    const v = this.requests.get(key)
    if (!v) return
    if (this.photoOnly) {
      this.fail('写真広告でツールを呼び出すことはできません')
      this.close()
      return
    }
    const { method, id, params: p } = v
    let result: any = { decision: allow ? 'accept' : 'decline' }
    if (method.includes('permissions')) result = { permissions: allow ? p.permissions : {}, scope: 'turn' }
    if (method.includes('elicitation'))
      result = { action: allow ? 'accept' : 'decline', content: allow ? {} : null, _meta: null }
    if (method.includes('requestUserInput'))
      result = {
        answers: allow
          ? Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, { answers: [a] }]))
          : {},
      }
    this.send({ id, result })
    this.requests.delete(key)
  }
  async pages(method: string, opts: any) {
    let cursor: string | undefined
    const entries: any[] = [],
      seen = new Set<string>()
    do {
      const p = await this.rpc(method, { ...opts, cursor })
      entries.push(...p.data)
      cursor = p.nextCursor
      if (cursor && seen.has(cursor)) throw Error('一覧の続きが取得できません')
      if (cursor) seen.add(cursor)
    } while (cursor)
    return entries
  }
  async account() {
    const acct = (await this.rpc('account/read', { refreshToken: false })).account
    if (acct?.type !== 'chatgpt')
      throw Error('CodexにChatGPTでログインしてください。APIキーでの生成は行いません。')
    const q = await this.rpc('account/rateLimits/read', {
      supportsLunaReserve: false,
      excludeResetCreditDetails: true,
    })
    const list = await this.pages('model/list', { includeHidden: false })
    const models: Model[] = list
      .filter(m => m.model && !m.hidden)
      .map(m => ({
        label: m.displayName || m.model,
        id: m.model,
        efforts: m.supportedReasoningEfforts.map((e: any) => e.reasoningEffort),
        default: m.defaultReasoningEffort,
        primary: m.isDefault,
        inputs: m.inputModalities,
      }))
    const ok = q.ordinaryUsageAllowed === true && !q.rateLimits?.rateLimitReachedType
    return {
      login: 'ChatGPT',
      models,
      ok,
      primary: q.rateLimits?.primary,
      secondary: q.rateLimits?.secondary,
      reason: ok
        ? ''
        : q.ordinaryUsageAllowed === false
          ? '通常の利用枠がありません。回復後に再試行してください。'
          : '通常枠の利用可否を確認できないため停止しました。',
    }
  }
  async mcp(threadId: string, serverName?: string) {
    const rows = await this.pages('mcpServerStatus/list', {
      threadId,
      serverName,
      detail: 'toolsAndAuthOnly',
    })
    return rows.map(r => ({
      name: r.name,
      state: r.runtimeStatus,
      error: clean(r.toolsError),
      tools: Object.keys(r.tools || {}),
    }))
  }
  async openTools() {
    const t = await this.rpc('thread/start', {
      cwd: this.cwd,
      ephemeral: true,
      config: isolatedConfig,
      approvalPolicy: 'never',
      sandbox: 'read-only',
    })
    return (this.thread = t.thread.id)
  }
  async run(o: Turn) {
    if (this.photoOnly && (o.thread || !o.ephemeral || o.access !== 'read' || o.network))
      throw Error('写真分析には一時接続が必要です')
    const { models, ok, reason } = await this.account()
    if (!ok) throw Error(reason)
    const model = selectModel(models, o.model),
      effort = o.effort || model.default
    if (!model.efforts.includes(effort)) throw Error('選択した思考レベルは使用できません')
    const full = o.access === 'full' && o.network,
      write = o.access !== 'read',
      approvalPolicy = full || !o.network ? 'never' : 'on-request'
    const common = {
      cwd: this.cwd,
      model: model.id,
      modelProvider: 'openai',
      approvalPolicy,
      approvalsReviewer: 'user',
      sandbox: full ? 'danger-full-access' : write ? 'workspace-write' : 'read-only',
      developerInstructions: o.instructions,
      ...(this.photoOnly
        ? { environments: [], selectedCapabilityRoots: [], runtimeWorkspaceRoots: [], useSearchMcp: false }
        : {}),
      config: {
        ...isolatedConfig,
        ...(o.network &&
          this.offlineServers['video-studio'] && { mcp_servers: { 'video-studio': { enabled: false } } }),
        ...(!o.network && {
          features: this.photoOnly
            ? Object.fromEntries(disabledPhotoFeatures.map(k => [k, false]))
            : { apps: false, plugins: false },
          mcp_servers: this.offlineServers,
        }),
        model_reasoning_effort: effort,
        web_search: o.network ? 'live' : 'disabled',
        sandbox_workspace_write: { network_access: o.network },
      },
    }
    o.validate?.()
    const t = o.thread
      ? await this.rpc('thread/resume', { ...common, threadId: o.thread, excludeTurns: true })
      : await this.rpc('thread/start', {
          ...common,
          allowProviderModelFallback: false,
          ephemeral: !!o.ephemeral,
        })
    if (t.model !== model.id || t.modelProvider !== 'openai')
      throw Error('応答モデルが指定と異なるため停止しました')
    if (
      t.sandbox?.type !== (full ? 'dangerFullAccess' : write ? 'workspaceWrite' : 'readOnly') ||
      (!o.network && t.sandbox.networkAccess !== false)
    )
      throw Error('指定した権限とCodexの権限が一致しません')
    if (path.resolve(t.cwd) !== this.cwd) throw Error('作業フォルダが異なります')
    if (o.thread && o.thread !== t.thread.id) throw Error('会話の識別子が一致しません')
    this.thread = t.thread.id
    if (this.photoOnly && (await this.mcp(this.thread)).some(r => r.tools.length))
      throw Error('外部ツールを無効化できません')
    o.onThread?.(this.thread)
    let text = '',
      delta = '',
      images: any[] = [],
      error = '',
      settled = false
    const complete = new Promise<{
      text: string
      images: any[]
      model: string
      effort: string
      thread: string
    }>((res, rej) => {
      this.reject = rej
      this.notify = (method, v) => {
        if (v.threadId && v.threadId !== this.thread) return
        if (method === 'model/rerouted' && v.toModel !== model.id) {
          error = 'モデルの自動変更を検出したため停止しました'
          void this.stop()
          rej(Error(error))
        }
        if (method === 'turn/started') this.turn = v.turn.id
        if (method === 'item/agentMessage/delta') {
          delta += v.delta
          this.emit('delta', v.delta)
        }
        if (method === 'turn/diff/updated') this.emit('diff', clean(v.diff))
        if (method === 'error' && !v.willRetry) error = clean(v.error?.message)
        if (method === 'item/started' || method === 'item/completed') {
          const it = v.item,
            finished = method === 'item/completed'
          if (it.type === 'agentMessage' && finished) text = it.text
          if (it.type === 'imageGeneration' && finished) {
            if (it.failure) this.emit('tool', clean(it.failure.message || it.status))
            if (it.savedPath || it.result) images.push({ path: it.savedPath, result: it.result })
          }
          const detail: Record<string, string> = {
            commandExecution: it.command,
            fileChange: it.changes?.map((x: any) => x.path).join(', '),
            mcpToolCall: it.server + ' / ' + it.tool,
            webSearch: it.query || 'ウェブ検索',
            imageGeneration: '画像生成',
          }
          if (
            this.photoOnly &&
            [
              'commandExecution',
              'mcpToolCall',
              'webSearch',
              'fileChange',
              'imageGeneration',
              'dynamicToolCall',
              'collabAgentToolCall',
            ].includes(it.type)
          ) {
            this.fail('写真広告の制限外の動作です')
            this.close()
            return
          }
          if (detail[it.type])
            this.emit(
              'tool',
              (finished ? '終了 ' : '実行 ') +
                clean(detail[it.type]).slice(0, 1200) +
                (it.exitCode ? ' (終了コード ' + it.exitCode + ')' : ''),
            )
        }
        if (method === 'turn/completed') {
          settled = true
          this.turn = ''
          if (this.interrupted || v.turn.status !== 'completed' || error)
            rej(
              Error(
                error ||
                  clean(v.turn.error?.message) ||
                  (this.interrupted ? '停止しました' : v.turn.status),
              ),
            )
          else res({ text: text || delta, images, model: model.id, effort, thread: this.thread })
        }
      }
    })
    complete.catch(() => {})
    const sandboxPolicy = full
      ? { type: 'dangerFullAccess' }
      : write
        ? {
            type: 'workspaceWrite',
            writableRoots: [this.cwd],
            networkAccess: o.network,
            excludeTmpdirEnvVar: true,
            excludeSlashTmp: true,
          }
        : { type: 'readOnly', networkAccess: o.network }
    o.validate?.()
    const started = await this.rpc('turn/start', {
      threadId: this.thread,
      cwd: this.cwd,
      model: model.id,
      effort,
      ...(this.photoOnly
        ? {
            environments: [],
            runtimeWorkspaceRoots: [],
            ...(o.outputSchema ? { outputSchema: o.outputSchema } : {}),
          }
        : {}),
      serviceTierForTurn: 'default',
      approvalPolicy,
      approvalsReviewer: 'user',
      sandboxPolicy,
      input: [
        {
          type: 'text',
          text:
            (o.history?.length
              ? '過去の会話（時系列、参照専用。最後の今回の依頼を優先）\n' +
                JSON.stringify(o.history) +
                '\n今回のターン\n'
              : '') + o.prompt,
        },
        ...(o.attachments || []),
      ],
    })
    if (!settled) this.turn = started.turn.id
    return complete
  }
  async steer(text: string) {
    const expectedTurnId = this.turn
    if (!expectedTurnId || !this.thread) throw Error('生成中のみ追加できます。入力を残しました')
    const response = await this.rpc(
      'turn/steer',
      { threadId: this.thread, expectedTurnId, input: [{ type: 'text', text, text_elements: [] }] },
      15000,
    )
    if (response.turnId !== expectedTurnId) throw Error('追加指示の受理を確認できませんでした')
  }
  async stop() {
    this.interrupted = true
    this.controller.abort()
    for (const key of this.requests.keys()) this.approve(key, false)
    try {
      if (this.turn) await this.rpc('turn/interrupt', { threadId: this.thread, turnId: this.turn }, 3000)
    } catch {}
    this.fail('停止しました')
    this.close()
  }
  close() {
    this.closed = true
    this.p.stdin.end()
    if (this.p.exitCode === null)
      setTimeout(() => {
        if (this.p.exitCode === null) this.p.kill('SIGTERM')
      }, 2000).unref()
  }
}
export async function withClient<T>(prefs: Prefs, cwd: string, fn: (client: Client) => Promise<T>) {
  const c = new Client(prefs, cwd)
  try {
    await c.init()
    return await fn(c)
  } finally {
    c.close()
  }
}
export async function connection(prefs: Prefs, cwd: string, detail = false) {
  return withClient(prefs, cwd, async c => {
    const a = await c.account()
    if (!detail) return a
    const thread = await c.openTools(),
      mcp = await c.mcp(thread)
    const skills = await c
      .rpc('skills/list', { cwds: [cwd] })
      .then(v => v.data.flatMap((r: any) => r.skills.map((s: any) => s.name)))
      .catch(() => [])
    return { ...a, mcp, skills }
  })
}
