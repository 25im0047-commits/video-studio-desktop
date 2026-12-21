import { st } from './state'
import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { tr } from '../shared/locale'
import type { Project } from '../shared/model'
import { projectChanges, compareLines, type ObjectChange } from '../shared/history'
import { Btn, cx } from './common'

export function SourceCompare({ before, after }: { before: string; after: string }) {
  const a = useRef<HTMLPreElement>(null),
    b = useRef<HTMLPreElement>(null)
  const lines = useMemo(() => compareLines(before, after), [before, after])
  const changes = useMemo(
    () =>
      lines?.flatMap((v, i) => (v.type !== 'same' && (!i || lines[i - 1].type === 'same') ? [i] : [])) ||
      [],
    [lines],
  )
  const [index, set] = useState(-1)
  const go = (d: number) => {
    const next =
      index === -1 ? (d > 0 ? 0 : changes.length - 1) : (index + d + changes.length) % changes.length
    set(next)
    const row = a.current?.children[changes[next]] as HTMLElement | undefined
    if (row && a.current) a.current.scrollTop = row.offsetTop - 38
  }
  const pane = (old: boolean) => {
    const ref = old ? a : b,
      other = old ? b : a
    return (
      <pre
        ref={ref}
        className={old ? 'before' : 'after'}
        aria-label={tr(old ? '以前' : '現在')}
        onScroll={e => {
          const target = other.current
          if (lines && target && Math.abs(target.scrollTop - e.currentTarget.scrollTop) > 0.5)
            target.scrollTop = e.currentTarget.scrollTop
        }}
      >
        {lines
          ? lines.map((v, i) => {
              const number = old ? v.left : v.right,
                text = old ? v.old : v.now
              return (
                <span
                  key={i}
                  className={cx('codeRow', v.type !== 'same' && (number ? 'modified' : 'missing'))}
                >
                  <i aria-hidden="true">{number ?? ''}</i>
                  {text}
                </span>
              )
            })
          : old
            ? before
            : after}
      </pre>
    )
  }
  return (
    <div className="fileDiff">
      <div className="row diffTitle">
        <small>
          {tr('以前')}　→　{tr('現在')}
        </small>
        <div className="spacer" />
        {lines ? (
          changes.length ? (
            <>
              <small>
                {index < 0 ? changes.length + ' ' + tr('変更箇所') : index + 1 + ' / ' + changes.length}
              </small>
              <Btn small icon={ArrowUp} label={tr('前の変更')} onClick={() => go(-1)} />
              <Btn small icon={ArrowDown} label={tr('次の変更')} onClick={() => go(1)} />
            </>
          ) : (
            <small>{tr('変更なし')}</small>
          )
        ) : before === after ? (
          <small>{tr('変更なし')}</small>
        ) : (
          <small>{tr('大きな差分のため全文を表示')}</small>
        )}
      </div>
      <div className={cx('compare', 'sourceDiff', !lines && 'rawCode')}>
        {pane(true)}
        {pane(false)}
      </div>
    </div>
  )
}

const names: Record<string, string> = {
  project: 'プロジェクト',
  sequence: 'シーケンス',
  track: 'レイヤー',
  clip: 'クリップ',
  added: '追加',
  removed: '削除',
  changed: '変更',
  name: '名前',
  start: '開始フレーム',
  len: '長さ',
  fps: 'FPS',
  w: '幅',
  h: '高さ',
  bg: '背景',
  notes: '制作メモ',
  asset: '素材',
  'p.texture': 'テクスチャ',
  'p.hdri': '環境',
  'p.fontAsset': 'フォント',
  layerOrder: 'レイヤー順',
  clipOrder: 'クリップ順',
  sequenceOrder: 'シーケンス順',
  clips: 'クリップ',
  range: '範囲',
  'p.x': '位置 X',
  'p.y': '位置 Y',
  'p.volume': '音量',
  'p.color': '色',
  'p.text': '本文',
  'p.rotation': '回転',
  'p.opacity': '不透明度',
  'p.size': '文字サイズ',
  speed: '再生速度',
  offset: '素材開始',
  active: '選択シーケンス',
  locked: 'ロック',
  hidden: '非表示',
  mute: 'ミュート',
  solo: 'ソロ再生',
}
function Change({ row }: { row: ObjectChange }) {
  const [expanded, open] = useState(false)
  return (
    <details className="versionChange" onToggle={e => open(e.currentTarget.open)}>
      <summary>
        <span className="changeTitle">
          {row.sequence && <small>{row.sequence}　/　</small>}
          {row.name}
        </span>
        <small>{tr(names[row.type])}</small>
        <span className={row.kind}>{tr(names[row.kind])}</span>
      </summary>
      {expanded && (
        <>
          {row.fields.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>{tr('項目')}</th>
                  <th>A</th>
                  <th>B</th>
                </tr>
              </thead>
              <tbody>
                {row.fields.map(v => (
                  <tr key={v.key}>
                    <th scope="row" title={v.key}>
                      {tr(names[v.key] ?? v.key)}
                    </th>
                    <td>{v.old ?? '—'}</td>
                    <td>{v.now ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {row.extra > 0 && (
            <small>
              {tr('ほかの変更')} {row.extra}
            </small>
          )}
          {row.code && <SourceCompare before={row.code[0]} after={row.code[1]} />}
        </>
      )}
    </details>
  )
}
export function VersionComparison({ previous, current }: { previous: Project; current: Project }) {
  const [max, set] = useState(60),
    [type, choose] = useState('')
  const changes = useMemo(() => {
    const named = (d: Project) => {
      const labels = new Map(
        d.sequences.flatMap(s => [s, ...s.tracks, ...s.clips]).map(x => [x.id, x.name]),
      )
      return (k: string, v?: string) =>
        !v ||
        (![
          'asset',
          'track',
          'active',
          'brand',
          'p.hdri',
          'p.texture',
          'p.transitionTrack',
          'p.fontAsset',
          'scene',
          'sequence',
        ].includes(k) &&
          !/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(v))
          ? v
          : labels.get(v) || st.assets[v]?.name || '参照先'
    }
    const a = named(previous),
      b = named(current)
    return projectChanges(previous, current).map(row => ({
      ...row,
      fields: row.fields.map(v => ({ ...v, old: a(v.key, v.old), now: b(v.key, v.now) })),
    }))
  }, [previous, current])
  const visible = changes.filter(x => !type || x.kind === type)
  return (
    <>
      <div className="diffTop">
        <h3>
          v{previous.rev}　→　v{current.rev}
        </h3>
        <div className="row wrap">
          {['', 'added', 'removed', 'changed'].map(k => (
            <Btn
              key={k}
              small
              active={type === k}
              onClick={() => {
                choose(k)
                set(60)
              }}
            >
              {tr(names[k] || 'すべて')} {k ? changes.filter(x => x.kind === k).length : changes.length}
            </Btn>
          ))}
        </div>
      </div>
      {!visible.length ? (
        <p className="note">{tr('変更なし')}</p>
      ) : (
        visible
          .slice(0, max)
          .map(row => <Change key={row.type + '/' + row.parent + '/' + row.id} row={row} />)
      )}
      {visible.length > max && <Btn onClick={() => set(max + 60)}>{tr('さらに表示')}</Btn>}
    </>
  )
}
