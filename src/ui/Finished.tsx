import { useEffect, useState, useRef } from 'react'
import {
  ArrowDownToLine,
  Copy,
  ExternalLink,
  FileVideo2,
  FolderOpen,
  Heart,
  History,
  Link2,
  Play,
  Share,
  SquarePen,
  FolderSearch,
  RotateCcw,
  Check,
  Clapperboard,
} from 'lucide-react'
import { tr } from '../shared/locale'
import type { Job } from '../shared/model'
import { gallery, sameDelivery, movieName } from '../shared/delivery'
import { byteText, dateText, type Receipt } from '../shared/management'
import { useStudio, st, call, api } from './state'
import { Btn, cx, Empty, Search, Select, Field } from './common'
import { Player } from './Jobs'
import './finished.css'

export const actMovie = (action: string, id?: string) => call('movie', { action, id })
export function OpenFinished() {
  return (
    <Btn icon={FolderOpen} onClick={() => actMovie('openRoot')} title={st.data.movieRoot}>
      {tr('完成動画フォルダを開く')}
    </Btn>
  )
}
export function FinalLink({ job }: { job: string }) {
  const u = useStudio()
  let item = u.data.jobs.find(j => j.id === job)
  const seen = new Set<string>()
  while (item?.review?.child && !seen.has(item.id)) {
    seen.add(item.id)
    const child = u.data.jobs.find(j => j.id === item!.review.child)
    if (!child) break
    item = child
  }
  if (!item) return null
  const key = item.id,
    r = u.management.receipts[key]
  return (
    <div className="wrap finalLink">
      {r?.state === 'ready' ? (
        <>
          <Btn small className="primary" icon={Play} onClick={() => u.toMovie(key)}>
            {tr('完成動画を開く')}
          </Btn>
          <Btn
            small
            label={tr('Finderで表示')}
            icon={FolderSearch}
            onClick={() => actMovie('reveal', key)}
          />
        </>
      ) : (
        <Btn small icon={History} onClick={() => u.toJob(key)}>
          {tr(item.review?.running ? '品質確認中' : '書き出し履歴')}
        </Btn>
      )}
    </div>
  )
}
const duration = (seconds: number) => {
  const n = Math.round(seconds)
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .slice(n >= 3600 ? 0 : 1)
    .map(v => String(v).padStart(2, '0'))
    .join(':')
}
export function quality(j: Job) {
  if (j.fileError) return tr('要再リンク')
  if (j.checking) return tr('照合中')
  if (j.review?.running) return tr('品質確認中')
  if (j.review?.passed) return tr('合格') + ' ' + j.review.score
  if (j.review) return tr(j.review.status || '要確認')
  return tr('AI未確認')
}
function MovieCard({
  j,
  r,
  current,
  choose,
}: {
  j: Job
  r: Receipt
  current: boolean
  choose: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [playing, hover] = useState(false),
    [image, set] = useState(false),
    [retry, refresh] = useState(0)
  const failed = j.fileError || j.checking
  useEffect(() => {
    if (failed || !ref.current) return
    let active = true
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect()
          void actMovie('thumbnail', j.id)
            .then(v => {
              if (active) set(!!v)
            })
            .catch(() => {})
        }
      },
      { rootMargin: '180px' },
    )
    observer.observe(ref.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [j.id, failed, retry])
  return (
    <article className={cx('movieCard', current && 'selected')}>
      <button
        ref={ref}
        aria-label={r.name}
        aria-pressed={current}
        className="movieChoose"
        onClick={choose}
        onDoubleClick={() => {
          choose()
          const v = document.querySelector<HTMLVideoElement>('.movieAside video')
          if (v) void v.play().catch(() => {})
        }}
        draggable={!failed}
        onDragStart={e => {
          e.preventDefault()
          if (!failed) api.dragMovie(j.id)
        }}
        onPointerEnter={() => hover(true)}
        onPointerLeave={() => hover(false)}
      >
        <div className="moviePoster">
          {image ? (
            <img
              src={'studio://app/movieThumb/' + j.id + '?v=' + retry}
              alt=""
              draggable={false}
              onError={() => {
                set(false)
                if (!retry) refresh(1)
              }}
            />
          ) : (
            <FileVideo2 size={25} />
          )}
          {playing &&
            !failed &&
            (j.opt.format === 'gif' ? (
              <img src={'studio://app/export/' + j.id} alt="" />
            ) : (
              <video
                src={'studio://app/export/' + j.id}
                muted
                autoPlay
                loop
                playsInline
                onError={e => (e.currentTarget.hidden = true)}
              />
            ))}
          <time>{duration(j.info.duration)}</time>
        </div>
        <b title={r.name}>{r.name}</b>
        <span>
          <small className="truncate">{r.sectionName || tr('単発動画')}</small>
          <small className={cx(j.fileError && 'warn', j.review?.passed && 'positive')}>{quality(j)}</small>
        </span>
      </button>
      <Btn
        className="heart"
        icon={Heart}
        label={tr(r.star ? 'お気に入りから外す' : 'お気に入りに追加')}
        aria-pressed={r.star}
        onClick={() => actMovie('favorite', j.id)}
      />
    </article>
  )
}

export function Finished() {
  const u = useStudio(),
    m = u.management
  const [query, search] = useState(''),
    [filter, section] = useState('all'),
    [sort, order] = useState('date')
  const [favorites, toggle] = useState(false)
  const [key, select] = useState(u.movieTarget)
  useEffect(() => {
    u.movieTarget = ''
    let mounted = true
    const check = async () => {
      for (const item of gallery(st.data.jobs, st.management.receipts)) {
        if (!mounted) return
        await call('checkOutput', item.id)
      }
    }
    const onFocus = () => void check().catch(st.fail)
    onFocus()
    window.addEventListener('focus', onFocus)
    return () => {
      mounted = false
      window.removeEventListener('focus', onFocus)
    }
  }, [])
  const all = gallery(u.data.jobs, m.receipts)
  const rows = all
    .filter(j => {
      const r = m.receipts[j.id]
      return (
        (!favorites || r.star) &&
        (filter === 'all' || (r.section || 'none') === filter) &&
        (r.name + ' ' + j.name + ' ' + (r.sectionName || ''))
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      )
    })
    .sort((a, b) =>
      sort === 'size'
        ? b.info.bytes - a.info.bytes
        : sort === 'old'
          ? m.receipts[a.id].exported - m.receipts[b.id].exported
          : m.receipts[b.id].exported - m.receipts[a.id].exported,
    )
  const current =
    rows.find(j => j.id === key || (m.receipts[key] && sameDelivery(m.receipts[key], m.receipts[j.id]))) ||
    rows[0]
  const sectionOptions = Object.fromEntries(
    all
      .map(j => m.receipts[j.id])
      .filter(r => r.section)
      .map(r => [r.section!, r.sectionName || '']),
  )
  const project = u.projects.find(d => d.id === current?.project)
  const r = current && m.receipts[current.id]
  const history = () => u.toJob(current?.id || '')
  const disabled = !!(current?.fileError || current?.checking)
  return (
    <div className="column">
      <div className="projectTools movieBar">
        <Search q={query} set={search} placeholder={tr('完成動画を検索')} />
        <Select
          label={tr('セクションで絞り込む')}
          value={filter}
          options={{ all: tr('すべてのセクション'), none: tr('単発動画'), ...sectionOptions }}
          onChange={section}
        />
        <Btn
          icon={Heart}
          label={tr('お気に入りのみ')}
          aria-pressed={favorites}
          active={favorites}
          onClick={() => toggle(!favorites)}
        />
        <span className="spacer" />
        <Select
          label={tr('並べ替え')}
          value={sort}
          onChange={order}
          options={{ date: tr('新しい順'), old: tr('古い順'), size: tr('容量の大きい順') }}
        />
        <Btn icon={History} onClick={history}>
          {tr('書き出し履歴')}
        </Btn>
      </div>
      {current ? (
        <div className={cx('movieSplit', all.length <= 2 && 'few')}>
          <div className="scroll movieGrid">
            {rows.map(j => (
              <MovieCard
                key={j.id}
                j={j}
                r={m.receipts[j.id]}
                current={j.id === current.id}
                choose={() => select(j.id)}
              />
            ))}
          </div>
          <aside className="movieAside scroll">
            <Player j={current} key={current.id + '-' + current.file} />
            <h3>{r.name}</h3>
            <div className="row">
              <small className={cx(current.review?.passed && 'positive', current.fileError && 'warn')}>
                {quality(current)}
              </small>
              <span className="spacer" />
              <Btn
                label={tr('Finderで表示')}
                icon={FolderSearch}
                disabled={disabled}
                onClick={() => actMovie('reveal', current.id)}
              />
              <Btn
                label={tr('パスをコピー')}
                icon={Copy}
                disabled={disabled}
                onClick={async () => {
                  await actMovie('copy', current.id)
                  u.notice(tr('パスをコピーしました'))
                }}
              />
              <Btn
                label={tr('動画を開く')}
                icon={ExternalLink}
                disabled={disabled}
                onClick={() => actMovie('open', current.id)}
              />
              <Btn
                label={tr('共有')}
                icon={Share}
                disabled={disabled}
                onClick={() => actMovie('share', current.id)}
              />
              <Btn
                label={tr('別の場所へ保存')}
                icon={ArrowDownToLine}
                disabled={disabled}
                onClick={() => actMovie('saveAs', current.id)}
              />
            </div>
            {current.fileError && (
              <div className="relink">
                <p>{current.fileError}</p>
                <div className="wrap">
                  <Btn icon={Link2} onClick={() => actMovie('relink', current.id)}>
                    {tr('動画を再リンク')}
                  </Btn>
                  <Btn icon={RotateCcw} onClick={() => call('checkOutput', current.id)}>
                    {tr('照合する')}
                  </Btn>
                </div>
              </div>
            )}
            <dl className="facts">
              {[
                [tr('プロジェクト'), project?.name || current.name],
                [tr('セクション'), r.sectionName || tr('単発動画')],
                [tr('制作開始'), project && dateText(project.created)],
                [tr('書き出し'), dateText(r.exported)],
                [
                  tr('映像'),
                  current.info.w +
                    ' × ' +
                    current.info.h +
                    ' · ' +
                    Number(current.info.fps.toFixed(3)) +
                    ' fps',
                ],
                [
                  tr('ファイル'),
                  current.opt.format.toUpperCase() +
                    ' · ' +
                    byteText(current.info.bytes) +
                    ' · ' +
                    duration(current.info.duration),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="wrap">
              <Btn className="primary" icon={Clapperboard} onClick={() => u.open(current.project)}>
                {tr('元のプロジェクトを開く')}
              </Btn>
              <Btn
                icon={SquarePen}
                disabled={disabled}
                onClick={async () => {
                  const d = await call('jobVersion', current.id)
                  await u.create(d.name.slice(0, 125) + tr(' · 再編集'), 0, 0, 0, d)
                }}
              >
                {tr('この版を再編集')}
              </Btn>
            </div>
          </aside>
        </div>
      ) : (
        <Empty
          icon={FileVideo2}
          title={tr(all.length ? '一致する動画がありません' : '完成動画はありません')}
        >
          {all.length ? (
            <Btn
              onClick={() => {
                search('')
                section('all')
                toggle(false)
              }}
            >
              {tr('絞り込みを解除')}
            </Btn>
          ) : (
            <Btn icon={History} onClick={history}>
              {tr('過去の書き出しから選ぶ')}
            </Btn>
          )}
        </Empty>
      )}
    </div>
  )
}
export function MovieSettings() {
  const u = useStudio(),
    p = u.management.policy
  const [pattern, set] = useState(p.pattern)
  const change = async (action: string) => {
    u.data.movieRoot = await actMovie(action)
    u.bump()
  }
  return (
    <>
      <div className="row">
        <h4>{tr('完成動画')}</h4>
        <div className="spacer" />
        <Btn icon={FolderOpen} onClick={() => actMovie('openRoot')}>
          Finder
        </Btn>
        <Btn onClick={() => change('chooseRoot')}>{tr('保存先を変更')}</Btn>
        <Btn label={tr('標準の保存先に戻す')} icon={RotateCcw} onClick={() => change('resetRoot')} />
      </div>
      <code>{u.data.movieRoot}</code>
      <Field name={tr('保存方法')}>
        <Select
          label={tr('完成動画の保存方法')}
          value={p.layout}
          onChange={layout => u.policy({ layout: layout === 'flat' ? 'flat' : 'section' })}
          options={{ section: tr('セクションごと'), flat: tr('ひとつのフォルダ') }}
        />
      </Field>
      <Field name={tr('ファイル名')}>
        <input
          value={pattern}
          aria-label={tr('ファイル名の形式')}
          maxLength={150}
          onChange={e => set(e.target.value)}
        />
        <Btn
          disabled={!pattern.trim() || pattern === p.pattern}
          icon={Check}
          onClick={() => u.policy({ pattern })}
        >
          {tr('適用')}
        </Btn>
      </Field>
      <div className="wrap">
        {Object.entries({
          project: 'プロジェクト名',
          section: 'セクション名',
          version: '版番号',
          date: '日付',
          resolution: '解像度',
        }).map(([k, v]) => (
          <Btn
            small
            key={k}
            onClick={() => set((pattern + (pattern ? '_' : '') + '{' + k + '}').slice(0, 150))}
          >
            {tr(v)}
          </Btn>
        ))}
      </div>
      <small>{movieName(pattern, 'Studio', tr('商品紹介'), 2, Date.now(), 1920, 1080)}.mp4</small>
      <small>{tr('保存先と命名の変更は次の書き出しから適用します。')}</small>
    </>
  )
}
