import { build } from 'esbuild'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
if (process.platform === 'darwin') {
  fs.mkdirSync('dist', { recursive: true })
  execFileSync('/usr/bin/clang++', [
    '-O2',
    '-std=c++17',
    '-fobjc-arc',
    '-framework',
    'Foundation',
    '-framework',
    'Vision',
    '-framework',
    'CoreML',
    '-framework',
    'CoreVideo',
    '-framework',
    'CoreGraphics',
    '-framework',
    'ImageIO',
    'src/native/product.mm',
    '-o',
    'dist/studio-product',
  ])
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-fobjc-arc',
    '-framework',
    'AppKit',
    'src/native/credential.m',
    '-o',
    'dist/studio-credential',
  ])
  execFileSync('/usr/bin/clang', [
    '-O2',
    '-Wall',
    '-Wextra',
    '-Werror',
    'src/native/disk.c',
    '-o',
    'dist/studio-disk',
  ])
}
// This optional, local handoff contains digests only. Never derive the scope of
// an approval from imported library metadata, renderer input or executable arguments.
const planFile = 'build/legacy-projects.json'
const legacyProjects = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : []
if (
  !Array.isArray(legacyProjects) ||
  !legacyProjects.every(k => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k)) ||
  new Set(legacyProjects).size !== legacyProjects.length
)
  throw Error('Invalid legacy project selection')
const common = {
  metafile: true,
  bundle: true,
  legalComments: 'linked',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
}
const proof = await build({
  entryPoints: ['src/main/sceneProof.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
})
const scout = await build({
  entryPoints: ['src/main/sceneScout.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
})
const verifier = await build({
  entryPoints: ['src/main/sceneVerifyWorker.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
})
const lod = await build({
  entryPoints: ['src/main/sceneLod.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  minify: true,
  banner: {
    js: '/* meshoptimizer\n' + fs.readFileSync('node_modules/meshoptimizer/LICENSE.md', 'utf8') + '*/',
  },
})
const renderTool = await build({
  entryPoints: ['src/main/sceneRender.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
})
await build({
  ...common,
  entryPoints: ['scripts/video-studio.ts'],
  outfile: 'dist/video-studio.cjs',
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  legalComments: 'inline',
})
const builds = await Promise.all([
  build({
    ...common,
    entryPoints: { main: 'src/main/index.ts', preload: 'src/main/preload.ts', pipe: 'src/main/pipe.ts' },
    outdir: 'dist',
    platform: 'node',
    define: {
      ...common.define,
      __VS_SCOUT__: JSON.stringify(scout.outputFiles[0].text),
      __VS_CHECK_SHOTS__: JSON.stringify(verifier.outputFiles[0].text),
      __VS_MATERIALS__: JSON.stringify({
        'scene-lod.cjs': lod.outputFiles[0].text,
        ...Object.fromEntries(
          [
            'studio-pbr.h',
            'studio-world.h',
            'studio-terrain.h',
            'studio-detail.h',
            'studio-curves.h',
            'studio-eevee.py',
            'scene_assets.py',
            'finish-example.metal',
            'world-example.metal',
          ].map(name => [name, fs.readFileSync('native/' + name, 'utf8')]),
        ),
      }),
      __VS_RENDER_TOOL__: JSON.stringify(renderTool.outputFiles[0].text),
      __VS_LOOKS__: JSON.stringify(
        Object.fromEntries(
          ['sand.metal', 'reef.metal', 'reef.py'].map(name => [
            name,
            fs.readFileSync('native/looks/' + name).toString('base64'),
          ]),
        ),
      ),
      __VS_METAL_HOST__: JSON.stringify(fs.readFileSync('native/studio-metal.mm', 'utf8')),
      __VS_SCENE_PROOF__: JSON.stringify(proof.outputFiles[0].text),
      __VS_SHOTS__: JSON.stringify(
        fs.existsSync('build/travel.json')
          ? JSON.parse(fs.readFileSync('build/travel.json', 'utf8'))
          : null,
      ),
      __VS_LEGACY_PROJECTS__: JSON.stringify(legacyProjects),
    },
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
    outExtension: { '.js': '.cjs' },
  }),
  build({
    ...common,
    entryPoints: { editor: 'src/ui/App.tsx', render: 'src/render/offline.ts' },
    outdir: 'dist',
    platform: 'browser',
    target: 'chrome130',
    format: 'esm',
    splitting: true,
    jsx: 'automatic',
  }),
])
for (const [name, entry] of [
  ['index', 'editor'],
  ['render', 'render'],
])
  fs.writeFileSync(
    'dist/' + name + '.html',
    '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>VIDEO STUDIO</title>' +
      (name === 'index' ? '<link rel="stylesheet" href="editor.css">' : '') +
      '</head><body><div id="root"></div><script type="module" src="' +
      entry +
      '.js"></script></body></html>',
  )
const guide = fs
  .readFileSync('MANUAL.html', 'utf8')
  .replace(/src="docs\/guide\/([a-z-]+\.png)"/g, (_, name) => {
    const img = fs.readFileSync('docs/guide/' + name)
    if (img.readUInt32BE(0) !== 0x89504e47) throw Error('Expected PNG ' + name)
    return 'src="data:image/png;base64,' + img.toString('base64') + '"'
  })
if (!guide.includes('id="start"') || guide.includes('src="docs/')) throw Error('Incomplete user guide')
fs.writeFileSync('dist/guide.html', guide)
const examples = []
for (const name of ['world', 'product', 'feature', 'explain', 'edit']) {
  for (const format of ['jpg', 'webm']) {
    const target = 'dist/tour-' + name + '.' + format
    // Public sources use synthetic test signals in place of private tutorial films.
    const options = format === 'jpg' ? ['-frames:v', '1'] : ['-t', '4', '-c:v', 'libvpx-vp9', '-speed', '6']
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=12',
      ...options,
      target,
    ])
    examples.push(target)
  }
}
const files = [
  'dist/guide.html',
  ...examples,
  ...builds.flatMap(item => Object.keys(item.metafile.outputs)),
  'dist/index.html',
  'dist/render.html',
].sort()
for (const name of files) {
  if (!/^dist\/[\w.-]+$/.test(name) || !fs.statSync(name).isFile()) throw Error('invalid output ' + name)
}
fs.writeFileSync('dist/manifest.json', JSON.stringify(files))
