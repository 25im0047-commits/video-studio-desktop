import { useState } from 'react'
import {
  Check,
  FileSearch,
  FolderOpen,
  TriangleAlert,
  Trash2,
  CopyCheck,
  Pin,
  RefreshCw,
} from 'lucide-react'
import { itemCount, tr } from '../shared/locale'
import { categories, importance, actionLabels, type DiskItem, type StorageReport } from '../shared/storage'
import { type CleanupRecord, type Policy, dateText, byteText, defaultPolicy } from '../shared/management'
import { Btn, Dialog, Field, NumberBox, Toggle, cx } from './common'
import { useStudio, call } from './state'

const fields = {
  cacheDays: 'キャッシュの保持',
  tempDays: '一時ファイルの保持',
  failedDays: '失敗した書き出しの保持',
  reviewDays: '確認用データの保持',
  versionDays: '自動保存の保持',
  cacheGB: 'キャッシュの上限',
  versionGB: '1作品の履歴上限',
  lowGB: '空き容量の警告',
} as const
type FieldKey = keyof typeof fields

export function StoragePolicy() {
  const u = useStudio()
  const [draft, set] = useState(u.management.policy)
  const [saving, busy] = useState(false)
  const assign = (next: Partial<Policy>) => set(old => ({ ...old, ...next }))
  const keys = Object.keys(fields) as FieldKey[]
  const back = () => {
    if (u.meta === 'settings') u.show('settings', 2)
    else u.show()
  }
  async function save() {
    busy(true)
    try {
      const patch = Object.fromEntries(keys.map(k => [k, draft[k]]))
      await u.policy({ ...patch, automatic: draft.automatic })
      u.storageRefresh++
      back()
    } catch (e) {
      u.fail(e)
    } finally {
      busy(false)
    }
  }
  return (
    <Dialog
      title={tr('自動整理の設定')}
      close={back}
      actions={
        <>
          <Btn
            disabled={saving}
            onClick={() =>
              assign({
                ...Object.fromEntries(keys.map(k => [k, defaultPolicy[k]])),
                automatic: defaultPolicy.automatic,
              })
            }
          >
            {tr('初期値に戻す')}
          </Btn>
          <div className="spacer" />
          <Btn disabled={saving} onClick={back}>
            {tr('キャンセル')}
          </Btn>
          <Btn className="primary" disabled={saving} onClick={save}>
            {tr('保存')}
          </Btn>
        </>
      }
    >
      <div className="form diskPolicy">
        <Field name={tr('自動整理')}>
          <Toggle
            label={tr('自動整理')}
            value={draft.automatic}
            onChange={automatic => assign({ automatic })}
          />
        </Field>
        <small>{tr('アプリ起動中の空き時間に、再生成できるデータだけを整理します。')}</small>
        {keys.map(k => {
          const days = k.endsWith('Days')
          return (
            <Field key={k} name={tr(fields[k])}>
              <NumberBox
                label={tr(fields[k])}
                value={draft[k]}
                min={days ? 1 : k === 'lowGB' ? 0.1 : 0.001}
                max={days ? 3650 : k === 'lowGB' ? 1000 : 10000}
                step={days ? 1 : 0.1}
                unit={days ? tr('日') : 'GB'}
                onChange={n => assign({ [k]: days ? Math.round(n) : n })}
              />
            </Field>
          )
        })}
        <small>
          {tr(
            '上限を超えたキャッシュは古いものから整理します。自動保存は候補の表示のみです。手動保存、AI変更前、固定した版、直近3版を保持します。',
          )}
        </small>
      </div>
    </Dialog>
  )
}

export function DiskFacts({ report: r, close }: { report: StorageReport; close: () => void }) {
  return (
    <Dialog title={tr('ディスクの使用状況')} close={close}>
      <div className="form diskFacts">
        <Field name={tr('Macの空き容量')}>
          {byteText(r.free)} / {byteText(r.total)}
        </Field>
        {r.separateVolume && <Field name={tr('データ保存先の空き')}>{byteText(r.externalFree)}</Field>}
        {r.destinationFree !== undefined && (
          <Field name={tr('完成動画の保存先の空き')}>{byteText(r.destinationFree)}</Field>
        )}
        <hr />
        <Field name={tr('使用容量の推定')}>
          <b>{byteText(r.physical)}</b>
        </Field>
        <Field name={tr('論理サイズ')}>{byteText(r.logical)}</Field>
        <Field name={tr('割り当てサイズ')}>{byteText(r.allocated)}</Field>
        <Field name={tr('二重計上を除いた分')}>{byteText(r.shared)}</Field>
        <Field name={tr('専有領域を確認済み')}>{byteText(r.privateBytes)}</Field>
        <Field name={tr('一致したコピーの合計')}>{byteText(r.duplicates)}</Field>
        <Field name={tr('自動整理の対象')}>{byteText(r.auto)}</Field>
        <Field name={tr('集計日時')}>{dateText(r.at)}</Field>
        <small>
          {tr(
            '管理データと登録した完成動画を集計。APFSの同一データとハードリンクは1回だけ数えます。一部共有やスナップショットにより、実際の空き容量の増減は異なります。',
          )}
        </small>
        {r.unknown > 0 && (
          <p className="warn">
            {tr('共有状態を取得できないファイル')} · {r.unknown}
          </p>
        )}
        {[...r.errors, ...r.notice].map((v, i) => (
          <small key={i}>{tr(v)}</small>
        ))}
      </div>
    </Dialog>
  )
}

const usedBy = (r: DiskItem) => (r.used.length ? r.used.map(tr).join('、') : tr('参照なし'))
const projectNames = (r: DiskItem, report: StorageReport) =>
  r.projects.map(id => report.projects.find(g => g.id === id)?.name || id).join('、')
const toTrash = (r: DiskItem) => ['unused', 'version', 'intermediate'].includes(r.action || '')
const method = (r: DiskItem) =>
  r.action === 'compact' ? tr('APFSで共有') : toTrash(r) ? tr('ゴミ箱へ') : tr('削除')
const regeneration = (r: DiskItem) =>
  r.action === 'compact'
    ? tr('両方のファイルを保持')
    : r.action === 'intermediate'
      ? tr('再書き出し可能')
      : r.importance === 'generated'
        ? tr('再生成可能')
        : tr('再生成を保証できません')
export function FileInfo({
  item: r,
  report,
  close,
  preview,
  open,
}: {
  item: DiskItem
  report: StorageReport
  close: () => void
  preview: (items: DiskItem[]) => void
  open: (row: DiskItem) => void
}) {
  const u = useStudio()
  const other = report.items.find(i => i.id === r.duplicate)
  const sections = r.sections
    .map(k => report.sections.find(s => s.id === k))
    .flatMap(s => (s ? [s.id === 'standalone' ? tr(s.name) : s.name] : []))
  const job = u.data.jobs.find(j => j.id === r.job)
  return (
    <Dialog
      title={tr('ファイルの詳細')}
      close={close}
      actions={
        <>
          <Btn
            icon={FolderOpen}
            onClick={() => call('storageFind', { token: report.token, id: r.id }).catch(u.fail)}
          >
            {tr('Finderで表示')}
          </Btn>
          <div className="spacer" />
          {job && (
            <Btn onClick={() => (r.category === 'movies' ? u.toMovie(job.id) : u.toJob(job.id))}>
              {tr('履歴を見る')}
            </Btn>
          )}
          {r.action && (
            <Btn className="primary" onClick={() => preview([r])}>
              {tr('整理内容を確認')}
            </Btn>
          )}
        </>
      }
    >
      <div className="form diskFacts">
        <strong>{r.name}</strong>
        <div className="diskMarks">
          {[categories[r.category], importance[r.importance], ...r.tags].map(k => (
            <span key={k}>{tr(k)}</span>
          ))}
        </div>
        <Field name={tr('使用容量の推定')}>
          {byteText(r.physical)}
          {r.shared ? ' · ' + tr('共有ブロック') : ''}
        </Field>
        <Field name={tr('論理サイズ')}>
          {byteText(r.size)} · {r.size.toLocaleString()} B
        </Field>
        <Field name={tr('割り当てサイズ')}>{byteText(r.allocated)}</Field>
        {r.privateBytes !== undefined && <Field name={tr('専有領域')}>{byteText(r.privateBytes)}</Field>}
        <Field name={tr('更新日時')}>{dateText(r.modified)}</Field>
        {sections.length > 0 && <Field name={tr('セクション')}>{sections.join('、')}</Field>}
        {r.projects.length > 0 && <Field name={tr('関連プロジェクト')}>{projectNames(r, report)}</Field>}
        <Field name={tr('参照元')}>{usedBy(r)}</Field>
        {other && (
          <Field name={tr('同じ内容')}>
            <Btn small icon={FileSearch} onClick={() => open(other)}>
              <span className="truncate">{other.name}</span>
            </Btn>
          </Field>
        )}
        {r.external && (
          <small>{tr('Audio Studioの出力と一致しました。外部のファイルは操作しません。')}</small>
        )}
        {r.reason && <p className="note">{tr(r.reason)}</p>}
        {r.action && (
          <>
            <Field name={tr('整理方法')}>
              {method(r)} · {regeneration(r)}
            </Field>
            <Field name={tr('推定解放量')}>{byteText(r.reclaim)}</Field>
            <small>{tr(r.impact!)}</small>
          </>
        )}
        {!r.action && (
          <div className="row">
            <Pin size={14} />
            {tr('保護中・整理対象外')}
          </div>
        )}
      </div>
    </Dialog>
  )
}

export function CleanupPreview({
  items,
  report,
  close,
  run,
  busy,
}: {
  items: DiskItem[]
  report: StorageReport
  close: () => void
  run: () => void
  busy: boolean
}) {
  const totals = items.reduce(
    (a, r) => {
      a[toTrash(r) ? 'trash' : 'release'] += r.reclaim
      return a
    },
    { release: 0, trash: 0 },
  )
  const risky = items.some(i => ['version', 'unused'].includes(i.action!))
  const groups = [...new Set(items.map(r => r.action!))]
  const exit = () => {
    if (!busy) close()
  }
  return (
    <Dialog
      title={tr('整理内容を確認')}
      size="diskReview"
      close={exit}
      actions={
        <>
          <span>
            {itemCount(items.length)} · {tr('推定解放量')} <b>{byteText(totals.release + totals.trash)}</b>
          </span>
          <div className="spacer" />
          <Btn disabled={busy} onClick={exit}>
            {tr('キャンセル')}
          </Btn>
          <Btn
            disabled={busy}
            icon={busy ? RefreshCw : Check}
            className={cx(risky ? 'danger' : 'primary')}
            onClick={run}
          >
            {busy ? tr('整理中') : tr('整理する')}
          </Btn>
        </>
      }
    >
      {items.some(toTrash) && (
        <p className="warn diskNote">
          <TriangleAlert size={15} />
          {tr('ゴミ箱を空にするまで空き容量は増えません。')}{' '}
          {byteText(items.filter(toTrash).reduce((sum, v) => sum + v.size, 0))}
        </p>
      )}
      {groups.map(k => {
        const rows = items.filter(r => r.action === k)
        const first = rows[0]
        return (
          <section className="diskReviewGroup" key={k}>
            <h4 className="row">
              {k === 'compact' ? <CopyCheck size={15} /> : <Trash2 size={15} />}
              {tr(actionLabels[k])} · {method(first)}
              <div className="spacer" />
              {regeneration(first)}
            </h4>
            {[...new Set(rows.map(r => r.impact!))].map(t => (
              <p key={t}>{tr(t)}</p>
            ))}
            {rows.map(r => (
              <div className="diskCheck" key={r.id}>
                <b>{r.name}</b>
                <b>
                  {tr('解放')} {byteText(r.reclaim)}
                </b>
                <span>
                  {dateText(r.modified)} · {byteText(r.size)} · {r.id.slice(0, 8)}
                </span>
                <span>
                  {tr(r.reason!)} · {tr('参照元')} {usedBy(r)}
                </span>
                {r.projects.length > 0 && (
                  <span>
                    {tr('関連プロジェクト')} · {projectNames(r, report)}
                  </span>
                )}
              </div>
            ))}
          </section>
        )
      })}
    </Dialog>
  )
}

export function DiskHistory({ records }: { records: CleanupRecord[] }) {
  const names = {
    automatic: '自動整理',
    archive: 'アーカイブ',
    manual: '手動整理',
    compact: '重複の最適化',
  }
  return (
    <div className="diskHistory">
      {records.length === 0 && <p className="note">{tr('まだ整理履歴がありません')}</p>}
      {records.map(r => (
        <details key={r.id}>
          <summary>
            <b>{tr(names[r.reason])}</b> · {dateText(r.time)} · {itemCount(r.count)} · {tr('推定解放量')}{' '}
            {byteText(r.bytes)}
            {r.trash > 0 && ' · ' + tr('ゴミ箱へ') + ' ' + byteText(r.trash)}
            {r.skipped > 0 && ' · ' + tr('保留') + ' ' + r.skipped}
          </summary>
          <div>
            {r.items.join('、')}
            {r.items.length < r.count ? ' …' : ''}
          </div>
        </details>
      ))}
    </div>
  )
}
