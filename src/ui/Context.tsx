import { useEffect, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  LibraryBig,
  NotebookText,
  Folder,
  ShieldCheck,
  File,
  History,
  Brain,
} from 'lucide-react'
import { tr } from '../shared/locale'
import { modes, memoryKinds, type ContextPreview } from '../shared/context'
import { projectScope, baseContext, type Context, type Memory } from '../shared/management'
import { id } from '../shared/model'
import { useStudio, st, call } from './state'
import { Btn, cx, Dialog, Search } from './common'
import './knowledge.css'
export function memorySource(v: Pick<Memory, 'section' | 'sources' | 'origin'>) {
  const u = st
  const name = v.section
    ? u.management.sections.find(s => s.id === v.section)?.name || tr('削除したセクション')
    : tr('全体共通')
  const sources = v.sources.map(k => u.projects.find(d => d.id === k)?.name).filter(Boolean)
  return [name, tr(memoryKinds[v.origin]), ...sources].join(' · ')
}
export function ContextBar({ session }: { session: string }) {
  const u = useStudio(),
    d = u.doc,
    scope = projectScope(u.management, d)
  const section = u.management.sections.find(s => s.id === u.management.membership[d.id])
  return (
    <div className="contextBar">
      <Btn
        small
        active
        icon={scope.mode === 'fresh' ? ShieldCheck : scope.mode === 'inherit' ? Folder : LibraryBig}
        label={tr('AIの参照範囲')}
        onClick={() => u.show('context', { project: d.id, session })}
      >
        <span className="truncate">
          {scope.mode === 'inherit' && section
            ? section.name +
              ' · ' +
              tr('記憶') +
              ' ' +
              u.management.memories.filter(
                v => v.status === 'active' && (!v.section || v.section === section.id),
              ).length
            : tr(modes[scope.mode])}
        </span>
        <ChevronRight size={12} />
      </Btn>
      <Btn small icon={NotebookText} label={tr('制作記録')} onClick={() => u.show('records', d.id)} />
      <Btn small icon={Brain} label={tr('AIの記憶')} onClick={() => u.show('memories', section?.id)} />
    </div>
  )
}
const pickTypes = {
  projects: '過去作品',
  sections: 'セクション',
  assets: '素材',
  memories: '記憶',
  entries: '登録済みの演出など',
}
type PickerKind = keyof typeof pickTypes
function Picker({ value, change }: { value: Context; change: (v: Context) => void }) {
  const u = useStudio(),
    m = u.management,
    [tab, show] = useState<PickerKind>('projects'),
    [q, query] = useState('')
  const items = (): { id: string; title: string; info?: string }[] => {
    if (tab === 'projects')
      return u.projects
        .filter(d => d.id !== u.meta.project && d.status !== 'trash')
        .map(d => ({
          id: d.id,
          title: d.name,
          info: m.sections.find(s => s.id === m.membership[d.id])?.name || tr('単発プロジェクト'),
        }))
    if (tab === 'sections')
      return m.sections.map(s => ({
        id: s.id,
        title: s.name,
        info: s.rules.slice(0, 120) || tr('制作ルールと共有素材'),
      }))
    if (tab === 'memories')
      return m.memories
        .filter(v => v.status === 'active')
        .map(v => ({ id: v.id, title: v.text, info: memorySource(v) }))
    if (tab === 'entries')
      return u.data.book.entries
        .filter(e => e.type !== 'extension' && !e.trash)
        .map(e => ({ id: e.id, title: e.name, info: e.type }))
    return Object.values(u.data.book.assets)
      .filter(a => !a.playback && !m.grants[a.id]?.projects[u.meta.project])
      .map(a => {
        const g = m.grants[a.id]
        const projects = Object.keys(g?.projects || {}).map(k => u.projects.find(d => d.id === k)?.name)
        const sections = Object.keys(g?.sections || {}).map(k => m.sections.find(s => s.id === k)?.name)
        const title =
          g?.global?.name ||
          Object.values(g?.projects || {})[0]?.name ||
          Object.values(g?.sections || {})[0]?.name ||
          a.name
        return {
          id: a.id,
          title,
          info: [a.kind, ...sections, ...projects, g?.global && tr('全体共通')].filter(Boolean).join(' · '),
        }
      })
  }
  const list = items().filter(v => (v.title + ' ' + v.info).toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <section className="contextChoose">
      <div className="choiceTabs">
        {(Object.keys(pickTypes) as PickerKind[]).map(k => (
          <Btn
            key={k}
            small
            active={k === tab}
            onClick={() => {
              show(k)
              query('')
            }}
          >
            {tr(pickTypes[k])}
            {value[k].length ? ' · ' + value[k].length : ''}
          </Btn>
        ))}
      </div>
      <Search q={q} set={query} placeholder={tr('参照先を検索')} />
      {tab === 'sections' && (
        <small>
          {tr('セクションのルール、ブランド、共有素材を参照します。記憶と過去作品は別に選択します。')}
        </small>
      )}
      {tab === 'projects' && (
        <small>{tr('台本や制作記録の抜粋を参照します。元の素材は「素材」から選んでください。')}</small>
      )}
      <div className="scroll">
        {list.map(v => (
          <label key={v.id} className="referenceChoice">
            <input
              type="checkbox"
              checked={value[tab].includes(v.id)}
              onChange={e =>
                change({
                  ...value,
                  [tab]: e.target.checked ? [...value[tab], v.id] : value[tab].filter(k => k !== v.id),
                })
              }
            />
            <span>
              {v.title}
              <small>{v.info}</small>
            </span>
          </label>
        ))}
        {!list.length && <small>{tr('候補はありません')}</small>}
      </div>
    </section>
  )
}
function Preview({ data }: { data: ContextPreview }) {
  const u = useStudio()
  return (
    <div className="scroll contextPreview">
      <div className="referenceGroup">
        <h3>
          <BookOpen size={15} />
          {u.projects.find(p => p.id === data.project)?.name}
        </h3>
        <small>
          {tr('現在の編集内容と会話')} · {tr('制作記録')} {data.notes} · {tr('品質確認')} {data.quality}
        </small>
      </div>
      {data.sections.map(s => (
        <div key={s.id} className="referenceGroup">
          <h3>
            <Folder size={15} />
            {s.name}
          </h3>
          <p>{s.rules || tr('制作ルールなし')}</p>
        </div>
      ))}
      {data.works.length > 0 && (
        <div className="referenceGroup">
          <h3>
            <History size={15} />
            {tr('過去作品')}
          </h3>
          {data.works.map(v => (
            <p key={v.id}>
              {v.name} · v{v.revision}
            </p>
          ))}
        </div>
      )}
      <div className="referenceGroup">
        <h3>
          <Brain size={15} />
          {tr('記憶')} · {data.memories.length}
        </h3>
        {data.memories.map(v => (
          <p key={v.id}>
            {v.text}
            <small>{memorySource(v)}</small>
          </p>
        ))}
      </div>
      <div className="referenceGroup">
        <h3>
          <File size={15} />
          {tr('参照ファイル')} · {data.files.length}
        </h3>
        {data.files.map(f => (
          <p key={f.id}>
            {f.name}{' '}
            <small>
              {tr(f.source)} · {f.id.slice(0, 10)}
            </small>
          </p>
        ))}
        {data.entries.map(v => (
          <p key={v.id}>{v.name}</p>
        ))}
      </div>
      <div className="referenceGroup">
        <h3>
          <ShieldCheck size={15} />
          {tr('実行環境')}
        </h3>
        <small>{tr('Codexの個人記憶と作業先の指示の自動読込はオフです。')}</small>
        {data.operations.map(k => (
          <small key={k}>
            {tr('共通の運用指示')} · {k}
          </small>
        ))}
      </div>
    </div>
  )
}
export function ContextDialog() {
  const u = useStudio(),
    { project, session } = u.meta as { project: string; session: string }
  const d = u.projects.find(p => p.id === project)!,
    m = u.management,
    existing = projectScope(m, d)
  const section = m.sections.find(s => s.id === m.membership[project])
  const [draft, change] = useState(existing),
    [preview, display] = useState<ContextPreview>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const choose = draft.mode === 'choose'
  const source = (v: Context): Context => (v.mode === 'choose' ? v : { ...baseContext(), mode: v.mode })
  const modified = JSON.stringify(source(draft)) !== JSON.stringify(existing)
  useEffect(() => {
    let current = true
    display(undefined)
    fail('')
    void u
      .save(project)
      .then(() => call('contextPreview', { project, context: source(draft) }))
      .then(data => {
        if (current) display(data)
      })
      .catch(e => {
        if (current) fail(String(e))
      })
    return () => {
      current = false
    }
  }, [draft, m.generation, project, d.rev])
  const save = async () => {
    lock(true)
    try {
      u.data.management = await call('setContext', { project, context: source(draft) })
      // Start with a clean composer; the previous chat, including unsent text, remains selectable.
      u.sessionIds[project] = id()
      u.show()
      u.notice(tr('新しい会話で参照範囲を適用しました'))
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  const active = u.tasks.some(v => v.project === project && ['running', 'waiting'].includes(v.status))
  const attached = u.composer(project, session).files.filter(k => !preview?.files.some(v => v.id === k))
  return (
    <Dialog
      title={tr('AIの参照範囲') + '　·　' + d.name}
      size="large"
      close={() => !busy && u.show()}
      actions={
        <>
          <Btn icon={Brain} onClick={() => u.show('memories', section?.id)} disabled={modified || busy}>
            {tr('記憶を管理')}
          </Btn>
          <span className="spacer" />
          <Btn disabled={busy} onClick={() => u.show()}>
            {tr(modified ? 'キャンセル' : '閉じる')}
          </Btn>
          <Btn className="primary" disabled={active || busy || !preview || !modified} onClick={save}>
            {tr('新しい会話で適用')}
          </Btn>
        </>
      }
    >
      <div className="contextBody">
        <div className="contextModes segment">
          {(Object.keys(modes) as Context['mode'][]).map(k => (
            <Btn
              key={k}
              active={draft.mode === k}
              disabled={k === 'inherit' && !section}
              onClick={() => change({ ...draft, mode: k })}
            >
              {tr(modes[k])}
            </Btn>
          ))}
        </div>
        <div className="between">
          <b>{section?.name || tr('単発プロジェクト')}</b>
          <small>{tr('所属セクション')}</small>
        </div>
        <div className={cx('referenceGrid', choose && 'choosing')}>
          {choose && <Picker value={draft} change={change} />}
          {error ? (
            <p className="warn">{error}</p>
          ) : preview ? (
            <Preview data={preview} />
          ) : (
            <small>{tr('確認中')}</small>
          )}
        </div>
        {active && <small className="warn">{tr('実行中のAIが終了してから変更できます。')}</small>}
        {!!attached.length && !modified && (
          <small className="warn">
            {tr('範囲外の添付素材は送信されません。個別指定で追加してください。')}
          </small>
        )}
        <small>
          {tr(
            'ここで選ぶのはAIに渡す資料です。フルアクセスや外部ツールによるファイルの読み取りは別の権限です。',
          )}
        </small>
      </div>
    </Dialog>
  )
}
