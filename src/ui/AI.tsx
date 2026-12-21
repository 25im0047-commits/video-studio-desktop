import { CompareConcepts, Production, msg, submitCreative } from './Creative'
import { canCompare, materialPrompt, holdForProposal } from '../shared/creative'
import { useTaskProgress } from './useTaskProgress'
import type { LiveTask } from './taskProgress'
import { Connections } from './Connections'
import { photoAd, privatePhotos } from '../shared/product'
import { Markdown } from './Markdown'
import { Maximize2, Minimize2 } from 'lucide-react'
import { route } from '../shared/providers'
import { APIUsage, RouteButton, saveRoute } from './Providers'
import { ContextBar } from './Context'
import { tr, optionsFor } from '../shared/locale'
import { useEffect, useLayoutEffect, useState, useRef } from 'react'
import {
  ArrowUp,
  ArrowDownToLine,
  Paperclip,
  RotateCcw,
  Plus,
  Play,
  Square,
  RefreshCw,
  Sparkles,
  Shield,
  SlidersHorizontal,
  ArrowUpToLine,
  X,
  LoaderCircle,
} from 'lucide-react'
import { chatSelection, st, useStudio, call } from './state'
import { Btn, Dialog, Field, Select, Toggle, Empty, NumberBox, cx, readDrag } from './common'
import { id, type Session, type Scope, media, date, size } from '../shared/model'
import type { ApprovalPreview } from '../shared/scope'
import { FinalLink } from './Finished'
import { Extensions } from './Extensions'
import { propertyNames } from './Inspector'
export const scopes: Record<string, string> = {
  all: 'プロジェクト全体',
  scene: '現在のシーン',
  selection: '選択したクリップ',
  track: 'このレイヤー',
  range: '時間範囲内',
  model: '選択中の3D',
  property: '選択プロパティ',
}
export function modelDefault(review = false) {
  const a = st.connection?.models || []
  return (
    (review
      ? a.find(m => m.label.toLowerCase().replace(/[\s_.-]/g, '') === 'gpt63astra')
      : a.find(m => m.primary) || a[0]
    )?.id || ''
  )
}
export function ModelsSelect({
  model,
  effort,
  change,
  review = false,
  apiMode = false,
}: {
  apiMode?: boolean
  model: string
  effort: string
  change: (model: string, effort: string) => void
  review?: boolean
}) {
  const models = (apiMode ? st.aiInfo?.models : st.connection?.models) || [],
    current = model || modelDefault(review),
    m = models.find(m => m.id === current)
  const names: Record<string, string> = {
    none: 'なし',
    default: '標準',
    minimal: '最小',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '最高',
    max: '最大',
    ultra: 'Ultra',
    persistent: '継続',
  }
  return (
    <div className="modelChoice">
      <Select
        label={review ? tr('最終確認モデル') : tr('制作モデル')}
        value={current}
        options={{
          ...(!m
            ? { [current]: current ? current + tr('（利用不可）') : review ? tr('要選択') : tr('接続待ち') }
            : {}),
          ...Object.fromEntries(models.map(k => [k.id, k.label])),
        }}
        onChange={v => change(v, models.find(x => x.id === v)?.default || '')}
      />
      <Select
        label={tr('思考レベル')}
        value={effort || m?.default || ''}
        options={{
          ...(effort && !m?.efforts.includes(effort) ? { [effort]: effort + tr('（利用不可）') } : {}),
          ...Object.fromEntries((m?.efforts || ['']).map(k => [k, tr(names[k] || k) || tr('思考')])),
        }}
        onChange={v => change(current, v)}
      />
    </div>
  )
}
export function Account() {
  const u = useStudio(),
    c = u.connection
  return (
    <div className="account">
      <div className="row">
        <span className={cx('dot', c?.ok && 'good')} />
        <b>{c ? 'Codex · ' + c.login : u.connecting ? tr('接続中') : tr('未接続')}</b>
        <span className="spacer" />
        <Btn
          label={tr('再接続')}
          icon={RefreshCw}
          disabled={u.connecting}
          onClick={() => u.connect(u.page === 'extensions')}
        />
      </div>
      {(u.connectionError || c?.reason) && <p className="warn">{u.connectionError || c?.reason}</p>}
      {[c?.primary, c?.secondary].filter(Boolean).map((v, i) => (
        <div key={i}>
          <div className="between">
            <small>
              {v.windowDurationMins >= 1440
                ? Math.round(v.windowDurationMins / 1440) + tr('日')
                : v.windowDurationMins / 60 + tr('時間')}
              {tr('の残り')}
            </small>
            <b>{100 - v.usedPercent}%</b>
          </div>
          <progress max={100} value={100 - v.usedPercent} />
          {v.resetsAt && (
            <small>
              {date(v.resetsAt * 1000)} {tr('にリセット')}
            </small>
          )}
        </div>
      ))}
    </div>
  )
}
type Message = Session['messages'][number]
function messageRows(messages: Message[]) {
  const rows: Message[][] = []
  for (const m of messages) {
    const prev = rows.at(-1)
    if (m.role === 'tool' && prev?.[0].role === 'tool') prev.push(m)
    else rows.push([m])
  }
  return rows
}
function streamText(v: string | undefined) {
  if (!v) return ''
  if (!v.trimStart().match(/^(?:\x60{3}json\s*)?\{/)) return v
  const text = v.match(/"answer"\s*:\s*"((?:[^"\\]|\\.)*)/)
  if (text)
    try {
      return JSON.parse('"' + text[1] + '"')
    } catch {}
  return tr('編集内容を受信中… ') + v.length.toLocaleString() + tr(' 字')
}
const modeNames: Record<string, string> = {
  direct: '直接制作',
  plan: '提案から',
  chat: '相談',
  image: '画像生成',
  reference: '参考分析',
  fix: '品質修正',
  review: '品質確認',
}
function ProductionProgress({ task }: { task: LiveTask }) {
  const { elapsed, stale, percent } = useTaskProgress(task)
  if (task.status === 'waiting') return null
  if (task.scenery) {
    const d = task.draw
    const eta = d?.eta ? (d.eta >= 60 ? Math.ceil(d.eta / 60) + tr('分') : d.eta + tr('秒')) : ''
    const text = !d
      ? tr('構成・試写')
      : stale
        ? tr('更新待ち')
        : {
            probe: tr('速度計測') + ' ' + d.shot + '/' + d.shots,
            ready: tr('描画見込み') + ' ' + eta,
            slow: tr('長時間のため保留'),
            stopped: tr('停止'),
            error: tr('描画を中断'),
            done: tr('描画済み'),
            render: d.saved === d.total ? tr('結合を確認中') : tr('描画') + ' ' + d.shot + '/' + d.shots,
          }[d.phase]
    return (
      <div>
        <div className="row" style={{ flexWrap: 'wrap', fontSize: 12 }}>
          <b>{text}</b>
          {d && (percent !== undefined || d.saved > 0) && (
            <span>
              {d.saved}/{d.total} {tr('コマ保存')}
            </span>
          )}
          {d && eta && d.phase === 'render' && !stale && d.saved < d.total ? (
            <span>
              {tr('残り約')}
              {eta}
            </span>
          ) : (
            percent === undefined && (
              <span>
                {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}
              </span>
            )
          )}
        </div>
        <div className="row">
          <progress
            max={100}
            value={percent}
            aria-label={tr('描画の進捗')}
            style={{ flex: 1, minWidth: 0, height: 5, accentColor: 'var(--accent)' }}
          />
          {percent !== undefined && <b>{percent}%</b>}
        </div>
      </div>
    )
  }
  return (
    <div className="row">
      <progress
        style={{ flex: 1, minWidth: 0, height: 5, accentColor: 'var(--accent)' }}
        max={100}
        value={percent}
        aria-label={tr('制作の進捗')}
      />
      <b>
        {tr('目安')} {percent}%
      </b>
    </div>
  )
}
export function AI() {
  const u = useStudio(),
    d = u.doc,
    key = d.id,
    ref = useRef<HTMLDivElement>(null)
  const [show, setShow] = useState(false),
    [over, setOver] = useState(false)
  const stick = useRef(true),
    emptyId = useRef(id())
  const sessions = u.sessions[key] || [],
    sid = u.sessionIds[key] ?? sessions[0]?.id ?? emptyId.current,
    session = sessions.find(v => v.id === sid)
  const input = u.composer(key, sid),
    { mode, scope, property: prop, count } = input
  const write = (fields: Partial<typeof input>) => {
    Object.assign(input, fields)
    u.sessionIds[key] ??= sid
    u.bump()
  }
  const inConversation = u.tasks.filter(t => t.project === key && t.session === sid)
  const task =
    inConversation.find(t => t.status === 'running') ?? inConversation.find(t => t.status === 'waiting')
  const reply = task ? u.stream[task.id] : undefined
  const positionKey = key + '/' + sid
  const [reading, setReading] = useState(false)
  const latest = () => {
    stick.current = true
    setReading(false)
    u.chatPositions.delete(positionKey)
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }
  const messages = session?.messages || [],
    lastPrompt = messages.filter(m => m.role === 'user').at(-1)
  const plan = lastPrompt?.mode === 'plan' && messages.findLast(m => m.role !== 'tool')
  const info = u.aiInfo!,
    selected = route(info.config, key, sid, 'edit'),
    apiMode = selected.provider === 'api'
  const model = apiMode ? selected.choice.model : (d.model ?? u.prefs.model),
    effort = apiMode ? selected.choice.effort : (d.effort ?? u.prefs.effort),
    m = (apiMode ? info.models : u.connection?.models)?.find(x => x.id === (model || modelDefault()))
  const exhausted = u.connection?.reason?.includes('通常の利用枠がありません')
  const online = apiMode
    ? info.ready
    : !!u.connection?.ok || !!(exhausted && info.config.fallback === 'auto' && info.hasKey)
  const [large, enlarge] = useState(false)
  const ad = photoAd(
    input.text,
    mode,
    scope,
    u.seq.clips.length,
    input.files.map(k => u.assets[k]?.kind || ''),
  )
  const localAd = input.localAd ?? !!lastPrompt?.localAd,
    setLocalAd = (v: boolean) => write({ localAd: v })
  const emptyMaterials =
    !task &&
    !u.seq.clips.length &&
    ['all', 'scene'].includes(scope) &&
    mode === 'direct' &&
    input.files.length > 0
  const readyText =
    input.text.trim() ||
    (emptyMaterials ? msg(materialPrompt, 'Make a great short video with these materials.') : '')
  const mayCompare =
    !task &&
    count === 1 &&
    canCompare(readyText, mode, { type: scope }, u.seq.clips.length, input.files.length)
  const local = localAd || !u.connection?.ok || apiMode || privatePhotos(input.text)
  const canSend = task
    ? task.status === 'running' && !task.preview && !input.steering && !input.files.length && !apiMode
    : ad
      ? !input.sending
      : online &&
        !!m &&
        (!effort || m.efforts.includes(effort)) &&
        (!apiMode || mode !== 'image' || info.images) &&
        !input.sending
  useEffect(() => {
    void call<Session[]>('sessions', key)
      .then(v => {
        const known = u.sessions[key] || []
        u.sessions[key] = [...known, ...v.filter(x => !known.some(k => k.id === x.id))]
        u.sessionIds[key] ??= u.sessions[key][0]?.id ?? emptyId.current
        u.bump()
      })
      .catch(u.fail)
    if (!apiMode && !u.connection && !localAd && !privatePhotos(input.text)) void u.connect()
  }, [key, apiMode])
  useLayoutEffect(() => {
    const top = u.chatPositions.get(positionKey)
    stick.current = top === undefined
    setReading(!stick.current)
    if (ref.current && top !== undefined) ref.current.scrollTop = top
  }, [positionKey])
  useLayoutEffect(() => {
    if (ref.current && stick.current && !chatSelection()) ref.current.scrollTop = ref.current.scrollHeight
  }, [sid, messages.length, reply, task?.message, large])
  useLayoutEffect(() => {
    const el = ref.current!
    const observer = new ResizeObserver(() => {
      if (stick.current && !chatSelection()) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const choose = (v: string) => {
    u.sessionIds[key] = v
    u.bump()
  }
  const attach = async (files?: File[]) => {
    choose(sid)
    const a = await u.import(files)
    if (a) write({ files: [...new Set([...input.files, ...a.map(x => x.id)])] })
  }
  function retry() {
    if (!lastPrompt) return
    const reselect = lastPrompt.scope
    if (reselect?.ids) {
      const ids = reselect.ids.filter(x => u.seq.clips.some(c => c.id === x))
      u.selected = ids
      u.trackId = u.first?.track || u.trackId
      u.part = u.face = -1
      if (ids.length !== reselect.ids.length) u.notice(tr('修正範囲を選び直してください'))
    } else if (reselect?.track && u.seq.tracks.some(t => t.id === reselect.track))
      u.trackId = reselect.track
    write({
      text: lastPrompt.text,
      files: lastPrompt.files?.filter(x => u.assets[x]) || [],
      scope: reselect?.type || scope,
      property: reselect?.key || prop,
      mode: lastPrompt.mode === 'fix' ? 'direct' : lastPrompt.mode || mode,
    })
  }
  function send(
    prompt: string,
    chosen = mode,
    approval?: DirectionSettings,
    compare = false,
    revisions = '',
  ) {
    if (!prompt.trim() && emptyMaterials) prompt = readyText
    const { scope, property: prop } = approval || input
    const count = u.simple || holdForProposal(prompt) ? 1 : (approval || input).count
    if (!canSend || !prompt.trim()) return
    if (task) {
      write({ steering: true })
      void call('aiControl', {
        key: task.id,
        action: 'steer',
        request: { project: key, session: sid, text: prompt },
      })
        .then(() => {
          if (input.text === prompt) write({ text: '' })
        })
        .catch(u.fail)
        .finally(() => write({ steering: false }))
      return true
    }
    if (count > 1 && (apiMode || info.config.production === 'api' || info.config.fallback === 'auto')) {
      u.notice('APIの依頼予算を守るため、制作案は1件ずつ送信してください')
      return
    }
    const s = u.seq,
      subject: Scope = { type: scope },
      head = u.head
    if (chosen === 'reference' && !input.files.some(v => u.assets[v]?.kind === 'video')) {
      u.notice(tr('参考動画を添付してください'))
      return
    }
    if (['selection', 'model', 'property'].includes(scope) && chosen === 'direct') {
      subject.ids = u.selected.filter(
        id => scope !== 'model' || s.clips.some(c => c.id === id && ['scene', 'model'].includes(c.kind)),
      )
      if (!subject.ids.length) {
        u.notice(tr('編集するクリップを選択してください'))
        return
      }
      if (scope === 'property') subject.key = prop
    }
    if (scope === 'range' && chosen === 'direct') {
      if (!s.range) {
        u.notice(tr('I と O で開始点と終了点を指定してください'))
        return
      }
      subject.range = s.range
    }
    if (scope === 'track') subject.track = u.track.id
    const fileIds = [...new Set([...(approval ? lastPrompt?.files || [] : []), ...input.files])].filter(
        x => u.assets[x],
      ),
      n = chosen === 'direct' ? count : 1
    latest()
    choose(sid)
    if (compare) {
      if (!mayCompare) return
      void submitCreative(input, {
        project: key,
        session: sid,
        prompt,
        head,
        revision: d.rev,
        model,
        effort,
        scope: subject,
        mode: 'direct',
        compare: true,
        access: u.editAccess,
        localAd: !!fileIds.length && (localAd || (ad && local)),
        fileIds,
      })
      return true
    }
    write({ text: '', files: [], sending: true })
    void (async () => {
      await u.save(key)
      const base = u.projects.find(p => p.id === key)!
      if (base.active !== s.id) throw Error(tr('シーケンスが変わりました。もう一度送信してください'))
      const results = await Promise.allSettled(
        Array.from({ length: n }, async (_, i) => {
          const target = i ? await call('fork', { doc: base, name: base.name + ' · 案 ' + (i + 1) }) : base
          if (i) {
            u.replace(target)
            if (fileIds.length)
              await call('share', {
                ids: fileIds,
                project: base.id,
                target: target.id,
                scope: 'project',
                action: 'project',
              })
            u.bump()
          }
          return call('ai', {
            project: target.id,
            revision: target.rev,
            head,
            session: i ? id() : sid,
            prompt:
              (n > 1
                ? '案 ' +
                  (i + 1) +
                  ' ／ 全' +
                  n +
                  '案。' +
                  ['構成を重視。', '配色と演出を大胆に変える。', 'テンポと音作りを変える。'][i % 3]
                : '') + prompt,
            model,
            effort,
            scope: subject,
            mode: chosen,
            approvedProposal:
              !i && approval && plan && plan.requestId
                ? { requestId: plan.requestId, instructions: revisions }
                : undefined,
            localAd: !!fileIds.length && (localAd || (ad && local)),

            access: u.editAccess,
            fileIds,
          })
        }),
      )
      const failed = results.filter(x => x.status === 'rejected')
      if (failed.length) throw failed[0].reason
    })()
      .catch(e => {
        if (!input.text && !input.files.length) write({ text: prompt, files: fileIds })
        if (!String(e).includes('停止しました')) u.fail(e)
      })
      .finally(() => write({ sending: false }))
    return true
  }
  const full = u.editAccess === 'full'
  return (
    <>
      {large && <div className="chatBackdrop" onClick={() => enlarge(false)} />}
      <div
        onKeyDown={e => {
          if (large && e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.stopPropagation()
            enlarge(false)
          }
        }}
        className={cx('chat', large && 'largeChat', over && 'dragChat')}
        onDragOver={e => {
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
        }}
        onDrop={e => {
          e.preventDefault()
          e.stopPropagation()
          setOver(false)
          if (e.dataTransfer.files.length) {
            void attach(Array.from(e.dataTransfer.files))
            return
          }
          const asset = readDrag(e)?.asset
          if (asset && u.assets[asset]) write({ files: [...new Set([...input.files, asset])] })
        }}
      >
        {task && (
          <div className="stream">
            <div className="row">
              <LoaderCircle size={15} className="spin" />
              <span className="truncate" title={task.message}>
                {task.status === 'waiting'
                  ? tr('待機中')
                  : task.scenery
                    ? tr('映像を制作中')
                    : /\/bin\/|^開始　|^終了　/.test(task.message)
                      ? tr('制作中')
                      : tr(task.message)}
              </span>
            </div>
            <ProductionProgress key={task.id} task={task} />
          </div>
        )}
        <div className="row sessionBar">
          {reading && (
            <Btn small icon={ArrowDownToLine} label={tr('最新のメッセージへ')} onClick={latest} />
          )}
          <Select
            label={tr('会話')}
            value={sid}
            options={{
              ...(!session ? { [sid]: tr('新しい会話') } : {}),
              ...Object.fromEntries(sessions.map(v => [v.id, v.name])),
              ...Object.fromEntries(
                Array.from(u.composers.entries())
                  .filter(
                    ([k, v]) =>
                      k.startsWith(key + '/') &&
                      (v.text || v.files.length) &&
                      !sessions.some(s => k === key + '/' + s.id),
                  )
                  .map(([k, v]) => [
                    k.split('/')[1],
                    tr('下書き　') + (v.text || tr('添付素材')).slice(0, 28),
                  ]),
              ),
            }}
            onChange={choose}
          />
          <Btn icon={Plus} label={tr('新しい会話')} onClick={() => choose(id())} />
          {!u.simple && (
            <Btn
              icon={SlidersHorizontal}
              active={show}
              label={tr('権限と複数案')}
              onClick={() => setShow(!show)}
            />
          )}
          <Btn
            icon={large ? Minimize2 : Maximize2}
            label={large ? tr('元の大きさに戻す') : tr('チャットを拡大')}
            onClick={() => enlarge(!large)}
          />
        </div>
        {u.data.verification && <RouteButton project={key} session={sid} />}
        {apiMode && info.warnings.length > 0 && <small className="warn">{info.warnings[0]}</small>}
        {messages.length > 0 &&
          messages.findLast(x => x.role === 'assistant') &&
          (messages.findLast(x => x.role === 'assistant')?.provider || 'codex') !== selected.provider && (
            <small className="handoff">次の送信で制作状態と参照できる履歴を引き継ぎます</small>
          )}
        <ContextBar session={sid} />
        {show && !u.simple && (
          <div className="panelPad">
            {u.data.verification && <RouteButton project={key} />}
            {!apiMode && <Account />}
            {mode === 'direct' && (
              <Field name={tr('制作案')}>
                <NumberBox min={1} max={12} value={count} onChange={v => write({ count: Math.round(v) })} />
              </Field>
            )}
            <Field name={tr('フルアクセス（全作品）')}>
              {!u.prefs.network ? (
                <small>{tr('ネットアクセスが必要です')}</small>
              ) : (
                <Toggle value={full} onChange={on => u.prefsSet({ fullAccess: on }).catch(u.fail)} />
              )}
            </Field>
          </div>
        )}
        <div
          className="messages scroll"
          ref={ref}
          onScroll={e => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
            if (stick.current) u.chatPositions.delete(positionKey)
            else u.chatPositions.set(positionKey, el.scrollTop)
            setReading(!stick.current)
          }}
        >
          {!messages.length && (
            <Empty icon={Sparkles} title={tr('この映像をどう仕上げますか？')}>
              <div className="prompts">
                {[
                  input.files.length &&
                  !u.seq.clips.length &&
                  input.files.every(k => u.assets[k]?.kind === 'image')
                    ? tr('この商品のかっこいい広告を作って')
                    : tr('冒頭にタイトルを追加'),
                  tr('選択した素材に動きをつける'),
                  tr('カット構成を提案して'),
                ].map((v, i) => (
                  <Btn
                    key={v}
                    onClick={() =>
                      write({
                        text: v,
                        mode: i === 2 ? 'plan' : 'direct',
                        scope: i === 1 ? 'selection' : 'all',
                      })
                    }
                  >
                    {v}
                  </Btn>
                ))}
              </div>
            </Empty>
          )}
          {messageRows(messages).map((group, i) => {
            const m = group[0]
            if (m.role === 'tool')
              return (
                <details key={i} className="toolLog">
                  <summary>
                    {group.length === 1 && m.text.startsWith('変更ファイル')
                      ? tr('変更ファイル')
                      : tr('ツール履歴　') + group.length + tr(' 件')}
                  </summary>
                  {group.map((x, j) => (
                    <pre key={j}>{x.text}</pre>
                  ))}
                </details>
              )
            return (
              <div className={'msg ' + m.role} key={i}>
                <small
                  title={[date(m.date), m.model, m.effort, m.revision && 'v' + m.revision]
                    .filter(Boolean)
                    .join('   ')}
                >
                  {m.role === 'user'
                    ? tr('あなた')
                    : m.role === 'error'
                      ? tr('実行を停止')
                      : m.provider === 'api'
                        ? 'OpenAI API'
                        : 'Codex'}
                  　{m.mode && tr(modeNames[m.mode])}　{m.revision && 'v' + m.revision}
                </small>
                {m.role === 'assistant' ? <Markdown text={m.text} /> : m.text}
                {m.production && <Production note={m.production} />}
                {m.job && <FinalLink job={m.job} />}
                {m.files?.length ? (
                  <MessageFiles
                    keys={m.files}
                    collapse={u.simple && m.role === 'assistant' && !!m.production}
                  />
                ) : null}
                {m.project && m.project !== key && u.projects.some(x => x.id === m.project) && (
                  <Btn small onClick={() => u.open(m.project!)}>
                    {tr('別案を開く')}
                  </Btn>
                )}
              </div>
            )
          })}
          {task && (
            <div className="msg">
              <Markdown text={streamText(reply)} />
            </div>
          )}{' '}
          {!task && lastPrompt && (
            <div className="wrap">
              <Btn icon={RotateCcw} small onClick={retry}>
                {tr('再編集')}
              </Btn>
              {plan && plan.role === 'assistant' && plan.mode === 'plan' && (
                <Btn icon={Play} small disabled={!canSend} onClick={() => u.show('direction')}>
                  {tr('この案で制作')}
                </Btn>
              )}
            </div>
          )}
        </div>
        {apiMode && !info.ready && (
          <Btn onClick={() => (info.hasKey ? void call('apiTest').catch(u.fail) : u.show('settings', 6))}>
            {info.hasKey ? 'APIに接続' : 'APIキーを登録'}
          </Btn>
        )}
        {apiMode && mode === 'image' && info.ready && (
          <small>{info.images ? 'GPT Image 2 · 画像生成は別料金' : 'GPT Image 2 を利用できません'}</small>
        )}
        {!apiMode && exhausted && info.config.fallback === 'suggestApi' && (
          <Btn onClick={() => saveRoute({ provider: 'api' }, key, sid).catch(u.fail)}>
            APIへの変更を提案（別料金）
          </Btn>
        )}
        {!apiMode && (u.connectionError || (u.connection && !u.connection.ok)) && (
          <Btn onClick={() => u.connect()}>{u.connection?.reason || tr('接続できません · 再試行')}</Btn>
        )}
        {online && !m && <small className="warn">{tr('制作モデルを選び直してください')}</small>}
        <div className={cx('composer', ad && 'adComposer')}>
          <div className="row">
            <Select
              label={tr('制作モード')}
              options={{
                direct: tr('直接制作'),
                plan: tr('提案から'),
                chat: tr('相談'),
                image: tr('画像生成'),
                reference: tr('参考分析'),
              }}
              value={mode}
              onChange={v => write({ mode: v })}
            />
            {mode === 'direct' && (
              <Select
                value={scope}
                options={optionsFor(scopes)}
                onChange={v => write({ scope: v })}
                label={tr('修正範囲')}
              />
            )}
          </div>
          {scope === 'property' && mode === 'direct' && (
            <Select
              label={tr('対象プロパティ')}
              value={prop}
              options={{
                ...optionsFor(propertyNames),
                text: tr('本文'),
                color: tr('色'),
                ...Object.fromEntries(
                  Object.keys(u.first?.p || {}).map(k => [k, tr(propertyNames[k] || k)]),
                ),
              }}
              onChange={v => write({ property: v })}
            />
          )}
          {(ad || (localAd && input.files.length > 0)) && (
            <div className="row">
              <strong>{ad ? tr('写真広告') : tr('写真')}</strong>
              <span className="spacer" />
              {local && !localAd ? (
                <small>{tr('端末内で制作')}</small>
              ) : (
                <>
                  <small>{localAd ? tr('端末内のみ') : 'Codex'}</small>
                  <Toggle label={tr('端末内のみ')} value={localAd} onChange={setLocalAd} />
                </>
              )}
            </div>
          )}
          {input.files.length > 0 && (
            <div className="wrap attached">
              {input.files.map(x => (
                <Btn
                  small
                  key={x}
                  icon={X}
                  label={u.assets[x]?.name + tr('を外す')}
                  onClick={() => write({ files: input.files.filter(k => k !== x) })}
                >
                  {u.assets[x]?.name.slice(0, 18)}
                </Btn>
              ))}
            </div>
          )}
          <textarea
            rows={3}
            value={input.text}
            placeholder={task ? tr('追加指示（テキストのみ） · ⌘↵') : tr('制作や編集を依頼…　⌘↵ で送信')}
            onChange={e => write({ text: e.target.value })}
            onKeyDown={e => {
              if (
                e.key === 'Enter' &&
                e.metaKey &&
                !e.repeat &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                readyText &&
                canSend
              ) {
                e.preventDefault()
                send(input.text)
              }
            }}
          />
          <div className="row sendActions">
            <Btn icon={Paperclip} label={tr('ファイルを添付')} onClick={() => attach()} />
            {!u.simple && (
              <Btn icon={Shield} small className={full ? 'warn' : ''} onClick={() => setShow(!show)}>
                {!['direct', 'image'].includes(mode)
                  ? tr('読み取り')
                  : full
                    ? tr('フルアクセス')
                    : tr('作業フォルダ')}
              </Btn>
            )}
            {mayCompare && (
              <Btn
                small
                className="compareIdeas"
                disabled={!canSend}
                onClick={() => send(input.text, mode, undefined, true)}
              >
                {msg('3案を比較', 'Compare 3')}
              </Btn>
            )}
            <span className="spacer" />
            {task && (
              <Btn
                icon={Square}
                className="danger"
                onClick={() => call('aiControl', { key: task.id, action: 'cancel' })}
              >
                {tr('停止')}
              </Btn>
            )}
            <Btn
              icon={ArrowUp}
              label={task ? tr('追加指示を送信') : tr('送信')}
              disabled={!readyText || !canSend}
              className="primary"
              onClick={() => send(input.text)}
            >
              {task ? tr('送信') : mode === 'direct' && count > 1 ? count + tr(' 案') : undefined}
            </Btn>
          </div>
        </div>
        {input.preview && !u.modal && <CompareConcepts input={input} />}
        {u.modal === 'direction' && plan && (
          <Direction
            text={plan.text}
            notes={input.text}
            canSend={canSend}
            initial={{ scope, property: prop, count }}
            onSubmit={(content, settings, revisions) => {
              if (send(content, 'direct', settings, false, revisions)) {
                write({ ...settings, mode: 'direct' })
                u.show()
              }
            }}
          />
        )}
        {(!u.simple || apiMode || !m) && (
          <ModelsSelect
            apiMode={apiMode}
            model={model}
            effort={effort}
            change={(model, effort) =>
              apiMode
                ? void saveRoute({ choice: { model, effort } }, key, sid).catch(u.fail)
                : u.edit((_, d) => Object.assign(d, { model, effort }), 'AIモデル')
            }
          />
        )}
      </div>
    </>
  )
}
type DirectionSettings = { scope: string; property: string; count: number }
function Direction({
  text,
  notes,
  initial,
  canSend,
  onSubmit,
}: {
  text: string
  notes: string
  initial: DirectionSettings
  canSend: boolean
  onSubmit: (content: string, settings: DirectionSettings, revisions: string) => void
}) {
  const u = useStudio()
  const [plan, revise] = useState(text),
    [comment, edit] = useState(notes),
    [opts, options] = useState(initial)
  const apply = () =>
    onSubmit(
      tr('承認した制作案をもとに制作してください。') +
        '\n\n' +
        plan.trim() +
        (comment.trim() ? '\n\n' + tr('追加の指示を優先してください。') + '\n' + comment.trim() : ''),
      opts,
      comment.trim(),
    )
  return (
    <Dialog
      title={tr('制作案を確認')}
      size="direction"
      actions={
        <>
          <small>
            {u.doc.name}　·　{u.editAccess === 'full' ? tr('フルアクセス') : tr('作業フォルダ')}
          </small>
          <span className="spacer" />
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn icon={Play} className="primary" disabled={!plan.trim() || !canSend} onClick={apply}>
            {tr('この内容で制作')}
          </Btn>
        </>
      }
    >
      <div className="directionFields">
        <label>
          {tr('制作案')}
          <textarea
            aria-label={tr('制作案を編集')}
            autoFocus
            value={plan}
            onChange={e => revise(e.target.value)}
          />
        </label>
        <label>
          {tr('追加の指示')}
          <textarea
            aria-label={tr('追加の指示')}
            rows={2}
            value={comment}
            onChange={e => edit(e.target.value)}
          />
        </label>
        <div className="wrap">
          <span>{tr('修正範囲')}</span>
          <Select
            label={tr('修正範囲')}
            options={optionsFor(scopes)}
            value={opts.scope}
            onChange={scope => options({ ...opts, scope })}
          />
          {opts.scope === 'property' && (
            <Select
              label={tr('対象プロパティ')}
              value={opts.property}
              options={{
                ...optionsFor(propertyNames),
                text: tr('本文'),
                color: tr('色'),
                ...Object.fromEntries(
                  Object.keys(u.first?.p || {}).map(k => [k, tr(propertyNames[k] || k)]),
                ),
              }}
              onChange={property => options({ ...opts, property })}
            />
          )}
          <span className="spacer" />
          <span>{tr('制作案')}</span>
          <NumberBox
            min={1}
            max={12}
            value={opts.count}
            onChange={count => options({ ...opts, count: Math.round(count) })}
          />
        </div>
      </div>
    </Dialog>
  )
}
const propertyTitle = (key: string) =>
  tr(({ text: '本文', color: '色', ...propertyNames } as Record<string, string>)[key] || key)
function ScopePreview({ p }: { p: ApprovalPreview }) {
  return (
    <div className="scopeProposal">
      <small>
        v{p.revision}　·　{tr(scopes[p.scope.type])}
        {p.scope.key ? '　' + propertyTitle(p.scope.key) : ''}
      </small>
      <p>{p.reason}</p>
      {p.rows.map((r, i) => (
        <div key={i} className="changePreview">
          <div className="between">
            <b>{r.name}</b>
            <small>
              {r.sequence}　{tr({ changed: '変更', added: '追加', removed: '削除' }[r.kind])}
            </small>
          </div>
          {r.fields.map((f, k) => (
            <div key={k}>
              <small>{propertyTitle(f.key.replace(/^p\./, ''))}</small>
              <code>
                {f.old ?? '—'} → {f.now ?? '—'}
              </code>
            </div>
          ))}
          {r.code && <small>{tr('コード')}</small>}
          {r.more > 0 && <small>+ {r.more}</small>}
        </div>
      ))}
      <details>
        <summary>{tr('すべての編集操作')}</summary>
        <pre>{p.details}</pre>
      </details>
    </div>
  )
}
export function Approval() {
  const u = useStudio(),
    r = u.approvals[0],
    [answers, set] = useState<Record<string, string>>({})
  const resolve = async (allow: boolean) => {
    await call('aiControl', { key: r.key, action: 'approve', request: { id: r.id, allow, answers } })
    u.approvals = u.approvals.filter(x => x !== r)
    u.bump()
  }
  return (
    <Dialog
      size={r.proposal ? 'scopeReview' : 'normal'}
      title={r.proposal ? tr('指定範囲を超える変更') : tr('Codex が承認を求めています')}
      close={() => resolve(false)}
      actions={
        <>
          <Btn onClick={() => resolve(false)}>{tr('拒否')}</Btn>
          <Btn className="primary" onClick={() => resolve(true)}>
            {tr('今回のみ許可')}
          </Btn>
        </>
      }
    >
      <p>
        {u.projects.find(p => p.id === u.tasks.find(t => t.id === r.key)?.project)?.name}　
        {r.proposal ? '' : r.server || r.method}
      </p>
      {r.proposal ? <ScopePreview p={r.proposal} /> : <pre>{r.info}</pre>}
      {r.questions.map((q: any) => (
        <label key={q.id}>
          {q.question}
          <input value={answers[q.id] || ''} onChange={e => set({ ...answers, [q.id]: e.target.value })} />
        </label>
      ))}
    </Dialog>
  )
}
export function Usage({ mcp = false }: { mcp?: boolean }) {
  const u = useStudio(),
    [name, set] = useState(''),
    [url, setUrl] = useState(''),
    [resources, setResources] = useState<any>()
  useEffect(() => {
    if (mcp) return
    let live = true
    const update = () =>
      call('agentResources')
        .then(r => {
          if (live) {
            setResources(r)
            u.agentPaused = r.paused
            u.bump()
          }
        })
        .catch(() => {})
    void update()
    const timer = setInterval(update, 2400)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [mcp])
  useEffect(() => {
    if (!u.connection || (mcp && !u.connection.mcp)) void u.connect(mcp)
  }, [mcp])
  const act = (action: string, key = '') => call('aiControl', { action, key })
  return (
    <div className="scroll overview">
      <Account />
      {u.data.verification && !mcp && <APIUsage />}
      {mcp ? (
        <>
          <Connections />
          <Extensions />
          <h3>Codex MCP</h3>
          {u.connection?.mcp?.map(s => (
            <details key={s.name}>
              <summary>
                {s.name}　
                <small>
                  {s.state || tr('状態不明')}　{s.tools.length} {tr('ツール')}
                </small>
              </summary>
              <p className="warn">{s.error}</p>
              <p>{s.tools.join(' · ')}</p>
            </details>
          ))}
          <h4>{tr('既存のCodexに接続先を追加')}</h4>
          <div className="row">
            <input placeholder={tr('名前')} value={name} onChange={e => set(e.target.value)} />
            <input placeholder="https://…/mcp" value={url} onChange={e => setUrl(e.target.value)} />
            <Btn
              onClick={async () => {
                if (await call('mcpAdd', { name, url })) void u.connect(true)
              }}
            >
              {tr('確認')}
            </Btn>
          </div>
          <details>
            <summary>{tr('利用可能なスキル')}</summary>
            <p>{u.connection?.skills?.join(' · ')}</p>
          </details>
        </>
      ) : (
        <>
          <div className="between">
            <h3>{tr('制作と品質確認')}</h3>
            <Btn
              onClick={() => {
                act(u.agentPaused ? 'resume' : 'pause')
              }}
            >
              {u.agentPaused ? tr('待機を再開') : tr('次の処理を一時停止')}
            </Btn>
          </div>
          {resources && (
            <div className="row wrap">
              <span>
                {tr('実行')} {resources.running} / {resources.slots}　{tr('待機')} {resources.waiting}
              </span>
              <small>
                {tr('CPU負荷')} {resources.load.toFixed(1)} ／ {resources.cpus}{' '}
                {tr('コア　利用可能メモリ 約')}
                {size(resources.usable)}　{tr('ディスク空き')} {size(resources.space)}
              </small>
            </div>
          )}
          {u.tasks.length === 0 && <p className="note">{tr('この起動中の処理はありません。')}</p>}
          {u.tasks.map(t => (
            <div key={t.id} className="job">
              <b>{u.projects.find(d => d.id === t.project)?.name}</b>
              <span className="truncate">
                {tr(modeNames[t.kind] || t.kind)} ・ {t.message}
              </span>
              {t.status === 'waiting' && (
                <Btn icon={ArrowUpToLine} onClick={() => act('first', t.id)}>
                  {tr('優先')}
                </Btn>
              )}
              {['waiting', 'running'].includes(t.status) && (
                <Btn onClick={() => act('cancel', t.id)}>{tr('停止')}</Btn>
              )}
            </div>
          ))}
          <h3>Codex · {tr('モデル')}</h3>
          {u.connection?.models.map(m => (
            <div key={m.id} className="between">
              <b>{m.label}</b>
              <span>{m.efforts.join(' · ')}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function MessageFiles({ keys, collapse }: { keys: string[]; collapse: boolean }) {
  const u = useStudio()
  const ids = keys.filter(id => u.assets[id])
  if (!ids.length) return null
  const files = (
    <>
      {ids.map(
        k =>
          u.assets[k] && (
            <Btn key={k} onClick={() => u.show('asset', k)}>
              {u.assets[k].kind === 'image' && <img src={media(k, 'thumb')} />}
              {u.assets[k].name}
            </Btn>
          ),
      )}
    </>
  )
  return collapse ? (
    <details className="producedFiles">
      <summary>
        {msg('制作素材', 'Generated media')} · {ids.length}
      </summary>
      {files}
    </details>
  ) : (
    files
  )
}
