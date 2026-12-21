import { tr } from '../shared/locale'
import React, { useEffect, useLayoutEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  PanelLeft,
  PanelRight,
  Ellipsis,
  Home,
  HardDrive,
  Brain,
  Settings,
  Folder,
  Plus,
  LibraryBig,
  WandSparkles,
  Box,
  Palette,
  AudioLines,
  Sparkles,
  Plug,
  History,
  Save,
  Download,
  Check,
  LoaderCircle,
  X,
  Activity,
  SlidersHorizontal,
  Layers,
  FileVideo2,
  type LucideIcon,
} from 'lucide-react'
import { chatSelection, st, useStudio, call, layoutDefault } from './state'
import { drag, Btn, cx, Dialog, drop } from './common'
import { clamp } from '../shared/model'
import { Library, Assets, Materials, Effects, AssetDialog } from './Library'
import { ProjectTabs } from './ProjectTabs'
import { AI, Usage, Approval } from './AI'
import { InstallDialog, ToolDialog } from './Extensions'
import { Sounds } from './Sounds'
import { LookDialog } from './Looks'
import { Inspector, CodeDialog } from './Inspector'
import { Viewer } from './Viewer'
import { Timeline } from './Timeline'
import {
  Projects,
  ProjectDialog,
  ProjectInfo,
  Entries,
  EntryDialog,
  Versions,
  copyProject,
} from './Project'
import { ExportDialog, Jobs, Compare } from './Jobs'
import { Finished, OpenFinished } from './Finished'
import { SettingsDialog } from './Settings'
import { Storage, StorageControls, StoragePolicy, LowSpace } from './Storage'
import { Generate, Captions, Web, Demo } from './Generate'
import { ContextDialog } from './Context'
import { Memories, Records } from './Knowledge'
import { ShareDialog, Classify } from './Sharing'
import { NewSection, SectionDialog } from './Sections'
import './studio.css'
import './editor.css'
import './panels.css'
import { Start } from './Start'
import { ModeButton, msg } from './Creative'
import { Setup } from './Setup'
import './creative.css'
const pages: Record<string, [string, LucideIcon]> = {
  home: ['プロジェクト', Folder],
  finished: ['完成動画', FileVideo2],
  assets: ['素材', LibraryBig],
  effects: ['エフェクト・演出', WandSparkles],
  materials: ['3Dマテリアル', Box],

  brand: ['ブランドキット', Palette],
  jobs: ['書き出し管理', Layers],
  memories: ['AIの記憶', Brain],
  storage: ['ストレージ', HardDrive],
  usage: ['AI利用状況', Activity],
  extensions: ['拡張機能', Plug],
}
function Logo() {
  return (
    <svg viewBox="0 0 40 40" width="29" height="29" fill="none" aria-label="VIDEO STUDIO">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="#715BF2" />
      <path d="M7.5 11H14L21.2 24.4L17.7 31Z" fill="white" />
      <path d="M18.4 10.5L33.5 20L18.4 29.5L23.4 20Z" fill="#D2C9FF" />
    </svg>
  )
}
function ActivityButton() {
  const u = useStudio(),
    pending = u.data.jobs.filter(j => ['queued', 'render', 'verify'].includes(j.state)),
    ai = u.tasks.filter(t => t.status === 'running' || t.status === 'waiting')
  const sounds = u.sounds.jobs.filter(j => ['waiting', 'running'].includes(j.state))
  const active = pending.find(j => j.state !== 'queued')
  return (
    <>
      {!!sounds.length && (
        <Btn icon={AudioLines} active label={tr('音声生成の進捗')} onClick={() => u.show('music')}>
          {sounds.length}
        </Btn>
      )}
      <Btn
        label={tr('書き出し管理')}
        active={!!pending.length}
        icon={Layers}
        onClick={() => u.goto('jobs')}
      >
        {active ? Math.round(active.progress * 100) + '%' : pending.length || undefined}
      </Btn>
      {ai.length > 0 && (
        <Btn active icon={Activity} label={tr('AI利用状況')} onClick={() => u.goto('usage')}>
          {ai.length}
        </Btn>
      )}
    </>
  )
}
function HomePage() {
  const u = useStudio(),
    p = u.page
  const render = () => {
    switch (p) {
      case 'home':
        return <Projects />
      case 'assets':
        return <Assets large />
      case 'effects':
        return <Effects large />
      case 'materials':
        return <Materials />
      case 'template':
      case 'brand':
        return <Entries type={p} />
      case 'jobs':
        return <Jobs />
      case 'finished':
        return <Finished />
      case 'memories':
        return <Memories />
      case 'storage':
        return <Storage />
      case 'usage':
      case 'extensions':
        return <Usage mcp={p === 'extensions'} />
    }
  }
  return (
    <main className="home">
      <aside className="rail">
        <div className="wordmark">
          <Logo />
          VIDEO STUDIO
        </div>
        <nav>
          {Object.entries(pages).map(([k, [name, I]], i) => (
            <React.Fragment key={k}>
              {(i === 2 || i === 6) && <hr />}
              <Btn icon={I} active={p === k} onClick={() => u.goto(k)}>
                {tr(name)}
                {k === 'storage' && u.lowSpace && <i className="diskDot" />}
                {k === 'jobs' && u.data.jobs.some(j => j.state === 'render') && (
                  <LoaderCircle className="spin" size={13} />
                )}
              </Btn>
            </React.Fragment>
          ))}
        </nav>
        <div className="spacer" />
        {u.data.update && (
          <Btn icon={Download} active onClick={() => u.show('settings', 5)}>
            {tr('更新があります')}
          </Btn>
        )}
        <Btn icon={Settings} onClick={() => u.show('settings')}>
          {tr('設定')}
        </Btn>
      </aside>
      <div className="page column">
        <div className="homeTop">
          <ProjectTabs />
          <div className="spacer" />
          {p !== 'storage' && <LowSpace compact />}
        </div>
        <div className={p === 'home' ? 'startScroll scroll' : 'column'}>
          {p === 'home' && <Start />}
          <div className="pageHead">
            <h1>{p === 'home' ? msg('プロジェクト', 'Projects') : tr(pages[p][0])}</h1>
            <span className="spacer" />
            {(p === 'home' || p === 'finished') && <OpenFinished />}
            {p === 'finished' && (
              <Btn icon={Settings} label={tr('完成動画の設定')} onClick={() => u.show('settings', 2)} />
            )}
            {p === 'home' && <NewSection />}
            {p === 'storage' && <StorageControls />}
            {p === 'home' && (u.projects.length > 0 || u.management.sections.length > 0) && (
              <Btn icon={Plus} onClick={() => u.show('new')}>
                {tr('新規プロジェクト')}
              </Btn>
            )}
            {p === 'effects' && (
              <Btn icon={Plus} onClick={() => u.show('extension')}>
                {tr('演出を読み込む')}
              </Btn>
            )}
            {p === 'materials' && (
              <Btn
                icon={Plus}
                onClick={() =>
                  u.show('material', { roughness: 0.2, metalness: 0.3, color: '#d8d6ef', paint: true })
                }
              >
                {tr('材質を作成')}
              </Btn>
            )}
          </div>
          <div key={p} className={'pageContent column ' + p + 'Page'}>
            {render()}
          </div>
        </div>
      </div>
    </main>
  )
}
function Editor() {
  const u = useStudio(),
    d = u.doc,
    l = u.layout,
    simple = u.simple
  const [dims, resize] = useState([innerWidth, innerHeight])
  useEffect(() => {
    const change = () => resize([innerWidth, innerHeight])
    window.addEventListener('resize', change)
    return () => window.removeEventListener('resize', change)
  }, [])
  const side = (k: 'left' | 'right', other: boolean) =>
    clamp(l[k], k === 'left' ? 230 : 262, dims[0] * (other ? 0.33 : 0.47))
  const right = simple ? clamp(dims[0] * 0.32, 330, 496) : l.hideRight ? 0 : side('right', !l.hideLeft),
    left = simple ? 0 : l.hideLeft ? 0 : Math.min(side('left', !!right), dims[0] - right - 370)
  const height = simple
    ? clamp(dims[1] * 0.27, 172, 295)
    : l.hideBottom
      ? 42
      : clamp(l.bottom, 186, dims[1] - (u.right === 'AI' && right ? 450 : 395))
  const pane = (k: 'left' | 'right' | 'bottom', size: number) => (
    <div
      className={'handle ' + k}
      onDoubleClick={() => u.arrange({ [k]: layoutDefault[k] })}
      onPointerDown={e => {
        const ox = e.clientX,
          oy = e.clientY
        drag(e, (x, y) =>
          u.arrange({
            [k]: Math.round(
              clamp(
                size + (k === 'bottom' ? oy - y : k === 'left' ? x - ox : ox - x),
                k === 'bottom' ? 186 : k === 'left' ? 230 : 262,
                k === 'bottom' ? innerHeight - 350 : innerWidth * 0.47,
              ),
            ),
          }),
        )
      }}
    />
  )
  const h = u.history
  return (
    <main className={cx('workspace', simple && 'simpleMode')}>
      <div className="topbar">
        <Btn
          icon={Home}
          label={tr('ホーム')}
          onClick={() => {
            void u.poster()
            u.goto('home')
          }}
        />
        <i className="sep" />
        <ProjectTabs />
        <LowSpace compact />
        <Btn icon={Plus} label={tr('新規プロジェクト')} onClick={() => u.show('new')} />
        <Btn
          icon={Ellipsis}
          label={tr('プロジェクトメニュー')}
          onClick={e =>
            u.menu(e.clientX, e.clientY, [
              [tr('プロジェクト設定'), () => u.show('project')],
              [tr('プロジェクト情報'), () => u.show('info', d.id)],
              [tr('プロジェクトを移動'), () => u.show('moveSection', d.id)],
              [tr('制作記録'), () => u.show('records', d.id)],
              [tr('プロジェクトを複製'), () => copyProject(u.doc)],

              [tr('プロジェクトをFinderで表示'), () => call('find', { project: d.id })],
              [tr('パネルを初期配置に戻す'), () => u.arrange(layoutDefault)],
              [tr('キーボードショートカット'), () => u.show('settings', 4)],
              [tr('設定'), () => u.show('settings')],
            ])
          }
        />
        <div className="spacer" />
        <ModeButton />
        <small className={cx('saveState', h.error && 'warn')}>
          {h.error ? tr('保存エラー') : h.saving ? tr('保存中') : h.dirty ? tr('編集中') : tr('保存済み')}
        </small>
        {!simple && (
          <>
            <Btn icon={Save} label={tr('現在の版を保存 ⌘S')} onClick={() => u.manual()} />
            <Btn icon={History} label={tr('バージョン履歴')} onClick={() => u.show('history')} />
            <i className="sep" />
            <Btn
              icon={PanelLeft}
              label={tr('ライブラリの表示切替')}
              active={!l.hideLeft}
              onClick={() => u.arrange({ hideLeft: !l.hideLeft })}
            />
            <Btn
              icon={PanelRight}
              label={tr('右パネルの表示切替')}
              active={!l.hideRight}
              onClick={() => u.arrange({ hideRight: !l.hideRight })}
            />
            <Btn
              icon={Sparkles}
              label={tr('AIチャット')}
              active={!l.hideRight && u.right === 'AI'}
              onClick={() => {
                u.right = !l.hideRight && u.right === 'AI' ? 'プロパティ' : 'AI'
                u.arrange({ hideRight: false })
              }}
            >
              AI
            </Btn>
          </>
        )}
        {simple && (
          <Btn icon={Plus} onClick={() => void u.import(undefined, { track: u.track.id, f: u.total })}>
            {msg('素材を追加', 'Add media')}
          </Btn>
        )}
        <ActivityButton />
        <Btn icon={Download} className="primary" disabled={!u.total} onClick={() => u.show('render')}>
          {tr('書き出し')}
        </Btn>
      </div>
      <div
        className="editArea"
        style={{
          gridTemplateColumns: [
            left ? left + 'px 5px' : '',
            'minmax(0,1fr)',
            right ? '5px ' + right + 'px' : '',
          ].join(' '),
        }}
      >
        {left > 0 && (
          <>
            <Library />
            {pane('left', left)}
          </>
        )}
        <Viewer key={u.current + u.seq.id} />
        {right > 0 && (
          <>
            {simple ? <i className="simpleEdge" /> : pane('right', right)}
            <div className="side">
              {(!simple || u.right !== 'AI') && (
                <div className="sideTabs">
                  {['プロパティ', 'AI'].map((v, i) => (
                    <Btn
                      key={v}
                      active={u.right === v}
                      icon={i ? Sparkles : SlidersHorizontal}
                      onClick={() => {
                        u.right = v
                        u.bump()
                      }}
                    >
                      {i ? tr('AIチャット') : tr(v)}
                    </Btn>
                  ))}
                  <div className="spacer" />
                  <Btn
                    icon={X}
                    small
                    label={tr('右パネルを閉じる')}
                    onClick={() => {
                      if (simple) {
                        u.right = 'AI'
                        u.bump()
                      } else u.arrange({ hideRight: true })
                    }}
                  />
                </div>
              )}
              {u.right === 'AI' ? <AI key={u.current} /> : <Inspector key={u.current} />}
            </div>
          </>
        )}
      </div>
      {simple ? <i className="simpleEdge" /> : pane('bottom', height)}
      <div className="dock" style={{ height }}>
        <Timeline key={u.current + u.seq.id} />
      </div>
    </main>
  )
}
import { Tour, PrivacyCard } from './Tour'
function Modals() {
  const u = useStudio(),
    m = u.modal
  const content = () => {
    switch (m) {
      case '':
        return
      case 'brand':
      case 'template':
      case 'preset':
      case 'material':
        return <EntryDialog />
      case 'extension':
        return <InstallDialog />
      case 'runExtension':
        return <ToolDialog />
      case 'setup':
        return <Setup />
      case 'direction':
        return null
      case 'asset':
        return u.data.book.assets[typeof u.meta === 'string' ? u.meta : u.meta.id] ? <AssetDialog /> : null
      case 'share':
        return <ShareDialog />
      case 'context':
        return <ContextDialog />
      case 'records':
        return <Records />
      case 'memories':
        return <Memories dialog />
      case 'classify':
        return <Classify />
      case 'looks':
        return u.first ? <LookDialog /> : null
      case 'code':
        return u.first ? <CodeDialog /> : null
      case 'demo':
        return <Demo />
      case 'speech':
      case 'image':
        return <Generate />
      case 'music':
        return <Sounds />
      case 'captions':
        return <Captions />
      case 'web':
        return <Web />
      case 'render':
        return <ExportDialog />
      case 'info':
        return <ProjectInfo />
      case 'storagePolicy':
        return <StoragePolicy />
      case 'tour':
        return <Tour />
      case 'settings':
        return <SettingsDialog />
      case 'compare':
        return <Compare />
      case 'history':
        return <Versions />
      case 'section':
      case 'moveSection':
      case 'removeSection':
        return <SectionDialog />
      default:
        return <ProjectDialog />
    }
  }
  return (
    <>
      <React.Fragment key={m}>{content()}</React.Fragment>
      {u.approvals.length > 0 && <Approval key={u.approvals[0].key + '/' + u.approvals[0].id} />}
      {u.error && (
        <Dialog
          title={tr('操作を完了できませんでした')}
          close={() => {
            u.error = ''
            u.bump()
          }}
          actions={
            <Btn
              className="primary"
              onClick={() => {
                u.error = ''
                u.bump()
              }}
            >
              {tr('閉じる')}
            </Btn>
          }
        >
          <pre>{u.error}</pre>
        </Dialog>
      )}
    </>
  )
}
function Context() {
  const u = useStudio(),
    m = u.context!,
    ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const d = ref.current!,
      rect = d.getBoundingClientRect()
    d.style.left = clamp(m.x, 5, innerWidth - rect.width - 5) + 'px'
    d.style.top = clamp(m.y, 5, innerHeight - rect.height - 5) + 'px'
    const off = (e: Event) => {
      if (!d.contains(e.target as Node)) {
        u.context = undefined
        u.bump()
      }
    }
    window.addEventListener('pointerdown', off, true)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('pointerdown', off, true)
      window.removeEventListener('blur', off)
    }
  }, [m])
  return (
    <div ref={ref} className="context" role="menu">
      {m.rows.map(([label, fn, disabled], i) => (
        <Btn
          key={i}
          role="menuitem"
          disabled={disabled}
          onClick={() => {
            u.context = undefined
            u.bump()
            Promise.resolve().then(fn).catch(u.fail)
          }}
        >
          {tr(label)}
        </Btn>
      ))}
    </div>
  )
}
function keys(e: KeyboardEvent) {
  const u = st,
    cmd = e.metaKey || e.ctrlKey,
    k = e.key.toLowerCase()
  if (cmd && k === 'c' && chatSelection()) return
  if (document.querySelector('dialog.conceptPicker[open],dialog.sampleLaunch[open]')) return
  if (
    k === 'tab' &&
    e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !e.isComposing &&
    !e.defaultPrevented &&
    !u.modal &&
    !u.context &&
    !u.approvals.length &&
    !u.error &&
    !u.draft &&
    u.tabs.length
  ) {
    e.preventDefault()
    const index = u.page === 'editor' ? u.tabs.indexOf(u.current) : -1
    const next =
      index < 0
        ? e.shiftKey
          ? u.tabs.length - 1
          : 0
        : (index + (e.shiftKey ? -1 : 1) + u.tabs.length) % u.tabs.length
    if (index !== next) u.open(u.tabs[next])
    return
  }
  if (e.key === 'Escape' && u.context) {
    u.context = undefined
    u.bump()
    return
  }
  if (
    e.defaultPrevented ||
    u.modal ||
    u.error ||
    u.approvals.length ||
    e.isComposing ||
    u.page !== 'editor' ||
    !u.doc ||
    u.draft
  )
    return
  if (
    (e.target as HTMLElement)?.closest?.('input:not([type=range]),textarea,select,[contenteditable=true]')
  )
    return
  const action = cmd
    ? ({ d: 'duplicate', a: 'all', v: 'paste', x: 'cut', c: 'copy', l: 'lock' } as Record<string, string>)[
        k
      ]
    : Object.keys(u.prefs.shortcut).find(a => u.prefs.shortcut[a] === k) ||
      (
        {
          i: 'start',
          o: 'end',
          backspace: e.shiftKey ? 'ripple' : 'delete',
          delete: e.shiftKey ? 'ripple' : 'delete',
        } as Record<string, string>
      )[k]
  if (cmd && k === 'z') u.undo(e.shiftKey)
  else if (action) u.command(action)
  else if (k === ' ' && !e.repeat) u.play()
  else if (k === 'escape') {
    u.fullscreen = false
    u.select()
  } else if (k === 'arrowright' || k === 'arrowleft') {
    u.stop()
    u.seek(u.head + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 10 : 1))
  } else if (k === 'home' || k === 'end') {
    u.stop()
    u.seek(k === 'home' ? 0 : u.total - 1)
  } else return
  e.preventDefault()
}
// A buffered movie can keep playing after the last file stream has closed.
// Include the canvas timeline, muted hover previews and both sides of a comparison.
function usePlaybackGuard(timeline: boolean) {
  const previous = useRef(false)
  useLayoutEffect(() => {
    const events = ['play', 'pause', 'ended', 'emptied']
    const removed = new MutationObserver(records => {
      if (records.some(r => r.removedNodes.length)) sync()
    })
    function sync() {
      const active =
        timeline ||
        Array.from(document.querySelectorAll<HTMLMediaElement>('video,audio')).some(
          m => !m.paused && !m.ended,
        )
      if (active && !timeline) removed.observe(document.body, { childList: true, subtree: true })
      else removed.disconnect()
      if (previous.current === active) return
      previous.current = active
      void call('playbackActive', active).catch(st.fail)
    }
    for (const event of events) document.addEventListener(event, sync, true)
    sync()
    return () => {
      removed.disconnect()
      for (const event of events) document.removeEventListener(event, sync, true)
    }
  }, [timeline])
}
function App() {
  const u = useStudio()
  usePlaybackGuard(u.playing || u.comparing)
  useEffect(() => {
    void u.boot().catch(u.fail)
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = u.prefs.theme
  }, [u.prefs.theme])
  return (
    <div
      className="application"
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        if (e.dataTransfer.files.length) void drop(e)
        else e.preventDefault()
      }}
    >
      {u.ready ? (
        u.page === 'editor' && u.doc ? (
          <Editor />
        ) : (
          <HomePage />
        )
      ) : (
        <div className="launch">
          <Logo />
          VIDEO STUDIO
        </div>
      )}
      {u.context && <Context />}
      <Modals />
      {(u.toast || u.busy) && (
        <div className="notice" role="status">
          {u.busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}
          {u.busy || u.toast}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  location.hash === '#privacy' ? <PrivacyCard /> : <App />,
)
