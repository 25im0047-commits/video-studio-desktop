import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { tr } from '../shared/locale'
import { Btn, cx } from './common'
import { useStudio } from './state'
import type { LiveTask } from './taskProgress'
import { useTaskProgress } from './useTaskProgress'

function TabProgress({ task }: { task: LiveTask }) {
  const { percent, stale } = useTaskProgress(task)
  const label =
    task.status === 'waiting'
      ? tr('待機中')
      : stale
        ? tr('更新待ち')
        : task.draw?.phase === 'slow'
          ? tr('保留')
          : task.draw?.phase === 'error'
            ? tr('描画を中断')
            : task.draw?.phase === 'stopped'
              ? tr('停止')
              : percent === undefined
                ? tr('制作中')
                : (task.scenery ? '' : '≈') + percent + '%'
  return (
    <span className="tabProgress" title={task.scenery ? tr('描画の進捗') : tr('制作の進捗')}>
      {label}
    </span>
  )
}

export function ProjectTabs() {
  const u = useStudio()
  const bar = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const docs = u.tabs.flatMap(k => u.projects.find(d => d.id === k) ?? [])
  const order = docs.map(d => d.id).join('/')
  const current = u.page === 'editor' ? u.current : ''
  useLayoutEffect(() => {
    const track = bar.current!
    const measure = () => {
      // Compare to the full space, including the picker when visible.
      const width = track.parentElement!.clientWidth
      setOverflow(track.scrollWidth > width + 1)
      const active = track.querySelector<HTMLElement>('.current')
      if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    for (const tab of track.children) observer.observe(tab)
    return () => observer.disconnect()
  }, [current, order])
  return (
    <div className="projectStrip">
      <div
        className="tabs"
        ref={bar}
        role="group"
        aria-label={tr('開いているプロジェクト')}
        onWheel={e => {
          if (!e.deltaX && !e.shiftKey && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {docs.map(({ id: k, name }) => {
          const h = u.historyFor(k)
          const task =
            u.tasks.find(t => t.project === k && t.status === 'running') ??
            u.tasks.find(t => t.project === k && t.status === 'waiting')
          const state = h.error ? tr('保存エラー') : h.saving ? tr('保存中') : h.dirty ? tr('編集中') : ''
          return (
            <div className={cx('projectTab', current === k && 'current')} key={k}>
              <Btn
                aria-current={current === k ? 'page' : undefined}
                title={name}
                onClick={() => {
                  if (current !== k) u.open(k)
                }}
              >
                <span id={'project-name-' + k} className="truncate">
                  {name}
                </span>
                {state && <i className={cx('dot', h.error && 'failed')} title={state} aria-label={state} />}
                {task && <TabProgress task={task} />}
              </Btn>
              <Btn
                icon={X}
                small
                label={tr('タブを閉じる')}
                aria-describedby={'project-name-' + k}
                onClick={() => u.closeTab(k).catch(u.fail)}
              />
            </div>
          )
        })}
      </div>
      {overflow && (
        <label className="tabPicker" title={tr('タブ一覧')}>
          <ChevronDown size={16} />
          <select aria-label={tr('タブ一覧')} value={current} onChange={e => u.open(e.target.value)}>
            {!current && (
              <option disabled value="">
                {tr('タブ一覧')}
              </option>
            )}
            {docs.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
