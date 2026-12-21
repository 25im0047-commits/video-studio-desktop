import { tr, optionsFor } from '../shared/locale'
import { useState, useEffect, useRef } from 'react'
import {
  ArrowUpToLine,
  Pin,
  Clapperboard,
  Columns2,
  Download,
  FileVideo2,
  Folder,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  ScanEye,
  Square,
  X,
} from 'lucide-react'
import { st, useStudio, call } from './state'
import { Btn, Dialog, Field, Select, Toggle, NumberBox, Search, Empty, cx } from './common'
import { type ExportOpt, type Job, exportDefaults, exportIdentity, size, date } from '../shared/model'
import { movie, movieName } from '../shared/delivery'
import { formats } from '../shared/formats'
import { Resolution } from './Project'
import { Copy as CopyIcon } from 'lucide-react'
const names: Record<string, string> = {
  mp4: 'MP4',
  mov: 'QuickTime MOV',
  webm: 'WebM',
  gif: 'GIF',
  png: 'PNG 連番',
  wav: 'WAV',
  mp3: 'MP3',
}
const codecNames: Record<string, string> = {
  libx264: 'H.264',
  h264_videotoolbox: 'H.264 · Apple',
  hevc_videotoolbox: 'HEVC · Apple',
  qtrle: 'Animation',
  prores_ks: 'ProRes 422 HQ / 4444',
  png: 'PNG',
  gif: 'GIF',
  pcm_s16le: 'PCM 16 bit',
  libvpx_vp9: 'VP9',
  'libvpx-vp9': 'VP9',
  libmp3lame: 'MP3',
  libopus: 'Opus',
  aac: 'AAC',
  none: 'なし',
}
const list = (items: string[]) => Object.fromEntries(items.map(k => [k, tr(codecNames[k] || k)]))
const states: Record<string, string> = {
  queued: '待機中',
  render: '書き出し中',
  verify: '検証中',
  done: '完了',
  stopped: '中断',
  error: '失敗',
  interrupted: '中断',
}
const busy = (j: Job) => ['render', 'verify', 'queued'].includes(j.state)
const video = (j: Job) => !['wav', 'mp3', 'png'].includes(j.opt.format)
const canAlpha = (codec: string) => ['qtrle', 'prores_ks', 'libvpx-vp9', 'png'].includes(codec)
export function ExportDialog() {
  const u = useStudio(),
    s = u.seq,
    d = u.doc
  const [expected] = useState(() => exportIdentity(d))
  const [v, set] = useState<ExportOpt>(exportDefaults(s, false)),
    [folder, choose] = useState<any>(),
    [customName, name] = useState(''),
    [wait, submitting] = useState(false),
    [error, fail] = useState('')
  const change = (p: Partial<ExportOpt>) => set(a => ({ ...a, ...p }))
  const enc: string[] = u.data.tools.encoders || [],
    valid = (fmt: string) => formats[fmt].filter(k => enc.includes(k))
  const options = Object.fromEntries(Object.entries(names).filter(([k]) => valid(k).length))
  const audioOnly = ['wav', 'mp3'].includes(v.format),
    withAudio = !['gif', 'png'].includes(v.format)
  const audioFormats =
    v.format === 'mov'
      ? ['aac', 'pcm_s16le']
      : v.format === 'webm'
        ? ['libopus']
        : audioOnly
          ? [v.codec]
          : ['aac']
  const codecChange = (format: string, codec = valid(format)[0]) => {
    const audio =
      (
        {
          mov: 'pcm_s16le',
          webm: 'libopus',
          png: 'none',
          gif: 'none',
          wav: 'pcm_s16le',
          mp3: 'libmp3lame',
        } as Record<string, string>
      )[format] || 'aac'
    change({
      format,
      codec,
      audio: enc.includes(audio) ? audio : 'none',
      alpha: canAlpha(codec) && v.alpha,
      review: false,
    })
  }
  const submit = async () => {
    submitting(true)
    fail('')
    try {
      await u.save(d.id)
      const doc = u.projects.find(q => q.id === d.id)!
      if (!doc || exportIdentity(doc) !== expected)
        throw Error(tr('編集中の内容が変わりました。設定を開き直してください。'))
      await call('render', { key: d.id, rev: doc.rev, opt: v, folder: folder?.key, customName })
      u.show()
      u.notice(tr('書き出しを開始しました'))
    } catch (e) {
      fail(String(e))
    } finally {
      submitting(false)
    }
  }
  return (
    <Dialog
      title={tr('書き出し')}
      actions={
        <>
          <small>
            {Math.max(0, (v.end - v.start) / s.fps).toFixed(2)} {tr('秒')}
          </small>
          <span className="spacer" />
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn
            icon={Download}
            disabled={wait || !valid(v.format).length || v.end <= v.start || v.end > u.total}
            onClick={submit}
            className="primary"
          >
            {tr('書き出し開始')}
          </Btn>
        </>
      }
    >
      <div className="form">
        <Field name={tr('形式')}>
          <Select
            label={tr('形式')}
            options={optionsFor(options)}
            value={v.format}
            onChange={fmt => codecChange(fmt)}
          />
        </Field>
        <Field name={tr('コーデック')}>
          <Select
            label={tr('コーデック')}
            options={list(valid(v.format))}
            value={v.codec}
            onChange={k => codecChange(v.format, k)}
          />
        </Field>
        {!audioOnly && (
          <>
            <Resolution v={v} change={change} />
            {canAlpha(v.codec) && (
              <Field name={tr('背景を透過')}>
                <Toggle value={v.alpha} onChange={alpha => change({ alpha })} />
              </Field>
            )}
            {['libx264', 'libvpx-vp9'].includes(v.codec) && !v.bitrate && (
              <Field name={tr('圧縮率（CRF）')}>
                <NumberBox value={v.quality} min={0} max={51} onChange={quality => change({ quality })} />
                <small>{tr('小さいほど高画質')}</small>
              </Field>
            )}
            {['mp4', 'webm', 'mov'].includes(v.format) && !['qtrle', 'prores_ks'].includes(v.codec) && (
              <Field name={tr('ビットレート')}>
                <NumberBox
                  unit="kbps"
                  min={0}
                  max={900000}
                  step={500}
                  value={v.bitrate}
                  onChange={bitrate => change({ bitrate })}
                />
                <small>{tr('0 は自動')}</small>
              </Field>
            )}
          </>
        )}
        {withAudio && !audioOnly && (
          <Field name={tr('音声')}>
            <Select
              options={list([...audioFormats.filter(k => enc.includes(k)), 'none'])}
              value={v.audio}
              onChange={audio => change({ audio })}
            />
          </Field>
        )}
        {withAudio && !['none', 'pcm_s16le'].includes(v.audio) && (
          <Field name={tr('音声品質')}>
            <NumberBox
              min={32}
              max={320}
              step={32}
              value={v.audioRate}
              unit="kbps"
              onChange={audioRate => change({ audioRate })}
            />
          </Field>
        )}
        <Field name={tr('出力範囲')}>
          <div className="segment">
            <Btn active={!v.start && v.end === u.total} onClick={() => change({ start: 0, end: u.total })}>
              {tr('全体')}
            </Btn>
            <Btn
              disabled={!s.range}
              active={!!s.range && v.start === s.range[0] && v.end === s.range[1]}
              onClick={() => change({ start: s.range![0], end: Math.min(s.range![1], u.total) })}
            >
              {tr('イン・アウト')}
            </Btn>
          </div>
        </Field>
        <Field name={tr('フレーム')}>
          <NumberBox
            label="IN"
            value={v.start}
            min={0}
            max={Math.max(0, u.total - 1)}
            onChange={start => change({ start: Math.round(start) })}
          />
          <NumberBox
            label="OUT"
            value={v.end}
            min={1}
            max={u.total}
            onChange={end => change({ end: Math.round(end) })}
          />
        </Field>
        {movie(v.format) && (
          <>
            <Field name={tr('保存先')}>
              <strong>{tr('完成動画')}</strong>{' '}
              <Btn
                icon={Folder}
                label={tr('完成動画フォルダを開く')}
                onClick={() => call('movie', { action: 'openRoot' })}
              />
            </Field>
            <Field name={tr('ファイル名')}>
              <input
                aria-label={tr('カスタムファイル名')}
                maxLength={150}
                value={customName}
                onChange={e => name(e.target.value)}
                placeholder={movieName(
                  u.management.policy.pattern,
                  d.name,
                  u.management.sections.find(x => x.id === u.management.membership[d.id])?.name || '',
                  1 + Object.values(u.management.receipts).filter(r => r.project === d.id).length,
                  Date.now(),
                  v.w,
                  v.h,
                )}
              />
              <small>.{v.format}</small>
            </Field>
          </>
        )}
        <Field name={tr(movie(v.format) ? '追加コピー' : '保存先')}>
          <Btn
            icon={Folder}
            onClick={async () => {
              const v = await call('folder')
              if (v) choose(v)
            }}
          >
            <span className="truncate" title={folder?.folder || u.data.root + '/exports'}>
              {folder ? folder.folder.split('/').pop() : tr(movie(v.format) ? '場所を選択…' : '共通保存先')}
            </span>
          </Btn>
          {folder && <Btn icon={X} label={tr('追加先を解除')} onClick={() => choose(undefined)} />}
        </Field>
        {(!valid(v.format).length || error) && (
          <p className="warn">{error || tr('FFmpegとエンコーダーを確認してください。')}</p>
        )}
      </div>
    </Dialog>
  )
}
function outputWarnings(log: string[] = [], duration = 0) {
  const lines: string[] = []
  let still: number | undefined
  const range = (from: number, to: number) => from.toFixed(2) + '–' + to.toFixed(2) + ' ' + tr('秒')
  const freeze = (end: number) => {
    if (still === undefined) return
    lines.push(tr('静止区間') + '　' + range(still, end))
    still = undefined
  }
  for (const text of log) {
    const black = text.match(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/)
    const start = text.match(/freeze_start:\s*([\d.]+)/)
    const end = text.match(/freeze_end:\s*([\d.]+)/)
    if (black) lines.push(tr('黒画面の候補') + '　' + range(+black[1], +black[2]))
    else if (start) still = +start[1]
    else if (end) freeze(+end[1])
    else lines.push(tr(text))
  }
  freeze(duration)
  return lines
}
function ReviewHistory({ j }: { j: Job }) {
  const [rows, setRows] = useState<any[]>()
  const [error, fail] = useState('')
  return (
    <details
      className="reviewHistory"
      onToggle={async ev => {
        if (!ev.currentTarget.open) return
        fail('')
        setRows(undefined)
        try {
          setRows(await call('pastReports', j.id))
        } catch (e) {
          fail(String(e))
        }
      }}
    >
      <summary>
        {tr('過去の評価')}　{j.pastReviews?.length}
      </summary>
      {error ? (
        <p className="warn">{error}</p>
      ) : !rows ? (
        <LoaderCircle size={15} className="spin" />
      ) : (
        rows.map(r =>
          r.invalid ? (
            <p className="warn" key={r.id}>
              {tr('過去の評価を照合できません')}
            </p>
          ) : (
            <article key={r.id}>
              <div className="row">
                <b>{tr(r.status)}</b>
                {r.score != null && (
                  <b>
                    {r.score} {tr('点')}
                  </b>
                )}
                <span className="spacer" />
                <small>{date(r.date)}</small>
              </div>
              <small>
                {r.provider === 'api' ? 'OpenAI API' : 'Codex'} · {r.model} {r.effort}　{r.method}
              </small>
              {r.summary && <p>{r.summary}</p>}
              {r.issues?.map((v: string, i: number) => (
                <div key={i} className="finding">
                  {v}
                </div>
              ))}
              {(r.stop || r.error) && <p className="warn">{r.stop || r.error}</p>}
              {r.limits && <p className="note">{r.limits}</p>}
            </article>
          ),
        )
      )}
    </details>
  )
}
function Report({ j, comparing = false }: { j: Job; comparing?: boolean }) {
  const q = j.review,
    info = j.info,
    u = useStudio()
  const duplicate = (
    <Btn
      icon={CopyIcon}
      className={comparing ? 'primary' : undefined}
      disabled={!!j.fileError || !!j.checking || j.state !== 'done'}
      title={tr('書き出し時の内容で新しいプロジェクトを開く')}
      onClick={() =>
        u.work(tr('編集を開く'), async () => {
          const d = await call('jobVersion', j.id)
          await u.create(d.name.slice(0, 126) + tr(' · 採用案'), 0, 0, 0, d)
        })
      }
    >
      {tr(comparing ? 'この案を採用' : 'この版を複製')}
    </Btn>
  )
  return (
    <div className="report">
      <div className="row">
        <strong className="truncate" title={j.name}>
          {j.name}
        </strong>
        <small>v{j.rev}</small>
        <span className="spacer" />
        {comparing && duplicate}
        {!j.pruned && (
          <Btn icon={Folder} label={tr('Finderで表示')} onClick={() => call('find', { job: j.id })} />
        )}
      </div>
      <div className="wrap exportFacts">
        <small>{date(j.date)}</small>
        {info?.codec && (
          <small>
            {info.w} × {info.h}　{Number(info.fps.toFixed(3))} fps　{info.codec.toUpperCase()}
          </small>
        )}
        {info?.duration != null && (
          <small>
            {info.duration.toFixed(2)} {tr('秒')}
          </small>
        )}
        {info?.bytes && <small>{size(info.bytes)}</small>}
      </div>
      {info?.audio && (
        <small>
          {info.audio.toUpperCase()}　{tr('ピーク')} {info.peak} {tr('dB　平均')} {info.mean} dB
        </small>
      )}
      {!comparing && movie(j.opt.format) && !j.pruned && (
        <div className="wrap">
          {u.management.receipts[j.id]?.state === 'ready' ? (
            <Btn icon={FileVideo2} onClick={() => u.toMovie(j.id)}>
              {tr('完成動画を開く')}
            </Btn>
          ) : (
            j.purpose !== 'test' && (
              <Btn
                disabled={!!j.review?.running || !!j.fileError || j.checking}
                icon={Download}
                onClick={async () => {
                  if (await call('movie', { action: 'publish', id: j.id })) u.toMovie(j.id)
                }}
              >
                {tr('完成動画に登録')}
              </Btn>
            )
          )}
          <Btn
            active={u.management.pinnedJobs.includes(j.id)}
            icon={Pin}
            onClick={() =>
              call('pin', { kind: 'job', key: j.id, enabled: !u.management.pinnedJobs.includes(j.id) })
            }
          >
            {tr(u.management.pinnedJobs.includes(j.id) ? '比較用の固定を解除' : '比較用に固定')}
          </Btn>
        </div>
      )}
      {j.deliveryError && <p className="warn">{j.deliveryError}</p>}
      {j.pruned && (
        <p className="note">{tr('確認用動画を整理済みです。編集状態と当時の評価は保持されています。')}</p>
      )}
      {info?.copyError && <p className="warn">{info.copyError}</p>}
      {j.fileError && (
        <p className="warn">
          {j.fileError}
          {tr('。再書き出しするか、元のファイルを戻してから照合してください。')}
          <Btn onClick={() => call('checkOutput', j.id)}>{tr('照合する')}</Btn>
        </p>
      )}
      {outputWarnings(info?.warnings, info?.duration).map((t, i) => (
        <p className="warn" key={i}>
          {t}
        </p>
      ))}
      {video(j) && (
        <>
          <div className="row">
            <strong className={cx(q?.passed && 'positive', q && !q.running && !q.passed && 'warn')}>
              {tr(q?.status || '未評価')} {q?.score != null && '・' + q.score + tr(' 点')}
            </strong>
            <span className="spacer" />
            {j.checking ? (
              <LoaderCircle size={16} className="spin" />
            ) : j.fileError || j.pruned ? null : q?.running ? (
              <>
                <LoaderCircle className="spin" size={16} />
                <Btn small onClick={() => call('stopReview', j.id)}>
                  {tr('停止')}
                </Btn>
              </>
            ) : (
              <Btn small icon={ScanEye} onClick={() => call('review', j.id)}>
                {q ? tr('再評価') : tr('AI評価')}
              </Btn>
            )}
          </div>
          {q && (
            <>
              <small>
                {q.provider === 'api' ? 'OpenAI API' : 'Codex'} · {q.model} {q.effort}　{q.method}
              </small>
              {q.summary && <p>{q.summary}</p>}
              {q.issues?.map((item: string, i: number) => (
                <div className="finding" key={i}>
                  {item}
                </div>
              ))}
              {q.limits && <p className="note">{q.limits}</p>}
              {(q.error || q.stop) && <p className="warn">{q.error || q.stop}</p>}
              {!j.pruned &&
                !q.passed &&
                !q.running &&
                q.score != null &&
                !q.child &&
                q.status !== 'タイムラインに反映済み' && (
                  <Btn onClick={() => call('fix', j.id)}>{tr('この指摘をAIで修正')}</Btn>
                )}
              {q.child && !j.pruned && !comparing && (
                <Btn icon={Columns2} onClick={() => u.show('compare', [j.id, q.child])}>
                  {tr('修正版と比較')}
                </Btn>
              )}
              {j.parent &&
                !comparing &&
                u.data.jobs.some(x => x.id === j.parent && x.review?.child === j.id) && (
                  <Btn icon={Columns2} onClick={() => u.show('compare', [j.parent, j.id])}>
                    {tr('修正前と比較')}
                  </Btn>
                )}
              {!!j.pastReviews?.length && !j.fileError && !j.checking && (
                <ReviewHistory key={j.id + q.id} j={j} />
              )}
            </>
          )}
        </>
      )}
      <div className="row">
        <Btn icon={Clapperboard} onClick={() => u.open(j.project)}>
          {tr('編集を開く')}
        </Btn>
        {!comparing && duplicate}
      </div>
    </div>
  )
}
export function Player({ j, muted }: { j: Job; muted?: boolean }) {
  const needsView =
    j.opt.format === 'png' ||
    (j.opt.format === 'mov' &&
      (['qtrle', 'prores_ks'].includes(j.opt.codec) || j.opt.audio === 'pcm_s16le'))
  const [view, choose] = useState(needsView),
    [ready, set] = useState(false),
    [error, fail] = useState('')
  const url = 'studio://app/' + (view ? 'playback' : 'export') + '/' + j.id
  useEffect(() => {
    if (j.state !== 'done' || j.fileError || j.checking || !view) return
    let current = true
    void call('playback', j.id)
      .then(() => {
        if (current) set(true)
      })
      .catch(e => {
        if (current) fail(String(e))
      })
    return () => {
      current = false
    }
  }, [view, j.id, j.state, j.fileError, j.checking])
  useEffect(() => {
    if (j.state !== 'done') return
    const check = () => {
      void call('checkOutput', j.id).catch(st.fail)
    }
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [j.id, j.state])
  if (j.fileError || j.pruned) return null
  if (j.checking)
    return (
      <span>
        <LoaderCircle className="spin" size={16} /> {tr('完成ファイルを照合中')}
      </span>
    )
  if (error)
    return (
      <>
        <p className="warn">{error}</p>
        <Btn icon={Folder} onClick={() => call('find', { job: j.id })}>
          {tr('Finderで表示')}
        </Btn>
      </>
    )
  if (j.state !== 'done')
    return (
      <p>
        {tr(states[j.state])} {Math.round(j.progress * 100)}%
      </p>
    )
  const failed = () => {
    if (!view && video(j) && j.opt.format !== 'gif') choose(true)
    else fail('このファイルは再生できません')
  }
  return (
    <>
      <div className="jobPlayer">
        {view && !ready ? (
          <span>
            <LoaderCircle className="spin" size={16} /> {tr('確認用の動画を準備中')}
          </span>
        ) : j.opt.format === 'gif' ? (
          <img src={url} onError={failed} />
        ) : video(j) || view ? (
          <video playsInline controls muted={muted} src={url} preload="metadata" onError={failed} />
        ) : (
          <audio src={url} controls onError={failed} />
        )}
      </div>
      {view && ready && (
        <small>
          {j.opt.format === 'png' ? tr('PNG連番') : tr('完成ファイル')}
          {tr('から作成した確認用動画')}
        </small>
      )}
    </>
  )
}
export function Compare() {
  const u = useStudio(),
    jobs = (u.meta as string[]).map(id => u.data.jobs.find(j => j.id === id)!),
    ref = useRef<HTMLDivElement>(null)
  const [side, pick] = useState(0)
  const [position, setPosition] = useState(0)
  const span = Math.min(...jobs.map(j => j.info?.duration || 0))
  const seek = (t: number) => {
    const items = ref.current?.querySelectorAll('video')
    if (!items || items.length !== 2) return
    for (const el of items) {
      el.pause()
      el.currentTime = t
    }
    setPosition(t)
  }
  const select = (i: number) => {
    pick(i)
    ref.current?.querySelectorAll('video').forEach((el, k) => (el.muted = k !== i))
  }
  const toggle = async () => {
    const items = [...ref.current!.querySelectorAll('video')]
    if (items.length !== 2) {
      u.notice(tr('動画の準備が終わるまでお待ちください'))
      return
    }
    if (items.some(el => !el.paused)) {
      items.forEach(el => el.pause())
      return
    }
    const start = items.some(el => el.ended) ? 0 : Math.min(...items.map(el => el.currentTime))
    select(side)
    try {
      await Promise.all(
        items.map(
          el =>
            new Promise<void>((res, rej) => {
              if (Math.abs(el.currentTime - start) < 0.002 && !el.seeking) {
                res()
                return
              }
              const timer = setTimeout(() => rej(Error(tr('再生位置を合わせられませんでした'))), 7000)
              el.addEventListener(
                'seeked',
                () => {
                  clearTimeout(timer)
                  res()
                },
                { once: true },
              )
              el.currentTime = start
            }),
        ),
      )
      await Promise.all(items.map(el => el.play()))
    } catch (e) {
      items.forEach(el => el.pause())
      u.fail(e)
    }
  }
  return (
    <Dialog
      title={tr('書き出しを比較')}
      size="wideDialog"
      actions={
        <>
          <Select
            label={tr('比較の音声')}
            value={String(side)}
            options={{ '0': tr('左の音声'), '1': tr('右の音声'), '-1': tr('ミュート') }}
            onChange={v => select(Number(v))}
          />
          <div className="compareSeek">
            <input
              aria-label={tr('2本の再生位置')}
              type="range"
              value={Math.min(position, span)}
              min={0}
              max={span}
              step={0.001}
              disabled={!span}
              onChange={e => seek(e.currentTarget.valueAsNumber)}
            />
            <small>
              {Math.min(position, span).toFixed(2)} / {span.toFixed(2)} {tr('秒')}
            </small>
          </div>
          <Btn icon={Play} onClick={() => void toggle()}>
            {tr('同時再生・停止')}
          </Btn>
        </>
      }
    >
      <div
        className="compare"
        ref={ref}
        onTimeUpdateCapture={ev => {
          const left = ref.current?.querySelector('video')
          if (left && ev.target === left) setPosition(left.currentTime)
        }}
      >
        {jobs.map((j, i) => (
          <div key={j.id}>
            <Player j={j} muted={side !== i} />
            <Report j={j} comparing />
          </div>
        ))}
      </div>
    </Dialog>
  )
}
export function Jobs({ finished = false }: { finished?: boolean }) {
  const u = useStudio(),
    [q, set] = useState(''),
    [key, select] = useState(u.jobTarget),
    [group, groupBy] = useState('all'),
    [pair, pick] = useState<string[]>([])
  const list = u.data.jobs.filter(
    j =>
      (group === 'all' || (group === 'active' ? busy(j) : !busy(j))) &&
      (!finished || j.state === 'done') &&
      j.name.toLowerCase().includes(q.toLowerCase()),
  )
  const current = list.find(j => j.id === key) || list[0]
  useEffect(() => {
    u.jobTarget = ''
    let active = true
    void (async () => {
      for (const j of u.data.jobs.filter(x => x.state === 'done' && x.id !== current?.id)) {
        if (!active) return
        await call('checkOutput', j.id)
      }
    })().catch(u.fail)
    return () => {
      active = false
    }
  }, [])
  const act = (action: string, id = '') => call('renderControl', { action, id })
  return (
    <div className="column">
      <div className="projectTools">
        <Select
          label={tr('すべての出力')}
          value={group}
          options={{
            all: tr('すべての出力'),
            active: tr('進行中') + ' · ' + u.data.jobs.filter(busy).length,
            history: tr('書き出し履歴'),
          }}
          onChange={groupBy}
        />
        <Search q={q} set={set} />
        <span className="spacer" />
        {pair.length > 0 && <Btn onClick={() => pick([])}>{tr('解除')}</Btn>}
        <Btn icon={Columns2} disabled={pair.length !== 2} onClick={() => u.show('compare', pair)}>
          {tr('比較')} {pair.length}/2
        </Btn>
        {!finished && (
          <Btn
            icon={u.paused ? Play : Pause}
            active={u.paused}
            onClick={() => act(u.paused ? 'resume' : 'pause')}
          >
            {u.paused ? tr('キューを再開') : tr('次の出力を保留')}
          </Btn>
        )}
      </div>
      {!current ? (
        <Empty title={q ? tr('一致する履歴はありません') : tr('書き出しはありません')} icon={FileVideo2} />
      ) : (
        <div className="jobGrid">
          <div className="scroll">
            {list.map(j => (
              <div
                className={cx('jobRow', current.id === j.id && 'chosen')}
                key={j.id}
                onClick={() => select(j.id)}
              >
                <input
                  type="checkbox"
                  aria-label={tr('比較に追加')}
                  disabled={
                    !!j.pruned ||
                    !!j.fileError ||
                    !!j.checking ||
                    j.state !== 'done' ||
                    (!video(j) && j.opt.format !== 'png') ||
                    j.opt.format === 'gif'
                  }
                  checked={pair.includes(j.id)}
                  onChange={e =>
                    pick(e.target.checked ? [...pair.slice(-1), j.id] : pair.filter(id => id !== j.id))
                  }
                />
                <button className="jobSummary" data-job={j.id}>
                  <b>{j.name}</b>
                  <small>
                    {date(j.date)}　{tr(names[j.opt.format])} · v{j.rev}　{tr(states[j.state] || j.state)}
                    {'　'}
                    {j.pruned
                      ? tr('整理済み')
                      : j.fileError
                        ? tr('照合失敗')
                        : j.checking
                          ? tr('照合中')
                          : tr(j.review?.status || '')}
                  </small>
                  {busy(j) && <progress value={j.progress} max={1} />}
                </button>
                {j.state === 'queued' && (
                  <Btn icon={ArrowUpToLine} label={tr('優先')} onClick={() => act('first', j.id)} />
                )}
                {busy(j) ? (
                  <Btn icon={Square} label={tr('中止')} onClick={() => act('cancel', j.id)} />
                ) : (
                  <Btn icon={RefreshCw} label={tr('同じ版から再実行')} onClick={() => act('retry', j.id)} />
                )}
              </div>
            ))}
          </div>
          <div className="scroll jobDetail">
            <Player j={current} key={current.id} />
            {current.state === 'done' ? (
              <Report j={current} />
            ) : (
              <>
                <h3>{current.name}</h3>
                <progress value={current.progress} max={1} />
                <pre className="warn">{current.error}</pre>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
