import {
  emptyManagement,
  projectRefs,
  type Policy,
  inLibrary,
  browseAssets,
  assetLabel,
  type LibraryView,
  type LibraryScope,
} from '../shared/management'
import { tr, setLanguage } from '../shared/locale'
import { useSyncExternalStore } from 'react'
import {
  active,
  dependencyIds,
  refs,
  clip,
  clamp,
  duration,
  end,
  id,
  newTrack,
  type Project,
  type Seq,
  type Clip,
  type Asset,
  type Current,
  type Prefs,
  type Book,
  type Values,
  type Kind,
  type Model,
  type Session,
  defaults,
} from '../shared/model'
import { captureClips, pasteClips, type SelectionCopy } from '../shared/clipboard'
import { findCut, addCut, pictureKinds } from '../shared/transition'
import { available, split, erase, copyInto, adaptPreset, subtitles, setKey } from '../shared/edit'
import type { SoundList } from '../main/soundQueue'
import { trackTask, type LiveTask } from './taskProgress'
import type { Task } from '../main/agent'
declare global {
  interface Window {
    studio: {
      call: (key: string, x?: any, project?: string, section?: string) => Promise<any>
      on: (fn: (key: string, v: any) => void) => () => void
      dragStudio: () => void
      dragMovie: (id: string) => void
      drop: (files: File[], project?: string, section?: string) => Promise<Asset[]>
    }
  }
}
export const api = window.studio
export const call = <T = any>(key: string, x?: any): Promise<T> =>
  api.call(key, x, st.page === 'editor' ? st.current : undefined)
export type Row = [string, () => unknown, boolean?]
type History = {
  past: Project[]
  future: Project[]
  dirty: boolean
  checkpoint?: ReturnType<typeof setTimeout>
  timer?: ReturnType<typeof setTimeout>
  saving?: Promise<void>
  last?: string
  changed: number
  error?: string
}
type Layout = {
  left: number
  right: number
  bottom: number
  hideLeft: boolean
  hideRight: boolean
  hideBottom: boolean
}
export const layoutDefault: Layout = {
  left: 284,
  right: 312,
  bottom: 311,
  hideLeft: false,
  hideRight: false,
  hideBottom: false,
}
export const empty: Book = { assets: {}, entries: [] }
export type Composer = {
  localAd?: boolean
  preview?: { data: import('../shared/creative').CreativePreview; request: import('../main/agent').Request }
  text: string
  files: string[]
  mode: string
  scope: string
  property: string
  count: number
  steering?: boolean
  sending: boolean
  final?: boolean
}
class Studio {
  simple = localStorage.getItem('editorMode') === 'simple'
  changeMode(simple: boolean) {
    this.simple = simple
    if (simple) this.right = 'AI'
    localStorage.setItem('editorMode', simple ? 'simple' : 'pro')
    this.bump()
  }
  launch = { text: '', files: [] as File[], format: 'wide', local: false, starting: false }
  get editAccess() {
    return this.full && !this.simple ? ('full' as const) : ('workspace' as const)
  }

  comparing = false
  aiInfo?: import('../shared/providers').AISummary
  async configureAI(config: import('../shared/providers').AIConfig) {
    this.aiInfo = await call('aiSettings', config)
    this.bump()
  }
  data: Current = {
    management: emptyManagement(),
    movieRoot: '',
    free: 0,
    projects: [],
    book: empty,
    prefs: defaults,
    root: '',
    jobs: [],
    version: '',
    issues: [],
    tools: {},
  }
  get management() {
    return this.data.management
  }
  storageRefresh = 0
  storageFocus = ''
  get lowSpace() {
    return this.ready && this.data.free < this.management.policy.lowGB * 1e9
  }
  sectionFilter = 'all'
  jobTarget = ''
  movieTarget = ''
  assetProject = ''
  assetSection = ''
  assetScope: 'project' | 'section' | 'global' = 'project'
  async policy(next: Partial<Policy>) {
    this.data.management = await call('policy', { ...this.management.policy, ...next })
    this.bump()
  }
  protectedAssets() {
    const used = new Set<string>()
    for (const d of this.draft ? [...this.projects, this.draft] : this.projects)
      for (const k of projectRefs(d, this.data.book)) used.add(k)
    if (this.clipboard) for (const k of this.clipboard.source.clips.flatMap(refs)) used.add(k)
    for (const h of this.hist.values())
      for (const d of [...h.past, ...h.future]) for (const k of projectRefs(d, this.data.book)) used.add(k)
    for (const c of this.composers.values()) for (const k of c.files) used.add(k)
    return [...dependencyIds(this.data.book.assets, [...used])]
  }
  toJob(id: string) {
    this.jobTarget = id
    this.goto('jobs')
  }
  toMovie(id: string) {
    this.movieTarget = id
    this.goto('finished')
  }
  paused = false
  ready = false
  current = ''
  tabs: string[] = []
  page = 'home'
  modal = ''
  meta: any
  context?: { x: number; y: number; rows: Row[] }
  selected: string[] = []
  trackId = ''
  left = '素材'
  right = 'プロパティ'
  part = -1
  private faceIds: number[] = []
  faceSerial = 0
  get faces() {
    return this.faceIds
  }
  set faces(v: number[]) {
    this.faceIds = v
    this.faceSerial++
  }
  faceAngle = 18
  showFaces = true
  pick = '移動'
  parts: string[] = []
  layout: Layout = { ...layoutDefault, ...JSON.parse(localStorage.getItem('layout') || '{}') }
  views = new Map<
    string,
    {
      head: number
      scale: number
      selected: string[]
      track: string
      left: string
      right: string
      zoom: number
      loop: boolean
      range: boolean
    }
  >()
  positions = new Map<string, [number, number]>()
  get viewKey() {
    return this.current + '/' + this.seq.id
  }
  rememberView() {
    if (this.page !== 'editor' || !this.doc) return
    this.views.set(this.viewKey, {
      head: this.head,
      scale: this.scale,
      selected: [...this.selected],
      track: this.trackId,
      left: this.left,
      right: this.right,
      zoom: this.zoom,
      loop: this.loop,
      range: this.range,
    })
  }
  restoreView() {
    const view = this.views.get(this.viewKey),
      s = this.seq
    this.part = this.face = -1
    this.pick = '移動'
    this.parts = []
    this.selected = view?.selected.filter(x => s.clips.some(c => c.id === x)) || []
    this.trackId = s.tracks.find(t => t.id === view?.track)?.id || this.first?.track || s.tracks[0].id
    this.right = this.simple ? 'AI' : view?.right || 'プロパティ'
    this.left = view?.left || '素材'
    this.scale = view?.scale ?? clamp((window.innerWidth - 260) / (this.total / s.fps || 12), 10, 140)
    this.zoom = view?.zoom ?? 1
    this.loop = !!view?.loop
    this.range = !!view?.range && !!s.range
    this.seek(view?.head ?? 0)
  }
  head = 0
  playing = false
  loop = false
  range = false
  scale = 84
  snap = true
  safe = false
  grid = false
  zoom = 1
  quality = 0.5
  fullscreen = false
  sounds: SoundList = { jobs: [], paused: false }
  error = ''
  toast = ''
  toastTimer?: ReturnType<typeof setTimeout>
  busy = ''
  busyCount = 0
  clipboard?: SelectionCopy
  hist = new Map<string, History>()
  connection?: {
    ok: boolean
    login: string
    primary: any
    secondary: any
    reason: string
    models: Model[]
    mcp?: any[]
    skills?: string[]
  }
  connectionError = ''
  connecting = false
  reveal?: { doc: Project; before: Project['sequences'][number]['clips']; time: number }
  tasks: LiveTask[] = []
  chatPositions = new Map<string, number>()
  updateTasks(tasks: Task[]) {
    this.tasks = tasks.map(t =>
      trackTask(
        t,
        this.tasks.find(prev => prev.id === t.id),
        this.stream[t.id]?.length,
      ),
    )
  }
  sessions: Record<string, Session[]> = {}
  stream: Record<string, string> = {}
  approvals: any[] = []
  get full() {
    return !this.data.verification && this.prefs.fullAccess && this.prefs.network
  }
  sessionIds: Record<string, string> = {}
  agentPaused = false
  composers = new Map<string, Composer>()
  composer(key: string, sid: string) {
    const k = key + '/' + sid
    if (!this.composers.has(k))
      this.composers.set(k, {
        text: '',
        files: [],
        mode: 'direct',
        scope: this.selected.length ? 'selection' : this.prefs.scope,
        property: 'color',
        count: 1,
        sending: false,
      })
    return this.composers.get(k)!
  }
  startChat(text: string, files: string[] = [], mode = 'direct', scope = 'selection') {
    const key = this.current,
      sid = id()
    this.sessionIds[key] = sid
    Object.assign(this.composer(key, sid), { text, files, mode, scope })
    this.right = 'AI'
    this.arrange({ hideRight: false })
  }
  get face() {
    return this.faces[0] ?? -1
  }
  set face(v: number) {
    this.faces = v < 0 ? [] : [v]
  }
  renderer?: {
    expandFaces: () => number[]
    unlock: () => void
    pause: () => void
    poster: () => Promise<Uint8Array | undefined>
  }
  tick = 0
  clock = 0
  subs = new Set<() => void>()
  clocks = new Set<() => void>()
  on = (fn: () => void) => {
    this.subs.add(fn)
    return () => {
      this.subs.delete(fn)
    }
  }
  onTime = (fn: () => void) => {
    this.clocks.add(fn)
    return () => {
      this.clocks.delete(fn)
    }
  }
  bump = () => {
    this.tick++
    this.subs.forEach(fn => fn())
  }
  time = () => {
    this.clock++
    this.clocks.forEach(fn => fn())
  }
  get projects() {
    return this.data.projects
  }
  draft?: Project
  get doc() {
    return this.draft || this.projects.find(p => p.id === this.current)!
  }
  get seq() {
    return active(this.doc)
  }
  get first() {
    return this.doc ? this.seq.clips.find(c => c.id === this.selected[0]) : undefined
  }
  get library(): Book {
    const { book } = this.data,
      project = this.page === 'editor' ? this.current : ''
    return {
      ...book,
      entries: book.entries.filter(
        e => inLibrary(this.management, e.id, project) || (!!project && e.id === this.doc?.brand),
      ),
    }
  }
  get view(): LibraryView {
    const editor = this.page === 'editor'
    const project = editor
      ? this.current
      : this.projects.find(p => p.id === this.assetProject)?.id || this.current
    const section =
      (!editor && this.management.sections.find(v => v.id === this.assetSection)?.id) ||
      this.management.membership[project] ||
      ''
    const scope =
      (this.assetScope === 'project' && !project) || (this.assetScope === 'section' && !section)
        ? 'global'
        : this.assetScope
    return { scope, project, section }
  }
  switchLibrary(scope: LibraryScope, project?: string, section?: string) {
    this.assetScope = scope
    if (this.page !== 'editor') {
      if (project !== undefined) {
        this.assetProject = project
        this.assetSection = ''
      }
      if (section !== undefined) this.assetSection = section
    }
    this.bump()
  }
  picker(d = this.page === 'editor' ? this.doc : undefined) {
    return browseAssets(this.management, this.data.book, d)
  }
  browse(view = this.view) {
    return browseAssets(
      this.management,
      this.data.book,
      this.projects.find(v => v.id === view.project),
      view,
    )
  }
  private display?: { book: Book; generation: number; project: string; assets: Book['assets'] }

  get prefs() {
    return this.data.prefs
  }
  get assets() {
    const book = this.data.book,
      project = this.page === 'editor' ? this.current : '',
      generation = this.management.generation
    if (
      !this.display ||
      this.display.book !== book ||
      this.display.generation !== generation ||
      this.display.project !== project
    ) {
      this.display = {
        book,
        project,
        generation,
        assets: Object.fromEntries(
          Object.values(book.assets).map(a => [a.id, assetLabel(this.management, a, project)]),
        ),
      }
    }
    return this.display.assets
  }
  get track() {
    return this.seq.tracks.find(t => t.id === this.trackId) || this.seq.tracks[0]
  }
  get total() {
    return duration(this.seq)
  }
  get history() {
    return this.historyFor(this.current)
  }
  historyFor(k: string) {
    if (!this.hist.has(k)) this.hist.set(k, { past: [], future: [], dirty: false, changed: 0 })
    return this.hist.get(k)!
  }
  notice = (msg: string) => {
    clearTimeout(this.toastTimer)
    this.toast = msg
    this.bump()
    this.toastTimer = setTimeout(() => {
      this.toast = ''
      this.bump()
    }, 3200)
  }
  fail = (e: any) => {
    this.error = String(e?.message || e)
      .replace(/^Error invoking remote method '[^']+': Error: /, '')
      .slice(0, 1200)
    this.bump()
  }
  async work<T>(title: string, fn: () => Promise<T>) {
    this.busy = title
    this.busyCount++
    this.bump()
    try {
      return await fn()
    } catch (e) {
      this.fail(e)
    } finally {
      this.busyCount--
      if (!this.busyCount) this.busy = ''
      this.bump()
    }
  }
  async boot() {
    try {
      this.data = await call('init')
      this.aiInfo = await call('aiInfo')
      this.useLanguage()
      this.quality = this.prefs.quality
      if (
        !localStorage.getItem('editorMode') &&
        !this.projects.length &&
        !this.prefs.guided &&
        !this.data.verification
      )
        this.changeMode(true)
      this.ready = true
      if (this.aiInfo?.validation) this.show('settings', 6)
      else if (!this.prefs.guided) this.show('tour')
      this.tabs = (JSON.parse(localStorage.getItem('tabs') || '[]') as string[]).filter(k =>
        this.projects.some(p => p.id === k && p.status === 'active'),
      )
      if (this.data.issues.length) this.error = this.data.issues.join('\n')
      else if (this.data.importedMovies)
        this.notice(tr('旧版から完成動画を登録しました') + ' × ' + this.data.importedMovies)
    } finally {
      api.on((key, v) => {
        void this.receive(key, v).catch(this.fail)
      })
      await call('updatesReady')
    }
    this.sounds = await call('audioList')
    window.addEventListener('unhandledrejection', e => {
      this.fail(e.reason)
      e.preventDefault()
    })
    this.bump()
  }
  async receive(key: string, v: any) {
    if (key === 'chatOpen') {
      this.open(v.project)
      if (this.current === v.project) await call('chatOpened', v)
      return
    }
    if (key === 'close') {
      await this.flush()
      await call('close')
      return
    }
    if (key === 'aiInfo') {
      if (v.warnings.length && v.warnings[0] !== this.aiInfo?.warnings[0]) this.notice(v.warnings[0])
      this.aiInfo = v
    }
    if (key === 'management') this.data.management = v
    if (key === 'diskFree') this.data.free = v
    if (key === 'storageChanged') {
      this.storageRefresh++
      this.data.free = v.free
      this.data.jobs = v.jobs
    }

    if (key === 'error') this.fail(v)
    if (key === 'book') this.data.book = v
    if (key === 'audioJobs') {
      const completed = v.jobs.find(
        (j: any) =>
          j.state === 'done' && this.sounds.jobs.some(prev => prev.id === j.id && prev.state === 'running'),
      )
      if (completed && (!completed.project || completed.project === this.current))
        this.notice(completed.args.name + tr(' をライブラリに追加しました'))
      this.sounds = v
    }
    if (key === 'queue') this.paused = !!v
    if (key === 'job') {
      const i = this.data.jobs.findIndex(x => x.id === v.id)
      const wasDone = this.data.jobs[i]?.state === 'done'
      if (i < 0) this.data.jobs.unshift(v)
      else this.data.jobs[i] = v
      if (v.deliveryError && !wasDone) this.fail(v.deliveryError)
      else if (v.state === 'error') this.fail(v.error)
      else if (v.state === 'done' && !wasDone)
        this.notice(
          v.info?.copyError
            ? tr('完成版は共通保存先にあります。追加のコピーに失敗しました')
            : tr('書き出しが完了しました'),
        )
    }
    if (key === 'ai') {
      const { event, data, ...task } = v
      if (v.event === 'delta') this.stream[v.id] = (this.stream[v.id] || '') + v.data
      const next = trackTask(
        task,
        this.tasks.find(t => t.id === v.id),
        this.stream[v.id]?.length,
      )
      this.tasks = [next, ...this.tasks.filter(t => t.id !== v.id)].filter(
        (x, i) => i < 60 || x.status === 'waiting' || x.status === 'running',
      )
      if (v.event === 'approval') this.approvals.push({ key: v.id, ...v.data })
      if (v.event === 'status' && ['done', 'stopped', 'error'].includes(v.status)) {
        delete this.stream[v.id]
        this.approvals = this.approvals.filter(x => x.key !== v.id)
      }
    }
    if (key === 'agentPause') this.agentPaused = !!v
    if (key === 'tasks') this.updateTasks(v)
    if (key === 'session') {
      this.sessions[v.project] = [
        v.session,
        ...(this.sessions[v.project] || []).filter(x => x.id !== v.session.id),
      ]
      this.sessionIds[v.project] ??= v.session.id
    }
    if (key === 'document') {
      // Allow a pointer gesture in progress to finish before resolving a competing edit.
      if (this.draft?.id === v.id)
        await new Promise<void>(resolve => {
          const off = this.on(() => {
            if (this.draft?.id !== v.id) {
              off()
              resolve()
            }
          })
        })
      const old = this.projects.find(p => p.id === v.id),
        h = this.historyFor(v.id)
      if (old && old.rev >= v.rev) return
      if (old && h.dirty) {
        const branch = await call('fork', { doc: old, name: old.name + ' · 手動編集' })
        this.replace(branch)
        h.dirty = false
        clearTimeout(h.timer)
        this.notice(tr('手動編集を別案で保存しました'))
        if (this.current === v.id) this.open(branch.id)
      }
      if (old) {
        h.past.push(old)
        if (h.past.length > 100) h.past.shift()
        h.last = ''
        h.future = []
      }
      if (old && this.page === 'editor' && this.current === v.id)
        this.reveal = { doc: v, before: active(old).clips, time: performance.now() }
      this.replace(v)
      if (this.current === v.id) {
        this.selected = this.selected.filter(id => this.seq.clips.some(c => c.id === id))
        if (!this.selected.length) {
          this.part = this.face = -1
          this.pick = '移動'
          if (['code', 'looks'].includes(this.modal)) this.modal = ''
        }
        this.trackId = this.first?.track || this.track.id
        this.seek(old?.active === v.active ? Math.min(this.head, Math.max(0, this.total - 1)) : 0)
      }
      this.notice('100% · ' + tr('AIの編集を保存しました ／ ') + v.name)
    }
    if (key === 'editMenu') {
      if (v.name === 'copy' && chatSelection()) return call('nativeEdit', v.ticket)
      const field = document.activeElement?.closest(
        'input:not([type=range]),textarea,select,[contenteditable=true]',
      )
      if (field || this.modal || this.approvals.length || this.error || this.page !== 'editor' || !this.doc)
        return call('nativeEdit', v.ticket)
      if (this.draft) return
      if (v.name === 'undo' || v.name === 'redo') this.undo(v.name === 'redo')
      else this.command(v.name === 'selectAll' ? 'all' : v.name)
      return
    }
    if (key === 'action') {
      if (v === 'save') await this.manual()
      if (v === 'new' || v === 'settings' || (v === 'render' && this.doc)) this.show(v)
      if (v === 'pick') await this.import()
    }
    this.bump()
  }
  replace(d: Project) {
    const i = this.projects.findIndex(x => x.id === d.id)
    if (i < 0) this.projects.unshift(d)
    else this.projects[i] = d
  }
  useLanguage() {
    setLanguage(this.prefs.language)
    document.documentElement.lang = this.prefs.language
  }
  async prefsSet(fields: Partial<Prefs>) {
    this.data.prefs = await call('prefs', fields)
    this.useLanguage()
    this.bump()
  }
  arrange(p: Partial<Layout>) {
    Object.assign(this.layout, p)
    localStorage.setItem('layout', JSON.stringify(this.layout))
    this.bump()
  }
  show(name = '', meta?: any) {
    this.modal = name
    this.meta = meta
    this.context = undefined
    this.bump()
  }
  menu(x: number, y: number, rows: Row[]) {
    this.context = { x, y, rows }
    this.bump()
  }
  goto(page: string) {
    this.rememberView()
    this.stop()
    this.page = page
    this.show()
    if (page === 'usage' || page === 'extensions') void this.connect(page === 'extensions')
  }
  open(key: string) {
    if (!this.projects.some(p => p.id === key)) return this.notice(tr('案件を開けません'))
    this.rememberView()
    this.stop()
    this.page = 'editor'
    if (this.current !== key || this.assetProject || this.assetSection) this.assetScope = 'project'
    this.assetProject = ''
    this.assetSection = ''
    this.current = key
    this.modal = ''
    this.context = undefined
    this.fullscreen = false
    if (!this.tabs.includes(key)) this.tabs.push(key)
    localStorage.setItem('tabs', JSON.stringify(this.tabs))
    this.restoreView()
    this.bump()
  }
  async closeTab(key: string) {
    if (key === this.current) this.rememberView()
    await this.save(key)
    const index = this.tabs.indexOf(key)
    this.tabs = this.tabs.filter(k => k !== key)
    localStorage.setItem('tabs', JSON.stringify(this.tabs))
    if (key === this.current) {
      this.current = ''
      if (this.page === 'editor')
        this.tabs.length ? this.open(this.tabs[index] ?? this.tabs.at(-1)!) : this.goto('home')
    }
    this.bump()
  }
  async create(name: string, w: number, h: number, fps: number, template?: Project, section?: string) {
    const d = template
      ? await call('fork', { doc: template, name, section })
      : await call('new', { name, w, h, fps, section })
    this.replace(d)
    this.open(d.id)
    return d as Project
  }
  edit(fn: (s: Seq, d: Project) => void, label = '編集', merge = '') {
    const old = this.doc,
      next = structuredClone(old)
    fn(active(next), next)
    this.commit(old, next, label, merge)
  }
  commit(old: Project, next: Project, label = '編集', merge = '') {
    if (old.id !== this.current || old.rev !== this.doc.rev) {
      this.fail(tr('版が変わったため操作を中止しました'))
      return
    }
    if (old.active !== next.active) this.rememberView()
    const h = this.history
    if (!merge || h.last !== merge || Date.now() - h.changed > 750) {
      h.past.push(old)
      if (h.past.length > 100) h.past.shift()
    }
    h.last = merge
    h.future = []
    this.replace(next)
    if (old.active !== next.active) this.restoreView()
    this.dirty(label)
  }
  dirty(label: string) {
    const h = this.history,
      k = this.current
    h.dirty = true
    h.changed = Date.now()
    h.error = ''
    if (!h.checkpoint)
      h.checkpoint = setTimeout(() => {
        delete h.checkpoint
        const d = this.projects.find(v => v.id === k)
        if (h.dirty && d)
          void call('checkpoint', d).catch(e => {
            if (h.dirty) {
              h.error = String(e)
              this.bump()
            }
          })
      }, 650)
    clearTimeout(h.timer)
    h.timer = setTimeout(
      () => this.save(k, label).catch(this.fail),
      Math.max(150, this.prefs.autosave * 1000),
    )
    this.bump()
  }
  async save(k = this.current, reason = '編集'): Promise<void> {
    if (!k) return
    const h = this.historyFor(k)
    clearTimeout(h.timer)
    if (h.saving) {
      await h.saving
      return this.save(k, reason)
    }
    const d = this.projects.find(v => v.id === k)
    if (!h.dirty || !d) return
    const sent = d
    h.saving = call<Project>('save', { doc: d, reason })
      .then(result => {
        const live = this.projects.find(v => v.id === k)!
        if (live === sent) {
          this.replace(result)
          h.dirty = false
          clearTimeout(h.checkpoint)
          delete h.checkpoint
        } else if (live.rev === d.rev) this.replace({ ...live, rev: result.rev, updated: result.updated })
        h.error = ''
      })
      .catch(e => {
        h.error = String(e)
        throw e
      })
      .finally(() => {
        delete h.saving
        this.bump()
      })
    this.bump()
    await h.saving
    if (h.dirty) return this.save(k, reason)
  }
  async flush() {
    this.stop()
    for (const k of this.hist.keys()) await this.save(k)
  }
  async manual() {
    if (!this.doc) return
    const key = this.current
    await this.save(key, '手動保存前')
    await call('snapshot', key)
    await this.poster()
    this.notice(tr('現在の版を保存しました'))
  }
  async poster() {
    if (!this.renderer || !this.doc || this.page !== 'editor') return
    const key = this.current,
      data = await this.renderer.poster()
    if (data) {
      await call('poster', { key, data })
      if (!this.data.posters?.includes(key)) this.data.posters?.push(key)
      this.bump()
    }
  }
  undo(redo = false) {
    const h = this.history,
      d = (redo ? h.future : h.past).pop()
    if (!d) return
    const switched = this.doc.active !== d.active
    if (switched) this.rememberView()
    ;(redo ? h.past : h.future).push(this.doc)
    h.last = ''
    this.replace({ ...d, rev: this.doc.rev })
    this.selected = []
    if (switched) this.restoreView()
    this.dirty(redo ? 'やり直し' : '取り消し')
  }
  select(c?: Clip, multi = false) {
    if (!c) {
      this.selected = []
      this.part = this.face = -1
      this.pick = '移動'
      this.bump()
      return
    }
    const ids = [
      c.id,
      ...this.seq.clips.filter(t => t.id !== c.id && !!c.group && t.group === c.group).map(t => t.id),
    ]
    this.selected = multi
      ? this.selected.includes(c.id)
        ? this.selected.filter(k => !ids.includes(k))
        : [...new Set([...ids, ...this.selected])]
      : ids
    this.trackId = c.track
    this.part = this.face = -1
    this.pick = '移動'
    this.bump()
  }
  update(fn: (c: Clip, s: Seq) => void, label = 'プロパティ', merge = '') {
    if (!this.first || !available(this.seq, this.first)) return
    const key = this.first.id
    this.edit(
      s =>
        fn(
          s.clips.find(c => c.id === key)!,
          s,
        ),
      label,
      merge ? key + merge : '',
    )
  }
  prop(key: string, v: any) {
    this.update(
      c => {
        if (typeof v === 'number' && c.keys[key]?.length) setKey(c, key, this.head, v)
        else c.p[key] = v
      },
      'プロパティ',
      key,
    )
  }
  seek(f: number) {
    this.head = Math.max(0, Math.round(f))
    this.time()
  }
  stop() {
    this.playing = false
    this.renderer?.pause()
    this.bump()
  }
  play() {
    if (this.playing) {
      this.stop()
      return
    }
    if (!this.total) {
      this.notice(tr('素材を配置してください'))
      return
    }
    this.renderer?.unlock()
    const range = (this.range && this.seq.range) || [0, this.total]
    if (this.head >= range[1] || this.head < range[0]) this.seek(range[0])
    this.playing = true
    this.bump()
  }
  async import(files?: File[], to?: { track: string; f: number }) {
    const dest = this.doc ? this.viewKey : undefined
    return this.work(tr('素材を読み込み中'), async () => {
      const view = this.view,
        editor = this.page === 'editor'
      const owner = editor
        ? this.current
        : this.page === 'assets' && view.scope === 'project'
          ? view.project
          : undefined
      const section = this.page === 'assets' && view.scope === 'section' ? view.section : undefined
      const items: Asset[] = files
        ? await api.drop(files, owner, section)
        : await api.call('pick', undefined, owner, section)
      if (items.length && editor && this.current === owner) this.assetScope = 'project'
      if (to && (!this.doc || this.viewKey !== dest || this.page !== 'editor')) {
        this.notice(tr('編集先が変わったため素材ライブラリに保存しました'))
        return items
      }
      const related = new Set(
        items.flatMap(a => [
          ...(a.companions || []),
          ...(a.materialFiles || []).flatMap(m => [m.file, ...Object.values(m.maps)]),
        ]),
      )
      if (to && this.doc) {
        let f = to.f
        for (const a of items) {
          if (related.has(a.id)) continue
          const c = await this.addAsset(a, to.track, f)
          if (c) f = end(c)
        }
      }
      const missing = items.flatMap(x => x.missing || [])
      if (items.length)
        this.notice(
          missing.length
            ? tr('関連ファイルが不足しています ／ ') + missing.join('、')
            : items.length + tr(' 件の素材を読み込みました'),
        )
      return items
    })
  }
  target(kind: Kind, track?: string, at = this.head) {
    const s = this.seq,
      t = track ? s.tracks.find(t => t.id === track) : undefined
    if (t?.locked) throw Error(tr('レイヤーがロックされています'))
    if (t) return t.id
    const usable = s.tracks.filter(t => !t.locked),
      empty = usable.filter(t => !s.clips.some(c => c.track === t.id && c.start <= at && end(c) > at))
    const preferred =
      kind === 'audio'
        ? s.tracks.at(-1)
        : ['text', 'subtitle', 'code'].includes(kind)
          ? s.tracks[0]
          : s.tracks.at(-2)
    const v = preferred && empty.includes(preferred) ? preferred : empty[0] || usable[0]
    if (!v) throw Error(tr('ロックを解除してください'))
    return v.id
  }
  joinCut(fx: string, track?: string, f = this.head) {
    if (this.page !== 'editor' || !this.doc) return
    const selected = !track && this.first && pictureKinds.includes(this.first.kind) ? this.first : undefined
    const pair = selected
      ? findCut(this.seq, f, Infinity, selected.track, selected.id)
      : (findCut(this.seq, f, this.seq.fps * 1.5, track) ?? findCut(this.seq, f, this.seq.fps * 0.6))
    if (!pair) {
      this.notice(tr('同じレイヤーの隣り合う2つのクリップを選ぶか、つなぎ目に移動してください'))
      return
    }
    let result: Clip
    try {
      this.edit(s => {
        result = addCut(s, pair, fx)
      }, 'カットの切り替え')
    } catch (e) {
      this.fail(e)
      return
    }
    this.select(result!)
    this.seek(pair.at)
    if (this.right !== 'AI') this.right = 'プロパティ'
  }
  add(kind: Kind, track?: string, f = this.head, a?: Asset, p?: Values, template?: Clip) {
    if (!this.doc || this.page !== 'editor') {
      this.notice(tr('プロジェクトを開いてください'))
      return
    }
    const tid = this.target(kind, track, f),
      c = template
        ? {
            ...adaptPreset(template, this.seq),
            id: id(),
            start: f,
            track: tid,
            locked: false,
            group: undefined,
          }
        : clip(this.seq, kind, tid, f, a)
    if (p) Object.assign(c.p, p)
    this.edit(s => s.clips.push(c), 'クリップ追加')
    this.select(c)
    this.seek(c.start)
    if (this.right !== 'AI') this.right = 'プロパティ'
    return c
  }
  async addAsset(a: Asset, track?: string, f = this.head) {
    if (!a || !this.doc) return
    if (a.kind === 'srt') {
      this.addCaptions(await call('srt', a.id), f, track)
      return
    }
    if (a.kind === 'font') {
      this.prop('fontAsset', a.id)
      return
    }
    if (a.kind === 'texture') {
      this.prop('hdri', a.id)
      return
    }
    if (a.kind === 'file') {
      this.notice(tr('AIへの添付に使えるファイルです'))
      return
    }
    return this.add(a.kind, track, f, a)
  }
  addCaptions(text: string, f = 0, track?: string, source?: Clip) {
    const t = track ? this.seq.tracks.find(q => q.id === track)! : newTrack('字幕')
    if (t.locked) throw Error(tr('レイヤーがロックされています'))
    const list = subtitles(
      this.seq,
      text,
      t.id,
      f,
      source,
      source && this.assets[source.asset || '']?.duration,
    )
    if (list.length + this.seq.clips.length > 50000 || (!track && this.seq.tracks.length >= 256))
      throw Error(tr('クリップまたはレイヤーが多すぎます'))
    if (!list.length) throw Error(tr('字幕が見つかりません'))
    this.edit(s => {
      if (!track) s.tracks.unshift(t)
      s.clips.push(...list)
    }, '字幕を追加')
    this.select(list[0])
    this.seek(list[0].start)
  }
  command(key: string) {
    if (!this.doc) return
    const sel = this.selected,
      clips = this.seq.clips.filter(c => sel.includes(c.id)),
      copy = (at: number, items: Clip[]) => {
        if (items.length)
          this.edit(s => {
            this.selected = copyInto(s, items, at)
          }, '貼り付け')
      }
    switch (key) {
      case 'split': {
        if (
          !this.seq.clips.some(
            c =>
              (!sel.length || sel.includes(c.id)) &&
              available(this.seq, c) &&
              c.start < this.head &&
              this.head < end(c),
          )
        )
          return
        this.edit(s => {
          const ids = split(s, sel, this.head, this.assets)
          if (ids.length) this.selected = ids
        }, '分割')
        break
      }
      case 'cut':
      case 'copy': {
        const items = key === 'cut' ? clips.filter(c => available(this.seq, c)) : clips
        if (!items.length) return
        this.clipboard = captureClips(this.seq, items, this.trackId)
        if (key === 'copy') break
        this.edit(s => erase(s, sel), 'カット')
        this.selected = []
        break
      }
      case 'delete':
      case 'ripple':
        if (!clips.some(c => available(this.seq, c))) return
        this.edit(s => erase(s, sel, key === 'ripple'), '削除')
        this.selected = []
        break
      case 'paste': {
        const saved = this.clipboard
        if (!saved) return
        try {
          this.edit(s => {
            this.selected = pasteClips(s, saved, this.track.id, this.head)
          }, '貼り付け')
        } catch (e) {
          this.notice(String(e).replace(/^Error: /, ''))
          return
        }
        break
      }
      case 'duplicate':
        copy(Math.max(...clips.map(end)), clips)
        break
      case 'group': {
        const items = clips.filter(c => available(this.seq, c))
        if (!items.length || (items.length === 1 && !items[0].group)) return
        const n = items[0].group && items.every(c => c.group === items[0].group) ? undefined : id()
        this.edit(
          s => s.clips.filter(c => sel.includes(c.id) && available(s, c)).forEach(c => (c.group = n)),
          'グループ',
        )
        break
      }
      case 'all':
        this.selected = this.seq.clips.map(c => c.id)
        break
      case 'lock': {
        const items = clips.filter(c => !this.seq.tracks.find(t => t.id === c.track)?.locked)
        if (!items.length) return
        const lock = items.some(c => !c.locked)
        this.edit(
          s => s.clips.filter(c => items.some(v => v.id === c.id)).forEach(c => (c.locked = lock)),
          'ロック',
        )
        break
      }
      case 'marker': {
        const f = this.head
        this.edit(s => {
          if (s.markers.some(m => m.f === f)) s.markers = s.markers.filter(m => m.f !== f)
          else s.markers.push({ f, name: tr('マーカー ') + (s.markers.length + 1) })
        }, 'マーカー')
        break
      }
      case 'fit':
        this.scale = clamp((window.innerWidth - 260) / (this.total / this.seq.fps || 12), 0.5, 450)
        break
      case 'start':
        this.edit(s => (s.range = [this.head, Math.max(this.head + 1, s.range?.[1] || this.total)]), '範囲')
        this.range = true
        break
      case 'end':
        this.edit(
          s =>
            (s.range = [Math.max(0, Math.min(this.head - 1, s.range?.[0] || 0)), Math.max(1, this.head)]),
          '範囲',
        )
        this.range = true
        break
    }
    this.bump()
  }
  async readyForAI() {
    if (this.connecting)
      await new Promise<void>(resolve => {
        const off = this.on(() => {
          if (!this.connecting) {
            off()
            resolve()
          }
        })
      })
    else if (!this.connection?.ok) await this.connect()
  }
  private detailPending = false
  async connect(detail = false) {
    if (this.connecting) {
      this.detailPending ||= detail
      return
    }
    this.connecting = true
    this.connectionError = ''
    this.bump()
    try {
      this.connection = await call('connection', detail)
    } catch (e) {
      this.connectionError = String(e)
      delete this.connection
    } finally {
      const follow = this.detailPending && !detail && this.connection?.ok
      this.detailPending = false
      this.connecting = false
      this.bump()
      if (follow) await this.connect(true)
    }
  }
}
export const st = new Studio()
export const useStudio = () => {
  useSyncExternalStore(st.on, () => st.tick)
  return st
}
export const useFrame = () => {
  useSyncExternalStore(st.onTime, () => st.clock)
  return st.head
}

export function chatSelection() {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return false
  const node = selection.getRangeAt(0).commonAncestorContainer
  return !!(node instanceof Element ? node : node.parentElement)?.closest('.messages, .chat .stream')
}
