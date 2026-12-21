import type { LibraryView } from '../shared/management'
import { AssetScopeBar, ScopeBadge, openSharing, presented, saveAsset } from './Sharing'
import { tr, optionsFor } from '../shared/locale'
import { useState, useEffect, useRef } from 'react'
import {
  FolderOpen,
  Image,
  Film,
  AudioLines,
  Upload,
  Type,
  Box,
  File,
  Star,
  Plus,
  Music2,
  Shapes,
  Sparkles,
  Subtitles,
  Mic,
  Globe,
  Folder,
  SlidersHorizontal,
  Braces,
  WandSparkles,
  LibraryBig,
  Camera,
  Sun,
} from 'lucide-react'
import { useStudio, call, st } from './state'
import { Btn, Dialog, Field, Select, Search as Query, Wave, Empty, cx, setDrag, drop } from './common'
import { type Asset, type Entry, id, type Values, media, size, refs, dependencyIds } from '../shared/model'
import { fxLabels, intro } from '../render/effects'
import { paintMaterial, resolvePreset } from '../shared/edit'
import { materials } from '../render/stage'
import { MotionDemo, Sample } from './Sample'
export { MotionDemo }
const kinds: Record<string, string> = {
  image: '画像',
  video: '動画',
  audio: '音声',
  model: '3D',
  srt: '字幕',
  font: 'フォント',
  texture: '環境',
  file: 'ファイル',
}
const icons = {
  image: Image,
  video: Film,
  audio: AudioLines,
  model: Box,
  texture: Sun,
  srt: Subtitles,
  font: Type,
  file: File,
}
export const tabs = ['素材', 'テキスト', '演出', '音声', '3D', '保存済み']
export function Library() {
  const u = useStudio()
  return (
    <div className="library">
      <div className="libTabs">
        {tabs.map((name, i) => (
          <Btn
            key={name}
            label={tr(name)}
            active={u.left === name}
            icon={[LibraryBig, Type, WandSparkles, AudioLines, Box, Star][i]}
            onClick={() => {
              u.left = name
              u.bump()
            }}
          >
            {tr(name)}
          </Btn>
        ))}
      </div>
      <div className="libContent">
        {u.left === '素材' ? (
          <Assets />
        ) : u.left === '3D' ? (
          <Models />
        ) : u.left === '音声' ? (
          <>
            <div className="libActions">
              <Btn icon={Music2} onClick={() => u.show('music')}>
                {tr('音楽・効果音')}
              </Btn>
              <Btn icon={Mic} onClick={() => u.show('speech')}>
                {tr('読み上げ')}
              </Btn>
            </div>
            <Assets kind="audio" />
          </>
        ) : u.left === 'テキスト' ? (
          <Texts />
        ) : (
          <Effects saved={u.left === '保存済み'} />
        )}
      </div>
    </div>
  )
}
function Texts() {
  const u = useStudio()
  return (
    <div className="scroll panelPad">
      <Btn icon={Plus} className="primary wide" onClick={() => u.add('text')}>
        {tr('テキストを追加')}
      </Btn>
      <div className="row split2">
        <Btn icon={Subtitles} onClick={() => u.add('subtitle')}>
          {tr('字幕')}
        </Btn>
        <Btn icon={Shapes} onClick={() => u.add('shape')}>
          {tr('図形')}
        </Btn>
      </div>
      <h4>{tr('スタイル')}</h4>
      {[
        [tr('見出し'), 'Hiragino Sans', 800],
        [tr('明朝体'), 'Hiragino Mincho ProN', 600],
        ['Editorial', 'Georgia', 400],
        ['DISPLAY', 'Impact', 800],
        ['Outline', 'Helvetica Neue', 800],
        ['Kinetic', 'Avenir Next', 800],
      ].map(([name, font, weight], i) => {
        const p = {
          text: name,
          font,
          weight,
          outline: i === 4 ? 6 : 0,
          stroke: '#9882ff',
          fx: i === 5 ? 'kinetic' : '',
          color: '#ffffff',
          size: Math.round(Math.min(u.seq.w, u.seq.h) * 0.12),
        }
        return (
          <button
            draggable
            onDragStart={e => setDrag(e, { kind: 'text', p })}
            key={name}
            className="styleDemo"
            style={{
              fontFamily: String(font),
              fontWeight: Number(weight),
              WebkitTextStroke: i === 4 ? '1px var(--accent)' : '',
            }}
            onClick={() => u.add('text', undefined, undefined, undefined, p)}
          >
            {name}
          </button>
        )
      })}
      <h4>{tr('字幕')}</h4>
      <Btn className="wide" onClick={() => u.show('captions')}>
        {tr('自動字幕・SRT 読み込み')}
      </Btn>
      <Btn
        className="wide"
        disabled={!u.seq.clips.some(c => c.kind === 'subtitle')}
        onClick={async () => {
          await u.save()
          await call('writeSrt', u.current)
        }}
      >
        {tr('SRTを書き出す')}
      </Btn>
    </div>
  )
}
export function Assets({ large = false, kind = '' }: { large?: boolean; kind?: string }) {
  const u = useStudio(),
    [q, setQ] = useState(''),
    [filter, setFilter] = useState(kind),
    [star, setStar] = useState(false),
    [folder, setFolder] = useState(''),
    [scroll, setScroll] = useState(0),
    wrap = useRef<HTMLDivElement>(null)
  const [dims, resize] = useState([260, 600])
  const view = u.view
  const [selected, choose] = useState<string[]>([]),
    [selecting, select] = useState(false)
  const all = u.browse(view).sort((a, b) => b.date - a.date),
    folders = Array.from(new Set(all.map(a => a.folder).filter(Boolean))) as string[]
  const items = all.filter(
    a =>
      (!filter || a.kind === filter) &&
      (!star || a.star) &&
      (!folder || folder === a.folder) &&
      [a.name, a.tags, a.folder, a.author, a.license].join(' ').toLowerCase().includes(q.toLowerCase()),
  )
  const cols = Math.max(large ? 2 : 1, Math.floor((dims[0] - 12) / (large ? 190 : 112))),
    row = (((dims[0] - 24 - (cols - 1) * 10) / cols) * 9) / 16 + 53
  const start = Math.max(0, Math.floor(scroll / row) - 2) * cols,
    stop = (Math.ceil((scroll + dims[1]) / row) + 2) * cols
  useEffect(() => {
    const d = wrap.current!,
      ro = new ResizeObserver(() => resize([d.clientWidth, d.clientHeight]))
    ro.observe(d)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (wrap.current) wrap.current.scrollTop = 0
    setScroll(0)
    choose([])
  }, [q, filter, star, folder, view.scope, view.project, view.section])
  useEffect(() => {
    setFolder('')
    select(false)
  }, [view.scope, view.project, view.section])
  useEffect(() => {
    if (!u.modal) {
      select(false)
      choose([])
    }
  }, [u.modal])
  return (
    <div
      className={cx('assetBrowser', large && 'largeAssets')}
      onDrop={e => void drop(e)}
      onDragOver={e => e.preventDefault()}
    >
      <AssetScopeBar
        large={large}
        selecting={selecting}
        select={select}
        selected={selected}
        set={choose}
        ids={items.map(a => a.id)}
      />
      {!kind && (
        <div className="libActions">
          <Btn className="import" icon={Upload} onClick={() => u.import()}>
            {tr('読み込む')}
          </Btn>
          <Btn label={tr('外部素材を探す')} icon={Globe} onClick={() => u.show('web')} />
          <Btn icon={Sparkles} label={tr('AIで画像を生成')} onClick={() => u.show('image')} />
        </div>
      )}
      <div className="assetFilters">
        <Query q={q} set={setQ} placeholder={tr('素材を検索')} />
        <Btn icon={Star} label={tr('お気に入り')} active={star} onClick={() => setStar(!star)} />
      </div>
      <div className="assetFilters secondary">
        {!kind && (
          <Select
            label={tr('素材の種類')}
            value={filter}
            options={{ '': tr('すべて'), ...optionsFor(kinds) }}
            onChange={setFilter}
          />
        )}
        <Select
          label={tr('フォルダ')}
          value={folder}
          options={{ '': tr('全フォルダ'), ...Object.fromEntries(folders.map(v => [v, v])) }}
          onChange={setFolder}
        />
        <small>
          {items.length} {tr('件')}
        </small>
      </div>
      <div className="assetScroll scroll" ref={wrap} onScroll={e => setScroll(e.currentTarget.scrollTop)}>
        {!items.length ? (
          <Empty
            icon={FolderOpen}
            title={all.length ? tr('該当する素材がありません') : tr('ここに素材をドロップ')}
          >
            <Btn onClick={() => u.import()}>{tr('ファイルを選択')}</Btn>
          </Empty>
        ) : (
          <div style={{ position: 'relative', height: Math.ceil(items.length / cols) * row + 12 }}>
            <div
              className="assetGrid"
              style={{
                position: 'absolute',
                top: (start / cols) * row,
                left: 12,
                right: 12,
                gridTemplateColumns: 'repeat(' + cols + ',minmax(0,1fr))',
                gridAutoRows: row,
              }}
            >
              {items.slice(start, stop).map(a => (
                <AssetTile
                  key={a.id}
                  a={a}
                  large={large}
                  selecting={selecting}
                  selected={selected.includes(a.id)}
                  toggle={() => {
                    select(true)
                    choose(selected.includes(a.id) ? selected.filter(v => v !== a.id) : [...selected, a.id])
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
function AssetTile({
  a,
  large,
  selecting,
  selected,
  toggle,
}: {
  a: Asset
  large: boolean
  selecting: boolean
  selected: boolean
  toggle: () => void
}) {
  const u = st,
    Icon = icons[a.kind]
  const add = () => u.addAsset(a)
  return (
    <div
      className={cx('assetTile', selected && 'selected')}
      data-asset={a.id}
      role={selecting ? 'checkbox' : 'button'}
      aria-checked={selecting ? selected : undefined}
      aria-label={a.name}
      title={a.name}
      tabIndex={0}
      draggable
      onDragStart={e => setDrag(e, { asset: a.id })}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (selecting) toggle()
          else u.show('asset', a.id)
        }
      }}
      onClick={e => (selecting || e.metaKey || e.shiftKey ? toggle() : u.show('asset', a.id))}
      onContextMenu={e => {
        e.preventDefault()
        u.menu(e.clientX, e.clientY, [
          [tr('詳細'), () => u.show('asset', a.id)],
          ...(!a.thumb && (a.kind === 'video' || a.kind === 'image')
            ? [
                [
                  tr('サムネイルを再作成'),
                  () => u.work(tr('サムネイルを作成中'), () => call('thumb', a.id)),
                ] as [string, () => unknown],
              ]
            : []),
          [tr('共有範囲'), () => openSharing([a.id])],
          [tr('タイムラインに追加'), add, !u.doc || large],
          [tr('Finderで表示'), () => call('find', { asset: a.id })],
          [
            a.star ? tr('お気に入り解除') : tr('お気に入りに追加'),
            () => saveAsset({ ...a, star: !a.star }, u.view),
          ],
        ])
      }}
    >
      <div className={'thumb ' + a.kind}>
        {a.thumb || a.kind === 'image' ? (
          <img
            loading="lazy"
            draggable={false}
            src={media(a.id, a.thumb ? 'thumb' : a.derived ? 'converted' : 'original')}
          />
        ) : a.wave ? (
          <Wave data={a.wave} />
        ) : a.kind === 'model' || a.kind === 'texture' ? (
          <Sample asset={a}>
            <Icon size={28} strokeWidth={1.35} />
          </Sample>
        ) : (
          <Icon size={28} strokeWidth={1.35} />
        )}
        {selecting ? (
          <input readOnly tabIndex={-1} className="assetCheck" type="checkbox" checked={selected} />
        ) : (
          a.star && <Star className="favorite" size={14} fill="currentColor" />
        )}
        {a.duration && (
          <time>
            {Math.floor(a.duration / 60)}:{String(Math.floor(a.duration % 60)).padStart(2, '0')}
          </time>
        )}
        {!selecting && !large && u.doc && (
          <Btn
            small
            icon={Plus}
            label={tr('タイムラインに追加')}
            onClick={e => {
              e.stopPropagation()
              void add()
            }}
          />
        )}
      </div>
      <div className="assetName">
        <Icon size={12} />
        <span className="truncate">{a.name}</span>
      </div>
      <ScopeBadge id={a.id} view={u.view} />
    </div>
  )
}
export function AssetDialog() {
  const u = useStudio(),
    source = typeof u.meta === 'string' ? { id: u.meta } : (u.meta as { id: string; project?: string }),
    [place] = useState<LibraryView>(() =>
      source.project
        ? {
            project: source.project,
            scope: 'project',
            section: u.management.membership[source.project] || '',
          }
        : u.view,
    ),
    target = source.project || u.current,
    a = presented(u.data.book.assets[source.id], place),
    [v, set] = useState(a),
    [loop, setLoop] = useState(false)
  const edit = (x: Partial<Asset>) => set({ ...v, ...x })
  const save = () => saveAsset(v, place)
  const uses = u.projects.filter(d =>
    d.sequences.some(s => s.clips.some(c => dependencyIds(u.assets, refs(c)).has(a.id))),
  )
  return (
    <Dialog
      title={a.name}
      size="large"
      actions={
        <>
          <Btn icon={Folder} onClick={() => call('find', { asset: a.id })}>
            Finder
          </Btn>
          <Btn
            onClick={async () => {
              await save()
              openSharing([a.id], place)
            }}
          >
            {tr('共有範囲')}
          </Btn>
          <Btn icon={Star} active={v.star} onClick={() => edit({ star: !v.star })}>
            {tr('お気に入り')}
          </Btn>
          <span className="spacer" />
          {target && (
            <Btn
              icon={Plus}
              onClick={async () => {
                await save()
                u.show()
                if (u.page !== 'editor' || u.current !== target) u.open(target)
                await u.addAsset(a)
              }}
            >
              {tr('タイムラインに追加')}
            </Btn>
          )}
          <Btn
            className="primary"
            onClick={async () => {
              await save()
              u.show()
            }}
          >
            {tr('保存')}
          </Btn>
        </>
      }
    >
      <div className="assetDetail">
        <div>
          <div className="samplePlayer">
            {a.kind === 'video' ? (
              <video
                src={media(a.id, a.proxy ? 'proxy' : a.derived ? 'converted' : 'original')}
                controls
                loop={loop}
              />
            ) : a.kind === 'audio' ? (
              <div className="audioDetail">
                <Wave data={a.wave || []} />
                <audio controls loop={loop} src={media(a.derived || a.id)} />
              </div>
            ) : a.kind === 'model' || a.kind === 'texture' ? (
              <MotionDemo asset={a} large />
            ) : a.kind === 'image' ? (
              <img src={media(a.derived || a.id)} />
            ) : (
              <File size={42} />
            )}
          </div>
          <div className="row">
            {!a.thumb && (a.kind === 'video' || a.kind === 'image') && (
              <Btn onClick={() => u.work(tr('サムネイルを作成中'), () => call('thumb', a.id))}>
                {tr('サムネイルを再作成')}
              </Btn>
            )}
            {(a.kind === 'video' || a.kind === 'audio') && (
              <Btn active={loop} onClick={() => setLoop(!loop)}>
                {tr('ループ')}
              </Btn>
            )}
            {a.kind === 'video' && (
              <>
                <Btn
                  disabled={!!a.proxy}
                  onClick={() => u.work(tr('プロキシを作成中'), () => call('proxy', a.id))}
                >
                  {a.proxy ? tr('プロキシ作成済み') : tr('プロキシ作成')}
                </Btn>
                {u.doc && (
                  <Btn
                    onClick={() => {
                      u.show()
                      if (u.page !== 'editor') u.open(u.current)
                      u.startChat(
                        tr('この参考動画の構成と演出を分析してください。'),
                        [a.id],
                        'reference',
                        'all',
                      )
                    }}
                  >
                    {tr('AIで分析')}
                  </Btn>
                )}
              </>
            )}
          </div>
          <p>
            {a.ext.toUpperCase()}　{size(a.bytes)}　{a.w && a.w + ' × ' + a.h}　{a.duration?.toFixed(2)}
            {a.duration ? tr(' 秒') : ''}
            {a.derived && tr('　変換済み')}
          </p>
          {!!a.materialFiles?.length && (
            <small>
              {tr('材質ファイル')} {a.materialFiles.length} {tr('件　テクスチャ')}{' '}
              {new Set(a.materialFiles.flatMap(m => Object.values(m.maps))).size} {tr('件')}
            </small>
          )}
          {!!a.missing?.length && (
            <p className="warn">
              {tr('関連ファイルがありません。モデルと一緒に選択し直してください。')}
              {a.missing.join('、')}
            </p>
          )}
          <p className="note">
            {new Date(a.date).toLocaleString(u.prefs.language === 'en' ? 'en-US' : 'ja-JP')} {tr('取得')}
          </p>
          <h4>{tr('使用プロジェクト')}</h4>
          {uses.map(x => (
            <Btn key={x.id} onClick={() => u.open(x.id)}>
              {x.name}
            </Btn>
          ))}
          {!uses.length && <small>{tr('現在のタイムラインでの使用なし')}</small>}
        </div>
        <div className="form">
          {(
            [
              'name',
              'tags',
              'folder',
              'author',
              'url',
              'license',
              'commercial',
              'credit',
              'conditions',
              'note',
            ] as const
          ).map((key, i) => (
            <Field
              key={key}
              name={
                [
                  tr('素材名'),
                  tr('タグ'),
                  tr('フォルダ'),
                  tr('作者'),
                  tr('取得元URL'),
                  tr('ライセンス'),
                  tr('商用利用'),
                  tr('クレジット'),
                  tr('利用条件'),
                  tr('メモ'),
                ][i]
              }
            >
              <input
                aria-label={
                  [
                    tr('素材名'),
                    tr('タグ'),
                    tr('フォルダ'),
                    tr('作者'),
                    tr('取得元URL'),
                    tr('ライセンス'),
                    tr('商用利用'),
                    tr('クレジット'),
                    tr('利用条件'),
                    tr('メモ'),
                  ][i]
                }
                value={v[key] || ''}
                placeholder={i > 2 && i < 9 ? tr('不明') : ''}
                onChange={e => edit({ [key]: e.target.value })}
              />
            </Field>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
function Models() {
  const u = useStudio(),
    [tab, set] = useState('モデル')
  return (
    <>
      <div className="libActions">
        {['モデル', '材質'].map(k => (
          <Btn active={tab === k} key={k} onClick={() => set(k)}>
            {tr(k)}
          </Btn>
        ))}
        <Btn icon={Plus} label={tr('3Dモデルを読み込む')} onClick={() => u.import()} />
      </div>
      {tab === 'モデル' ? (
        <>
          <div className="libActions three">
            <Btn icon={Box} onClick={() => u.add('scene')}>
              {tr('立体')}
            </Btn>
            <Btn icon={Camera} onClick={() => u.add('camera')}>
              {tr('カメラ')}
            </Btn>
            <Btn icon={Sun} onClick={() => u.add('light')}>
              {tr('照明')}
            </Btn>
          </div>
          <Assets kind="model" />
        </>
      ) : (
        <Materials />
      )}
    </>
  )
}
export function Materials() {
  const u = useStudio(),
    [q, set] = useState(''),
    [hover, hovering] = useState('')
  const mine = u.library.entries.filter(e => e.type === 'material' && !e.trash)
  const all = [
    ...Object.entries(materials).map(([name, data]) => ({
      name: tr(name),
      data,
      entry: undefined as Entry | undefined,
    })),
    ...mine.map(entry => ({ name: entry.name, data: entry.data as Values, entry })),
  ]
  return (
    <div className="scroll panelPad">
      <Query q={q} set={set} />
      <div className="tileList">
        {all
          .filter(({ name }) => name.toLowerCase().includes(q.toLowerCase()))
          .map(({ name: k, data: v, entry }) => (
            <button
              key={entry?.id || k}
              className="preset"
              onContextMenu={
                entry
                  ? ev => {
                      ev.preventDefault()
                      u.menu(ev.clientX, ev.clientY, [
                        [tr('登録を編集'), () => u.show('material', entry)],
                        [tr('共有範囲'), () => openSharing([entry.id])],
                        [tr('複製'), () => call('entry', { ...entry, id: id(), name: entry.name + ' 2' })],
                        [tr('非表示'), () => call('entry', { ...entry, trash: true })],
                      ])
                    }
                  : undefined
              }
              draggable
              onDragStart={e => setDrag(e, { material: v })}
              onMouseEnter={() => hovering(k)}
              onMouseLeave={() => hovering('')}
              onClick={() => {
                if (u.page !== 'editor') {
                  u.show('material', entry || v)
                  return
                }
                if (!u.first || !['model', 'scene'].includes(u.first.kind))
                  u.add('scene', undefined, undefined, undefined, { ...v, geometry: 'sphere' })
                else u.update(c => paintMaterial(c, u.part, v, true), '材質')
              }}
            >
              <div className="sample">
                {hover === k ? (
                  <MotionDemo material={v} />
                ) : (
                  <Sample material={v}>
                    <div className="matChip" style={{ backgroundColor: String(v.color) }} />
                  </Sample>
                )}
              </div>
              <span>{k}</span>
            </button>
          ))}
      </div>
    </div>
  )
}
export function Effects({ saved = false, large = false }: { saved?: boolean; large?: boolean }) {
  const u = useStudio(),
    [q, set] = useState(''),
    [hover, hovering] = useState(''),
    [cat, category] = useState('すべて')
  const [mode, setMode] = useState('カットをつなぐ')
  const titles = ['すべて', '文字', '映像', '切替', '保存済み']
  const fx = Object.entries(fxLabels).filter(
    ([k, label]) =>
      !saved &&
      (label + ' ' + tr(label)).toLowerCase().includes(q.toLowerCase()) &&
      (cat === 'すべて' ||
        cat ===
          (intro.includes(k) ? '切替' : ['type', 'letters', 'kinetic'].includes(k) ? '文字' : '映像')),
  )
  const entries = (!saved && cat !== 'すべて' && cat !== '保存済み' ? [] : u.library.entries).filter(
    e =>
      e.type === 'preset' &&
      !e.trash &&
      (e.name + ' ' + (e.data?.p?.libraryTags || '')).toLowerCase().includes(q.toLowerCase()),
  )
  return (
    <div className="scroll panelPad">
      {!saved && !large && (
        <div className="row split2">
          <Btn icon={SlidersHorizontal} onClick={() => u.add('adjust')}>
            {tr('調整')}
          </Btn>
          <Btn icon={Braces} onClick={() => u.add('code')}>
            {tr('コード')}
          </Btn>
        </div>
      )}
      <div className="row">
        <Query q={q} set={set} />
        {!saved && (
          <Select label={tr('演出の種類')} value={cat} options={optionsFor(titles)} onChange={category} />
        )}
      </div>
      {!large && cat === '切替' && (
        <Select
          label={tr('切り替えの適用先')}
          value={mode}
          options={optionsFor(['カットをつなぐ', 'クリップの登場', '色を挟む'])}
          onChange={setMode}
        />
      )}
      <div className="tileList">
        {fx.map(([k, label]) => (
          <button
            key={k}
            className="preset"
            draggable
            onDragStart={e =>
              setDrag(
                e,
                cat === '切替' && mode === 'カットをつなぐ'
                  ? { cut: k }
                  : intro.includes(k) && (!u.first || (cat === '切替' && mode === '色を挟む'))
                    ? { kind: 'transition', p: { fx: k } }
                    : { fx: k, enter: intro.includes(k) },
              )
            }
            onMouseEnter={() => hovering(k)}
            onMouseLeave={() => hovering('')}
            onClick={() => {
              if (large) {
                u.show('demo', k)
                return
              }
              if (cat === '切替' && mode === 'カットをつなぐ') u.joinCut(k)
              else if (cat === '切替' && mode === '色を挟む')
                u.add('transition', undefined, undefined, undefined, { fx: k })
              else if (u.first?.kind === 'transition' && intro.includes(k)) u.prop('fx', k)
              else if (u.first) u.prop(intro.includes(k) ? 'enter' : 'fx', k)
              else if (intro.includes(k)) u.add('transition', undefined, undefined, undefined, { fx: k })
              else if (['type', 'letters', 'kinetic'].includes(k))
                u.add('text', undefined, undefined, undefined, { fx: k })
              else u.add(k === 'bars' ? 'shape' : 'effect', undefined, undefined, undefined, { fx: k })
            }}
          >
            <div className="sample">
              {hover === k ? (
                <MotionDemo fx={k} />
              ) : (
                <Sample fx={k}>
                  <WandSparkles size={18} />
                </Sample>
              )}
            </div>
            <span>{tr(label)}</span>
          </button>
        ))}
        {entries.map(e => {
          const { template, known } = resolvePreset(e.data, u.projects)
          return (
            <button
              key={e.id}
              draggable
              className="preset"
              onDragStart={ev => setDrag(ev, { template })}
              onMouseEnter={() => hovering(e.id)}
              onMouseLeave={() => hovering('')}
              onClick={() =>
                large
                  ? u.show('preset', e)
                  : u.add(template.kind, undefined, undefined, undefined, undefined, template)
              }
              onContextMenu={ev => {
                ev.preventDefault()
                u.menu(ev.clientX, ev.clientY, [
                  [tr('登録を編集'), () => u.show('preset', e)],
                  [tr('共有範囲'), () => openSharing([e.id])],
                  [tr('複製'), () => call('entry', { ...e, id: id(), name: e.name + ' 2' })],
                  [tr('非表示'), () => call('entry', { ...e, trash: true })],
                ])
              }}
            >
              <div className="sample">
                {hover === e.id ? (
                  <MotionDemo template={template} />
                ) : known && template.kind === 'code' ? (
                  <Sample template={template} cacheKey={'preset-' + e.id + '-' + e.version}>
                    <WandSparkles />
                  </Sample>
                ) : (
                  <WandSparkles />
                )}
              </div>
              <span>
                {e.name} · v{e.version}
              </span>
            </button>
          )
        })}
      </div>
      {saved && !entries.length && (
        <Empty icon={Star} title={tr('保存した演出はありません')}>
          <small>{tr('クリップを選び「演出に登録」から追加')}</small>
        </Empty>
      )}
    </div>
  )
}
