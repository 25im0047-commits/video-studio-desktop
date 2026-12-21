import { assetLabel } from '../shared/management'
import { ProjectGroups, sectionOptions, dragProject } from './Sections'
import { Pin } from 'lucide-react'
import { ComparePlayer, Poster as HistoryPoster, CardEditor, type HistoryRow } from './ComparePlayer'
import { VersionComparison } from './History'
import { tr, optionsFor } from '../shared/locale'
import React, { useState, useEffect, useRef } from 'react'
import {
  Archive,
  Clapperboard,
  Copy,
  Ellipsis,
  Film,
  Folder,
  History,
  Layers3,
  LayoutGrid,
  List,
  LoaderCircle,
  Plus,
  Palette,
  Download,
} from 'lucide-react'
import { st, useStudio, call, type Row } from './state'
import { Btn, Color, Select, Field, Empty, Search, Toggle, Dialog, NumberBox, cx } from './common'
import {
  active,
  newSeq,
  clipSchema,
  parseProject,
  id,
  type Project,
  type Entry,
  size,
  date,
  duration,
  codeTime,
} from '../shared/model'
import { reframe } from '../shared/edit'

import { MotionDemo } from './Library'
const sizes = {
  '1920x1080': 'フルHD　16:9',
  '1280x720': 'HD　16:9',
  '3840x2160': '4K UHD　16:9',
  '1080x1920': '縦型　9:16',
  '1080x1080': '正方形　1:1',
  '1440x1080': '標準　4:3',
  '1080x1350': '縦型　4:5',
  '2560x1080': 'ワイド　64:27',
}
export type Res = { w: number; h: number; fps: number }
export function Resolution({ v, change }: { v: Res; change: (v: Partial<Res>) => void }) {
  const key = v.w + 'x' + v.h
  return (
    <>
      <Field name={tr('画面比率')}>
        <Select
          label={tr('画面比率')}
          value={Object.hasOwn(sizes, key) ? key : ''}
          options={{ '': tr('カスタム'), ...optionsFor(sizes) }}
          onChange={k => {
            if (k) {
              const [w, h] = k.split('x').map(Number)
              change({ w, h })
            }
          }}
        />
      </Field>
      <Field name={tr('解像度')}>
        <NumberBox
          label="W"
          min={16}
          max={8192}
          step={2}
          value={v.w}
          onChange={w => change({ w: Math.round(w) })}
        />{' '}
        ×{' '}
        <NumberBox
          label="H"
          min={16}
          max={8192}
          step={2}
          value={v.h}
          onChange={h => change({ h: Math.round(h) })}
        />
      </Field>
      <Field name={tr('フレームレート')}>
        <NumberBox label="FPS" min={1} max={240} value={v.fps} onChange={fps => change({ fps })} />
        <Select
          label={tr('FPS プリセット')}
          value={String(v.fps)}
          options={Object.fromEntries(
            [24, 25, 29.97, 30, 50, 59.94, 60, 120, v.fps].map(k => [k, k + ' fps']),
          )}
          onChange={k => change({ fps: +k })}
        />
      </Field>
    </>
  )
}
const titles: Record<string, string> = {
  new: '新規プロジェクト',
  newSeq: '新規シーケンス',
  seq: 'シーケンス名',
  project: 'プロジェクト設定',
  ratio: '別の比率で作成',
  removeSeq: 'シーケンスを削除',
  removeTrack: 'レイヤーを削除',
  marker: 'マーカー名',
  track: 'レイヤー名',
  rename: 'プロジェクト名を変更',
}
export function ProjectDialog() {
  const u = useStudio(),
    m = u.modal,
    meta = u.meta,
    creating = m === 'new',
    s = creating ? undefined : u.doc ? u.seq : undefined
  const [name, set] = useState<string>(
    creating
      ? meta?.name || tr('名称未設定')
      : m === 'newSeq'
        ? tr('シーケンス ') + (u.doc.sequences.length + 1)
        : m === 'project'
          ? u.doc.name
          : meta?.name || s?.name || '',
  )
  const [tags, setTags] = useState<string>((meta?.tags || u.doc?.tags || []).join('、'))
  const [res, change] = useState<Res>(
    m === 'ratio'
      ? { w: s!.w > s!.h ? 1080 : 1920, h: s!.w > s!.h ? 1920 : 1080, fps: s!.fps }
      : s || u.prefs,
  )
  const [mode, setMode] = useState('ai'),
    [brand, setBrand] = useState('')
  const [assist, setAssist] = useState(false),
    [section, setSection] = useState<string>(meta?.section || '')
  const removing = m.startsWith('remove'),
    basic = ['new', 'project', 'newSeq', 'ratio'].includes(m)
  const entries = (type: string) => u.library.entries.filter(e => e.type === type && !e.trash)
  const [busy, setBusy] = useState(false),
    [err, setErr] = useState('')
  const go = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    const title = name.trim().slice(0, 148),
      { w, h, fps } = res
    try {
      if (creating) {
        await u.create(title, w, h, fps, undefined, section)
        if (brand) u.edit((_, d) => (d.brand = brand), 'ブランド')
        if (mode === 'manual' && u.simple) u.changeMode(false)
        u.right = mode === 'ai' ? 'AI' : 'プロパティ'
        if (!u.simple) u.arrange({ hideRight: false })
        else u.bump()
        return
      }
      const labels = tags
        .split(/[,、]/)
        .map(v => v.trim().slice(0, 145))
        .filter(Boolean)
      if (m === 'rename') {
        await u.save(meta.id)
        const d = u.projects.find(p => p.id === meta.id)!
        const saved = await call('save', {
          doc: { ...d, name: title, tags: labels },
          reason: 'プロジェクト名',
        })
        u.replace(saved)
        u.show()
        return
      }
      u.edit((q, d) => {
        switch (m) {
          case 'project': {
            d.name = title
            d.tags = labels
            if (w !== q.w || h !== q.h || fps !== q.fps)
              Object.assign(q, { ...reframe(q, w, h, fps), id: q.id, name: q.name })
            break
          }
          case 'ratio':
          case 'newSeq': {
            const added = m === 'ratio' ? reframe(q, w, h, fps) : newSeq(w, h, fps, title)
            d.sequences.push(added)
            d.active = added.id
            break
          }
          case 'seq':
            q.name = title
            break
          case 'removeSeq':
            d.sequences = d.sequences.filter(t => t.id !== q.id)
            d.active = d.sequences[0].id
            break
          case 'removeTrack':
            q.clips = q.clips.filter(c => c.track !== meta.id)
            q.tracks = q.tracks.filter(t => t.id !== meta.id)
            break
          case 'track':
            q.tracks.find(t => t.id === meta.id)!.name = title
            break
          case 'marker':
            q.markers.find(v => v.f === meta.f)!.name = title
            break
        }
      }, titles[m])
      if (m === 'removeTrack') {
        u.selected = u.selected.filter(id => u.seq.clips.some(c => c.id === id))
        if (u.trackId === meta.id) u.trackId = u.first?.track || u.seq.tracks[0].id
        u.bump()
      }
      if (m === 'project' && s && s.fps !== fps) {
        u.stop()
        u.seek((u.head * fps) / s.fps)
      }
      if (m === 'newSeq' || m === 'ratio') {
        u.stop()
        u.selected = []
        u.trackId = u.seq.tracks[0].id
        u.seek(0)
        u.command('fit')
      }
      if (m === 'ratio') {
        u.safe = true
        if (assist)
          u.startChat(
            tr('今作った ') +
              w +
              '×' +
              h +
              tr(
                ' のシーケンスだけを調整してください。セーフエリア（上下左右10%）を目安に、文字と字幕の重なりや見切れを直し、商品の見せ方、カメラや余白、画像と動画の切り抜き位置をこの比率に合わせてください。内容、時間配分、音声は維持し、他のシーケンスには触れず、書き出しは待ってください。',
              ),
            [],
            'direct',
            'scene',
          )
      }
      u.show()
    } catch (e) {
      setErr(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      size="normal"
      title={tr(titles[m])}
      actions={
        <>
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn disabled={!name.trim() || busy} className={removing ? 'danger' : 'primary'} onClick={go}>
            {removing ? tr('削除') : creating || m === 'newSeq' || m === 'ratio' ? tr('作成') : tr('保存')}
          </Btn>
        </>
      }
    >
      {removing ? (
        <p>
          {u.prefs.language === 'en' ? 'Delete “' : '「'}
          {name}
          {tr('」と、その中のクリップを削除します。元の素材は残ります。')}
        </p>
      ) : (
        <div className="form">
          {m !== 'ratio' && (
            <Field name={tr('名前')}>
              <input
                autoFocus
                aria-label={tr('名前')}
                maxLength={148}
                value={name}
                onFocus={e => e.target.select()}
                onChange={e => set(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void go()
                }}
              />
            </Field>
          )}
          {['project', 'rename'].includes(m) && (
            <Field name={tr('タグ')}>
              <input
                value={tags}
                placeholder={tr('読点で区切る')}
                onChange={e => setTags(e.target.value)}
              />
            </Field>
          )}
          {creating && (
            <>
              {u.management.sections.some(v => !v.archived) && (
                <Field name={tr('セクション')}>
                  <Select
                    label={tr('セクション')}
                    value={section}
                    options={sectionOptions()}
                    onChange={setSection}
                  />
                </Field>
              )}
              <Field name={tr('開始方法')}>
                <div className="segment">
                  <Btn active={mode === 'manual'} onClick={() => setMode('manual')}>
                    {tr('手動編集')}
                  </Btn>
                  <Btn active={mode === 'ai'} onClick={() => setMode('ai')}>
                    {tr('AIと制作')}
                  </Btn>
                </div>
              </Field>
              {entries('brand').length > 0 && (
                <Field name={tr('ブランド')}>
                  <Select
                    value={brand}
                    options={{
                      '': tr('指定なし'),
                      ...Object.fromEntries(entries('brand').map(e => [e.id, e.name])),
                    }}
                    onChange={setBrand}
                  />
                </Field>
              )}
            </>
          )}
          {basic && <Resolution v={res} change={p => change({ ...res, ...p })} />}
          {m === 'ratio' && (
            <>
              <Field name={tr('構図の調整')}>
                <Toggle label={tr('AIへの依頼を準備')} value={assist} onChange={setAssist} />
                {tr('AIへの依頼を準備')}
              </Field>
              <p className="note">
                {tr('元のシーケンスを残し、新しい比率で複製します。')}
                {assist
                  ? tr('調整内容を確認してからAIチャットで送信してください。')
                  : tr('作成後にセーフエリアを表示します。')}
              </p>
            </>
          )}
        </div>
      )}
      {err && <p className="warn">{err}</p>}
    </Dialog>
  )
}
export function Poster({ d }: { d: Project }) {
  const [error, fail] = useState(false)
  return error || !st.data.posters?.includes(d.id) ? (
    <Clapperboard strokeWidth={1.1} size={38} />
  ) : (
    <img
      alt=""
      draggable={false}
      src={'studio://app/poster/' + d.id + '?v=' + d.updated}
      onError={() => fail(true)}
    />
  )
}
export async function copyProject(d: Project) {
  await st.save(d.id)
  const saved = await call('fork', {
    doc: st.projects.find(p => p.id === d.id),
    name: d.name + ' のコピー',
  })
  st.replace(saved)
  st.open(saved.id)
}
type Info = ReturnType<import('../main/store').Store['projectInfo']>
export function ProjectInfo() {
  const u = useStudio(),
    key = u.meta as string,
    d = u.projects.find(p => p.id === key)!
  const [stats, store] = useState<Info>()
  useEffect(() => {
    let live = true
    u.save(key)
      .then(() => call<Info>('projectInfo', key))
      .then(data => {
        if (live) store(data)
      })
      .catch(u.fail)
    return () => {
      live = false
    }
  }, [key])
  const when = (n: number) => new Date(n).toLocaleString(u.prefs.language === 'en' ? 'en-US' : 'ja-JP')
  return (
    <Dialog
      title={tr('プロジェクト情報')}
      size="projectDetails"
      actions={
        <>
          <Btn icon={Folder} onClick={() => call('find', { project: d.id })}>
            Finder
          </Btn>
          <span className="spacer" />
          <Btn onClick={() => u.show('rename', d)}>{tr('名前・タグを変更')}</Btn>
          <Btn className="primary" onClick={() => u.show()}>
            {tr('完了')}
          </Btn>
        </>
      }
    >
      <div className="facts">
        <header>
          <div className="poster">
            <Poster d={d} />
          </div>
          <div>
            <h3>{d.name}</h3>
            {d.tags.length > 0 && <p>{d.tags.join(' / ')}</p>}
            <small>
              v{d.rev}　·　{d.sequences.length} {tr('シーケンス')}
            </small>
          </div>
        </header>
        <div className="between">
          <span>{tr('作成日時')}</span>
          <time>{when(d.created)}</time>
        </div>
        <div className="between">
          <span>{tr('最終更新日時')}</span>
          <time>{when(d.updated)}</time>
        </div>
        <div className="detailsList">
          {d.sequences.map(s => (
            <div className="between" key={s.id}>
              <b className="truncate">{s.name}</b>
              <small>
                {s.w} × {s.h}　{s.fps} fps
              </small>
              <code>{codeTime(duration(s), s.fps)}</code>
            </div>
          ))}
        </div>
        {stats ? (
          <>
            <div className="between">
              <span>
                {tr('編集データと履歴')} ({stats.versions})
              </span>
              <code>{size(stats.projectBytes)}</code>
            </div>
            <div className="between">
              <span>{tr('バックアップ')}</span>
              <code>{size(stats.backupBytes)}</code>
            </div>
            <div className="between">
              <span>{tr('書き出し')}</span>
              <code>{size(stats.exportBytes)}</code>
            </div>
            <details>
              <summary>
                {tr('参照中の素材')} ({stats.sources.length})　{size(stats.assetBytes)}
              </summary>
              <small>
                {tr('関連ファイルと再生用データを含みます。ほかのプロジェクトと共有できます。')}
              </small>
              {stats.sources.map(k => {
                const source = u.data.book.assets[k]
                if (!source) return null
                const file = assetLabel(u.management, source, d.id)
                return (
                  <Btn key={k} onClick={() => u.show('asset', { id: k, project: d.id })}>
                    <span className="truncate">{file.name}</span>
                    <code>{size(file.bytes)}</code>
                  </Btn>
                )
              })}
            </details>
            {stats.missing > 0 && (
              <p className="warn">
                {tr('見つからない素材')}　{stats.missing}
              </p>
            )}
          </>
        ) : (
          <LoaderCircle className="spin" size={17} />
        )}
      </div>
    </Dialog>
  )
}
export function projectMenu(ev: React.MouseEvent, d: Project) {
  ev.preventDefault()
  ev.stopPropagation()
  const change = async (status: Project['status']) => {
    await st.save(d.id)
    if (st.tabs.includes(d.id)) await st.closeTab(d.id)
    const live = st.projects.find(p => p.id === d.id)
    const result = await call('save', { doc: { ...live, status }, reason: 'プロジェクト整理' })
    st.replace(result)
    st.goto('home')
    st.notice(
      status === 'trash'
        ? tr('ゴミ箱に移しました')
        : status === 'archive'
          ? tr('アーカイブしました')
          : tr('復元しました'),
    )
    if (status === 'archive') await call('archiveClean', [d.id])
  }
  const action: Row[] = [
    ['プロジェクト情報', () => st.show('info', d.id)],
    ['プロジェクトを移動', () => st.show('moveSection', d.id)],
    ['制作記録', () => st.show('records', d.id)],
    ['複製', () => copyProject(d)],
    ['名前・タグを変更', () => st.show('rename', d)],

    ['Finderで表示', () => call('find', { project: d.id })],
  ]
  if (d.status !== 'active') action.unshift(['復元', () => change('active')])
  else action.push(['アーカイブ', () => change('archive')])
  if (d.status !== 'trash') action.push(['ゴミ箱に移す', () => change('trash')])
  st.menu(ev.clientX, ev.clientY, action)
}
export function Projects() {
  const u = useStudio(),
    [q, set] = useState(''),
    [filter, show] = useState('active'),
    [sort, order] = useState('updated'),
    [grid, toggle] = useState(localStorage.getItem('projectGrid') !== '0')
  const m = u.management
  const archived = new Set(m.sections.filter(s => s.archived).map(s => s.id))
  const list = u.projects
    .filter(d => {
      const status = d.status === 'active' && archived.has(m.membership[d.id]) ? 'archive' : d.status
      return status === filter && (d.name + ' ' + d.tags.join(' ')).toLowerCase().includes(q.toLowerCase())
    })
    .sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, u.prefs.language)
        : sort === 'created'
          ? b.created - a.created
          : b.updated - a.updated,
    )
  const setGrid = (v: boolean) => {
    toggle(v)
    localStorage.setItem('projectGrid', v ? '1' : '0')
  }
  const create = (
    <Btn icon={Plus} className="primary" onClick={() => u.show('new')}>
      {tr('新規プロジェクト')}
    </Btn>
  )
  return (
    <div className="column">
      <div className={cx('projectTools', m.sections.length && 'groupFilter')}>
        <div className="segment">
          {Object.entries({ active: tr('すべて'), archive: tr('アーカイブ'), trash: tr('ゴミ箱') }).map(
            ([k, t]) => (
              <Btn
                key={k}
                active={filter === k}
                onClick={() => {
                  u.sectionFilter = 'all'
                  show(k)
                  u.bump()
                }}
              >
                {t}
              </Btn>
            ),
          )}
        </div>
        <span className="spacer" />
        {m.sections.length > 0 && (
          <Select
            label={tr('セクションで絞り込む')}
            value={u.sectionFilter}
            options={{ all: tr('すべての所属'), ...sectionOptions(undefined, filter !== 'active') }}
            onChange={v => {
              u.sectionFilter = v
              u.bump()
            }}
          />
        )}
        <Search q={q} set={set} placeholder={tr('名前・タグで検索')} />
        <Select
          label={tr('並び順')}
          value={sort}
          options={{ updated: tr('更新日'), created: tr('作成日'), name: tr('名前') }}
          onChange={order}
        />
        <div className="segment">
          <Btn label={tr('グリッド')} icon={LayoutGrid} active={grid} onClick={() => setGrid(true)} />
          <Btn label={tr('リスト')} icon={List} active={!grid} onClick={() => setGrid(false)} />
        </div>
      </div>
      {!list.length &&
      (q ||
        !m.sections.some(s => (filter === 'archive' ? s.archived : filter === 'active' && !s.archived))) ? (
        <Empty
          title={
            q
              ? tr('一致するプロジェクトがありません')
              : filter === 'active'
                ? tr('最初の映像を作りましょう')
                : tr('ここには何もありません')
          }
          icon={Film}
        >
          {!q && filter === 'active' && create}
        </Empty>
      ) : (
        <ProjectGroups list={list} filter={filter} grid={grid} search={!!q}>
          {d => {
            const s = active(d)
            return (
              <article
                key={d.id}
                draggable
                onDragStart={e => dragProject(e, d.id)}
                className="project"
                data-project={d.id}
                onContextMenu={e => projectMenu(e, d)}
              >
                <button onClick={e => (d.status === 'active' ? u.open(d.id) : projectMenu(e, d))}>
                  <div className="poster">
                    <Poster d={d} />
                    {duration(s) > 0 && <code>{codeTime(duration(s), s.fps).slice(3, 8)}</code>}
                  </div>
                  <div className="pInfo">
                    <strong title={d.name}>{d.name}</strong>
                    <small>
                      {date(d.updated)}　{grid ? '' : s.w + ' × ' + s.h + '　'}
                      {s.fps} fps
                    </small>
                  </div>
                </button>
                <Btn icon={Ellipsis} label={tr('プロジェクト操作')} onClick={e => projectMenu(e, d)} />
              </article>
            )
          }}
        </ProjectGroups>
      )}
    </div>
  )
}
const entryLabels: Record<string, string> = {
  template: 'テンプレート',
  preset: '演出',
  brand: 'ブランド',
  material: 'マテリアル',
}
export function EntryDialog() {
  const u = useStudio(),
    type = u.modal,
    e: Entry | undefined = u.meta?.type === type ? u.meta : undefined
  const [name, set] = useState<string>(
    e?.name ||
      u.meta?.name ||
      tr('新しい') + (u.prefs.language === 'en' ? ' ' : '') + tr(entryLabels[type]),
  )
  const [data, edit] = useState<any>(e?.data || u.meta || { color: '#7563f7' }),
    [version, pick] = useState(e?.version),
    [err, fail] = useState('')
  const update = (k: string, v: string) => edit({ ...data, [k]: v })
  const save = async (clone = false) => {
    try {
      if (type === 'preset') clipSchema.parse(data)
      if (type === 'template') parseProject(data, new Set(Object.keys(u.assets)))
      const entry =
        type === 'preset' && !e && u.doc
          ? { ...data, sourceLayout: { w: u.seq.w, h: u.seq.h, fps: u.seq.fps } }
          : data
      const result = await call('entry', {
        type,
        name: name.trim(),
        data: entry,
        id: (!clone && e?.id) || id(),
      })
      if (type === 'brand' && u.doc && u.page === 'editor')
        u.edit((_, d) => (d.brand = result.id), 'ブランド')
      u.show()
      u.notice(tr(entryLabels[type]) + tr('を保存しました'))
    } catch (e) {
      fail(String(e))
    }
  }
  return (
    <Dialog
      title={tr(entryLabels[type]) + (e ? tr('の編集') : tr('を登録'))}
      actions={
        <>
          {e && (
            <>
              <Btn icon={Download} onClick={() => call('exportEntry', e.id)}>
                JSON
              </Btn>
              <Btn icon={Copy} onClick={() => save(true)}>
                {tr('複製')}
              </Btn>
            </>
          )}
          <span className="spacer" />
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn className="primary" disabled={!name.trim()} onClick={() => save()}>
            {tr('保存')}
          </Btn>
        </>
      }
    >
      <div className="form">
        {type === 'preset' && (
          <div className="samplePlayer">
            <MotionDemo template={data} large />
          </div>
        )}
        {type === 'material' && (
          <div className="samplePlayer">
            <MotionDemo material={data} large />
          </div>
        )}
        <Field name={tr('名前')}>
          <input value={name} autoFocus maxLength={140} onChange={ev => set(ev.target.value)} />
        </Field>
        {e && e.version > 1 && (
          <Field name={tr('保存した版')}>
            <Select
              value={String(version)}
              options={Object.fromEntries(
                Array.from({ length: e.version }, (_, i) => [i + 1, 'v' + (i + 1)]),
              )}
              onChange={async v => {
                const prev = await call('oldEntry', { id: e.id, version: Number(v) })
                if (prev) {
                  pick(+v)
                  set(prev.name)
                  edit(prev.data)
                }
              }}
            />
          </Field>
        )}
        {type === 'preset' && (
          <>
            <Field name={tr('種類')}>{data.kind}</Field>
            {data.code && (
              <Field name={tr('コード')}>
                <textarea
                  spellCheck={false}
                  className="mono"
                  rows={5}
                  value={data.code}
                  onChange={ev => edit({ ...data, code: ev.target.value })}
                />
              </Field>
            )}
            <Field name={tr('タグ')}>
              <input
                value={String(data.p.libraryTags || '')}
                onChange={ev => edit({ ...data, p: { ...data.p, libraryTags: ev.target.value } })}
              />
            </Field>
          </>
        )}
        {['brand', 'material'].includes(type) && (
          <Field name={tr('基本色')}>
            <Color value={data.color || '#ffffff'} onChange={v => update('color', v)} />
          </Field>
        )}
        {type === 'material' &&
          (['roughness', 'metalness', 'emission'] as const).map((k, i) => (
            <Field name={[tr('粗さ'), tr('金属度'), tr('発光')][i]} key={k}>
              <NumberBox
                min={0}
                max={i === 2 ? 8 : 1}
                step={0.05}
                value={Number(data[k] || 0)}
                onChange={v => edit({ ...data, [k]: v })}
              />
            </Field>
          ))}
        {type === 'brand' && (
          <>
            {Object.entries({
              colors: tr('補助色'),
              font: tr('書体'),
              copy: tr('コピー'),
              style: tr('演出の好み'),
              rules: tr('ガイドライン'),
            }).map(([k, t]) => (
              <Field name={t} key={k}>
                <input value={data[k] || ''} onChange={ev => update(k, ev.target.value)} />
              </Field>
            ))}
            {Object.entries({
              logo: [tr('ロゴ'), 'image'],
              product: [tr('商品画像'), 'image'],
              model: [tr('3Dモデル'), 'model'],
              music: ['BGM', 'audio'],
              intro: [tr('イントロ'), 'video'],
              outro: [tr('アウトロ'), 'video'],
            }).map(([k, [label, kind]]) => (
              <Field name={label} key={k}>
                <Select
                  value={data[k] || ''}
                  options={{
                    '': tr('指定なし'),
                    ...Object.fromEntries(
                      u
                        .picker()
                        .filter(a => a.kind === kind)
                        .map(a => [a.id, a.name]),
                    ),
                  }}
                  onChange={v => update(k, v)}
                />
              </Field>
            ))}
          </>
        )}
        {err && <p className="warn">{err}</p>}
      </div>
    </Dialog>
  )
}
export function Entries({ type }: { type: 'template' | 'brand' }) {
  const u = useStudio(),
    [q, set] = useState(''),
    [hidden, toggle] = useState(false)
  const list = u.library.entries.filter(
    e => e.type === type && e.name.toLowerCase().includes(q.toLowerCase()) && !!e.trash === hidden,
  )
  return (
    <div className="column">
      <div className="projectTools">
        <Search q={q} set={set} />
        <span className="spacer" />
        <Btn active={hidden} icon={Archive} onClick={() => toggle(!hidden)}>
          {tr('非表示')}
        </Btn>
        <Btn icon={Plus} onClick={() => u.show('extension')}>
          {tr('JSONから追加')}
        </Btn>
        {type === 'brand' && (
          <Btn icon={Plus} className="primary" onClick={() => u.show(type)}>
            {tr('新規ブランド')}
          </Btn>
        )}
      </div>
      {list.length ? (
        <div className="scroll">
          {list.map(e => (
            <div key={e.id} className="entryRow">
              {type === 'brand' ? (
                <span className="palette" style={{ backgroundColor: e.data.color }} />
              ) : (
                <Film size={20} />
              )}
              <strong>{e.name}</strong>
              <small>
                v{e.version}　{date(e.date)}
              </small>
              <div className="spacer" />
              <Btn onClick={() => call('entry', { ...e, trash: !hidden })}>
                {hidden ? tr('再表示') : tr('非表示')}
              </Btn>
              <Btn onClick={() => u.show(type, e)}>{tr('編集')}</Btn>
              {type === 'template' && <Btn onClick={() => u.show('new', e)}>{tr('この構成で作成')}</Btn>}
            </div>
          ))}
        </div>
      ) : (
        <Empty
          title={tr(entryLabels[type]) + tr('はありません')}
          icon={type === 'brand' ? Palette : Layers3}
        >
          {type === 'template' && <small>{tr('プロジェクトのメニューから登録できます')}</small>}
        </Empty>
      )}
    </div>
  )
}
export function Versions() {
  const u = useStudio(),
    d = u.doc
  const [versions, set] = useState<HistoryRow[]>([])
  const [opposite, pair] = useState<Project>(),
    [other, setOther] = useState(''),
    [parent, origin] = useState(''),
    [notice, explain] = useState('')
  const otherToken = useRef(0)
  const compare = async (v: string) => {
    const ticket = ++otherToken.current
    setOther(v)
    pair(undefined)
    if (!v) return
    try {
      const p = await call<Project>('version', { key: d.id, id: v })
      if (ticket === otherToken.current) pair(p)
    } catch (e) {
      if (ticket === otherToken.current) {
        setOther('')
        fail(String(e))
      }
    }
  }

  const [chosen, choose] = useState<Project>(),
    [key, select] = useState(''),
    [loaded, load] = useState(false)
  const [busy, lock] = useState(false),
    [error, fail] = useState('')
  const info = versions.find(x => x.id === key),
    second = other ? versions.find(x => x.id === other) : versions.find(x => x.rev === d.rev)
  const refresh = async () => {
    const data = await call<ReturnType<typeof import('../main/versions').timeline>>('versionList', d.id)
    set(data.rows)
    origin(data.source || '')
    if (data.missing) explain('一部の履歴を検証できません。ストレージの診断を確認してください。')
    return data.rows
  }
  const request = useRef(0)
  const pick = async (k: string) => {
    const token = ++request.current
    select(k)
    choose(undefined)
    fail('')
    try {
      const doc = await call<Project>('version', { id: k, key: d.id })
      if (token !== request.current) return
      if (doc.id !== d.id) throw Error(tr('このプロジェクトの履歴ではありません'))
      choose(doc)
    } catch (e) {
      if (token === request.current) fail(String(e))
    }
  }
  const reload = async () => {
    load(false)
    choose(undefined)
    fail('')
    const token = ++request.current
    try {
      await u.save(d.id)
      const list = await refresh()
      await compare('')
      if (token !== request.current) return
      load(true)
      if (list[0]) await pick(list[0].id)
    } catch (e) {
      if (token === request.current) fail(String(e))
    }
  }
  useEffect(() => {
    u.stop()
    void reload()
    return () => {
      ++request.current
    }
  }, [d.id])
  const work = async (fn: () => Promise<void>) => {
    if (busy) return
    lock(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  const restore = () =>
    work(async () => {
      if (!chosen) return
      await u.save(d.id)
      if (u.current !== d.id || u.doc.rev !== d.rev || chosen.id !== d.id)
        throw Error(tr('版が変わったため操作を中止しました'))
      await call('snapshot', d.id)
      if (u.modal !== 'history' || u.current !== d.id || u.doc.rev !== d.rev || u.history.dirty)
        throw Error(tr('版が変わったため操作を中止しました'))
      u.commit(
        u.doc,
        { ...chosen, id: d.id, rev: u.doc.rev, created: d.created, status: 'active' },
        '履歴を復元',
      )
      await u.save(d.id, '以前の版から復元')
      if (u.current === d.id) {
        u.show()
        u.open(d.id)
      }
    })
  return (
    <Dialog
      title={tr('バージョン履歴') + '　' + d.name + (parent ? '　／　' + parent + ' から分岐' : '')}
      size="wideDialog"
      close={() => {
        if (!busy) u.show()
      }}
      actions={
        <>
          <Btn
            disabled={busy || !versions.length}
            onClick={() =>
              work(async () => {
                const count = await call<number>('historyCleanup', d.id)
                explain(count ? count + '件を移動しました' : '移動した履歴はありません')
                await reload()
              })
            }
          >
            {tr('古い履歴を整理')}
          </Btn>
          <Btn
            icon={Pin}
            active={u.management.pinnedVersions.includes(key)}
            disabled={busy || !chosen}
            onClick={() =>
              work(async () => {
                u.data.management = await call('pin', {
                  kind: 'version',
                  key,
                  enabled: !u.management.pinnedVersions.includes(key),
                })
                u.bump()
              })
            }
          >
            {tr(u.management.pinnedVersions.includes(key) ? '保護を解除' : 'この版を保護')}
          </Btn>
          <Btn
            disabled={busy}
            onClick={() =>
              work(async () => {
                await u.manual()
                await reload()
              })
            }
          >
            現在の版を保存
          </Btn>
          <span className="spacer" />
          <Btn
            disabled={busy || !chosen}
            onClick={() =>
              chosen &&
              work(async () => {
                const copy = await call<Project>('versionBranch', { key: d.id, id: key })
                u.replace(copy)
                u.show()
                u.open(copy.id)
              })
            }
          >
            {tr('別案で開く')}
          </Btn>
          <Btn className="primary" disabled={busy || !chosen} onClick={restore}>
            {tr('この版を復元')}
          </Btn>
        </>
      }
    >
      <div className="versionGrid visualHistory">
        <aside className="scroll">
          {versions.map(v => (
            <Btn key={v.id} disabled={busy} active={key === v.id} onClick={() => void pick(v.id)}>
              <HistoryPoster project={d.id} item={v} />
              <span>
                <small>
                  <strong>v{String(v.rev).padStart(2, '0')}</strong>　{v.ai ? 'AI編集' : '手動'}{' '}
                  {v.rev === d.rev ? '・現在' : ''} {v.final ? '・完成版' : ''}{' '}
                  {u.management.pinnedVersions.includes(v.id) && <Pin size={12} />}
                </small>
                <b title={v.summary}>{v.title || v.summary}</b>
                {v.title && <small>{v.summary}</small>}
                <small>{date(v.time)}</small>
                <small>
                  {v.quality}　+{size(v.bytes)}{' '}
                  {v.base ? '差分' : v.auto ? '自動保存' : v.reason === '手動保存' ? '手動保存' : '保存版'}
                </small>
              </span>
            </Btn>
          ))}
        </aside>
        <div key={key} className="scroll">
          {error && <p className="warn">{error}</p>}
          {notice && <small>{notice}</small>}
          {chosen && info ? (
            <>
              <div className="vCompareHead">
                <div>
                  <b>
                    A　v{chosen.rev}　{info.quality}
                  </b>
                  {info.report && (
                    <details>
                      <summary>確認結果</summary>
                      {info.report}
                    </details>
                  )}
                </div>
                <div>
                  <Select
                    label="比較する版"
                    value={other}
                    options={{
                      '': 'B　現在 v' + d.rev,
                      ...Object.fromEntries(
                        versions.map(v => [v.id, 'B　v' + v.rev + ' ' + (v.title || v.summary)]),
                      ),
                    }}
                    onChange={v => void compare(v)}
                  />
                  <details>
                    <summary>
                      {second?.quality ||
                        u.data.jobs.find(j => j.project === d.id && j.rev === d.rev)?.review?.status ||
                        '未確認'}
                    </summary>
                    {second?.report ||
                      (!other &&
                        u.data.jobs.find(j => j.project === d.id && j.rev === d.rev)?.review?.summary) ||
                      '確認結果なし'}
                  </details>
                </div>
              </div>
              {(!other || opposite) && (
                <ComparePlayer key={key + other + d.rev} a={chosen} b={opposite || d} />
              )}
              <CardEditor
                v={info}
                save={value =>
                  void work(async () => {
                    await call('versionMark', { key: d.id, id: key, value })
                    await refresh()
                  })
                }
              />
              <VersionComparison previous={chosen} current={opposite || d} />
            </>
          ) : (
            !error && (
              <Empty
                icon={History}
                title={loaded && !versions.length ? tr('過去の版はありません') : tr('読み込み中')}
              />
            )
          )}
        </div>
      </div>
    </Dialog>
  )
}
