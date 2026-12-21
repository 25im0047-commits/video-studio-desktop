import { useState, useEffect, useMemo } from 'react'
import {
  BrushCleaning,
  ChevronRight,
  CircleHelp,
  Clock3,
  HardDrive,
  Info,
  LoaderCircle,
  RefreshCw,
  Search as SearchIcon,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from 'lucide-react'
import { itemCount, tr, optionsFor } from '../shared/locale'
import {
  actionLabels,
  categories,
  importance,
  storageTags,
  type DiskItem,
  type Group,
  type StorageReport,
} from '../shared/storage'
import { type CleanupRecord, dateText, byteText } from '../shared/management'
import { Btn, Empty, Search, Select, cx } from './common'
import { call, useStudio } from './state'
import { CleanupPreview, DiskFacts, DiskHistory, FileInfo } from './StorageDialogs'
import './storage.css'

export { StoragePolicy } from './StorageDialogs'
type Tab = 'classes' | 'sections' | 'projects' | 'candidates' | 'files' | 'history'
type Filter = {
  type: 'classes' | 'sections' | 'projects' | 'tags' | 'candidates' | 'importance'
  id: string
  name: string
}
const tabs: Record<Tab, string> = {
  classes: '内訳',
  sections: 'セクション',
  projects: 'プロジェクト',
  candidates: '整理候補',
  files: 'ファイル',
  history: '整理履歴',
}
const colors = [
  '#7764e6',
  '#419bbd',
  '#4ba68d',
  '#de9953',
  '#bd78bd',
  '#6290dc',
  '#91a363',
  '#c67576',
  '#949bac',
]
const color = (i: number) => colors[i % colors.length]
const largest = (a: Group, b: Group) => b.bytes - a.bytes || b.logical - a.logical
const candidates = (items: DiskItem[]) => items.filter(r => r.action)
const releasable = (items: DiskItem[]) => items.reduce((t, r) => t + r.reclaim, 0)
const matches = (row: DiskItem, f?: Filter) => {
  if (!f || !f.id) return true
  switch (f.type) {
    case 'classes':
      return row.category === f.id
    case 'importance':
      return row.importance === f.id
    case 'candidates':
      return row.action === f.id
    default:
      return row[f.type].includes(f.id)
  }
}
const labelFor = (f: Filter) =>
  f.type === 'projects' || (f.type === 'sections' && f.id !== 'standalone') ? f.name : tr(f.name)

export function LowSpace({ compact = false }: { compact?: boolean }) {
  const u = useStudio()
  if (!u.lowSpace) return null
  const title = tr('空き容量が少なくなっています') + ' · ' + byteText(u.data.free)
  return (
    <Btn
      className="diskAlert"
      label={title}
      icon={TriangleAlert}
      onClick={() => {
        u.storageFocus = 'candidates'
        u.goto('storage')
      }}
    >
      {!compact && (
        <span>
          {tr('空き容量')} {byteText(u.data.free)} · {tr('整理候補を見る')}
        </span>
      )}
    </Btn>
  )
}
export function StorageControls() {
  const u = useStudio()
  return (
    <>
      <Btn
        icon={RefreshCw}
        label={tr('再集計')}
        onClick={() => {
          u.storageRefresh++
          u.bump()
        }}
      />
      <Btn icon={SlidersHorizontal} onClick={() => u.show('storagePolicy')}>
        {tr('自動整理の設定')}
      </Btn>
    </>
  )
}

export function Storage() {
  const u = useStudio()
  const [report, set] = useState<StorageReport>(),
    [error, fail] = useState(''),
    [pending, wait] = useState(true)
  const [focus] = useState(u.storageFocus)
  const revision = u.storageRefresh
  useEffect(() => {
    let valid = true
    u.storageFocus = ''
    wait(true)
    fail('')
    void call<StorageReport>('storage', { protected: u.protectedAssets() })
      .then(r => {
        if (!valid) return
        u.data.free = Math.min(r.free, r.externalFree, r.destinationFree ?? Infinity)
        set(r)
        u.bump()
      })
      .catch(e => {
        if (valid) fail(String(e))
      })
      .finally(() => {
        if (valid) wait(false)
      })
    return () => {
      valid = false
    }
  }, [revision, u])
  if (error)
    return (
      <Empty icon={TriangleAlert} title={tr('集計できませんでした')}>
        <span>{error}</span>
        <Btn
          onClick={() => {
            u.storageRefresh++
            u.bump()
          }}
        >
          {tr('再集計')}
        </Btn>
      </Empty>
    )
  if (!report)
    return (
      <div className="diskWaiting">
        <LoaderCircle className="spin" size={20} />
        {tr('ファイルと参照元を照合中')}
      </div>
    )
  return <StorageView report={report} pending={pending} focus={focus} />
}

function groupsFor(r: StorageReport, tab: Tab, scope: string) {
  const tags = scope === 'tags'
  if (tab === 'candidates' || (tab === 'classes' && scope !== 'classes')) {
    const type: Filter['type'] = tab === 'candidates' ? 'candidates' : tags ? 'tags' : 'importance'
    const names =
      tab === 'candidates'
        ? actionLabels
        : tags
          ? Object.fromEntries(storageTags.map(k => [k, k]))
          : importance
    const list = Object.entries(names)
      .map(([id, name]) => {
        const rows = r.items.filter(item => matches(item, { type, id, name }))
        return {
          id,
          name,
          files: rows.length,
          bytes: rows.reduce((n, v) => n + (tab === 'candidates' ? v.reclaim : v.physical), 0),
          logical: rows.reduce((n, v) => n + v.size, 0),
        }
      })
      .filter(g => g.files)
    return { list: list.sort(largest), type }
  }
  const type = tab === 'sections' || tab === 'projects' ? tab : 'classes'
  return { list: [...r[type]].sort(largest), type } as const
}

function StorageView({
  report: r,
  pending,
  focus,
}: {
  report: StorageReport
  pending: boolean
  focus: string
}) {
  const u = useStudio()
  const [tab, choose] = useState<Tab>(
    focus === 'candidates' || focus === 'cache' ? 'candidates' : 'classes',
  )
  const [filter, limit] = useState<Filter | undefined>(
    focus === 'cache' ? { type: 'candidates', name: actionLabels.cache, id: 'cache' } : undefined,
  )
  const [scope, groupBy] = useState('classes'),
    [q, query] = useState(''),
    [sort, order] = useState('size')
  const [detail, open] = useState<DiskItem>(),
    [facts, info] = useState(false)
  const [ids, select] = useState<string[]>([]),
    [target, review] = useState<DiskItem[]>([]),
    [busy, working] = useState(false)
  const [rows, more] = useState(100)
  const [result, finish] = useState<CleanupRecord & { errors: string[] }>()
  const policy = u.management.policy,
    log = u.management.cleanup
  const chart = useMemo(() => [...r.classes].sort(largest), [r])
  const cache = useMemo(() => r.items.filter(v => v.action === 'cache'), [r])
  const choices = useMemo(() => candidates(r.items), [r])
  const { list, type } = useMemo(() => groupsFor(r, tab, scope), [r, tab, scope])
  const files = useMemo(() => {
    const text = q.toLowerCase().trim()
    const files = (tab === 'candidates' ? choices : r.items).filter(
      v =>
        matches(v, filter) &&
        (!text ||
          [v.name, tr(categories[v.category]), tr(importance[v.importance]), ...v.tags.map(tr), ...v.used]
            .join(' ')
            .toLowerCase()
            .includes(text)),
    )
    return files.sort((a, b) =>
      sort === 'date'
        ? b.modified - a.modified
        : sort === 'reclaim'
          ? b.reclaim - a.reclaim
          : sort === 'physical'
            ? b.physical - a.physical
            : b.size - a.size,
    )
  }, [tab, r, filter, choices, q, sort])
  const candidatesHere = candidates(files)
  const selected = new Set(ids)
  const batch = candidatesHere.filter(v => selected.has(v.id))
  const all = batch.length > 0 && batch.length === candidatesHere.length
  useEffect(() => {
    select([])
    open(undefined)
    review([])
  }, [r.token])
  const go = (t: Tab, f?: Filter) => {
    choose(t)
    limit(f)
    query('')
    select([])
    more(100)
    order(t === 'candidates' ? 'reclaim' : 'size')
  }
  const drill = (f: Filter) => go(f.type === 'candidates' ? 'candidates' : 'files', f)
  const preview = (v: DiskItem[]) => {
    if (!v.length || pending || busy) return
    open(undefined)
    review(v)
  }
  async function clean() {
    working(true)
    try {
      await u.flush()
      const current = await call<(CleanupRecord & { errors: string[] }) | null>('storageClean', {
        token: r.token,
        ids: target.map(v => v.id),
        protected: u.protectedAssets(),
      })
      if (current) finish(current)
      review([])
    } catch (e) {
      review([])
      u.fail(e)
      u.storageRefresh++
      u.bump()
    } finally {
      working(false)
    }
  }
  const table = tab === 'files' || !!filter
  const sharedInfo = tab === 'projects' || tab === 'sections' || (tab === 'classes' && scope === 'tags')
  const policyLabel = policy.automatic ? tr('自動整理オン') : tr('自動整理オフ')
  return (
    <div className="disk column" aria-busy={pending}>
      <div className="diskSummary">
        <button onClick={() => info(true)}>
          <span>
            VIDEO STUDIO <Info size={13} />
          </span>
          <strong>{byteText(r.physical)}</strong>
          <small>
            {tr('論理サイズ')} {byteText(r.logical)}
          </small>
        </button>
        <button onClick={() => info(true)} className={cx(u.lowSpace && 'diskWarn')}>
          <span>
            {tr('Macの空き容量')} {u.lowSpace ? <TriangleAlert size={14} /> : <HardDrive size={14} />}
          </span>
          <strong>{byteText(r.free)}</strong>
          <small>
            {tr('合計')} {byteText(r.total)}
          </small>
        </button>
        <button onClick={() => go('candidates')}>
          <span>
            {tr('推定解放量')} <ChevronRight size={14} />
          </span>
          <strong>{byteText(r.recoverable)}</strong>
          <small>
            {choices.length} {tr('件の整理候補')}
          </small>
        </button>
        <div className="diskSweep">
          <Btn
            className="primary"
            icon={BrushCleaning}
            disabled={pending || !cache.length || busy}
            onClick={() => preview(cache)}
          >
            {tr('安全なキャッシュを整理')}
          </Btn>
          <Btn small onClick={() => drill({ type: 'candidates', id: 'cache', name: actionLabels.cache })}>
            {tr('キャッシュ')} {byteText(cache.reduce((n, v) => n + v.size, 0))} <ChevronRight size={12} />
          </Btn>
        </div>
      </div>
      <div className="diskChart" aria-label={tr('容量の内訳')}>
        {chart
          .filter(v => v.bytes)
          .map((g, i) => (
            <button
              key={g.id}
              title={tr(g.name) + ' · ' + byteText(g.bytes)}
              aria-label={tr(g.name) + ' · ' + byteText(g.bytes)}
              style={{ width: (100 * g.bytes) / Math.max(1, r.physical) + '%', backgroundColor: color(i) }}
              onClick={() => drill({ type: 'classes', ...g })}
            />
          ))}
      </div>
      <div className="diskLegend">
        {chart.slice(0, 4).map((g, i) => (
          <button key={g.id} onClick={() => drill({ type: 'classes', ...g })}>
            <i style={{ backgroundColor: color(i) }} />
            <span className="truncate">{tr(g.name)}</span>
            <b>{byteText(g.bytes)}</b>
          </button>
        ))}
        {chart.length > 4 && (
          <button
            title={tr('内訳')}
            onClick={() => {
              groupBy('classes')
              go('classes')
            }}
          >
            +{chart.length - 4}
          </button>
        )}
      </div>
      {u.lowSpace && (
        <button className="diskBanner" onClick={() => go('candidates')}>
          <TriangleAlert size={14} />
          {tr('空き容量が少なくなっています')} · {byteText(u.data.free)}
          <div className="spacer" />
          {tr('整理候補を見る')}
          <ChevronRight size={14} />
        </button>
      )}
      {(r.errors.length > 0 || r.notice.length > 0) && (
        <button className="diskBanner" onClick={() => info(true)}>
          <Info size={14} />
          <span className="truncate">
            {r.errors.length ? tr('参照を確認できないため整理を停止しました') : tr(r.notice[0])}
          </span>
          <ChevronRight size={14} />
        </button>
      )}
      {result && (
        <div className={cx('diskResult', result.skipped > 0 && 'warn')} role="status">
          <ShieldCheck size={15} />
          <span>
            {tr('整理済み')} {itemCount(result.count)} · {tr('推定解放量')} {byteText(result.bytes)}
            {result.trash > 0 && ' · ' + tr('ゴミ箱へ') + ' ' + byteText(result.trash)}
            {result.errors.length > 0 && (
              <details>
                <summary>
                  {tr('保留')} {result.skipped}
                </summary>
                {result.errors.join('、')}
              </details>
            )}
          </span>
          <div className="spacer" />
          <Btn small label={tr('閉じる')} icon={X} onClick={() => finish(undefined)} />
        </div>
      )}
      <div className="diskTabs">
        {(Object.keys(tabs) as Tab[]).map(k => (
          <Btn key={k} active={tab === k} onClick={() => go(k)}>
            {tr(tabs[k])}
          </Btn>
        ))}
        <div className="spacer" />
        {pending ? (
          <LoaderCircle className="spin" size={15} />
        ) : (
          <Btn small label={tr('ディスクの使用状況')} icon={CircleHelp} onClick={() => info(true)} />
        )}
      </div>
      {table ? (
        <div className="diskTools">
          {filter ? (
            <Btn small active onClick={() => go(tab)} title={tr('絞り込みを解除')}>
              <span className="truncate">{labelFor(filter)}</span>
              <X size={13} />
            </Btn>
          ) : (
            <Select
              label={tr('ファイル分類')}
              value=""
              options={{ '': tr('すべての種類'), ...optionsFor(categories) }}
              onChange={k => {
                if (k) drill({ type: 'classes', id: k, name: categories[k as keyof typeof categories] })
              }}
            />
          )}
          <Search
            q={q}
            set={v => {
              query(v)
              select([])
              more(100)
            }}
            placeholder={tr('名前・参照元を検索')}
          />
          <Select
            label={tr('並び順')}
            value={sort}
            onChange={order}
            options={optionsFor({
              size: 'サイズ順',
              physical: '使用容量順',
              date: '更新日時順',
              reclaim: '解放量順',
            })}
          />
          {candidatesHere.length > 0 && (
            <Btn small active={all} onClick={() => select(all ? [] : candidatesHere.map(v => v.id))}>
              {all ? tr('選択解除') : tr('候補をすべて選択')}
            </Btn>
          )}
          <Btn
            label={tr('整理内容を確認')}
            className="primary"
            small
            disabled={!batch.length || pending}
            onClick={() => preview(batch)}
          >
            {tr('整理内容を確認')}
            {batch.length > 0 ? ' · ' + batch.length : ''}
          </Btn>
        </div>
      ) : (
        tab !== 'history' && (
          <div className="diskTools">
            {tab === 'classes' && (
              <Select
                label={tr('分類')}
                value={scope}
                onChange={groupBy}
                options={optionsFor({ classes: 'データの種類', tags: '用途・状態', importance: '重要度' })}
              />
            )}
            {sharedInfo && <small>{tr('共有分は各集計に含め、全体で1回だけ数えます。')}</small>}
            {tab === 'candidates' && (
              <>
                <Btn
                  small
                  icon={SearchIcon}
                  disabled={!choices.length}
                  onClick={() => go('candidates', { type: 'tags', id: '', name: 'すべての候補' })}
                >
                  {tr('すべての候補')}
                </Btn>
                <Btn small onClick={() => drill({ type: 'tags', id: '重複', name: '重複' })}>
                  {tr('重複')} · {byteText(r.duplicates)}
                </Btn>
                <Btn
                  small
                  onClick={() => drill({ type: 'tags', id: '古いレンダリング', name: '古いレンダリング' })}
                >
                  {tr('古いレンダリング')}
                </Btn>
                <Btn small onClick={() => drill({ type: 'tags', id: 'アーカイブ', name: 'アーカイブ' })}>
                  {tr('アーカイブ')}
                </Btn>
              </>
            )}
            <div className="spacer" />
            <small>{tab === 'candidates' ? tr('推定解放量') : tr('使用容量の推定')}</small>
          </div>
        )
      )}
      <div className="diskList" key={tab + (filter?.id || '') + scope + q}>
        {tab === 'history' ? (
          <DiskHistory records={log} />
        ) : table ? (
          <>
            {files.length === 0 && <Empty icon={SearchIcon} title={tr('該当するファイルがありません')} />}
            {files.slice(0, rows).map(v => (
              <div key={v.id} className={cx('diskFile', selected.has(v.id) && 'checked')}>
                {v.action ? (
                  <input
                    type="checkbox"
                    checked={selected.has(v.id)}
                    aria-label={v.name}
                    onChange={() =>
                      select(selected.has(v.id) ? ids.filter(k => k !== v.id) : [...ids, v.id])
                    }
                  />
                ) : (
                  <ShieldCheck size={14} />
                )}
                <button onClick={() => open(v)}>
                  <span>
                    <b className="truncate">{v.name}</b>
                    <small className="truncate">
                      {tr(categories[v.category])} · {dateText(v.modified)}
                    </small>
                  </span>
                  <span className={cx('truncate', v.action && 'diskCan')}>
                    {tr(v.action ? actionLabels[v.action] : importance[v.importance])}
                  </span>
                  <span>
                    {byteText(v.size)}
                    <small>
                      {v.reclaim > 0
                        ? tr('解放') + ' ' + byteText(v.reclaim)
                        : v.shared
                          ? tr('共有ブロック')
                          : ''}
                    </small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              </div>
            ))}
            {rows < files.length && (
              <Btn className="diskMore" onClick={() => more(rows + 150)}>
                {tr('さらに表示')} · {files.length - rows}
              </Btn>
            )}
          </>
        ) : (
          <>
            {list.length === 0 && (
              <Empty
                icon={tab === 'candidates' ? ShieldCheck : HardDrive}
                title={tab === 'candidates' ? tr('整理候補はありません') : tr('該当データはありません')}
              />
            )}
            {list.map((g, i) => (
              <button className="diskGroup" key={g.id} onClick={() => drill({ type, ...g })}>
                <span className="truncate">{labelFor({ type, ...g })}</span>
                <small>{itemCount(g.files)}</small>
                <i>
                  <i
                    style={{
                      width: (100 * g.bytes) / Math.max(1, list[0].bytes) + '%',
                      backgroundColor: type === 'classes' ? color(i) : 'var(--accent)',
                    }}
                  />
                </i>
                <b>{byteText(g.bytes)}</b>
                <ChevronRight size={14} />
              </button>
            ))}
          </>
        )}
      </div>
      <footer>
        <Btn small icon={Clock3} onClick={() => go('history')}>
          {tr('最終整理')} {log.length ? dateText(log[0].time) : tr('未実施')}
        </Btn>
        <div className="spacer" />
        {table && (
          <span>
            {batch.length
              ? tr('推定解放量') + ' ' + byteText(releasable(batch))
              : itemCount(files.length) + ' · ' + byteText(files.reduce((a, v) => a + v.size, 0))}
          </span>
        )}
        <Btn small onClick={() => u.show('storagePolicy')}>
          <i className={cx(policy.automatic && 'enabled')} />
          {policyLabel}
        </Btn>
      </footer>
      {facts && <DiskFacts report={r} close={() => info(false)} />}
      {detail && (
        <FileInfo item={detail} report={r} close={() => open(undefined)} open={open} preview={preview} />
      )}
      {!!target.length && (
        <CleanupPreview items={target} report={r} run={clean} busy={busy} close={() => review([])} />
      )}
    </div>
  )
}
