import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, ShareMenu, clipboard, dialog, shell, nativeImage } from 'electron'
import { tr } from '../shared/locale'
import type { Job } from '../shared/model'
import { copyNew, fingerprint } from './disk'
import { type Store, sha, join } from './store'
import { ff, localInput } from './media'
import { id } from '../shared/model'

async function open(path: string) {
  const error = await shell.openPath(path)
  if (error) throw Error(error)
}

export class Movies {
  private thumbnails = new Map<string, Promise<boolean>>()
  private queue: Promise<unknown> = Promise.resolve()
  constructor(
    private db: Store,
    private win: () => BrowserWindow,
    private send: (j: Job) => void,
  ) {}
  private job(key: string) {
    const j = this.db.jobs.find(x => x.id === key)
    if (!j || this.db.management.data.pruned[key] || j.state !== 'done')
      throw Error('動画を選び直してください')
    return j
  }
  private verified(j: Job) {
    const r = this.db.management.data.receipts[j.id]
    const v = this.db.outputs.view(j)
    if (r?.state !== 'ready' || v.fileError || v.checking) throw Error('完成動画の保存先を確認してください')
    return this.db.outputs.path(j)
  }
  private async thumbnail(j: Job) {
    const db = this.db,
      out = db.cache('final-' + j.id, 'jpg')
    if (fs.lstatSync(out, { throwIfNoEntry: false })?.isFile()) return true
    if (this.thumbnails.has(j.id)) return this.thumbnails.get(j.id)!
    const work = this.queue
      .then(async () => {
        const file = this.verified(j)
        const tmp = db.cache(id(), 'tmp.jpg')
        try {
          await ff(db.prefs, [
            ...localInput(file),
            '-ss',
            String(
              Math.min(6, Math.min(Math.max(0, j.info.duration - 1 / j.opt.fps), j.info.duration * 0.28)),
            ),
            '-frames:v',
            '1',
            '-vf',
            'scale=540:340:force_original_aspect_ratio=decrease',
            '-q:v',
            '3',
            tmp,
          ])
          if (this.verified(j) !== file || !fs.statSync(tmp).size) throw Error('動画が更新されました')
          fs.renameSync(tmp, out)
          return true
        } finally {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
        }
      })
      .finally(() => this.thumbnails.delete(j.id))
    this.thumbnails.set(j.id, work)
    this.queue = work.catch(() => undefined)
    return work
  }
  drag(key: string) {
    const j = this.job(key),
      file = this.verified(j)
    const img = this.db.cache('final-' + key, 'jpg')
    const icon = fs.existsSync(img)
      ? nativeImage.createFromPath(img).resize({ width: 96 })
      : nativeImage.createEmpty()
    this.win().webContents.startDrag({ file, icon })
  }
  async action(x: { action: string; id: string }) {
    const d = this.db.delivery
    if (x.action === 'openRoot') return open(d.openRoot())
    if (x.action === 'resetRoot') return d.setRoot()
    if (x.action === 'chooseRoot') {
      const dialogResult = await dialog.showOpenDialog(this.win(), {
        title: tr('完成動画の保存先を選択'),
        properties: ['openDirectory', 'createDirectory'],
      })
      return dialogResult.canceled ? d.root : d.setRoot(dialogResult.filePaths[0])
    }
    const j = this.job(x.id)
    if (x.action === 'publish') {
      if (!j.purpose || j.purpose === 'preview' || (j.purpose === 'production' && !j.review?.passed)) {
        const reply = await dialog.showMessageBox(this.win(), {
          type: 'question',
          message: tr('この版を完成動画に登録しますか？'),
          detail:
            j.name + ' · v' + j.rev + '\n' + tr('正式な書き出しとして保存します。元の編集履歴は残ります。'),
          buttons: [tr('キャンセル'), tr('完成動画に登録')],
          defaultId: 0,
          cancelId: 0,
        })
        if (reply.response !== 1) return
      }
      await d.deliver(j, 'selected')
      this.send(j)
      return true
    }
    if (x.action === 'favorite') {
      d.favorite(j)
      return
    }
    if (x.action === 'relink') {
      const result = await dialog.showOpenDialog(this.win(), {
        title: tr('移動した完成動画を選択'),
        properties: ['openFile'],
        filters: [{ name: tr('完成動画'), extensions: [j.opt.format] }],
      })
      if (result.canceled) return
      await d.relink(j, result.filePaths[0])
      this.send(j)
      return true
    }
    const issue = await this.db.outputs.inspect(j)
    if (issue) {
      this.send(j)
      throw Error(issue)
    }
    const file = this.verified(j)
    if (x.action === 'thumbnail') return this.thumbnail(j)
    if (x.action === 'open') return open(file)
    if (x.action === 'copy') {
      clipboard.writeText(file)
      return
    }
    if (x.action === 'reveal') {
      shell.showItemInFolder(file)
      return
    }
    if (x.action === 'share') {
      new ShareMenu({ filePaths: [file] }).popup({ window: this.win() })
      return
    }
    if (x.action === 'saveAs') {
      const result = await dialog.showSaveDialog(this.win(), {
        title: tr('別の場所へ保存'),
        defaultPath: path.basename(file),
        filters: [{ name: tr('完成動画'), extensions: [j.opt.format] }],
      })
      if (!result.filePath || result.canceled) return
      const parent = fs.realpathSync(path.dirname(result.filePath))
      if (parent === this.db.root || parent.startsWith(this.db.root + '/'))
        throw Error('内部データの外を選択してください')
      const out = join(parent, path.basename(result.filePath))
      if (!out.toLowerCase().endsWith('.' + j.opt.format) || fs.existsSync(out))
        throw Error('同じ形式で未使用の名前を指定してください')
      if (this.verified(j) !== file) throw Error('保存先を選択中に動画が変わりました')
      await copyNew(file, out)
      const stamp = fingerprint(out)
      if ((await sha(out)) !== j.info.hash || fingerprint(out) !== stamp)
        throw Error('コピーを照合できません')
      shell.showItemInFolder(out)
      return true
    }
    throw Error('未対応の操作です')
  }
}
