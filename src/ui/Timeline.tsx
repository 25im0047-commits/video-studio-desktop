import { editTiming } from './editTiming'
import { tr } from '../shared/locale'
import React, { useRef, useState, useEffect, useLayoutEffect } from 'react'
import {
  MousePointer2,
  Undo2,
  Redo2,
  Trash2,
  Scissors,
  Magnet,
  Plus,
  Lock,
  LockOpen,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  Headphones,
  Minus,
  Flag,
  Layers,
  Copy,
  Group,
  AudioLines,
  Video,
  Type,
  PanelBottomClose,
  PanelBottomOpen,
  Maximize2,
  Ellipsis,
  Captions,
  Box,
  Image,
  Code,
  Shapes,
  Brackets,
} from 'lucide-react'
import { useStudio, useFrame, st } from './state'
import { cx, Btn, drag, Wave, drop, Select } from './common'
import {
  type Seq,
  type Track,
  type Clip,
  active,
  codeTime,
  clamp,
  end,
  newTrack,
  id,
  media,
} from '../shared/model'
import { available, trim, copyInto, snap } from '../shared/edit'
const header = 184,
  ruler = 30
const shortcut = (label: string, name: string) =>
  tr(label).slice(0, -1) + (st.prefs.shortcut[name]?.toUpperCase() || label.slice(-1))
const drawn = (s: Seq) => s.clips.filter(c => st.selected.includes(c.id) && available(s, c))
function markMenu(e: React.MouseEvent, c: Clip) {
  e.preventDefault()
  e.stopPropagation()
  if (!st.selected.includes(c.id)) st.select(c)
  st.menu(e.clientX, e.clientY, [
    [
      tr('プロパティ'),
      () => {
        st.right = 'プロパティ'
        st.simple ? st.bump() : st.arrange({ hideRight: false })
      },
    ],
    [shortcut('再生ヘッドで分割　B', 'split'), () => st.command('split'), !available(st.seq, c)],
    [tr('複製　⌘D'), () => st.command('duplicate')],
    [tr('コピー　⌘C'), () => st.command('copy')],
    [
      c.group ? tr('グループ解除') : tr('グループ化'),
      () => st.command('group'),
      !c.group && st.selected.length < 2,
    ],
    [c.locked ? tr('ロック解除') : tr('ロック'), () => st.command('lock')],
    [tr('AIに選択範囲の編集を依頼'), () => st.startChat('')],
    [tr('演出に登録'), () => st.show('preset', c)],
    [tr('削除'), () => st.command('delete'), !available(st.seq, c)],
    [tr('リップル削除'), () => st.command('ripple'), !available(st.seq, c)],
  ])
}
export function Timeline() {
  const u = useStudio(),
    s = u.seq,
    layout = u.layout,
    el = useRef<HTMLDivElement>(null),
    [scroll, setScroll] = useState([0, 0, 1200, 330]),
    [guide, setGuide] = useState<number>(),
    [hint, setHint] = useState<any>(),
    [area, setArea] = useState<any>()
  // Keep the first four layers visible in the compact editor when space allows.
  // Hit testing, selection and virtualization all use this same lane height.
  const LH = u.simple ? clamp(Math.floor((scroll[3] - ruler) / 4), 34, 47) : 54
  const px = u.scale / s.fps,
    width = Math.max(scroll[2] - header, (u.total + s.fps * 12) * px, (u.head + s.fps) * px)
  const left = scroll[0],
    visible = scroll[2]
  const step =
    [1, 2, 5, 10, 15, ...[0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600].map(t => t * s.fps)]
      .sort((a, b) => a - b)
      .find(t => t * px > 72) || s.fps * 3600
  const ticks = Array.from(
    { length: Math.ceil(visible / (px * step)) + 3 },
    (_, i) => (Math.floor(left / (px * step)) + i) * step,
  )
  const pos = (x: number) =>
    Math.max(0, (x - el.current!.getBoundingClientRect().left + el.current!.scrollLeft - header) / px)
  const row = (y: number) =>
    Math.floor((y - el.current!.getBoundingClientRect().top + el.current!.scrollTop - ruler) / LH)
  const pointer = useRef<HTMLDivElement>(null)
  const reveal = u.reveal
  useLayoutEffect(() => {
    if (
      !reveal ||
      !el.current ||
      reveal.doc !== u.doc ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      performance.now() - reveal.time > 700
    )
      return
    if (!pointer.current || u.playing || u.draft || u.modal) return
    return stageEdits(el.current, pointer.current, reveal.before, s.clips, px)
  }, [reveal, u.doc, px, u.playing, u.modal, layout.hideBottom])
  const viewKey = u.viewKey
  const follow = () => {
    const d = el.current
    if (!d) return
    u.positions.set(viewKey, [d.scrollLeft, d.scrollTop])
    setScroll([d.scrollLeft, d.scrollTop, d.clientWidth, d.clientHeight])
  }
  useLayoutEffect(() => {
    if (!el.current) return
    const xy = u.positions.get(viewKey)
    if (xy) el.current.scrollTo(...xy)
    const ro = new ResizeObserver(follow)
    ro.observe(el.current)
    follow()
    return () => ro.disconnect()
  }, [layout.hideBottom, u.simple])
  useEffect(() => {
    if (!el.current) return
    const d = el.current
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault()
        const dx = e.clientX - d.getBoundingClientRect().left - header,
          before = (dx + d.scrollLeft) / st.scale
        st.scale = clamp(st.scale * Math.exp(-e.deltaY * 0.012), 0.5, 1400)
        st.bump()
        requestAnimationFrame(() => (d.scrollLeft = before * st.scale - dx))
      } else if (e.shiftKey && e.deltaY) {
        e.preventDefault()
        d.scrollLeft += e.deltaY
      }
    }
    d.addEventListener('wheel', wheel, { passive: false })
    return () => d.removeEventListener('wheel', wheel)
  }, [layout.hideBottom, u.simple])
  useEffect(
    () =>
      st.onTime(() => {
        const d = el.current
        if (!d) return
        if (st.playing && st.head * px > d.scrollLeft + d.clientWidth - header - 10)
          d.scrollLeft = st.head * px - 30
        if (st.playing && st.head * px < d.scrollLeft) d.scrollLeft = st.head * px
      }),
    [px],
  )
  function moveClip(e: React.PointerEvent, c: Clip, side: 'left' | 'right' | 'move') {
    if (e.button !== 0) return
    if (e.shiftKey || e.metaKey) {
      u.select(c, true)
      e.stopPropagation()
      return
    }
    if (!u.selected.includes(c.id)) u.select(c)
    if (!available(s, c)) {
      e.stopPropagation()
      return
    }
    if (u.playing) u.stop()
    const base = u.doc,
      keys = u.selected.slice(),
      items = drawn(s),
      anchorX = e.clientX,
      initial = el.current!.scrollLeft
    const dup = side === 'move' && e.altKey,
      ids = items.map(() => id())
    let changed = false
    const top = Math.min(...items.map(v => s.tracks.findIndex(t => t.id === v.track))),
      bottom = Math.max(...items.map(v => s.tracks.findIndex(t => t.id === v.track)))
    const first = Math.min(...items.map(v => v.start)),
      ti = s.tracks.findIndex(t => t.id === c.track)
    drag(
      e,
      (x, y, ev) => {
        const parent = el.current!,
          r = parent.getBoundingClientRect()
        if (x > r.right - 20) parent.scrollLeft += 12
        if (x < r.left + header + 15) parent.scrollLeft -= 12
        const next = structuredClone(base),
          q = active(next)
        let delta = Math.round((x - anchorX + parent.scrollLeft - initial) / px)
        const moving = side === 'move'
        const edges = moving
          ? items.flatMap(v => [v.start + delta, end(v) + delta])
          : [(side === 'left' ? c.start : end(c)) + delta]
        const snapped = snap(s, dup ? [] : keys, edges, u.head, u.snap && !ev.shiftKey ? 7 / px : -1)
        delta += snapped.delta
        setGuide(snapped.guide)
        const dy = clamp(row(y) - ti, -top, s.tracks.length - bottom - 1)
        if (moving) delta = Math.max(-first, delta)
        let list = drawn(q)
        if (dup) {
          copyInto(q, items, first, ids)
          list = q.clips.filter(v => ids.includes(v.id))
        }
        const movable = list.every(v => !q.tracks[q.tracks.findIndex(t => t.id === v.track) + dy]?.locked)
        for (const item of list) {
          if (moving) {
            item.start += delta
            if (movable) item.track = q.tracks[q.tracks.findIndex(t => t.id === item.track) + dy].id
          } else if (item.id === c.id) trim(item, q, side, delta, u.assets)
        }
        const cur = list[items.findIndex(v => v.id === c.id)]
        if (!cur) return
        changed = true
        u.draft = next
        setHint({ x, y, info: codeTime(cur.start, q.fps) + '  ·  ' + codeTime(cur.len, q.fps) })
        if (dup) u.selected = ids
        u.bump()
      },
      cancel => {
        const next = u.draft
        u.draft = undefined
        setHint(undefined)
        setGuide(undefined)
        if (!cancel && next && changed) {
          u.trackId = active(next).clips.find(t => t.id === u.selected[0])?.track || u.trackId
          if (
            u.doc.rev !== base.rev &&
            JSON.stringify(u.doc.sequences) === JSON.stringify(base.sequences)
          ) {
            next.rev = u.doc.rev
            u.commit(u.doc, next, 'クリップ操作')
          } else u.commit(base, next, dup ? '複製' : side === 'move' ? '移動' : 'トリム')
        } else {
          u.selected = keys
          u.bump()
        }
      },
    )
  }
  function seek(e: React.PointerEvent) {
    if (e.button !== 0) return
    u.stop()
    u.seek(pos(e.clientX))
    drag(e, x => u.seek(pos(x)))
  }
  function areaStart(e: React.PointerEvent, t: Track) {
    if (e.button !== 0) return
    u.stop()
    u.trackId = t.id
    const x0 = pos(e.clientX),
      y0 = row(e.clientY),
      sel = e.shiftKey ? u.selected : []
    u.selected = sel
    u.seek(x0)
    u.bump()
    drag(
      e,
      (x, y) => {
        const x1 = pos(x),
          y1 = row(y),
          lo = Math.min(x0, x1),
          hi = Math.max(x0, x1),
          min = Math.max(0, Math.min(y0, y1)),
          max = Math.max(y0, y1)
        const tracks = s.tracks.slice(min, max + 1).map(t => t.id)
        u.selected = [
          ...new Set([
            ...sel,
            ...s.clips.filter(c => tracks.includes(c.track) && c.start < hi && end(c) > lo).map(c => c.id),
          ]),
        ]
        setArea({
          left: header + lo * px,
          width: (hi - lo) * px,
          top: ruler + min * LH,
          height: (max - min + 1) * LH,
        })
        u.bump()
      },
      () => setArea(undefined),
    )
  }
  const setTrack = (i: number, patch: Partial<Track>) =>
    u.edit(q => Object.assign(q.tracks[i], patch), 'レイヤー')
  const trackMenu = (e: React.MouseEvent, t: Track, i: number) => {
    e.preventDefault()
    e.stopPropagation()
    const move = (n: number) =>
      u.edit(q => {
        q.tracks.splice(i + n, 0, ...q.tracks.splice(i, 1))
      }, 'レイヤー順')
    u.menu(e.clientX, e.clientY, [
      [tr('名前の変更'), () => u.show('track', t)],
      [tr('上へ移動'), () => move(-1), i === 0],
      [tr('下へ移動'), () => move(1), i === s.tracks.length - 1],
      [t.solo ? tr('ソロ解除') : tr('ソロ再生'), () => setTrack(i, { solo: !t.solo })],
      [
        tr('レイヤーを削除'),
        () => u.show('removeTrack', t),
        s.tracks.length <= 1 || t.locked || s.clips.some(c => c.track === t.id && c.locked),
      ],
    ])
  }
  const setSeq = (v: string) => {
    u.stop()
    u.edit((_, d) => {
      d.active = v
    }, 'シーケンス切替')
  }
  return (
    <div className="timeline">
      <div aria-hidden="true" className="editCrew" ref={pointer}>
        <div className="editPointer" hidden>
          <MousePointer2 size={24} fill="var(--accent)" stroke="white" strokeWidth={1.6} />
          <b>AI</b>
          <span />
          <i />
        </div>
      </div>
      <div className="tools">
        {(!u.simple || u.doc.sequences.length > 1) && (
          <div className="seqSelect">
            <Select
              label={tr('シーケンス')}
              value={s.id}
              options={Object.fromEntries(u.doc.sequences.map(v => [v.id, v.name]))}
              onChange={setSeq}
            />
            <Btn
              label={tr('シーケンス操作')}
              icon={Plus}
              onClick={e =>
                u.menu(e.clientX, e.clientY, [
                  [tr('新規シーケンス'), () => u.show('newSeq')],
                  [tr('名前を変更'), () => u.show('seq')],
                  [
                    tr('複製'),
                    () => {
                      const v = structuredClone(s)
                      v.id = id()
                      v.name += ' 2'
                      u.edit((_, d) => {
                        d.sequences.push(v)
                        d.active = v.id
                      }, tr('シーケンス複製'))
                      u.selected = []
                      u.seek(0)
                    },
                  ],
                  [tr('別の比率で作成'), () => u.show('ratio')],
                  [tr('シーケンスを削除'), () => u.show('removeSeq'), u.doc.sequences.length === 1],
                ])
              }
            />
          </div>
        )}
        <Btn
          icon={Undo2}
          label={tr('取り消す ⌘Z')}
          disabled={!u.history.past.length}
          onClick={() => u.undo()}
        />
        <Btn
          icon={Redo2}
          label={tr('やり直す ⇧⌘Z')}
          disabled={!u.history.future.length}
          onClick={() => u.undo(true)}
        />
        <i className="sep" />
        <Btn icon={Scissors} label={shortcut('分割 B', 'split')} onClick={() => u.command('split')} />
        <Btn icon={Copy} label={tr('複製 ⌘D')} disabled={!u.first} onClick={() => u.command('duplicate')} />
        <Btn icon={Trash2} label={tr('削除')} disabled={!u.first} onClick={() => u.command('delete')} />
        {!u.simple && (
          <>
            <Btn
              icon={Group}
              label={tr('グループ化・解除')}
              disabled={u.selected.length < 2 && !u.first?.group}
              onClick={() => u.command('group')}
            />
            <i className="sep" />
            <Btn icon={Flag} label={shortcut('マーカー M', 'marker')} onClick={() => u.command('marker')} />
            <Btn
              icon={Magnet}
              label={tr('スナップ')}
              active={u.snap}
              onClick={() => {
                u.snap = !u.snap
                u.bump()
              }}
            />
            <Btn
              icon={Brackets}
              label={tr('範囲 I / O')}
              active={!!s.range}
              onClick={e =>
                u.menu(e.clientX, e.clientY, [
                  [tr('開始点を設定　I'), () => u.command('start')],
                  [tr('終了点を設定　O'), () => u.command('end')],
                  [tr('範囲を解除'), () => u.edit(q => delete q.range)],
                ])
              }
            />
            <Btn
              icon={Layers}
              label={tr('レイヤー追加')}
              disabled={s.tracks.length >= 256}
              onClick={() =>
                u.edit(
                  q => q.tracks.unshift(newTrack(tr('レイヤー ') + (s.tracks.length + 1))),
                  'レイヤー追加',
                )
              }
            />
          </>
        )}
        <span className="spacer" />
        <Btn
          icon={Maximize2}
          label={shortcut('全体を表示 F', 'fit')}
          onClick={() => {
            u.command('fit')
            if (el.current) el.current.scrollLeft = 0
          }}
        />
        <Btn
          icon={Minus}
          label={tr('縮小')}
          onClick={() => {
            u.scale = Math.max(0.5, u.scale / 1.4)
            u.bump()
          }}
        />
        <input
          className="zoom"
          type="range"
          min="-1"
          max="7.2"
          step=".01"
          aria-label={tr('時間軸の拡大率')}
          value={Math.log(u.scale)}
          onChange={e => {
            u.scale = Math.exp(+e.target.value)
            u.bump()
          }}
        />
        <Btn
          icon={Plus}
          label={tr('拡大')}
          onClick={() => {
            u.scale = Math.min(1400, u.scale * 1.4)
            u.bump()
          }}
        />
        {!u.simple && (
          <Btn
            icon={layout.hideBottom ? PanelBottomOpen : PanelBottomClose}
            label={tr('タイムラインの表示切替')}
            onClick={() => u.arrange({ hideBottom: !layout.hideBottom })}
          />
        )}
      </div>
      {(u.simple || !layout.hideBottom) && (
        <div className="scrollTimeline" ref={el} onScroll={follow}>
          <div className="trackCanvas" style={{ width: header + width, minHeight: '100%' }}>
            <div className="ruler">
              <div className="rulerCap">
                <Clock />
              </div>
              <div className="measures" style={{ width }} onPointerDown={seek}>
                {s.range && (
                  <i
                    className="inout"
                    style={{ left: s.range[0] * px, width: (s.range[1] - s.range[0]) * px }}
                  />
                )}
                {ticks.map(f => (
                  <div className="tick" style={{ left: f * px, width: step * px }} key={f}>
                    {codeTime(f, s.fps).slice(3)}
                    <i />
                    <i />
                    <i />
                  </div>
                ))}
                {s.markers.map(v => (
                  <button
                    key={v.f}
                    title={v.name}
                    className="marker"
                    style={{ left: v.f * px }}
                    onPointerDown={e => {
                      e.stopPropagation()
                      u.stop()
                      u.seek(v.f)
                      drag(
                        e,
                        x => u.seek(pos(x)),
                        cancel => {
                          if (!cancel && u.head !== v.f && !u.seq.markers.some(m => m.f === u.head))
                            u.edit(q => {
                              const marker = q.markers.find(m => m.f === v.f)
                              if (marker) marker.f = u.head
                            })
                        },
                      )
                    }}
                    onDoubleClick={() => u.show('marker', v)}
                  >
                    <Flag size={13} />
                  </button>
                ))}
              </div>
            </div>
            {s.tracks.map((t, i) => (
              <div
                className={cx('lane', t.locked && 'locked', u.trackId === t.id && 'target')}
                key={t.id}
                style={{ height: LH }}
              >
                <div
                  className="laneHead"
                  onContextMenu={e => trackMenu(e, t, i)}
                  onClick={() => {
                    u.trackId = t.id
                    u.bump()
                  }}
                  onDoubleClick={() => u.show('track', t)}
                >
                  <span className="trackNo">{String(i + 1).padStart(2, '0')}</span>
                  <span className="truncate" title={t.name}>
                    {t.name}
                  </span>
                  <span className="spacer" />
                  <Btn
                    small
                    label={t.hidden ? tr('表示') : tr('非表示')}
                    icon={t.hidden ? EyeOff : Eye}
                    active={t.hidden}
                    onClick={() => setTrack(i, { hidden: !t.hidden })}
                  />
                  <Btn
                    small
                    label={tr('ミュート')}
                    icon={t.mute ? VolumeX : t.solo ? Headphones : Volume2}
                    active={t.mute || t.solo}
                    onClick={() => setTrack(i, { mute: !t.mute })}
                  />
                  <Btn
                    small
                    label={tr('ロック')}
                    icon={t.locked ? Lock : LockOpen}
                    active={t.locked}
                    onClick={() => setTrack(i, { locked: !t.locked })}
                  />
                  <Btn small label={tr('レイヤー操作')} icon={Ellipsis} onClick={e => trackMenu(e, t, i)} />
                </div>
                <div
                  className="laneBody"
                  data-track={i}
                  onPointerDown={e => areaStart(e, t)}
                  onDragOver={e => {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'copy'
                    e.currentTarget.classList.add('over')
                  }}
                  onDragLeave={e => e.currentTarget.classList.remove('over')}
                  onDrop={e => {
                    e.currentTarget.classList.remove('over')
                    void drop(e, t.id, Math.round(pos(e.clientX)))
                  }}
                >
                  {i * LH < scroll[1] + scroll[3] + 100 &&
                    (i + 1) * LH > scroll[1] - 100 &&
                    s.clips
                      .filter(
                        c =>
                          c.track === t.id && end(c) * px > left - 50 && c.start * px < left + visible + 10,
                      )
                      .map(c => {
                        const a = u.assets[c.asset || ''],
                          Icon = c.locked
                            ? Lock
                            : (
                                {
                                  video: Video,
                                  image: Image,
                                  audio: AudioLines,
                                  text: Type,
                                  subtitle: Captions,
                                  code: Code,
                                  model: Box,
                                  scene: Box,
                                } as any
                              )[c.kind] || Shapes
                        return (
                          <div
                            role="button"
                            key={c.id}
                            data-id={c.id}
                            aria-label={c.name}
                            title={c.name + ' · ' + codeTime(c.len, s.fps)}
                            className={cx(
                              'clip',
                              c.kind,
                              u.selected.includes(c.id) && 'selected',
                              t.hidden && 'dim',
                              c.group && 'grouped',
                            )}
                            style={{ left: c.start * px, width: Math.max(4, c.len * px - 1) }}
                            onPointerDown={e => moveClip(e, c, 'move')}
                            onDoubleClick={() => {
                              u.select(c)
                              u.right = 'プロパティ'
                              u.simple ? u.bump() : u.arrange({ hideRight: false })
                              if (c.kind === 'code') u.show('code')
                            }}
                            onContextMenu={e => markMenu(e, c)}
                          >
                            {a?.thumb && (
                              <div
                                className="film"
                                style={{ backgroundImage: 'url(' + media(a.id, 'thumb') + ')' }}
                              />
                            )}
                            <span style={{ marginLeft: Math.max(0, left - c.start * px) }}>
                              <Icon size={13} />
                              <span>
                                {c.kind === 'text' || c.kind === 'subtitle' ? String(c.p.text) : c.name}
                              </span>
                            </span>
                            {a?.wave && (
                              <Wave
                                data={a.wave}
                                from={c.offset / (a.duration || 1)}
                                to={(c.offset + (c.len * c.speed) / s.fps) / (a.duration || 1)}
                              />
                            )}
                            {[
                              ...new Set(
                                Object.values(c.keys)
                                  .flat()
                                  .map(k => k.f),
                              ),
                            ].map(f => (
                              <i key={f} className="keyDot" style={{ left: (f - c.phase) * px }} />
                            ))}
                            {available(s, c) &&
                              (['left', 'right'] as const).map(side => (
                                <b
                                  className={'trim ' + side}
                                  key={side}
                                  onPointerDown={e => moveClip(e, c, side)}
                                />
                              ))}
                          </div>
                        )
                      })}
                </div>
              </div>
            ))}
            {area && <div className="marquee" style={area} />}
            {guide != null && <div className="snapLine" style={{ left: header + guide * px }} />}
            <Head px={px} seek={seek} />
          </div>
        </div>
      )}
      {hint && (
        <div
          className="dragInfo"
          style={{ left: clamp(hint.x, 10, window.innerWidth - 185), top: hint.y - 42 }}
        >
          {hint.info}
        </div>
      )}
    </div>
  )
}
function Clock() {
  const f = useFrame()
  return <code>{codeTime(f, st.seq.fps)}</code>
}
function Head({ px, seek }: { px: number; seek: (e: React.PointerEvent) => void }) {
  const f = useFrame()
  return (
    <div className="playhead" style={{ left: header + px * f }}>
      <b onPointerDown={seek} />
    </div>
  )
}

// Animate only the visible result of the already committed edit. No synthetic input or extra undo steps.
function stageEdits(view: HTMLElement, crew: HTMLElement, before: Clip[], clips: Clip[], px: number) {
  const prev = new Map(before.map(c => [c.id, c]))
  const nodes = new Map(
    Array.from(view.querySelectorAll<HTMLElement>('.clip[data-id]'), n => [n.dataset.id, n]),
  )
  const area = view.getBoundingClientRect(),
    left = area.left + header,
    right = area.right - 12
  const edits = clips
    .filter(c => nodes.has(c.id) && JSON.stringify(prev.get(c.id)) !== JSON.stringify(c))
    .sort((a, b) => a.start - b.start)
    .map(c => {
      const node = nodes.get(c.id)!
      return { c, node, r: node.getBoundingClientRect(), old: prev.get(c.id) }
    })
    .filter(
      ({ r }) => r.right > left && r.left < right && r.bottom > area.top + ruler && r.top < area.bottom,
    )

  if (!edits.length || right - left < 40) return
  const animations: Animation[] = []
  const cleanups: (() => void)[] = []
  const sourceTile = new Map<string, DOMRect>()
  for (const source of document.querySelectorAll<HTMLElement>('.assetTile[data-asset]')) {
    sourceTile.set(source.dataset.asset!, source.getBoundingClientRect())
  }
  const template = crew.firstElementChild!
  const colors = ['#7355dd', '#087f94', '#ce4b7f', '#3567dc', '#068569', '#b66019']
  const jobs = editTiming(edits.length)
  const batch = document.createDocumentFragment()
  const flights: Promise<Animation>[] = []
  const animate = (
    el: Element,
    frames: Keyframe[],
    delay: number,
    duration: number,
    fill: FillMode = 'none',
    easing = 'ease-in-out',
  ) => {
    animations.push(el.animate(frames, { delay, duration, fill, easing }))
  }
  jobs.forEach(({ first, end: limit, delay, step, duration: total }, index) => {
    const pointer = template.cloneNode(true) as HTMLElement
    pointer.hidden = false
    pointer.style.setProperty('--accent', colors[index % colors.length])
    pointer.querySelector('b')!.textContent = jobs.length > 1 ? 'AI ' + (index + 1) : 'AI'
    if (jobs.length > 9) pointer.classList.add('dense')
    batch.appendChild(pointer)
    cleanups.push(() => pointer.remove())
    const badge = pointer.querySelector('span')!
    const ring = pointer.querySelector('i')!
    const path: Keyframe[] = []
    const move = (t: number, x: number, y: number, opacity = 1, pressed = false) => {
      path.push({
        offset: t / total,
        opacity,
        transform: 'translate(' + x + 'px,' + y + 'px) scale(' + (pressed ? 0.82 : 1) + ')',
        easing: 'cubic-bezier(.42,0,.25,1)',
      })
    }
    const xy = (x: number) => clamp(x, left + 2, right)
    const tasks = edits.slice(first, limit)
    tasks.forEach(({ node, c, r, old }, i) => {
      const t = delay + i * step
      const y = clamp(r.top + r.height * 0.5, area.top + ruler + 2, area.bottom - 8)
      const start = xy(Math.max(left, r.left) + Math.min(r.width * 0.33, 28))
      const end = xy(r.right - 2)
      const trim = r.right <= right + 4 && r.width > 42 && (!old || old.len !== c.len)
      const inset = trim ? Math.min(40, r.width * 0.27) : 0
      const initialOffset = old ? xy(start + (old.start - c.start) * px) - start : 0
      const source = c.asset && sourceTile.get(c.asset)
      const from =
        source && source.bottom < area.top && source.top > 0
          ? [source.left + source.width / 2, source.top + source.height / 2]
          : [xy(start + (index % 2 ? -1 : 1) * (38 + 18 * (index % 4))), area.top - 16 - (index % 3) * 26]
      const grab = old ? [start + initialOffset, y] : from
      if (!i) move(delay, grab[0] + 18, grab[1] - 26, 0)
      move(t + step * 0.18, grab[0], grab[1])
      move(t + step * 0.24, grab[0], grab[1], 1, true)
      move(t + step * 0.48, start, y, 1, true)
      move(t + step * 0.53, start, y)
      if (jobs.length <= 9) {
        const tag = badge.cloneNode() as HTMLElement
        tag.textContent =
          (old ? tr('調整') + ' · ' : '') +
          (['text', 'subtitle'].includes(c.kind) ? String(c.p.text || c.name) : c.name)
        const film = node.querySelector<HTMLElement>('.film')
        if (film?.style.backgroundImage) {
          tag.style.backgroundImage = film.style.backgroundImage
          tag.style.backgroundPosition = '4px center'
          tag.style.backgroundRepeat = 'no-repeat'
          tag.style.backgroundSize = '36px 21px'
          tag.style.paddingLeft = '48px'
        }
        pointer.appendChild(tag)
        cleanups.push(() => tag.remove())
        animate(
          tag,
          [
            { opacity: 0, transform: 'translateY(4px)' },
            { opacity: 1, offset: 0.18 },
            { opacity: 1, offset: 0.82 },
            { opacity: 0, transform: 'translateY(0px)' },
          ],
          t + 0.18 * step,
          0.39 * step,
        )
      }
      const pulse = (time: number) =>
        animate(
          ring,
          [
            { opacity: 1, transform: 'scale(.4)' },
            { opacity: 0, transform: 'scale(1.48)' },
          ],
          time,
          step * 0.24,
        )
      pulse(t + 0.49 * step)
      const typing = ['text', 'subtitle'].includes(c.kind) && (!old || old.p.text !== c.p.text)
      const hit = trim ? xy(end - inset) : xy(start + Math.min(20, r.width / 3))
      move(t + 0.65 * step, hit, y)
      move(t + 0.7 * step, hit, y, 1, true)
      move(t + 0.89 * step, trim ? end : hit, y, 1, true)
      move(t + 0.94 * step, trim ? end : hit, y)
      if (trim || typing) pulse(t + 0.7 * step)
      const width = r.width - inset + 'px'
      const glow = 'inset 0 0 0 2px ' + colors[index % colors.length]
      animate(
        node,
        [
          {
            opacity: old ? 1 : 0,
            transform: 'translate(' + initialOffset + 'px,' + (old ? 0 : -10) + 'px)',
            width: old ? Math.max(4, old.len * px - 1) + 'px' : width,
          },
          { opacity: 1, offset: 0.24, transform: 'none', boxShadow: glow, width },
          { opacity: 1, offset: 0.49, boxShadow: glow, width },
          { opacity: 1, offset: 0.84, boxShadow: glow, width: r.width + 'px' },
          { opacity: 1, transform: 'none', boxShadow: 'none', width: r.width + 'px' },
        ],
        t + step * 0.37,
        step * 0.63,
        'backwards',
      )
      const label = node.querySelector<HTMLElement>(':scope > span > span')
      if (typing && label) {
        const original = label.style.display
        label.style.display = 'inline-block'
        cleanups.push(() => {
          label.style.display = original
        })
        animate(
          label,
          [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }],
          t + step * 0.52,
          step * 0.45,
          'backwards',
          'steps(' + clamp(Array.from(String(c.p.text)).length, 1, 26) + ')',
        )
      }
      if (i === tasks.length - 1) move(total, xy((trim ? end : hit) + 24), y - 18, 0)
    })
    flights.push(pointer.animate(path, { duration: total, easing: 'linear' }).finished)
  })
  crew.appendChild(batch)
  const abort = new AbortController()
  const stop = () => {
    abort.abort()
    crew
      .querySelectorAll('.editPointer:not([hidden])')
      .forEach(p => p.getAnimations().forEach(a => a.cancel()))
    animations.splice(0).forEach(a => a.cancel())
    cleanups.splice(0).forEach(f => f())
  }
  Promise.allSettled(flights).then(() => {
    if (!abort.signal.aborted) stop()
  })
  for (const event of ['pointerdown', 'keydown', 'wheel', 'resize', 'blur'])
    window.addEventListener(event, stop, { capture: true, signal: abort.signal })
  view.addEventListener('scroll', stop, { signal: abort.signal })
  return stop
}
