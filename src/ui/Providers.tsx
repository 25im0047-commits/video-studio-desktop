import { tr, itemCount } from '../shared/locale'
import { useState } from 'react'
import { KeyRound, ExternalLink, RefreshCw, Wallet } from 'lucide-react'
import {
  type Route,
  type Provider,
  type AIConfig,
  type Charge,
  USD,
  total,
  monthKey,
} from '../shared/providers'
import { Btn, Field, Select } from './common'
import { call, useStudio, st } from './state'
import { date } from '../shared/model'
import './providers.css'
export const connections = { codex: 'Codex · ChatGPT', api: 'OpenAI API' }
export function ProviderSelect({ review = false }: { review?: boolean }) {
  const u = useStudio(),
    c = u.aiInfo!.config
  const key = review ? 'review' : 'production'
  const label = review ? tr('品質確認の接続先') : tr('制作の既定接続先')
  return (
    <Field name={label}>
      <Select
        label={label}
        options={connections}
        value={c[key]}
        onChange={v => void u.configureAI({ ...c, [key]: v }).catch(u.fail)}
      />
    </Field>
  )
}
export function RouteButton({ project, session }: { project: string; session?: string }) {
  const u = useStudio(),
    a = u.aiInfo!,
    c = a.config,
    k = session ? project + '_' + session : project
  const cfg = session ? c.sessions : c.projects
  const inherited = session ? (c.projects[project]?.provider ?? c.production) : c.production
  const active = cfg[k]?.provider ?? inherited
  const running = u.tasks.some(t => ['waiting', 'running'].includes(t.status))
  return (
    <div className="row providerBar">
      <select
        aria-label={session ? tr('チャットの接続先') : tr('作品の接続先')}
        value={cfg[k]?.provider || ''}
        disabled={running}
        title={running ? tr('処理終了後に変更できます') : tr('接続先')}
        onChange={e =>
          void saveRoute(
            { provider: (e.target.value || undefined) as Provider | undefined },
            project,
            session,
          ).catch(u.fail)
        }
      >
        <option value="">
          {session ? tr('作品設定に従う') : tr('既定設定に従う')} · {connections[inherited]}
        </option>
        {Object.entries(connections).map(([v, t]) => (
          <option value={v} key={v}>
            {t}
          </option>
        ))}
      </select>
      {session && (
        <Btn
          small
          label={tr('接続状況と予算')}
          onClick={() => u.show('settings', 6)}
          className={active === 'api' && a.warnings.length ? 'warn' : ''}
        >
          {active === 'api'
            ? a.ready
              ? USD(a.amount)
              : a.hasKey
                ? tr('接続確認')
                : tr('要登録')
            : u.connection?.ok
              ? tr('接続済み')
              : tr('接続確認')}
        </Btn>
      )}
    </div>
  )
}
export function saveRoute(patch: Route, project: string, session?: string) {
  const c = st.aiInfo!.config,
    scope = session ? 'sessions' : 'projects'
  const key = session ? project + '_' + session : project
  return st.configureAI({ ...c, [scope]: { ...c[scope], [key]: { ...c[scope][key], ...patch } } })
}
function capInput(title: string, value: number, change: (n: number) => void) {
  return (
    <label className="budgetInput">
      {title}
      <span>
        ${' '}
        <input
          type="number"
          aria-label={title}
          min="0"
          max="100000"
          step="0.01"
          key={value}
          defaultValue={value}
          onBlur={e => {
            const amount = e.target.valueAsNumber
            if (amount >= 0 && amount <= 1e5 && amount !== value) change(amount)
            else e.target.value = String(value)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </span>
    </label>
  )
}
export function APISettings({ models }: { models: () => void }) {
  const u = useStudio(),
    a = u.aiInfo!,
    c = a.config
  const [org, setOrg] = useState(c.org),
    [project, setProject] = useState(c.project),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const [work, pick] = useState(u.doc?.id || '')
  const changed = c.org !== org || c.project !== project
  const act = async (op: () => Promise<void>) => {
    if (busy) return
    lock(true)
    fail('')
    try {
      await op()
    } catch (e) {
      fail(String(e).replace(/^.*?Error: /, ''))
    } finally {
      lock(false)
    }
  }
  const config = (patch: Partial<AIConfig>) =>
    void act(() => u.configureAI({ ...u.aiInfo!.config, ...patch }))
  const request = (method: string, arg?: string) =>
    void act(async () => {
      u.aiInfo = await call(method, arg)
      u.bump()
    })
  return (
    <div className="form apiSettings">
      {a.validation && (
        <>
          <h4>接続の引き継ぎテスト · 予約累計 $1 まで</h4>
          <small>
            検証専用の保存場所です。ここで登録したキーは通常の制作環境に移りません。終了時に「削除」で消去できます。
          </small>
          <div className="row wrap">
            {a.hasKey && !a.validation.registered && a.rows.some(r => r.state === 'done') ? (
              <Btn
                className="primary"
                disabled={busy || changed}
                onClick={() => request('validateAPI', 'resume')}
              >
                登録した検証キーで再試験
              </Btn>
            ) : (
              <Btn
                disabled={busy || !a.validation.registered || !a.ready || changed}
                className="primary"
                onClick={() => request('validateAPI')}
              >
                制作テストを実行
              </Btn>
            )}
            {a.validation.running && (
              <Btn onClick={() => call('stopValidation').catch(u.fail)}>検証を停止</Btn>
            )}
            <span>{a.validation.status || 'キーを登録し、接続テストを行ってください。'}</span>
          </div>
        </>
      )}
      <div className="row wrap">
        <KeyRound size={16} />
        <b>{a.hasKey ? '••••••••' : tr('キー未登録')}</b>
        <span className="spacer" />
        <Btn
          disabled={busy}
          className={!a.hasKey ? 'primary' : ''}
          onClick={() => request('apiKey', 'register')}
        >
          {a.hasKey ? tr('キーを変更') : tr('キーを登録')}
        </Btn>
        {a.hasKey && (
          <Btn disabled={busy} onClick={() => request('apiKey', 'remove')}>
            {tr('削除')}
          </Btn>
        )}
        <Btn icon={RefreshCw} disabled={busy || !a.hasKey || changed} onClick={() => request('apiTest')}>
          {tr('接続テスト')}
        </Btn>
      </div>
      <div className="row">
        <span className={a.ready ? 'ok' : ''}>
          {a.hasKey || a.blocked ? tr(a.status) : tr('最小権限のプロジェクトキーを使用してください')}
        </span>
        <span className="spacer" />
        <Btn small icon={ExternalLink} onClick={() => call('apiLink', 'keys')}>
          {tr('キーの管理')}
        </Btn>
      </div>
      <small>
        {tr('プロジェクトキーはmacOSのキーチェーンで保護されます。接続テストはモデル一覧を取得します。')}
      </small>
      <Field name={tr('API組織')}>
        <input
          aria-label={tr('API組織')}
          placeholder={tr('キーの組織を使用')}
          value={org}
          onChange={e => setOrg(e.target.value.trim())}
        />
      </Field>
      <Field name={tr('APIプロジェクト')}>
        <input
          aria-label={tr('APIプロジェクト')}
          placeholder={tr('キーのプロジェクトを使用')}
          value={project}
          onChange={e => setProject(e.target.value.trim())}
        />
      </Field>
      {changed && (
        <Btn disabled={busy} onClick={() => config({ org, project })}>
          {tr('接続先を保存')}
        </Btn>
      )}
      {error && <div className="warn">{error}</div>}
      <div className="row">
        <h4>{tr('接続の切り替え')}</h4>
        <span className="spacer" />
        <Btn small onClick={models}>
          {tr('制作・品質確認のモデル')}
        </Btn>
      </div>
      <Field name={tr('上限時の動作')}>
        <Select
          label={tr('上限時の動作')}
          options={{
            manual: tr('手動のみ'),
            suggestApi: tr('Codex上限でAPIを提案'),
            suggestCodex: tr('API予算到達でCodexを提案'),
            auto: tr('開始前のみ自動切替（有料あり）'),
          }}
          value={c.fallback}
          onChange={v => config({ fallback: v as AIConfig['fallback'] })}
        />
      </Field>
      <div className="row">
        <h4>{tr('利用予算 · USD')}</h4>
        <span className="spacer" />
        <Btn small icon={Wallet} onClick={() => u.goto('usage')}>
          {tr('利用状況を開く')}
        </Btn>
      </div>
      <div className="budgetGrid">
        {(
          [
            ['monthly', tr('月間')],
            ['perProject', tr('作品ごと・月間')],
            ['perRequest', tr('1回の依頼')],
            ['repairs', tr('自動修正・月間')],
          ] as const
        ).map(([k, t]) => (
          <div key={k}>{capInput(t, c[k], v => config({ [k]: v }))}</div>
        ))}
      </div>
      <Field name={tr('作品別設定')}>
        <Select
          label={tr('対象の作品')}
          value={work}
          onChange={pick}
          options={{ '': tr('作品を選択'), ...Object.fromEntries(u.projects.map(d => [d.id, d.name])) }}
        />
      </Field>
      {work && (
        <>
          <RouteButton project={work} />
          {capInput(
            tr('この作品の月間予算'),
            c.projects[work]?.budget ?? c.perProject,
            v => void act(() => saveRoute({ budget: v }, work)),
          )}
          <Btn
            small
            onClick={() =>
              void act(() => saveRoute({ budget: undefined, choice: undefined, provider: undefined }, work))
            }
          >
            {tr('作品別設定を解除')}
          </Btn>
        </>
      )}
      <small>
        {tr(
          '0ドルで新規送信を停止します。初期値の100ドルは予算です。特典の付与額・期限・残高は連携した組織の請求画面で確認してください。他のアプリや価格変更を含む請求上限は保証できません。',
        )}
      </small>
      <Btn icon={ExternalLink} onClick={() => call('apiLink', 'billing')}>
        {tr('公式の請求画面')}
      </Btn>
    </div>
  )
}
const roles = () => ({
  edit: tr('制作'),
  review: tr('品質確認'),
  fix: tr('修正'),
  sound: tr('音声指示'),
  image: tr('画像生成'),
})
export function APIUsage() {
  const u = useStudio(),
    a = u.aiInfo!,
    c = a.config
  const [mode, group] = useState('model'),
    [period, choose] = useState(a.month),
    [count, more] = useState(30)
  const rows = a.rows.filter(r => monthKey(r.date) === period)
  const sum = (key: 'input' | 'output' | 'cached' | 'image' | 'tool') =>
    rows.reduce((p, r) => p + r[key], 0)
  const name = (r: Charge) => u.projects.find(p => p.id === r.project)?.name || tr('過去の作品')
  const label = (r: Charge) =>
    mode === 'model'
      ? r.model
      : mode === 'project'
        ? name(r)
        : mode === 'section'
          ? u.management.sections.find(s => s.id === r.section)?.name ||
            (r.section ? tr('過去のセクション') : tr('単発動画'))
          : roles()[r.role]
  const buckets = new Map<string, Charge[]>()
  for (const row of rows) {
    const k = mode === 'project' ? row.project : mode === 'section' ? row.section : label(row)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k)!.push(row)
  }
  const unsettled = rows.filter(r => r.state === 'pending' || r.state === 'unknown')
  return (
    <section className="apiSummary">
      <div className="row wrap">
        <h3>OpenAI API</h3>
        <span>{tr(a.status)}</span>
        <span className="spacer" />
        <Select
          label={tr('集計月')}
          options={[...new Set([a.month, ...a.rows.map(x => monthKey(x.date))])]}
          value={period}
          onChange={choose}
        />
        <Btn onClick={() => u.show('settings', 6)}>{tr('接続・予算')}</Btn>
      </div>
      <small>
        {c.org || tr('キーの組織')}　／　{c.project || tr('キーのプロジェクト')}　·　
        {tr('このMacの記録（暦月）')}
      </small>
      <div className="apiMeter">
        <div>
          <small>{tr('推定使用額')}</small>
          <b>{USD(total(rows.filter(r => r.state === 'done')))}</b>
        </div>
        <div>
          <small>{tr('予約・未確定')}</small>
          <b>{USD(total(unsettled))}</b>
        </div>
        <div>
          <small>{tr('月間予算（現在）')}</small>
          <b>{USD(c.monthly)}</b>
        </div>
      </div>
      {period === a.month && (
        <>
          <progress value={Math.min(a.amount, c.monthly)} max={c.monthly || 1} />
          {a.warnings.map(w => (
            <p className="warn" key={w}>
              {w}
            </p>
          ))}
        </>
      )}
      <div className="row wrap">
        <small>
          {tr('入力')} {sum('input').toLocaleString()}（{tr('キャッシュ')} {sum('cached').toLocaleString()}
          ）　{tr('出力')} {sum('output').toLocaleString()} {tr('トークン')}
        </small>
        <span className="spacer" />
        <small>
          {tr('画像')} {USD(sum('image'))}　{tr('ツール')} {USD(sum('tool'))}
        </small>
      </div>
      <div className="row wrap">
        {Object.entries({
          model: tr('モデル別'),
          project: tr('作品別'),
          section: tr('セクション別'),
          role: tr('作業別'),
        }).map(([k, v]) => (
          <Btn small key={k} active={mode === k} onClick={() => group(k)}>
            {v}
          </Btn>
        ))}
      </div>
      {buckets.size ? (
        [...buckets].map(([k, list]) => (
          <div key={k} className="between">
            <span>
              {label(list[0])}　<small>{itemCount(list.length)}</small>
            </span>
            <b>{USD(total(list))}</b>
          </div>
        ))
      ) : (
        <p className="note">{tr('この月のAPIリクエストはありません。')}</p>
      )}
      <details>
        <summary>
          {tr('リクエスト履歴')} ({itemCount(rows.length)})
        </summary>
        {rows.slice(0, count).map(r => (
          <div className="apiLog" key={r.id}>
            <b>
              {name(r)} · {roles()[r.role]}
            </b>
            <b>{USD(r.usd)}</b>
            <small>
              {date(r.date)}　{r.model}　{tr('入力')} {r.input} ／ {tr('キャッシュ')} {r.cached} ／{' '}
              {tr('出力')} {r.output}
            </small>
            <small>
              {
                { done: tr('推定'), unknown: tr('未確定'), pending: tr('予約中'), rejected: tr('拒否') }[
                  r.state
                ]
              }
            </small>
            <small>
              {r.org || tr('キーの組織')} ／ {r.apiProject || tr('キーのプロジェクト')}
            </small>
          </div>
        ))}
        {rows.length > count && <Btn onClick={() => more(count + 30)}>{tr('さらに表示')}</Btn>}
      </details>
      <small>
        {tr('内訳は予約を含みます。API特典の実残高・期限と組織全体の利用額は公式画面で確認できます。')}
      </small>
      <div className="row">
        <Btn small icon={ExternalLink} onClick={() => call('apiLink', 'billing')}>
          {tr('請求・クレジット')}
        </Btn>
        <Btn small onClick={() => call('apiLink', 'usage')}>
          {tr('組織の利用額')}
        </Btn>
      </div>
    </section>
  )
}
