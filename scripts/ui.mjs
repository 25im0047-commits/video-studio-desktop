import { _electron as electron } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
export const out = path.resolve('.vs-tests/screens')
fs.mkdirSync(out, { recursive: true })
// Only for freshly created, direct children of .vs-tests with a dedicated profile.
export function qaOptions(dir) {
  if (!process.argv.includes('--packaged')) return {}
  assert.equal(path.dirname(dir), fs.realpathSync('.vs-tests'))
  assert.equal(fs.realpathSync(dir), dir)
  const meta = JSON.parse(fs.readFileSync('build/qa.json'))
  assert.equal(meta.qa, true)
  assert.equal(meta.version, JSON.parse(fs.readFileSync('package.json')).version)
  const profile = path.join(dir, 'profile')
  fs.mkdirSync(profile, { mode: 0o700 })
  fs.writeFileSync(path.join(profile, 'storage.json'), JSON.stringify({ dir }), { flag: 'wx', mode: 0o600 })
  const env = { ...process.env }
  delete env.VS_TEST_ROOT
  return { executablePath: meta.binary, args: ['--user-data-dir=' + profile], env }
}
export function fixturePath(...parts) {
  const latest = fs
    .readdirSync('.vs-tests')
    .filter(s => /^transfer-test-\d+$/.test(s))
    .sort()
    .at(-1)
  if (!latest) throw Error('Run npm run samples:fixture first')
  return path.resolve('.vs-tests', latest, 'Desktop', ...parts)
}
export async function studio(test, fn, opts = {}) {
  const dir = path.resolve('.vs-tests', test)
  fs.mkdirSync(dir, { recursive: true })
  const app = await electron.launch({
    args: ['.'],
    cwd: process.cwd(),
    env: { ...process.env, VS_TEST_ROOT: dir },
    timeout: 22000,
    ...opts,
  })
  const errors = []
  let failed = false
  try {
    const page = await app.firstWindow({ timeout: 16000 })
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach(w => w.webContents.setAudioMuted(true)),
    )
    page.on('pageerror', e => {
      console.error('Page', e.message)
      errors.push(e.message)
    })
    page.on('console', m => {
      if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 290))
    })
    page.setDefaultTimeout(6000)
    const button = name => page.getByRole('button', { name, exact: true }).first()
    const click = async name => button(name).click()
    const sel = s => page.locator(s).first()
    const data = () => page.evaluate(() => window.studio.call('init'))
    const size = async (w, h) => {
      await app.evaluate(
        ({ BrowserWindow }, [w, h]) =>
          BrowserWindow.getAllWindows()
            .find(w => w.isVisible())
            .setContentSize(w, h),
        [w, h],
      )
      await page.waitForTimeout(280)
    }
    const shot = async (name, delay = 250) => {
      await page.waitForTimeout(delay)
      await page.screenshot({ path: path.join(out, name + '.png'), scale: 'css' })
    }
    const drag = async (locator, dx, dy, fx = 0.5, fy = 0.5) => {
      const r = await locator.boundingBox()
      assert.ok(r, await locator.textContent())
      const x = r.x + r.width * fx,
        y = r.y + r.height * fy
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y + dy, { steps: 12 })
      await page.mouse.up()
      await page.waitForTimeout(70)
    }
    // Dispatch a file-backed DOM drop. Electron still resolves the file via webUtils, IPC, hashing and ffprobe.
    const drop = async (to, files, point = { x: 0, y: 0 }) => {
      await page.evaluate(() => {
        const e = document.createElement('input')
        e.type = 'file'
        e.multiple = true
        e.id = 'nativeFile'
        e.hidden = true
        document.body.append(e)
      })
      await page.locator('#nativeFile').setInputFiles(files)
      await to.evaluate((el, point) => {
        const i = document.querySelector('#nativeFile'),
          d = new DataTransfer()
        for (const f of i.files) d.items.add(f)
        i.remove()
        const r = el.getBoundingClientRect()
        el.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer: d,
            clientX: r.left + point.x,
            clientY: r.top + point.y,
          }),
        )
      }, point)
    }
    const menu = async label => page.getByRole('menuitem', { name: label, exact: true }).click()
    const dialog = () => page.locator('dialog[open]').last()
    const create = async name => {
      await click('新規プロジェクト')
      await dialog().getByLabel('名前', { exact: true }).fill(name)
      await click('手動編集')
      await click('作成')
      await sel('.workspace').waitFor()
    }
    await sel('.rail').waitFor({ timeout: 15000 })
    if (!test.startsWith('production-ui-') && (await page.locator('dialog.tour').count())) {
      await click('練習をスキップ')
      await click('完了')
    }
    await fn({
      app,
      page,
      dir,
      button,
      click,
      sel,
      data,
      size,
      shot,
      drag,
      drop,
      menu,
      dialog,
      create,
      errors,
    })
    assert.deepEqual(errors, [])
  } catch (e) {
    failed = true
    const page = app.windows().find(p => p.url().includes('/index')) || app.windows()[0]
    if (page)
      try {
        console.error(
          'Window',
          page.url(),
          (await page.locator('body').innerText({ timeout: 1200 })).slice(-900),
        )
        await page.screenshot({ path: out + '/failure.png', scale: 'css', timeout: 2500 })
      } catch {}
    throw e
  } finally {
    // Cancel only this isolated profile's jobs on test failure. A modal shutdown
    // prompt must never keep a test run waiting for manual interaction.
    const p = app.windows().find(w => w.url().endsWith('/index.html'))
    if (failed && p)
      try {
        await p.evaluate(async () => {
          const { call } = window.studio
          for (const t of await call('tasks'))
            if (['running', 'waiting'].includes(t.status))
              await call('aiControl', { key: t.id, action: 'cancel' })
          for (const j of (await call('init')).jobs)
            if (['queued', 'render', 'verify'].includes(j.state))
              await call('renderControl', { action: 'cancel', id: j.id })
        })
        await p.waitForTimeout(1000)
      } catch {}
    if (p)
      try {
        const closed = p.waitForEvent('close', { timeout: 10000 }).catch(() => {})
        await app.evaluate(({ BrowserWindow }) => {
          for (const win of BrowserWindow.getAllWindows()) if (win.isVisible()) win.close()
        })
        await closed
      } catch {}
    await app.close().catch(() => {})
  }
}
