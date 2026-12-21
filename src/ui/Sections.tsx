import React, { useState } from 'react'
import {
  Folder,
  Film,
  Tv,
  Music,
  Sparkles,
  BookOpen,
  Camera,
  Layers,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Plus,
  LibraryBig,
  FolderPlus,
  Check,
  NotebookText,
  Settings2,
  Archive,
} from 'lucide-react'
import { tr } from '../shared/locale'
import { colors, icons, type Section } from '../shared/management'
import type { Project } from '../shared/model'
import { st, useStudio, call, type Row } from './state'
import { Btn, Color, Select, Dialog, Field, cx } from './common'
import './sections.css'

const art = {
  folder: Folder,
  film: Film,
  tv: Tv,
  music: Music,
  sparkles: Sparkles,
  book: BookOpen,
  camera: Camera,
  layers: Layers,
}
const titles = {
  folder: 'フォルダ',
  film: '映像',
  tv: '番組',
  music: '音楽',
  sparkles: '演出',
  book: '書籍',
  camera: '撮影',
  layers: 'レイヤー',
}
const moveType = 'application/x-vs-project'
export function dragProject(e: React.DragEvent, id: string) {
  e.dataTransfer.setData(moveType, id)
  e.dataTransfer.effectAllowed = 'move'
}
export function sectionOptions(exclude?: string, allowArchive = false) {
  return {
    '': tr('単発プロジェクト'),
    ...Object.fromEntries(
      st.management.sections
        .filter(s => s.id !== exclude && (!s.archived || allowArchive))
        .map(s => [s.id, s.name + (s.archived ? ' · ' + tr('アーカイブ') : '')]),
    ),
  }
}
export async function moveTo(project: string, section: string) {
  if ((st.management.membership[project] || '') === section) return
  await st.save(project)
  st.data.management = await call('move', { project, section })
  st.notice(
    tr('移動しました') +
      ' · ' +
      (st.management.sections.find(v => v.id === section)?.name || tr('単発プロジェクト')),
  )
  st.bump()
}
async function mutate(action: string, id?: string, fields: Record<string, unknown> = {}) {
  const before = st.management
  st.data.management = await call('section', { action, id, ...fields })
  if (!st.management.sections.some(v => v.id === st.sectionFilter)) st.sectionFilter = 'all'
  st.bump()
  if (action === 'archive' && id && !before.sections.find(v => v.id === id)?.archived) {
    const keys = st.projects.filter(p => st.management.membership[p.id] === id).map(p => p.id)
    if (keys.length) await call('archiveClean', keys)
  }
}
export function NewSection() {
  const u = useStudio()
  return (
    <Btn icon={FolderPlus} onClick={() => u.show('section')}>
      {tr('新規セクション')}
    </Btn>
  )
}
export function SectionDialog() {
  const u = useStudio(),
    { sections, membership } = u.management,
    cmd = u.modal
  const item = sections.find(v => v.id === u.meta)
  const doc = u.projects.find(d => d.id === u.meta)
  const [name, rename] = useState(item?.name || ''),
    [color, tint] = useState(item?.color || colors[sections.length % colors.length]),
    [icon, symbol] = useState<Section['icon']>(item?.icon || 'folder'),
    [brand, select] = useState(item?.brand || ''),
    [rules, write] = useState(item?.rules || ''),
    [target, move] = useState(doc ? membership[doc.id] || '' : ''),
    [busy, lock] = useState(false),
    [error, report] = useState('')
  const moving = cmd === 'moveSection',
    removing = cmd === 'removeSection'
  const save = async () => {
    if (busy) return
    lock(true)
    try {
      if (moving && doc) await moveTo(doc.id, target)
      else if (removing && item) await mutate('remove', item.id, { to: target })
      else if (cmd === 'section')
        await mutate(item ? 'edit' : 'create', item?.id, {
          value: { name: name.trim(), icon, color, rules, brand: brand || undefined },
        })
      else throw Error(tr('セクションがありません'))
      if (u.modal === cmd) u.show()
    } catch (e) {
      report(String(e))
    } finally {
      lock(false)
    }
  }
  const label = moving
    ? 'プロジェクトを移動'
    : removing
      ? 'セクションを削除'
      : item
        ? 'セクション設定'
        : '新規セクション'
  const Picture = art[icon]
  return (
    <Dialog
      title={tr(label)}
      close={() => {
        if (!busy) u.show()
      }}
      actions={
        <>
          <Btn disabled={busy} onClick={() => u.show()}>
            {tr('キャンセル')}
          </Btn>
          <Btn
            disabled={
              busy ||
              (moving ? !doc || (membership[doc.id] || '') === target : removing ? !item : !name.trim())
            }
            className={removing ? 'destructive' : 'primary'}
            onClick={save}
          >
            {tr(moving ? '移動' : removing ? 'セクションだけ削除' : item ? '保存' : '作成')}
          </Btn>
        </>
      }
    >
      <div className="form sectionForm">
        {moving || removing ? (
          <>
            <strong>{moving ? doc?.name : item?.name}</strong>
            {removing && (
              <p>
                {tr(
                  'プロジェクト、素材、完成動画は残ります。制作ルールは削除され、このセクションの記憶は無効になります。',
                )}
              </p>
            )}
            <Field name={tr('移動先')}>
              <Select
                label={tr('移動先')}
                value={target}
                onChange={move}
                options={sectionOptions(item?.id)}
              />
            </Field>
            {removing && (
              <ul>
                {u.projects
                  .filter(p => membership[p.id] === item?.id)
                  .map(p => (
                    <li key={p.id}>{p.name}</li>
                  ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <Field name={tr('名前')}>
              <Picture size={22} color={color} />
              <input
                autoFocus
                aria-label={tr('セクション名')}
                value={name}
                maxLength={150}
                onChange={e => rename(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && name.trim() && !e.nativeEvent.isComposing) void save()
                }}
              />
            </Field>
            <Field name={tr('アイコン')}>
              <div className="sectionOptions">
                {icons.map(k => (
                  <Btn
                    key={k}
                    label={tr(titles[k])}
                    active={icon === k}
                    icon={art[k]}
                    onClick={() => symbol(k)}
                  />
                ))}
              </div>
            </Field>
            <Field name={tr('色')}>
              <div className="sectionOptions sectionPalette">
                {colors.map(v => (
                  <Btn key={v} label={v} style={{ backgroundColor: v }} onClick={() => tint(v)}>
                    {color === v ? <Check size={14} /> : null}
                  </Btn>
                ))}
                <Color value={color} onChange={tint} />
              </div>
            </Field>
            <Field name={tr('ブランド')}>
              <Select
                label={tr('ブランド')}
                value={brand}
                onChange={select}
                options={{
                  '': tr('指定なし'),
                  ...Object.fromEntries(
                    u.library.entries.filter(e => e.type === 'brand' && !e.trash).map(e => [e.id, e.name]),
                  ),
                }}
              />
            </Field>
            <Field name={tr('制作ルール')}>
              <textarea
                aria-label={tr('制作ルール')}
                rows={6}
                maxLength={16000}
                placeholder={tr('話し方、登場人物、映像の方針など')}
                value={rules}
                onChange={e => write(e.target.value)}
              />
            </Field>
          </>
        )}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}

function sectionMenu(e: React.MouseEvent, s: Section) {
  e.preventDefault()
  e.stopPropagation()
  const all = st.management.sections
  const visible = all.filter(v => v.archived === s.archived),
    idx = visible.indexOf(s)
  const go = (delta: number) => mutate('order', s.id, { index: all.indexOf(visible[idx + delta]) })
  const actions: Row[] = [
    ['セクション設定', () => st.show('section', s.id)],
    ['セクションの素材', () => showAssets(s.id)],
    ['セクションの記憶', () => st.show('memories', s.id)],
    ['セクションを複製', () => mutate('copy', s.id)],
  ]
  if (idx > 0) actions.push(['上へ移動', () => go(-1)])
  if (idx < visible.length - 1) actions.push(['下へ移動', () => go(1)])
  actions.push(
    [s.archived ? 'アーカイブを解除' : 'アーカイブ', () => mutate('archive', s.id)],
    ['セクションを削除', () => st.show('removeSection', s.id)],
  )
  st.menu(e.clientX, e.clientY, actions)
}
function showAssets(id: string) {
  st.assetSection = id
  st.assetProject = ''
  st.assetScope = 'section'
  st.goto('assets')
}
export function ProjectGroups({
  list,
  filter,
  grid,
  search,
  children,
}: {
  list: Project[]
  filter: string
  grid: boolean
  search: boolean
  children: (d: Project) => React.ReactNode
}) {
  const u = useStudio(),
    m = u.management
  const [over, hover] = useState<string>()
  const groups = [...m.sections, undefined]
    .map(s => {
      const key = s?.id || ''
      const docs = list.filter(d => (m.membership[d.id] || '') === key)
      return { key, s, docs }
    })
    .filter(
      ({ key, s, docs }) =>
        (u.sectionFilter === 'all' || u.sectionFilter === key) &&
        (docs.length ||
          (!search && ((filter === 'active' && !s?.archived) || (filter === 'archive' && s?.archived)))),
    )
  if (!groups.length) return <p className="emptyGroup">{tr('一致するプロジェクトがありません')}</p>
  return (
    <div className="scroll projects">
      {groups.map(({ key, s, docs }) => {
        const Icon = s ? art[s.icon] : Film
        const collapsed = s?.collapsed && !search
        return (
          <section
            key={key}
            className={cx('projectGroup', over === key && 'dragTarget')}
            data-section={key}
            onDragOver={e => {
              if (!s?.archived && e.dataTransfer.types.includes(moveType)) {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                hover(key)
                const view = e.currentTarget.parentElement!,
                  r = view.getBoundingClientRect()
                if (e.clientY < r.top + 40) view.scrollTop -= 18
                if (e.clientY > r.bottom - 40) view.scrollTop += 18
              }
            }}
            onDragLeave={e => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) hover(undefined)
            }}
            onDrop={e => {
              if (!e.dataTransfer.types.includes(moveType)) return
              e.preventDefault()
              e.stopPropagation()
              hover(undefined)
              const p = e.dataTransfer.getData(moveType)
              if (!s?.archived && u.projects.some(d => d.id === p))
                void moveTo(p, key).catch(e => u.fail(String(e)))
            }}
            onDragEnd={() => hover(undefined)}
          >
            {(m.sections.length > 0 || docs.length === 0) && (
              <header onContextMenu={e => s && sectionMenu(e, s)}>
                <button
                  className="groupCaption"
                  disabled={!s || search}
                  aria-expanded={!collapsed}
                  onClick={() => s && mutate('collapse', key)}
                >
                  {s && (collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />)}
                  <Icon size={17} color={s?.color} />
                  <strong>{s?.name || tr('単発プロジェクト')}</strong>
                  <span>{docs.length}</span>
                  {s?.archived && <Archive size={14} />}
                </button>
                <span className="spacer" />
                {s && (
                  <>
                    <Btn
                      small
                      icon={LibraryBig}
                      label={tr('セクションの素材')}
                      onClick={() => showAssets(key)}
                    />
                    <Btn
                      small
                      icon={NotebookText}
                      label={tr('セクションの記憶')}
                      onClick={() => u.show('memories', key)}
                    />
                    <Btn
                      small
                      icon={Settings2}
                      label={tr('セクション設定')}
                      onClick={() => u.show('section', key)}
                    />
                  </>
                )}
                {filter === 'active' && (
                  <Btn
                    small
                    icon={Plus}
                    label={tr('ここにプロジェクトを作成')}
                    onClick={() => u.show('new', { section: key })}
                  />
                )}
                {s && (
                  <Btn
                    small
                    icon={Ellipsis}
                    label={tr('セクション操作')}
                    onClick={e => sectionMenu(e, s)}
                  />
                )}
              </header>
            )}
            {!collapsed && docs.length > 0 && (
              <div className={grid ? 'projectGrid' : 'projectList'}>{docs.map(children)}</div>
            )}
          </section>
        )
      })}
    </div>
  )
}
