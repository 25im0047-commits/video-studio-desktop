import { useEffect, useState } from 'react'
import { ListChecks, Share2, X, Tags, Folder, Globe, PanelsTopLeft } from 'lucide-react'
import { tr } from '../shared/locale'
import {
  aliasFor,
  assetLabel,
  type LibraryScope,
  type LibraryView,
  type ShareAction,
  visibleAsset,
} from '../shared/management'
import type { Asset } from '../shared/model'
import { call, st, useStudio } from './state'
import { Btn, cx, Dialog, Field, Select } from './common'
import './sharing.css'

const scopes = { project: 'このプロジェクト', section: 'このセクション', global: '全体共通' }
const labels = { project: 'プロジェクト専用', section: 'セクション共有', global: '全体共通' }
const actions: Record<ShareAction, string> = {
  section: 'セクション共有に登録',
  global: '全体共通に登録',
  project: '別のプロジェクトから参照',
  private: 'プロジェクト専用にする',
  unsection: 'セクション共有を解除',
  unglobal: '全体共通から外す',
  unproject: 'プロジェクトの登録を解除',
}
const allProjects = () =>
  Object.fromEntries(st.projects.filter(d => d.status !== 'trash').map(d => [d.id, d.name]))
const allSections = () => Object.fromEntries(st.management.sections.map(v => [v.id, v.name]))
export function scopeOf(k: string, view: LibraryView) {
  const { scope, project, section } = view
  const list = [scope, 'project', 'section', 'global'] as LibraryScope[]
  const actual = list.find(v => aliasFor(st.management, k, v, project, section))
  return actual ? { scope: actual, project, section } : undefined
}
export function presented(a: Asset, view: LibraryView) {
  const loc = scopeOf(a.id, view)
  return loc
    ? visibleAsset(a, aliasFor(st.management, a.id, loc.scope, loc.project, loc.section))
    : assetLabel(st.management, a, view.project, view.section)
}
export async function saveAsset(a: Asset, view: LibraryView) {
  const loc = scopeOf(a.id, view)
  if (!loc) {
    if (!view.project) throw Error(tr('プロジェクトを選択してください'))
    await call('share', { ids: [a.id], action: 'project', ...view, target: view.project })
  }
  return call('asset', { ...a, ...(loc || { ...view, scope: 'project' }) })
}
export function openSharing(ids: string[], view = st.view) {
  const location = ids.length === 1 ? scopeOf(ids[0], view) || view : view
  st.show('share', { ids, view: location })
}

export function AssetScopeBar({
  large,
  selecting,
  select,
  selected,
  set,
  ids,
}: {
  large: boolean
  selecting: boolean
  select: (v: boolean) => void
  selected: string[]
  set: (v: string[]) => void
  ids: string[]
}) {
  const u = useStudio(),
    { project, section, scope } = u.view
  const ps = allProjects(),
    ss = allSections()
  const change = (k: LibraryScope) => {
    const owner = project || Object.keys(ps)[0]
    if (!large) u.switchLibrary(k)
    else if (k === 'project') u.switchLibrary(k, owner)
    else if (k === 'section') u.switchLibrary(k, undefined, section || Object.keys(ss)[0])
    else u.switchLibrary(k)
    set([])
  }
  const options = { project: tr(scopes.project), section: tr(scopes.section), global: tr(scopes.global) }
  return (
    <div className={cx('assetScope', selecting && 'batch')}>
      {selecting ? (
        <>
          <Btn small onClick={() => set(selected.length === ids.length ? [] : ids)}>
            {tr(selected.length === ids.length ? '解除' : '全選択')}
          </Btn>
          <Btn
            small
            className="primary"
            icon={Share2}
            disabled={!selected.length}
            onClick={() => openSharing(selected)}
          >
            {tr('共有範囲')} · {selected.length}
          </Btn>
          <span className="spacer" />
          <Btn
            small
            icon={X}
            label={tr('選択を終了')}
            onClick={() => {
              select(false)
              set([])
            }}
          />
        </>
      ) : (
        <>
          {large ? (
            <>
              <div className="segment">
                {(Object.keys(options) as LibraryScope[]).map(k => (
                  <Btn
                    icon={{ project: PanelsTopLeft, section: Folder, global: Globe }[k]}
                    key={k}
                    disabled={
                      k === 'section' ? !Object.keys(ss).length : k === 'project' && !Object.keys(ps).length
                    }
                    active={scope === k}
                    onClick={() => change(k)}
                  >
                    {tr(labels[k])}
                  </Btn>
                ))}
              </div>
              {scope !== 'global' && (
                <Select
                  label={tr(scope === 'project' ? '表示するプロジェクト' : '表示するセクション')}
                  options={scope === 'project' ? ps : ss}
                  value={scope === 'project' ? project : section}
                  onChange={v =>
                    scope === 'project' ? u.switchLibrary(scope, v) : u.switchLibrary(scope, undefined, v)
                  }
                />
              )}
              <span className="spacer" />
              {scope === 'global' && (
                <Btn icon={Tags} label={tr('既存素材の分類候補')} onClick={() => u.show('classify')}>
                  {tr('分類候補')}
                </Btn>
              )}
            </>
          ) : (
            <select
              value={scope}
              aria-label={tr('素材の管理範囲')}
              title={tr(labels[scope])}
              onChange={e => change(e.target.value as LibraryScope)}
            >
              <option value="project">{options.project}</option>
              <option value="section" disabled={!section}>
                {options.section}
              </option>
              <option value="global">{options.global}</option>
            </select>
          )}
          <Btn
            icon={ListChecks}
            label={tr('複数選択')}
            disabled={!ids.length}
            onClick={() => select(true)}
          />
        </>
      )}
    </div>
  )
}
export function ScopeBadge({ id, view }: { id: string; view: LibraryView }) {
  const u = st,
    g = u.management.grants[id]
  const values = [
    g?.projects[view.project] && tr('専用'),
    g?.sections[view.section] && tr('セクション共有'),
    g?.global && tr('全体共通'),
  ].filter(Boolean)
  return <div className="assetBadge">{values.join(' · ') || tr('使用中')}</div>
}
export function ShareDialog() {
  const u = useStudio(),
    { ids, view } = u.meta as { ids: string[]; view: LibraryView }
  const ps = allProjects(),
    ss = allSections(),
    g = u.management.grants
  const projects = Object.fromEntries(
    Object.entries(ps).filter(([k]) => ids.some(id => g[id]?.projects[k])),
  )
  const sections = Object.fromEntries(
    Object.entries(ss).filter(([k]) => ids.some(id => g[id]?.sections[k])),
  )
  const hasGlobal = ids.some(id => g[id]?.global)
  const choices = (Object.keys(actions) as ShareAction[]).filter(k => {
    if (k === 'global') return !ids.every(id => g[id]?.global)
    if (k === 'section') return Object.keys(ss).length > 0
    if (k === 'unglobal') return hasGlobal
    if (k === 'unsection') return Object.keys(sections).length > 0
    if (k === 'unproject') return Object.keys(projects).length > 0
    return !!Object.keys(ps).length
  })
  const [action, choose] = useState<ShareAction>(choices[0]),
    [target, pick] = useState(''),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const options =
    action === 'section'
      ? ss
      : action === 'unsection'
        ? sections
        : action === 'unproject'
          ? projects
          : action === 'project' || action === 'private'
            ? ps
            : null
  const suggested =
    action === 'section' || action === 'unsection' ? view.section : action === 'project' ? '' : view.project
  const dest = options ? target || (options[suggested] ? suggested : '') : ''
  const save = async () => {
    lock(true)
    try {
      const project = action === 'private' ? dest : view.project
      const section = action === 'section' || action === 'unsection' ? dest : view.section
      const changes = ids.filter(id =>
        action === 'unproject'
          ? g[id]?.projects[dest]
          : action === 'unsection'
            ? g[id]?.sections[dest]
            : action === 'unglobal'
              ? g[id]?.global
              : true,
      )
      u.data.management = await call('share', {
        ids: changes,
        source: view,
        project,
        section,
        action,
        scope: view.scope,
        target: action === 'project' || action === 'unproject' ? dest : undefined,
      })
      u.show()
      u.notice(changes.length + tr(' 件の共有範囲を更新しました'))
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  return (
    <Dialog
      title={tr('共有範囲')}
      close={() => !busy && u.show()}
      actions={
        <>
          <Btn disabled={busy} onClick={() => u.show()}>
            {tr('キャンセル')}
          </Btn>
          <Btn className="primary" disabled={busy || !action || (!!options && !dest)} onClick={save}>
            {tr('適用')}
          </Btn>
        </>
      }
    >
      <div className="form grantForm">
        <div className="shareNames">
          {ids.slice(0, 5).map(id => {
            const a = u.data.book.assets[id]
            return (
              <strong key={id}>
                {a ? presented(a, view).name : u.data.book.entries.find(e => e.id === id)?.name}
              </strong>
            )
          })}
          {ids.length > 5 && <small>＋{ids.length - 5}</small>}
        </div>
        <Field name={tr('現在の登録先')}>
          <span>
            {[...Object.values(projects), ...Object.values(sections), hasGlobal && tr('全体共通')]
              .filter(Boolean)
              .join('、') || tr('使用中')}
          </span>
        </Field>
        <Field name={tr('操作')}>
          <Select
            label={tr('操作')}
            value={action || ''}
            onChange={k => {
              choose(k as ShareAction)
              pick('')
              fail('')
            }}
            options={Object.fromEntries(choices.map(k => [k, tr(actions[k])]))}
          />
        </Field>
        {options && (
          <Field name={tr('対象')}>
            <Select
              label={tr('対象')}
              value={dest}
              onChange={pick}
              options={{ '': tr('選択してください'), ...options }}
            />
          </Field>
        )}
        {action === 'private' && (
          <p>
            {tr(
              '全体と全セクションの共有を解除します。他のプロジェクトの個別登録と使用中のクリップは残ります。',
            )}
          </p>
        )}
        {action?.startsWith('un') && <p>{tr('すでに素材を使っているクリップは引き続き編集できます。')}</p>}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
type Match = { id: string; project: string }
export function Classify() {
  const u = useStudio(),
    [list, set] = useState<Match[]>(),
    [selected, select] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [err, report] = useState('')
  useEffect(() => {
    void call('scopeSuggestions')
      .then(set)
      .catch(e => report(String(e)))
  }, [])
  const save = async () => {
    lock(true)
    try {
      u.data.management = await call(
        'classify',
        list?.filter(v => selected.includes(v.id)),
      )
      u.show()
      u.notice(selected.length + tr(' 件の共有範囲を更新しました'))
    } catch (e) {
      report(String(e))
    } finally {
      lock(false)
    }
  }
  return (
    <Dialog
      title={tr('既存素材の分類候補')}
      size="large"
      actions={
        <>
          <Btn disabled={busy} onClick={() => u.show()}>
            {tr('キャンセル')}
          </Btn>
          <Btn className="primary" disabled={busy || !selected.length} onClick={save}>
            {tr('選択した素材を専用にする')} · {selected.length}
          </Btn>
        </>
      }
    >
      <p>
        {tr(
          '旧ライブラリから、現在のタイムラインやブランドで1作品だけが使う素材を表示します。選んだ素材は全体共通から外れます。',
        )}
      </p>
      {list?.map(v => (
        <label className="classifyItem" key={v.id}>
          <input
            type="checkbox"
            checked={selected.includes(v.id)}
            onChange={e =>
              select(e.target.checked ? [...selected, v.id] : selected.filter(k => k !== v.id))
            }
          />
          <span>{u.assets[v.id]?.name}</span>
          <strong>{u.projects.find(d => d.id === v.project)?.name}</strong>
        </label>
      ))}
      {list && !list.length && <p>{tr('分類候補はありません')}</p>}
      {err && <p className="warn">{err}</p>}
    </Dialog>
  )
}
