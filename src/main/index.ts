import { ChatJobs } from './chatJobs'
import { lockProfile, jobId, jobFolder, status, terminal } from './chatRequest'
import { signIn, cancelSignIn } from './signIn'
import { setupState, setupLocal, probeLocal, guardName } from './connections'
import { validateProviders } from './validation'
import { Platform } from './openai'
import { promptKey } from './credential'
import { settingsSchema } from '../shared/providers'
import { branch, markVersion, timeline } from './versions'
import { changeMemory, changeNote, collectMemory, enableSectionLearning } from './knowledge'
import { resolveContext } from './context'
import { tr, setLanguage, getLanguage } from '../shared/locale'
import {
  app,
  BrowserWindow,
  screen,
  dialog,
  ipcMain,
  Menu,
  shell,
  nativeImage,
  nativeTheme,
  powerMonitor,
} from 'electron'
import { runningStudio } from './instances'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { active, id, newProject, type Prefs, type Asset } from '../shared/model'
import { srt } from '../shared/edit'
import { Store, inspectDataRoot, checkSpace, atomic, read, join, safe, sha, mkdir, disk } from './store'
import { serve, registerSchemes } from './protocol'
import { importMedia, tools, proxy, thumb, speech, speechTexts, transcribe, bin, run, paths } from './media'
import { RenderQueue } from './render'
import { Maintenance, reconcileCleanup } from './maintenance'
import { Movies } from './gallery'
import { byteText, type SourceKind } from '../shared/management'
import { actionLabels } from '../shared/storage'
import { Playbacks } from './playback'
import { connection, clean } from './codex'
import { Agents, type Request } from './agent'
import { VoiceEngine } from './voice'
import { SoundQueue } from './soundQueue'
import { Reviews } from './review'
import { pastReports } from './audit'
import {
  readSelected,
  manifestFrom,
  installManifest,
  searchEndpoint,
  importTable,
  exportTable,
  generateLocal,
  getExtension,
} from './extension'
import { describe } from '../shared/extension'
import { fetchMedia, searchMedia, previewMedia } from './library'
import { installShots, type ShotSet } from './shots'
declare const __VS_SHOTS__: ShotSet | null
declare const __VS_LEGACY_PROJECTS__: readonly string[]
app.setName('VIDEO STUDIO')
const test = !app.isPackaged && process.env.VS_TEST_ROOT ? path.resolve(process.env.VS_TEST_ROOT) : ''
if (test) app.setPath('userData', mkdir(path.join(test, 'profile')))
const verification =
  process.argv.includes('--verify-api') &&
  process.argv.some(v => v.startsWith('--user-data-dir=')) &&
  path.basename(app.getPath('userData')) === 'VIDEO STUDIO API Check 1.2'
if (process.argv.includes('--verify-api') && !verification)
  throw Error('検証専用の保存場所を確認してください')
const initialAction =
  process.argv.find(v => v.startsWith('--studio-task=') || v.startsWith('--studio-open=')) || ''
let background = initialAction.startsWith('--studio-task=')
if (background) app.dock?.hide()
let jobs: ChatJobs | undefined,
  initialized = false,
  wantsWindow = !background,
  acceptsUpdates = false
let openTarget: { id: string; nonce: string; project: string } | undefined
const requests = new Set<string>()
const firstInstance = app.requestSingleInstanceLock({ studio: initialAction })
if (firstInstance && initialAction) requests.add(initialAction)
if (!firstInstance) app.quit()
registerSchemes()
let platform: Platform
let editingKey = false
let win: BrowserWindow,
  db: Store,
  views: Playbacks,
  cleanup: Maintenance,
  movies: Movies,
  queue: RenderQueue,
  agents: Agents,
  audio: SoundQueue,
  voice: VoiceEngine,
  reviews: Reviews,
  allowClose = false
const emit = (event: string, data: any) => {
  if (win && !win.isDestroyed()) win.webContents.send('update', event, data)
}
const availableSpace = () => {
  let available = Math.min(disk(os.homedir()), disk(db.root))
  try {
    const dir = db.delivery.root
    if (fs.existsSync(dir)) available = Math.min(available, disk(dir))
  } catch {
    /* The delivery view reports offline volumes. */
  }
  return available
}
const settingsPath = () => path.join(app.getPath('userData'), 'storage.json')
const confirm = async (message: string, detail: string, yes = tr('続ける')) =>
  (
    await dialog.showMessageBox(win, {
      type: 'warning',
      message,
      detail,
      buttons: [tr('キャンセル'), yes],
      defaultId: 0,
      cancelId: 0,
    })
  ).response === 1
async function directory(title: string) {
  const x = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] })
  return x.filePaths[0]
}
function studioIcon() {
  if (!app.isPackaged) return
  const icon = nativeImage.createFromPath(path.join(process.resourcesPath, 'Studio.png'))
  if (!icon.isEmpty()) return icon.resize({ width: 64 })
}
const canFull = () => !verification && db.prefs.network === true && db.prefs.fullAccess === true
const exportFolders = new Map<string, string>()
let transcription: AbortController | undefined
const localTools = new Map<string, AbortController>()
const issuedTables = new Set<string>()
async function updateFile(manual = false) {
  const dir = db.prefs.updateDir || db.path('updates')
  try {
    const manifest = join(dir, 'latest.json')
    const info = fs.lstatSync(manifest, { throwIfNoEntry: false })
    if (!info) return
    if (!info.isFile() || info.size > 65536) throw Error(tr('更新情報を読み込めません'))
    const m = read<any>(manifest, null)
    if (typeof m?.version !== 'string' || !/^\d{1,7}\.\d{1,7}\.\d{1,7}$/.test(m.version))
      throw Error(tr('更新情報を読み込めません'))
    if (m.version.localeCompare(app.getVersion(), 'en', { numeric: true }) <= 0) return
    if (
      typeof m.file !== 'string' ||
      !m.file.endsWith('.dmg') ||
      typeof m.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(m.sha256)
    )
      throw Error(tr('更新情報を読み込めません'))
    const file = join(dir, m.file)
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || (await sha(file)) !== m.sha256)
      throw Error(tr('更新ファイルの照合に失敗しました'))
    return { file, version: m.version }
  } catch (e) {
    const reason = e instanceof SyntaxError ? tr('更新情報を読み込めません') : clean(e)
    if (manual) throw Error(reason)
    if (!db.issues.includes(reason)) db.issues.push(reason)
  }
}
async function pick() {
  const r = await dialog.showOpenDialog(win, {
    title: tr('素材を読み込む'),
    properties: ['openFile', 'multiSelections'],
  })
  return addFiles(r.filePaths)
}
async function addFiles(paths: string[]) {
  const added: Asset[] = [],
    errors: string[] = []
  for (const file of paths)
    try {
      added.push(await importMedia(db, file, paths))
    } catch (e) {
      errors.push(clean(e))
    }
  if (errors.length) emit('error', errors.join('\n'))
  if (added.length) emit('book', db.book)
  return added
}
function getAsset(k: string) {
  const a = db.book.assets[safe(k)]
  if (!a || a.id !== k) throw Error('素材がありません')
  return a
}
// Authorize a single native text edit only from an explicit app-menu event.
type NativeAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'
const edits = new Map<string, NativeAction>()
function editItem(name: NativeAction, label: string, accelerator: string) {
  return {
    id: 'edit-' + name,
    label: tr(label),
    accelerator,
    click: () => {
      if (guide?.isFocused()) {
        if (name === 'copy' || name === 'selectAll') guide.webContents[name]()
        return
      }
      const ticket = id()
      edits.set(ticket, name)
      setTimeout(() => edits.delete(ticket), 4000).unref()
      emit('editMenu', { name, ticket })
    },
  }
}
let helper: BrowserWindow | undefined
const helperUrl = 'studio://app/index.html#privacy'
function fromHelper(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
  return (
    helper &&
    !helper.isDestroyed() &&
    e.sender === helper.webContents &&
    e.senderFrame === e.sender.mainFrame &&
    e.senderFrame.url === helperUrl
  )
}
async function showPrivacy() {
  if (helper) {
    helper.showInactive()
    return
  }
  const { x, y, height } = screen.getDisplayMatching(win.getBounds()).workArea
  const panel = new BrowserWindow({
    x: x + 12,
    y: y + Math.max(0, Math.floor((height - 296) / 2)),
    width: 212,
    height: 296,
    resizable: false,
    frame: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  })
  helper = panel
  panel.webContents.on('will-navigate', e => e.preventDefault())
  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  panel.on('closed', () => {
    helper = undefined
    if (!win.isDestroyed() && !allowClose) win.show()
  })
  panel.webContents.on('render-process-gone', () => panel.destroy())
  try {
    await panel.loadURL(helperUrl)
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles', {
      activate: true,
    })
    if (!panel.isDestroyed()) {
      panel.showInactive()
      win.hide()
    }
  } catch (e) {
    if (!panel.isDestroyed()) panel.destroy()
    throw e
  }
}
let playbackActive = false
async function invoke(method: string, x: any) {
  switch (method) {
    case 'nativeEdit': {
      const op = edits.get(x)
      if (!op) return
      edits.delete(x)
      if (win.isFocused()) win.webContents[op]()
      return
    }
    case 'aiInfo':
      return platform.info()
    case 'aiSettings': {
      if (!verification) throw Error('通常版はCodex専用です')
      if (platform.checking || agents.running.size || agents.waiting.length || editingKey)
        throw Error('実行中の処理が完了してから接続を変更してください')
      const c = settingsSchema.parse(x)
      if (
        c.fallback === 'auto' &&
        platform.settings.fallback !== 'auto' &&
        !(await confirm(
          '利用上限に達したとき、接続先を自動で変更しますか？',
          '有料のOpenAI APIを使用する場合があります。処理開始前に限り、設定したモデル・予算と権限の範囲で変更します。',
          '自動切替を許可',
        ))
      )
        return platform.info()
      if (agents.running.size || agents.waiting.length) throw Error('AIの終了を待ってください')
      return platform.configure(c)
    }
    case 'apiTest':
      return platform.test()
    case 'stopValidation': {
      if (verification && platform.checking)
        for (const t of agents.tasks().filter(t => t.status === 'waiting' || t.status === 'running'))
          await agents.control(t.id, 'cancel')
      return
    }
    case 'validateAPI': {
      if (!verification || platform.checking || editingKey || agents.running.size || agents.waiting.length)
        throw Error('検証を開始できません')
      const resume = x === 'resume' && !platform.info().validation?.registered
      if (!resume && (!platform.info().validation?.registered || !platform.info().ready))
        throw Error('キーを登録し、接続テストを行ってください')
      if (
        !(await confirm(
          resume
            ? 'この検証画面で登録したキーを再利用し、累計1ドル以内で再試験しますか？'
            : '合計1ドル以内で制作テストを開始しますか？',
          'テスト専用の作品で、Codex、OpenAI API（gpt-5.4-mini）、Audio Studioを使用します。特典の適用外では請求される場合があります。累計の予約額を制限しますが、公式の請求上限は保証できません。',
          '検証を開始',
        ))
      )
        return platform.info()
      if (platform.checking || editingKey || agents.running.size || agents.waiting.length)
        throw Error('検証を開始できません')
      if (resume) await platform.resumeValidation()
      if (platform.checking || editingKey || agents.running.size || agents.waiting.length)
        throw Error('処理が終わってから再開してください')
      await validateProviders(db, agents, platform, app.getPath('userData'))
      return platform.info()
    }
    case 'apiKey': {
      if (!verification) throw Error('通常版はCodex専用です')
      if (platform.checking || agents.running.size || agents.waiting.length || editingKey)
        throw Error('実行中の処理が完了してから変更してください')
      editingKey = true
      try {
        if (x === 'remove') {
          if (
            await confirm(
              'このMacのAPIキーを削除しますか？',
              '接続設定をCodexと手動切替に戻します。会話や使用記録は残り、発行元のキーは無効化されません。',
              '削除',
            )
          )
            platform.key(null)
        } else if (x === 'register') await promptKey(platform)
        return platform.info()
      } finally {
        editingKey = false
      }
    }
    case 'apiLink':
      return shell.openExternal(
        x === 'keys'
          ? 'https://platform.openai.com/api-keys'
          : x === 'usage'
            ? 'https://platform.openai.com/usage'
            : 'https://platform.openai.com/settings/organization/billing/overview',
      )
    case 'tools':
      return tools(db.prefs)
    case 'appIcon':
      return studioIcon()?.toDataURL() || ''
    case 'privacy':
      if (x === 'all') return showPrivacy()
      return shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
        { activate: true },
      )
    case 'sceneCache':
      return queue.background({ ...x, build: x.build && !playbackActive && !verification })
    case 'init':
      await db.outputs.first()
      return {
        verification,
        posters: db
          .projects()
          .filter(d => fs.existsSync(db.projectPath(d.id, 'previews', 'poster.jpg')))
          .map(d => d.id),
        root: db.root,
        management: db.management.data,
        movieRoot: db.delivery.root,
        free: availableSpace(),
        projects: db.projects(),
        prefs: db.prefs,
        book: db.book,
        jobs: db.jobs.map(j => db.outputs.view(j)),
        issues: db.issues,
        importedMovies: db.delivery.imported,
        version: app.getVersion(),
        tools: await tools(db.prefs),
        update: await updateFile(),
      }
    case 'new':
    case 'fork': {
      if (x.section && !db.management.data.sections.some(v => v.id === x.section))
        throw Error('セクションを選び直してください')
      const d =
        method === 'new' ? db.save(newProject(x.name, x.w, x.h, x.fps), '', true) : db.fork(x.doc, x.name)
      if (x.section) db.management.move(d.id, x.section)
      return d
    }
    case 'section':
      return db.management.section(x.action, x)
    case 'move':
      return db.management.move(x.project, x.section)
    case 'policy': {
      const before = db.management.data.policy.autoMemory
      const result = db.management.policy(x)
      return !before && result.policy.autoMemory ? collectMemory(db, true) : result
    }
    case 'note': {
      const updated = changeNote(db, x)
      if (updated.policy.autoMemory) return collectMemory(db, true)
      return updated
    }
    case 'memory':
      return changeMemory(db, x)
    case 'collectMemory':
      return collectMemory(db)
    case 'contextPreview':
      return resolveContext(db, db.get(x.project), x.files || [], x.context).preview
    case 'setContext':
      if (agents.tasks().some(t => t.project === x.project && ['running', 'waiting'].includes(t.status)))
        throw Error('実行中のAIが終了してから変更できます。')
      resolveContext(db, db.get(x.project), [], x.context)
      return db.management.setContext(x.project, x.context)
    case 'classify':
      return db.management.classify(x)
    case 'scopeSuggestions':
      return db.management.suggestions()
    case 'share':
      return db.management.share(x)
    case 'pin':
      return db.management.pin(x.kind, x.key, !!x.enabled)
    case 'movie':
      return movies.action(x)
    case 'storage':
      return cleanup.preview(x?.protected || [])
    case 'storageFind':
      return shell.showItemInFolder(cleanup.fileFor(x.token, x.id))
    case 'storageClean': {
      const files = cleanup.targetList(x.token, x.ids)
      const impact = files.filter(item => ['compact', 'unused', 'version'].includes(item.action!))
      if (
        impact.length &&
        !(await confirm(
          tr('選択したファイルを整理しますか？'),
          [...new Set(impact.map(v => v.action!))]
            .map(k => {
              const matches = impact.filter(v => v.action === k)
              return (
                tr(actionLabels[k]) +
                ' · ' +
                matches.length +
                ' ' +
                tr('件') +
                ' · ' +
                byteText(matches.reduce((n, v) => n + v.size, 0)) +
                '\n' +
                tr(matches[0].impact!)
              )
            })
            .join('\n\n'),
          tr('整理する'),
        ))
      )
        return null
      return cleanup.execute(x.token, x.ids, 'manual', x.protected || [])
    }
    case 'archiveClean': {
      const keys = x.filter((k: string) => {
        const doc = db.get(k)
        return (
          doc.status === 'archive' ||
          db.management.data.sections.some(v => v.archived && v.id === db.management.data.membership[k])
        )
      })
      return cleanup.archive(keys)
    }
    case 'get':
      return db.get(x)
    case 'checkpoint':
      db.journal(x)
      return
    case 'save':
      return db.save(x.doc, x.reason)
    case 'snapshot':
      return db.snapshot(db.get(x), '手動保存')
    case 'versionList': {
      const current = db.get(x)
      if (db.prefs.versions && active(current).clips.length && db.historyHead(x)?.doc?.rev !== current.rev)
        db.snapshot(current, '現在の編集')
      return timeline(db, x)
    }
    case 'versionMark':
      return markVersion(db, x.key, x.id, x.value)
    case 'versionBranch':
      return branch(db, x.key, x.id)
    case 'history':
      return db.history(x)
    case 'version':
      return db.version(x.key, x.id)
    case 'historyCleanup': {
      const plan = await cleanup.preview()
      const files = plan.items.filter(r => r.action === 'version' && r.projects.includes(x))
      if (!files.length) return 0
      const names = new Map(
        db.history(x).map(v => [v.id, 'v' + v.rev + '　' + new Date(v.time).toLocaleString()]),
      )
      if (
        !(await confirm(
          tr('古い編集履歴をゴミ箱に移しますか？'),
          files
            .map(
              f =>
                (names.get(f.name.split('.')[0]) || '自動保存') + ' · ' + Math.ceil(f.size / 1024) + ' KB',
            )
            .slice(0, 24)
            .join('\n') +
            '\n' +
            byteText(files.reduce((a, f) => a + f.size, 0)) +
            '（ゴミ箱を空にした後の上限） · ' +
            files.length +
            tr('件。現在の編集データ、素材、AI変更前と手動保存の履歴は残ります。'),
          tr('移す'),
        ))
      )
        return 0
      return (
        await cleanup.execute(
          plan.token,
          files.map(f => f.id),
        )
      ).count
    }
    case 'poster':
      if (x.data instanceof Uint8Array && x.data.length < 2e6 && db.docs.has(x.key))
        atomic(db.projectPath(x.key, 'previews', 'poster.jpg'), Buffer.from(x.data))
      return
    case 'pick':
      return pick()
    case 'drop':
      return addFiles(x)
    case 'asset': {
      const a = getAsset(x.id)
      if (x.scope && ['project', 'section', 'global'].includes(x.scope)) {
        if (x.project) db.get(x.project)
        const local = db.management.updateAlias(a, x.project || '', x.scope, x, x.section)
        if (x.scope !== 'global') return local
      }
      for (const key of [
        'name',
        'tags',
        'folder',
        'author',
        'url',
        'license',
        'conditions',
        'commercial',
        'credit',
        'note',
      ] as const)
        if (typeof x[key] === 'string') a[key] = x[key].trim().slice(0, 1500)
      a.star = !!x.star
      if (!x.scope && db.management.data.grants[a.id]?.global) db.management.updateAlias(a, '', 'global', a)
      db.saveBook()
      emit('book', db.book)
      return a
    }
    case 'proxy':
      await proxy(db, getAsset(x))
      emit('book', db.book)
      return
    case 'thumb':
      await thumb(db, getAsset(x))
      db.saveBook()
      emit('book', db.book)
      return
    case 'srt': {
      const a = getAsset(x)
      if (a.kind !== 'srt' || a.bytes > 5e6) throw Error('字幕ファイルを選択してください')
      return fs.readFileSync(db.assetPath(a), 'utf8')
    }
    case 'modelExport': {
      const source = x.asset ? getAsset(x.asset) : undefined
      if (
        (source && source.kind !== 'model') ||
        !(x.data instanceof Uint8Array) ||
        x.data.length < 24 ||
        x.data.length > 512 * 1024 ** 2
      )
        throw Error('不正なモデルです')
      const data = Buffer.from(x.data)
      if (
        data.toString('ascii', 0, 4) !== 'glTF' ||
        data.readUInt32LE(4) !== 2 ||
        data.readUInt32LE(8) !== data.length
      )
        throw Error('GLBの形式が不正です')
      checkSpace(db.root, 2 * data.length)
      const temp = db.path('cache', id() + '.glb')
      try {
        atomic(temp, data)
        const a = await importMedia(db, temp, [], {
          original: source?.id,
          folder: '加工済みモデル',
          name: String(x.name).slice(0, 120) + ' · GLB',
          url: source?.url,
          author: source?.author,
          license: source?.license,
          credit: source?.credit,
          commercial: source?.commercial,
          conditions: source?.conditions,
        })
        emit('book', db.book)
        return a
      } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp)
      }
    }
    case 'saveSource': {
      const d = db.get(x.project)
      if (
        !d.sequences.some(s => s.clips.some(c => c.id === x.clip && c.kind === 'code')) ||
        typeof x.code !== 'string' ||
        x.code.length > 400000
      )
        throw Error('出力するコードが不正です')
      const ext = x.language === 'glsl' ? 'glsl' : 'js'
      const file = db.projectPath(d.id, 'code', safe(x.clip) + '-' + id().slice(0, 8) + '.' + ext)
      atomic(file, x.code)
      return file
    }
    case 'writeSrt': {
      const d = db.get(x),
        file = db.path('exports', 'captions-' + id() + '.srt')
      atomic(file, srt(active(d)))
      shell.showItemInFolder(file)
      return
    }
    case 'voicevox':
      return voice.use(e => Promise.resolve(e.styles))
    case 'synthesize': {
      const a = await voice.use(e => e.speak(x.text, x.style, x.speed))
      emit('book', db.book)
      return a
    }
    case 'speech': {
      const a = await speech(db, x.text, x.voice, x.rate)
      emit('book', db.book)
      return a
    }
    case 'voiceTexts': {
      if (!Array.isArray(x) || x.length > 50000) throw Error('音声を選んでください')
      return speechTexts(db, [...new Set<string>(x)].map(getAsset))
    }
    case 'asr': {
      if (transcription) throw Error('音声認識を実行中です')
      transcription = new AbortController()
      try {
        return await transcribe(
          db,
          getAsset(typeof x === 'string' ? x : x.id),
          transcription.signal,
          x.lang,
          x.hint,
        )
      } finally {
        transcription = undefined
      }
    }
    case 'asrCancel':
      transcription?.abort()
      return
    case 'audioList':
      return audio.list()
    case 'audioControl':
      return audio.control(x.action, x.id)
    case 'audioPrompt':
      return agents.soundPrompt(x)
    case 'audio':
      return audio.submit(x, x.project)
    case 'entry': {
      const prev = db.book.entries.find(e => e.id === x.id)
      if (x.type === 'extension') {
        if (!prev || prev.type !== x.type) throw Error('追加画面で拡張の内容を確認してください')
        x = { ...prev, trash: !!x.trash }
        if (x.trash) localTools.get(x.id)?.abort()
      }
      const e = db.entry(x)
      emit('book', db.book)
      return e
    }
    case 'oldEntry':
      return read(db.path('library', safe(x.id) + '-' + safe(String(x.version)) + '.json'), null)
    case 'exportEntry': {
      const e = db.book.entries.find(t => t.id === x)
      if (!e) throw Error('登録がありません')
      const dest = db.path('extensions', e.id + '-v' + e.version + '.json')
      atomic(dest, { studio: 1, type: e.type, name: e.name, data: e.data })
      shell.showItemInFolder(dest)
      return
    }
    case 'readExtension': {
      const file = (
        await dialog.showOpenDialog(win, {
          title: tr('演出・拡張機能の追加'),
          filters: [{ name: 'VIDEO STUDIO', extensions: ['json'] }],
        })
      ).filePaths[0]
      return file ? readSelected(file) : undefined
    }
    case 'inspectExtension': {
      const item = manifestFrom(db, x)
      return {
        name: item.name,
        summary: describe(item),
        code:
          (item.type === 'preset' && item.data.kind === 'code') ||
          (item.type === 'template' &&
            item.data.sequences.some((s: any) => s.clips.some((c: any) => c.kind === 'code'))),
      }
    }
    case 'installExtension': {
      const e = installManifest(db, x)
      emit('book', db.book)
      return e
    }
    case 'readTable': {
      const { spec } = getExtension(db, x)
      if (spec.kind !== 'importer') throw Error('読み込み用の拡張を選んでください')
      const file = (
        await dialog.showOpenDialog(win, {
          title: tr('表を読み込む'),
          filters: [{ name: spec.format.toUpperCase(), extensions: [spec.format] }],
        })
      ).filePaths[0]
      return file ? readSelected(file) : undefined
    }
    case 'importTable':
      return importTable(db, x.key, x.source, x.options)
    case 'exportTable': {
      const result = exportTable(db, x.key, x.project, x.rev)
      issuedTables.add(result.leaf)
      return result
    }
    case 'findTable':
      if (issuedTables.has(x)) shell.showItemInFolder(db.path('exports', x))
      return
    case 'stopGenerator':
      localTools.get(x)?.abort()
      return
    case 'runGenerator': {
      if (localTools.has(x.key)) throw Error('このツールは実行中です')
      const controller = new AbortController()
      localTools.set(x.key, controller)
      try {
        const result = await generateLocal(db, x.key, x.prompt, x.name, controller.signal)
        emit('book', db.book)
        return result
      } finally {
        localTools.delete(x.key)
      }
    }
    case 'prefs': {
      const p = { ...db.prefs, ...x, paths: db.prefs.paths, updateDir: db.prefs.updateDir } as Prefs
      for (const k of ['limit', 'parallel', 'autosave', 'historyDays', 'quality', 'w', 'h', 'fps'] as const)
        if (!Number.isFinite(p[k]) || p[k] < 0) throw Error('設定の数値を確認してください')
      if (!p.network) for (const tool of localTools.values()) tool.abort()
      if (!p.network) p.fullAccess = false
      if (typeof p.fullAccess !== 'boolean') throw Error('権限設定を確認してください')
      if (p.language !== 'ja' && p.language !== 'en') throw Error('Invalid language')
      db.savePrefs(p)
      if (!canFull()) await agents.revokeFull()
      if (p.language !== getLanguage()) {
        setLanguage(p.language)
        updateMenu()
      }
      nativeTheme.themeSource = p.theme
      return p
    }
    case 'chooseTool': {
      if (!Object.hasOwn(paths, x)) throw Error('未対応のツールです')
      const r = await dialog.showOpenDialog(win, {
        title: tr('使用する ') + x + tr(' を選択'),
        properties: ['openFile', 'treatPackageAsDirectory'],
      })
      if (
        r.filePaths.length &&
        (await confirm(
          tr('外部ツールの変更'),
          r.filePaths[0] + tr(' を使用します。信頼できるファイルだけを選択してください。'),
          tr('使用する'),
        ))
      ) {
        db.prefs.paths[x] = r.filePaths[0]
        db.savePrefs(db.prefs)
      }
      return db.prefs
    }
    case 'chooseRoot': {
      const dir = await directory(tr('共通データの保存先を選択'))
      if (!dir || dir === path.dirname(db.root)) return
      const selected = fs.realpathSync(dir)
      if (selected === db.root || selected.startsWith(db.root + '/'))
        throw Error('現在のデータ内は選択できません')
      if (
        await confirm(
          tr('次回起動時から保存先を切り替えますか？'),
          dir +
            tr('/Desktop/ を開きます。現在のデータは元の場所に残り、元の保存先を指定すれば再び開けます。'),
          tr('切り替える'),
        )
      ) {
        inspectDataRoot(selected)
        atomic(settingsPath(), { dir: selected })
        return dir
      }
      return
    }
    case 'updateDir': {
      const dir = await directory(tr('更新パッケージのフォルダを選択'))
      if (dir) {
        db.prefs.updateDir = dir
        db.savePrefs(db.prefs)
      }
      return db.prefs
    }
    case 'updates': {
      const result = await updateFile(true)
      if (x && result) shell.showItemInFolder(result.file)
      return result
    }
    case 'checkOutput': {
      const j = queue.get(x)
      await db.outputs.inspect(j)
      const view = db.outputs.view(j)
      emit('job', view)
      return view
    }
    case 'integrity': {
      const errors = await db.integrity()
      for (const j of db.jobs) if (j.state === 'done') emit('job', db.outputs.view(j))
      return errors
    }
    case 'projectInfo':
      return db.projectInfo(x)
    case 'stats':
      return {
        ...(await db.statistics()),
        ram: os.totalmem(),
        available: os.freemem(),
        cpu: os.loadavg()[0],
        cores: os.cpus().length,
        toolPaths: Object.fromEntries(Object.keys(paths).map(k => [k, bin(db.prefs, k)])),
      }
    case 'clearCache': {
      const plan = await cleanup.preview(),
        files = plan.items.filter(r => r.action === 'cache')
      if (!files.length) return 0
      if (
        !(await confirm(
          tr('再生成できるキャッシュを削除しますか？'),
          files.length +
            ' ' +
            tr('件') +
            ' · ' +
            Math.round(plan.cache / 1000) +
            ' KB\n' +
            tr('縮小動画、完成品の確認用データ、サムネイルを削除します。原本、履歴、完成品は残ります。'),
          tr('削除'),
        ))
      )
        return 0
      return (
        await cleanup.execute(
          plan.token,
          files.map(f => f.id),
        )
      ).bytes
    }
    case 'find': {
      if (x.job) {
        const j = queue.get(x.job)
        if (db.management.data.pruned[j.id]) throw Error('この確認用動画は整理済みです')
        const issue = await db.outputs.inspect(j)
        if (issue) throw Error(issue)
      }
      const target = x.job
        ? db.outputs.path(queue.get(x.job))
        : x.asset
          ? db.assetPath(getAsset(x.asset))
          : x.project
            ? db.projectPath(x.project)
            : db.root
      if (target && fs.existsSync(target)) shell.showItemInFolder(target)
      else throw Error('ファイルが見つかりません')
      return
    }
    case 'web': {
      const u = new URL(x)
      if (u.protocol !== 'https:' || u.username || u.password) throw Error('HTTPS のURLを指定してください')
      await shell.openExternal(u.toString())
      return
    }
    case 'search':
      if (!db.prefs.network) throw Error('ネットアクセスが無効です')
      return searchMedia(x.q, searchEndpoint(db, x.provider), x.type)
    case 'mediaPreview':
      if (!db.prefs.network) throw Error('ネットアクセスが無効です')
      return previewMedia(x)
    case 'fetch': {
      if (!db.prefs.network) throw Error('ネットアクセスが無効です')
      const a = await fetchMedia(db, x.direct, x)
      emit('book', db.book)
      return a
    }
    case 'folder': {
      const folder = await directory(tr('書き出し先を選択'))
      if (folder) {
        const key = id()
        exportFolders.set(key, folder)
        return { key, folder }
      }
      return
    }
    case 'render': {
      const doc = db.get(x.key)
      if (doc.rev !== x.rev) throw Error('最新版を保存してから書き出してください')
      return queue.queue(doc, { ...x.opt, review: false, folder: exportFolders.get(x.folder) }, undefined, {
        purpose: x.preview ? 'preview' : 'manual',
        customName: typeof x.customName === 'string' ? x.customName.trim().slice(0, 150) : undefined,
      })
    }
    case 'playback': {
      const job = queue.get(x),
        reason = await db.outputs.inspect(job)
      if (reason) throw Error(reason)
      await views.get(job)
      return true
    }
    case 'pastReports':
      return pastReports(db, queue.get(x))
    case 'jobVersion': {
      const j = queue.get(x)
      const error = await db.outputs.inspect(j)
      if (error) throw Error(error)
      return queue.manifest(j)
    }
    case 'voices': {
      const result = await run('/usr/bin/say', ['-v', '?'])
      return Object.fromEntries(
        result.out
          .toString()
          .split('\n')
          .flatMap(s => {
            const m = s.match(/^(.+?)\s+(\w{2}_\w{2})\s+#/)
            return m ? [[m[1], m[1] + ' · ' + m[2]]] : []
          }),
      )
    }
    case 'renderControl':
      return queue.control(x.action, x.id)
    case 'review': {
      const j = queue.get(x)
      const error = await db.outputs.inspect(j)
      if (error) throw Error(error)
      void reviews.start(j, queue.manifest(j)).catch(e => emit('error', clean(e)))
      return
    }
    case 'fix': {
      const j = queue.get(x)
      void reviews.fix(j, queue.manifest(j), true).catch(e => emit('error', clean(e)))
      return
    }
    case 'connection':
      return connection(db.prefs, db.path('cache'), !!x)
    case 'sessions':
      return db.sessions(x)
    case 'tasks':
      return agents.tasks()
    case 'agentResources':
      return agents.resources()
    case 'stopReview': {
      const j = queue.get(x)
      const t = agents
        .tasks()
        .find(
          t =>
            (t.id === j.review?.id || t.session === j.review?.session) &&
            ['waiting', 'running'].includes(t.status),
        )
      if (t) await agents.control(t.id, 'cancel')
      return
    }
    case 'aiControl':
      return agents.control(x.key, x.action, x.request)
    case 'discardPreview':
      return agents.discard(String(x.token))
    case 'ai': {
      if (platform.checking) throw Error('検証を終了してから実行してください')
      const req = {
        ...x,
        access: canFull() && x.access === 'full' ? 'full' : x.access === 'read' ? 'read' : 'workspace',
        extra: undefined,
        requestId: undefined,
        routeSession: undefined,
        repair: undefined,
      } as Request
      return agents.start(req)
    }
    case 'signIn':
      if (platform.checking || !setupState(db.prefs).codex) throw Error('ChatGPTアプリを確認してください')
      return signIn(db.prefs, db.path('cache'), url => shell.openExternal(url))
    case 'cancelSignIn':
      cancelSignIn()
      return true
    case 'setupState':
      return setupState(db.prefs)
    case 'probeLocal':
      return probeLocal(db.prefs, db.path('cache'), x)
    case 'setupLocal':
      return setupLocal(() => db.prefs, x.name, x.action, confirm)
    case 'launchBlender':
      if (bin(db.prefs, 'blender') !== paths.blender || !setupState(db.prefs).blender)
        throw Error('Blenderをアプリケーションから開いてください')
      return shell.openPath('/Applications/Blender.app')
    case 'mcpAdd': {
      if (!/^[\w-]{1,48}$/.test(x.name) || !/^https:\/\//.test(x.url))
        throw Error('サーバー名と公開HTTPS URLを確認してください')
      const url = new URL(x.url)
      if (url.search || url.username || url.password || url.hash)
        throw Error('認証情報を含むURLは登録できません')
      if (!db.prefs.network) throw Error('ネットアクセスが無効です')
      const guard = () => guardName(db.prefs, x.name)
      await guard()
      if (
        await confirm(
          tr('Codex共通のMCPに追加しますか？'),
          x.name +
            ' ／ ' +
            url.toString() +
            tr('\n信頼できる接続先だけを追加してください。ほかのCodexセッションにも影響します。'),
          tr('追加する'),
        )
      ) {
        await guard()
        await run(bin(db.prefs, 'codex'), ['mcp', 'add', x.name, '--url', url.toString()])
        return true
      }
      return false
    }
    case 'close': {
      if (
        (queue.current ||
          jobs?.busy ||
          agents.running.size ||
          agents.waiting.length ||
          audio.active ||
          voice.busy ||
          transcription) &&
        !(await confirm(
          tr('処理を中断して終了しますか？'),
          tr('未完了の書き出しと生成を停止します。保存済みのプロジェクトは残ります。'),
          getLanguage() === 'en' ? 'Quit' : '終了',
        ))
      )
        return
      allowClose = true
      app.quit()
      return
    }
    default:
      throw Error('この操作は利用できません')
  }
}
async function launch() {
  const isolated = !!test || process.argv.some(a => a.startsWith('--user-data-dir='))
  const normalRoot = path.join(os.homedir(), 'Movies', 'VideoStudioData')
  const dir = verification
    ? path.join(app.getPath('userData'), 'LibraryData')
    : test ||
      read<any>(settingsPath(), {}).dir ||
      (isolated ? path.join(app.getPath('userData'), 'LibraryData') : normalRoot)
  const sharedProfile =
    !isolated ||
    path.resolve(dir) === normalRoot ||
    (fs.existsSync(dir) && fs.realpathSync(dir) === normalRoot)
  const chatAllowed =
    !verification &&
    ((!isolated && app.getPath('userData') === path.join(app.getPath('appData'), 'VIDEO STUDIO')) ||
      (isolated &&
        !sharedProfile &&
        path.dirname(app.getPath('userData')) === dir &&
        path.basename(app.getPath('userData')) === 'profile' &&
        fs.realpathSync(dir) === dir &&
        dir.includes('/.vs-tests/') &&
        /\/build\/qa-[a-zA-Z0-9]+\/VIDEO STUDIO\.app\//.test(process.execPath)))
  if (initialAction && !chatAllowed) throw Error('通常版から実行してください')
  // Electron's macOS singleton can elect two owners on simultaneous cold starts.
  // Hold the kernel lock until process exit, before opening any shared library data.
  if (chatAllowed) lockProfile(app.getPath('userData'), 'writer')
  if (sharedProfile) {
    if (initialAction)
      for (let i = 0; i < 15 && (await runningStudio()); i++) await new Promise(r => setTimeout(r, 100))
    while (await runningStudio()) {
      if (initialAction) throw Error('別のVIDEO STUDIOが起動中です')
      const answer = await dialog.showMessageBox({
        type: 'warning',
        message: tr('別のVIDEO STUDIOが起動中です'),
        detail: tr('同じ編集データを守るため、開いている旧版で保存して終了してから再確認してください。'),
        buttons: [tr('終了'), tr('再確認')],
        defaultId: 1,
        cancelId: 0,
      })
      if (answer.response === 0) {
        allowClose = true
        app.quit()
        return
      }
    }
  }
  db = new Store(dir, {
    profile: app.getPath('userData'),
    legacyProjects: __VS_LEGACY_PROJECTS__,
    defaultDir: path.join(isolated ? dir : app.getPath('videos'), 'VIDEO STUDIO', '完成動画'),
  })
  await reconcileCleanup(db)
  await db.delivery.recover()
  if (sharedProfile && !verification && __VS_SHOTS__)
    await installShots(db, __VS_SHOTS__).catch(e =>
      db.issues.push('軽量版の追加を保留しました ／ ' + String(e)),
    )
  if (!verification) enableSectionLearning(db)
  setLanguage(db.prefs.language)
  nativeTheme.themeSource = db.prefs.theme
  serve(db)
  views = new Playbacks(db)
  queue = new RenderQueue(db, emit)
  agents = new Agents(db, emit)
  platform = new Platform(
    app.getPath('userData'),
    data => emit('aiInfo', data),
    undefined,
    verification ? 1 : undefined,
    !verification,
  )
  agents.platform = platform
  agents.permit = (title, detail) => confirm(title, detail, '今回のみ許可')
  audio = new SoundQueue(db, emit)
  voice = new VoiceEngine(db)
  reviews = new Reviews(db, queue, agents, true)
  db.management.onChange = data => emit('management', data)
  movies = new Movies(
    db,
    () => win,
    j => queue.send(j),
  )
  cleanup = new Maintenance(
    db,
    f => shell.trashItem(f),
    path.join(os.homedir(), 'Development/Tools/audio-studio-mcp/outputs'),
  )
  playbackActive = false
  // A visible window can still be reading its initial document. Keep a single
  // close request until the renderer can flush edits and request confirmation.

  cleanup.busy = () =>
    !!(
      playbackActive ||
      jobs?.busy ||
      queue.current ||
      queue.list.length ||
      views.pending.size ||
      audio.active ||
      voice.busy ||
      transcription ||
      localTools.size ||
      agents.running.size ||
      agents.waiting.length ||
      db.delivery.busy ||
      db.reading ||
      db.jobs.some(j => j.review?.running)
    )
  cleanup.onChange = () => {
    emit('book', db.book)
    emit('storageChanged', { free: availableSpace(), jobs: db.jobs.map(j => db.outputs.view(j)) })
  }
  audio.canBegin = async j => {
    const free = Math.min(disk(db.root), disk(os.homedir()))
    if (free >= 5 * 1024 ** 3 + j.args.duration * 44100 * 12) return true
    return confirm(
      tr('音声生成前に空き容量を確認してください'),
      j.args.name +
        tr(' ／ 残り ') +
        (free / 1024 ** 3).toFixed(1) +
        tr(
          ' GiB。生成中は一時的に数GBのディスクを使用する場合があります。中止しても履歴から再実行できます。',
        ),
      tr('生成する'),
    )
  }
  agents.mayUseFull = canFull
  agents.onSound = (args, project, signal) => audio.request(args, project, signal)
  if (chatAllowed)
    jobs = new ChatJobs(app.getPath('userData'), db, queue, emit, scheduleExit, fn => cleanup.using(fn))
  initialized = true
  dispatch()
  function dispatch(focus = false) {
    if (!initialized) return
    for (const arg of requests) {
      requests.delete(arg)
      if (!jobs) continue
      try {
        if (arg.startsWith('--studio-task=')) jobs.accept(jobId.parse(arg.slice('--studio-task='.length)))
        else if (arg.startsWith('--studio-open=')) {
          const [id, nonce] = arg.slice('--studio-open='.length).split(':')
          const s = status(app.getPath('userData'), id)
          if (!terminal(s) || !s.projectId || !jobId.safeParse(nonce).success) continue
          db.get(s.projectId)
          openTarget = { id, nonce, project: s.projectId }
          wantsWindow = true
        }
      } catch {
        /* Never surface untrusted invocation errors as editor dialogs. */
      }
    }
    if (wantsWindow) {
      if (background) {
        background = false
        void app.dock?.show()
      }
      if (!win)
        void openEditor(sharedProfile).catch(e => {
          dialog.showErrorBox('VIDEO STUDIO', clean(e))
          app.quit()
        })
      else if ((focus || openTarget) && !win.isDestroyed()) {
        win.show()
        win.focus()
        sendOpen()
      }
    } else scheduleExit()
  }
  handleRequests = dispatch
}
let handleRequests = (_focus?: boolean) => {}
function scheduleExit() {
  if (!background || jobs?.busy) return
  setTimeout(() => {
    if (background && !wantsWindow && !jobs?.busy && !requests.size) {
      allowClose = true
      app.quit()
    }
  }, 1500)
}
function sendOpen() {
  if (!acceptsUpdates || !openTarget) return
  emit('chatOpen', openTarget)
  openTarget = undefined
}
async function openEditor(sharedProfile: boolean) {
  let pendingClose = false
  win = new BrowserWindow({
    width: 1510,
    height: 935,
    minWidth: 960,
    minHeight: 640,
    title: 'VIDEO STUDIO',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 17 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181c' : '#f4f5f7',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  })
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-attach-webview', e => e.preventDefault())
  win.webContents.on('did-navigate', () => {
    acceptsUpdates = false
    playbackActive = false
  })
  win.webContents.on('render-process-gone', () => {
    acceptsUpdates = false
    playbackActive = false
    if (!allowClose) {
      db.recoverPending()
      win.reload()
    }
  })
  const kinds: Record<string, SourceKind> = {
    synthesize: 'voice',
    speech: 'voice',
    modelExport: 'model',
    runGenerator: 'local',
    entry: 'entry',
    ai: 'ai',
  }
  const bundle = path.resolve(process.execPath, '../../..')
  const icon = studioIcon()
  ipcMain.on('drag-studio', event => {
    if (
      !icon ||
      !bundle.endsWith('.app') ||
      (!fromHelper(event) &&
        (event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame ||
          event.senderFrame.url !== 'studio://app/index.html'))
    )
      return
    try {
      event.sender.startDrag({ file: bundle, icon: icon.resize({ width: 52 }) })
    } catch (e) {
      emit('error', clean(e))
    }
  })
  ipcMain.on('movie-drag', (event, key) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== 'studio://app/index.html'
    )
      return
    try {
      movies.drag(key)
    } catch (e) {
      emit('error', clean(e))
    }
  })
  ipcMain.handle('studio', async (e, k, v, project?: string, section?: string) => {
    if (k === 'appIcon' && fromHelper(e)) return icon?.toDataURL() || ''
    if (
      e.sender !== win.webContents ||
      e.senderFrame !== win.webContents.mainFrame ||
      e.senderFrame.url !== 'studio://app/index.html'
    )
      throw Error('不正な操作です')
    if (k === 'chatOpened') {
      const id = jobId.parse(v.id),
        nonce = jobId.parse(v.nonce)
      const s = status(app.getPath('userData'), id)
      if (s.projectId === v.project)
        fs.writeFileSync(path.join(jobFolder(app.getPath('userData'), id), 'opened-' + nonce), '', {
          flag: 'wx',
          mode: 0o600,
        })
      return
    }
    if (k === 'updatesReady') {
      acceptsUpdates = true
      sendOpen()
      // Send the initial queue through the same ordered channel as subsequent AI events.
      emit('tasks', agents.tasks())
      emit('agentPause', agents.paused)
      if (pendingClose) {
        pendingClose = false
        emit('close', true)
      }
      return
    }
    // Keep this signal outside the maintenance queue. Playback may begin while
    // a scan is in progress, and execute() must see that change immediately.
    if (k === 'playbackActive') {
      playbackActive = v === true
      if (playbackActive) queue.preview?.abort()
      return
    }
    if (['storageClean', 'archiveClean', 'clearCache', 'historyCleanup'].includes(k)) return invoke(k, v)
    const globalEntry = k === 'entry' && ['template', 'brand', 'extension'].includes(v.type)
    const owner = k === 'ai' ? v.project : globalEntry ? undefined : project
    const run = () =>
      db.management.scoped(
        owner,
        kinds[k] || 'import',
        () => invoke(k, v),
        ['pick', 'drop'].includes(k) ? section : undefined,
      )
    if (['close', 'aiControl', 'nativeEdit'].includes(k) && !cleanup.active) return run()
    return cleanup.using(run)
  })
  let nextSweep = Date.now() + 90000
  const auto = () => {
    if (
      Date.now() < nextSweep ||
      win.isDestroyed() ||
      !win.webContents ||
      cleanup.inUse ||
      !db.management.data.policy.automatic ||
      powerMonitor.getSystemIdleTime() < 60
    )
      return
    nextSweep = Date.now() + 3 * 3600000
    void (async () => {
      if (sharedProfile && (await runningStudio())) return
      await cleanup.automatic(() => powerMonitor.getSystemIdleTime() >= 60)
    })().catch(e => emit('error', clean(e)))
  }
  // No login item, daemon or timer outside this application. Skip busy periods.
  let lastFree = availableSpace()
  const updateDiskSpace = () => {
    if (win.isDestroyed()) return
    try {
      const free = availableSpace()
      if (
        Math.abs(free - lastFree) >= 1e7 ||
        free < db.management.data.policy.lowGB * 1e9 !== lastFree < db.management.data.policy.lowGB * 1e9
      ) {
        lastFree = free
        emit('diskFree', free)
      }
    } catch {
      emit('diskFree', 0)
    }
  }
  const meter = setInterval(() => {
    updateDiskSpace()
    if (cleanup.hasDeferred && !cleanup.inUse) void cleanup.archive([]).catch(e => emit('error', clean(e)))
  }, 30000)
  win.on('focus', updateDiskSpace)
  const sweep = setInterval(auto, 90000)
  win.on('closed', () => {
    helper?.destroy()
    clearInterval(sweep)
    clearInterval(meter)
  })
  updateMenu()
  win.on('close', e => {
    if (!allowClose && !win.webContents.isCrashed()) {
      e.preventDefault()
      if (acceptsUpdates) emit('close', true)
      else pendingClose = true
    }
  })
  win.once('ready-to-show', () => win.show())
  await win.loadURL('studio://app/index.html')
}
app.on('second-instance', (_e, _argv, _cwd, data: any) => {
  if (typeof data?.studio === 'string' && data.studio) requests.add(data.studio)
  else wantsWindow = true
  handleRequests(!data?.studio)
})
app.on('window-all-closed', () => {
  if (!background) app.quit()
})
app.on('activate', () => {
  if (initialized && background) {
    wantsWindow = true
    handleRequests()
  }
})
app.on('will-quit', () => {
  jobs?.stop()
  cancelSignIn()
  for (const t of localTools.values()) t.abort()
  views?.controller.abort()
  queue?.preview?.abort()
  queue?.controller?.abort()
  for (const w of agents?.running.values() || []) void w.client?.stop()
  audio?.close()
  void voice?.close()
  transcription?.abort()
})
app
  .whenReady()
  .then(() => (firstInstance ? launch() : undefined))
  .catch(e => {
    if (test || initialAction) console.error('起動エラー', clean(e))
    else dialog.showErrorBox(tr('VIDEO STUDIO を開けません'), clean(e))
    allowClose = true
    app.quit()
  })

let guide: BrowserWindow | undefined
async function showGuide() {
  if (guide && !guide.isDestroyed()) {
    if (guide.isMinimized()) guide.restore()
    guide.show()
    guide.focus()
    return
  }
  const doc = (guide = new BrowserWindow({
    width: 1100,
    height: 850,
    minWidth: 600,
    minHeight: 480,
    title: tr('VIDEO STUDIO の使い方'),
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181c' : '#fcfcfd',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true,
    },
  }))
  doc.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  doc.webContents.on('will-navigate', e => e.preventDefault())
  doc.once('closed', () => {
    if (guide === doc) guide = undefined
  })
  doc.once('ready-to-show', () => doc.show())
  try {
    await doc.loadURL('studio://app/guide.html')
  } catch (e) {
    if (!doc.isDestroyed()) {
      doc.close()
      emit('error', clean(e))
    }
  }
}
function updateMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: 'VIDEO STUDIO',
      submenu: [
        { label: tr('VIDEO STUDIO について'), role: 'about' },
        { label: tr('設定…'), accelerator: 'Cmd+,', click: () => emit('action', 'settings') },
        { type: 'separator' },
        { role: 'hide', label: tr('隠す') },
        { role: 'quit', label: getLanguage() === 'en' ? 'Quit' : '終了' },
      ],
    },
    {
      label: tr('ファイル'),
      submenu: [
        { label: tr('新規プロジェクト'), accelerator: 'Cmd+N', click: () => emit('action', 'new') },
        { label: tr('素材を読み込む…'), accelerator: 'Cmd+I', click: () => emit('action', 'pick') },
        { label: tr('保存'), accelerator: 'Cmd+S', click: () => emit('action', 'save') },
        { label: tr('書き出し…'), accelerator: 'Cmd+E', click: () => emit('action', 'render') },
      ],
    },
    {
      label: tr('編集'),
      submenu: [
        editItem('undo', '取り消す', 'Cmd+Z'),
        editItem('redo', 'やり直す', 'Cmd+Shift+Z'),
        { type: 'separator' },
        editItem('cut', 'カット', 'Cmd+X'),
        editItem('copy', 'コピー', 'Cmd+C'),
        editItem('paste', 'ペースト', 'Cmd+V'),
        editItem('selectAll', 'すべて選択', 'Cmd+A'),
      ],
    },
    {
      label: tr('ウインドウ'),
      submenu: [
        { role: 'close', label: tr('閉じる') },
        { role: 'minimize', label: tr('しまう') },
        { role: 'togglefullscreen', label: tr('フルスクリーン') },
      ],
    },
    {
      label: tr('ヘルプ'),
      role: 'help',
      submenu: [
        {
          id: 'studio-manual',
          label: tr('VIDEO STUDIO の使い方'),
          accelerator: 'Cmd+Shift+/',
          click: () => void showGuide(),
        },
      ],
    },
  ])
  Menu.setApplicationMenu(menu)
}
