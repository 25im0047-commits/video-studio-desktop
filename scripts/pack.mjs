import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { createPackage, getRawHeader, listPackage } from '@electron/asar'
import { flipFuses, FuseVersion, FuseV1Options as F, getCurrentFuseWire, FuseState } from '@electron/fuses'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(repo)
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
const pkg = JSON.parse(fs.readFileSync('package.json'))
const name = pkg.productName,
  version = pkg.version,
  bundle = 'org.videostudio.source.desktop'
const qa = process.argv.includes('--qa')
const cli = (bin, ...args) => execFileSync(bin, args, { stdio: ['ignore', 'inherit', 'inherit'] })
const hash = b => createHash('sha256').update(b).digest('hex')
const mkdir = x => {
  fs.mkdirSync(x, { recursive: true })
  return x
}
const out = mkdir(path.join(repo, 'build'))
const target = fs.mkdtempSync(path.join(out, qa ? 'qa-' : 'release-'))
const app = path.join(target, name + '.app'),
  source = path.join(repo, 'node_modules/electron/dist')
assert.equal(fs.readFileSync(path.join(source, 'version'), 'utf8').trim(), pkg.devDependencies.electron)
const contents = path.join(app, 'Contents'),
  resources = path.join(contents, 'Resources')
const asarDir = mkdir(path.join(target, 'code')),
  archive = path.join(resources, 'app.asar')
const plist = (file, change) => {
  const source = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]))
  change(source)
  execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', file, '--', '-'], {
    input: JSON.stringify(source),
  })
}
const sign = (file, deep = false) =>
  cli('/usr/bin/codesign', '--force', ...(deep ? ['--deep'] : []), '--sign', '-', '--timestamp=none', file)
const swift = path.resolve('scripts/app-icon.swift'),
  icns = path.join(out, 'Studio.icns'),
  set = path.join(out, 'Studio.iconset')
if (!fs.existsSync(icns) || fs.statSync(icns).mtimeMs < fs.statSync(swift).mtimeMs) {
  cli('/usr/bin/swift', '-module-cache-path', mkdir(path.join(out, 'swift')), swift, set)
  cli('/usr/bin/iconutil', '-c', 'icns', '-o', icns, set)
}
assert.equal(
  hash(fs.readFileSync('resources/asr/ggml-base-q5_1.bin')),
  '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898',
)
cli(process.execPath, 'scripts/build.mjs')
const manifest = JSON.parse(fs.readFileSync('dist/manifest.json'))
mkdir(path.join(asarDir, 'dist'))
for (const f of manifest) {
  assert.match(f, /^dist\/[\w.-]+$/)
  fs.copyFileSync(f, path.join(asarDir, f), fs.constants.COPYFILE_FICLONE)
}
fs.writeFileSync(
  path.join(asarDir, 'package.json'),
  JSON.stringify({ name: pkg.name, productName: name, version, main: pkg.main, private: true }),
)
cli('/bin/cp', '-cR', path.join(source, 'Electron.app'), app)
for (const f of ['default_app.asar', 'electron.icns']) fs.unlinkSync(path.join(resources, f))
fs.copyFileSync(icns, path.join(resources, 'Studio.icns'))
fs.copyFileSync(path.join(set, 'icon_128x128.png'), path.join(resources, 'Studio.png'))
fs.copyFileSync('dist/video-studio.cjs', path.join(resources, 'video-studio.cjs'))
const credits = mkdir(path.join(resources, 'Licenses'))
for (const name of ['@modelcontextprotocol/server', '@modelcontextprotocol/core', '@opentelemetry/api'])
  fs.copyFileSync('node_modules/' + name + '/LICENSE', path.join(credits, name.replace('/', '-') + '.txt'))
for (const d of [
  'react',
  'react-dom',
  'scheduler',
  'three',
  'zod',
  'prismjs',
  'lucide-react',
  'csv-parse',
  'csv-stringify',
  'diff',
])
  fs.copyFileSync('node_modules/' + d + '/LICENSE', path.join(credits, d + '.txt'))
for (const f of ['LICENSE', 'LICENSES.chromium.html'])
  fs.copyFileSync(path.join(source, f), path.join(credits, f === 'LICENSE' ? 'electron.txt' : f))
for (const f of ['fflate.txt', 'whisper-model.txt'])
  fs.copyFileSync('resources/licenses/' + f, path.join(credits, f))
fs.copyFileSync('resources/asr/WHISPER-LICENSE', path.join(credits, 'whisper.cpp.txt'))
fs.copyFileSync('node_modules/meshoptimizer/LICENSE.md', path.join(credits, 'meshoptimizer.txt'))
const whisper = mkdir(path.join(resources, 'asr'))
for (const f of ['whisper-cli', 'ggml-base-q5_1.bin'])
  fs.copyFileSync('resources/asr/' + f, path.join(whisper, f), fs.constants.COPYFILE_FICLONE)
fs.chmodSync(path.join(whisper, 'whisper-cli'), 0o755)
for (const f of ['README.md', 'CHAT_CONNECTION.md', 'LICENSES.md'])
  if (fs.existsSync(f)) fs.copyFileSync(f, path.join(mkdir(path.join(resources, 'Documentation')), f))
await createPackage(asarDir, archive)
const listing = listPackage(archive).sort()
assert.deepEqual(listing, ['/package.json', '/dist', ...manifest.map(p => '/' + p)].sort())
const asarHash = hash(getRawHeader(archive).headerString)
fs.renameSync(path.join(contents, 'MacOS', 'Electron'), path.join(contents, 'MacOS', name))
plist(path.join(contents, 'Info.plist'), p => {
  Object.assign(p, {
    CFBundleDisplayName: name,
    CFBundleName: name,
    CFBundleExecutable: name,
    CFBundleIdentifier: bundle,
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    CFBundleIconFile: 'Studio.icns',
    NSHumanReadableCopyright: 'VIDEO STUDIO  •  2026',
    LSApplicationCategoryType: 'public.app-category.video',
    ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash: asarHash } },
    NSMoviesFolderUsageDescription: '動画の編集プロジェクトと素材、書き出しファイルを保存します。',
  })
  for (const k of [
    'NSAudioCaptureUsageDescription',
    'NSBluetoothAlwaysUsageDescription',
    'NSBluetoothPeripheralUsageDescription',
    'NSCameraUsageDescription',
    'NSMicrophoneUsageDescription',
    'NSAppTransportSecurity',
  ])
    delete p[k]
})
const frameworks = path.join(contents, 'Frameworks')
for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
  const before = 'Electron Helper' + suffix,
    after = name + ' Helper' + suffix
  const h0 = path.join(frameworks, before + '.app'),
    h1 = path.join(frameworks, after + '.app')
  fs.renameSync(h0, h1)
  const sub = path.join(h1, 'Contents')
  fs.renameSync(path.join(sub, 'MacOS', before), path.join(sub, 'MacOS', after))
  plist(path.join(sub, 'Info.plist'), p => {
    p.CFBundleIdentifier = bundle + '.helper' + (suffix ? '.' + suffix.match(/\w+/)[0].toLowerCase() : '')
    p.CFBundleName = p.CFBundleExecutable = after
    p.CFBundleVersion = p.CFBundleShortVersionString = version
  })
}
await flipFuses(app, {
  version: FuseVersion.V1,
  [F.EnableNodeOptionsEnvironmentVariable]: false,
  [F.RunAsNode]: false,
  [F.EnableNodeCliInspectArguments]: qa,
  [F.EnableEmbeddedAsarIntegrityValidation]: true,
  [F.OnlyLoadAppFromAsar]: true,
  [F.GrantFileProtocolExtraPrivileges]: false,
})
const wire = await getCurrentFuseWire(app)
for (const k of [F.EnableEmbeddedAsarIntegrityValidation, F.OnlyLoadAppFromAsar])
  assert.equal(wire[k], FuseState.ENABLE)
for (const k of [F.RunAsNode, F.GrantFileProtocolExtraPrivileges, F.EnableNodeOptionsEnvironmentVariable])
  assert.equal(wire[k], FuseState.DISABLE)
assert.equal(wire[F.EnableNodeCliInspectArguments], qa ? FuseState.ENABLE : FuseState.DISABLE)
const diskHelper = path.join(contents, 'MacOS', 'studio-disk')
fs.copyFileSync('dist/studio-disk', diskHelper)
fs.chmodSync(diskHelper, 0o755)
sign(diskHelper)
const product = path.join(contents, 'MacOS', 'studio-product')
fs.copyFileSync('dist/studio-product', product)
fs.chmodSync(product, 0o755)
sign(product)
const credentials = path.join(contents, 'MacOS', 'studio-credential')
fs.copyFileSync('dist/studio-credential', credentials)
fs.chmodSync(credentials, 0o755)
sign(credentials)
sign(path.join(whisper, 'whisper-cli'))
sign(app, true)
cli('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=2', app)
const binary = path.join(contents, 'MacOS', name)
const meta = {
  app,
  binary,
  version,
  bundle,
  qa,
  asarHash,
  archiveSha256: hash(fs.readFileSync(archive)),
  electron: pkg.devDependencies.electron,
}
fs.writeFileSync(path.join(out, qa ? 'qa.json' : 'release.json'), JSON.stringify(meta, null, 2))
console.log(JSON.stringify(meta, null, 2))
