// Offline transcription for the macOS build. Nothing is fetched on app startup.
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(repo)
assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
const rebuild = process.argv.includes('--verify-rebuild')
const version = '1.9.6'
const source = 'https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v' + version
const tarHash = '7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445'
const model = 'ggml-base-q5_1.bin'
const modelHash = '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'
const modelUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/' + model
const cmd = (file, ...args) => execFileSync(file, args, { stdio: ['ignore', 'inherit', 'inherit'] })
const verify = (file, expected) =>
  assert.equal(
    createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    expected,
    'unexpected sha256: ' + path.basename(file),
  )
const fetch = (url, file, digest) => {
  cmd(
    '/usr/bin/curl',
    '--fail',
    '--show-error',
    '--silent',
    '--location',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--max-time',
    '900',
    '-o',
    file,
    url,
  )
  verify(file, digest)
}
function test(root) {
  verify(path.join(root, model), modelHash)
  assert.ok(fs.statSync(path.join(root, 'WHISPER-LICENSE')).size > 500)
  const binary = path.join(root, 'whisper-cli')
  const links = execFileSync('/usr/bin/otool', ['-L', binary], { encoding: 'utf8' })
    .split('\n')
    .slice(1)
    .filter(Boolean)
  assert.ok(links.length > 0 && links.every(line => /^\s*\/(usr\/lib|System\/Library)\//.test(line)))
  const usage = execFileSync(binary, ['--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  console.log('Verified model, license, runtime and', links.length, 'system libraries', usage.slice(0, 52))
}
function setup() {
  const dest = path.resolve('resources/asr')
  if (!rebuild && fs.existsSync(dest)) {
    test(dest)
    return
  }
  fs.mkdirSync('build', { recursive: true })
  const temp = fs.mkdtempSync(path.resolve('build/asr-'))
  try {
    const folder = path.join(temp, 'install')
    fs.mkdirSync(folder)
    const tgz = path.join(temp, 'src.tar.gz'),
      cached = path.resolve('.vs-tests/asr-build/whisper-' + version + '.tar.gz')
    if (rebuild && fs.existsSync(cached)) {
      verify(cached, tarHash)
      fs.copyFileSync(cached, tgz, fs.constants.COPYFILE_FICLONE)
    } else fetch(source, tgz, tarHash)
    const modelFile = path.join(folder, model)
    if (rebuild && fs.existsSync(path.join(dest, model)))
      fs.copyFileSync(path.join(dest, model), modelFile, fs.constants.COPYFILE_FICLONE)
    else fetch(modelUrl, modelFile, modelHash)
    verify(modelFile, modelHash)
    cmd('/usr/bin/tar', '-xzf', tgz, '-C', temp)
    const src = path.join(temp, 'whisper.cpp-' + version),
      build = path.join(temp, 'build')
    cmd(
      'cmake',
      '-S',
      src,
      '-B',
      build,
      '-DCMAKE_BUILD_TYPE=Release',
      '-DBUILD_SHARED_LIBS=OFF',
      '-DWHISPER_BUILD_TESTS=OFF',
      '-DWHISPER_BUILD_SERVER=OFF',
      '-DGGML_METAL=OFF',
      '-DGGML_NATIVE=OFF',
    )
    cmd('cmake', '--build', build, '--target', 'whisper-cli', '-j', '2')
    fs.copyFileSync(path.join(build, 'bin/whisper-cli'), path.join(folder, 'whisper-cli'))
    fs.chmodSync(path.join(folder, 'whisper-cli'), 0o755)
    fs.copyFileSync(path.join(src, 'LICENSE'), path.join(folder, 'WHISPER-LICENSE'))
    test(folder)
    if (rebuild) {
      const speech = path.join(src, 'samples', 'jfk.wav')
      const result = execFileSync(
        path.join(folder, 'whisper-cli'),
        ['-m', modelFile, '-l', 'en', '-f', speech, '-t', '2'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      )
      assert.match(result, /country/i)
      console.log('Verified test transcription from the pinned source package.')
    } else {
      if (fs.existsSync(dest)) throw Error('ASR already exists')
      fs.renameSync(folder, dest)
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}
setup()
