// Check the signed deliverable and its correspondence with the exercised QA package.
// No launch and no read of production data or credentials.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { extractFile } from '@electron/asar'
import { FuseV1Options as F, FuseState, getCurrentFuseWire } from '@electron/fuses'

const load = f => JSON.parse(fs.readFileSync(f, 'utf8'))
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const qa = load('build/qa.json')
const preview = process.argv.includes('--qa')
const meta = preview ? qa : load('build/release.json')
const target = process.argv.find(v => v.startsWith('--bundle='))?.slice('--bundle='.length)
const app = path.resolve(target || meta.app)
assert.equal(fs.realpathSync(app), app)
assert.equal(path.basename(app), 'VIDEO STUDIO.app')
assert.equal(qa.version, load('package.json').version)
assert(qa.qa)
assert.equal(meta.qa, preview)
assert.equal(meta.bundle, qa.bundle)
assert.equal(meta.version, qa.version)
assert.equal(
  meta.archiveSha256,
  qa.archiveSha256,
  'Rebuild and test the QA package with the final sources first',
)
const codeSign = f => execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', f])
codeSign(app)
const contents = path.join(app, 'Contents')
const info = JSON.parse(
  execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(contents, 'Info.plist')]),
)
assert.equal(info.CFBundleIdentifier, meta.bundle)
assert.equal(info.CFBundleShortVersionString, meta.version)
const wire = await getCurrentFuseWire(app)
for (const key of [F.EnableEmbeddedAsarIntegrityValidation, F.OnlyLoadAppFromAsar])
  assert.equal(wire[key], FuseState.ENABLE)
for (const key of [F.RunAsNode, F.EnableNodeOptionsEnvironmentVariable, F.GrantFileProtocolExtraPrivileges])
  assert.equal(wire[key], FuseState.DISABLE)
assert.equal(wire[F.EnableNodeCliInspectArguments], preview ? FuseState.ENABLE : FuseState.DISABLE)
const asar = path.join(contents, 'Resources/app.asar')
assert.equal(sha(asar), meta.archiveSha256)
const main = extractFile(asar, 'dist/main.cjs').toString('utf8')
const selected = fs.existsSync('build/legacy-projects.json') ? load('build/legacy-projects.json') : []
if (selected.length) {
  assert.ok(main.includes(JSON.stringify(selected)), 'Missing local selection')
  for (const k of selected) assert.equal(main.split(k).length - 1, 1)
}
for (const f of load('dist/manifest.json'))
  assert.ok(extractFile(asar, f).equals(fs.readFileSync(f)), 'Packaged output differs: ' + f)
const bridge = path.join(contents, 'Resources/video-studio.cjs')
assert.equal(sha(bridge), sha('dist/video-studio.cjs'))
assert.equal(sha(bridge), sha(path.join(qa.app, 'Contents/Resources/video-studio.cjs')))
const disk = path.join(contents, 'MacOS/studio-disk')
codeSign(disk)
const cred = path.join(contents, 'MacOS/studio-credential')
codeSign(cred)
assert.equal(sha(cred), sha(path.join(qa.app, 'Contents/MacOS/studio-credential')))
const product = path.join(contents, 'MacOS/studio-product')
codeSign(product)
assert.equal(sha(product), sha(path.join(qa.app, 'Contents/MacOS/studio-product')))
const diskSha = sha(disk)
assert.equal(diskSha, sha(path.join(qa.app, 'Contents/MacOS/studio-disk')))
const output = execFileSync(disk, [], { input: asar + '\0', encoding: 'utf8' }).trim()
assert.match(output, /^\d+ \d+ [01] [01]$/)
console.log(
  JSON.stringify({
    version: meta.version,
    qa: meta.qa,
    bridge: sha(bridge),
    archive: meta.archiveSha256,
    disk: diskSha,
    selectedProjects: selected.length,
    sameAsQA: true,
    integrity: true,
  }),
)
