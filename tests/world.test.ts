import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { realismBrief, scenePolicy } from '../src/main/realism'
import {
  route,
  inspection,
  digest,
  drawer,
  capture,
  previewRecord,
  shotKey,
  checkReview,
  delivery,
  verifyDelivery,
} from '../src/main/sceneReview'
import { terrain, terrarium } from '../src/main/sceneTerrain'
import type { acceptShot } from '../src/main/sceneAccept'
import { Agents } from '../src/main/agent'
import { Store } from '../src/main/store'
import { Runtime } from '../src/main/runtime'
import { active, id, newProject } from '../src/shared/model'
import { Client, type Turn } from '../src/main/codex'

const repo = process.cwd()
function temp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-world-'))
  t.after(() => {
    process.chdir(repo)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return dir
}
const put = (file: string, obj: unknown) => fs.writeFileSync(file, JSON.stringify(obj))
const bundle = (id: string, define?: Record<string, string>) =>
  buildSync({
    entryPoints: [path.join(repo, 'src/main/' + id + '.ts')],
    platform: 'node',
    bundle: true,
    write: false,
    format: 'cjs',
    define,
  }).outputFiles[0].text

test('場所名が未登録の風景と商品紹介・持ち込み・解説・本人指定スタイルを区別', () => {
  for (const prompt of [
    '硝子工房の奥',
    '藍色の塩田',
    '夜明けの菌床栽培室',
    '石の回廊を歩く映像',
    '赤い惑星の地上の景色',
    'a walk through an icebreaker',
  ]) {
    assert.match(realismBrief(prompt, 'direct', 'workspace'), /個別設計/, prompt)
  }
  for (const prompt of [
    '自分の動画をつないで',
    '手持ちの実写素材だけで編集',
    'EC動画を作って',
    '商品紹介の動画',
    '製品の紹介をリアルな映像で',
    'Edit my footage',
    '解説動画',
    '実写で仕組みを解説する動画',
    'Product video',
    '空港をローポリで描いて',
  ]) {
    assert.equal(realismBrief(prompt, 'direct', 'workspace'), '', prompt)
  }
  assert.match(realismBrief('商品紹介の背景にリアルな氷原を生成して', 'direct', 'workspace'), /個別設計/)
  const unknown = route({ features: ['interior', 'moving', 'lights', 'steamJets'], nearMeters: 0.61 })
  assert.ok(unknown.checks.includes('steamJets'))
  assert.match(unknown.steps.join(''), /studioLamp/)
  assert.doesNotMatch(unknown.steps.join(''), /STUDIO_WATER/)
  assert.match(
    route({ features: ['water', 'wet', 'relief', 'plants', 'built'], nearMeters: 2 }).steps.join(''),
    /STUDIO_WATER/,
  )
  assert.match(route({ features: ['glass', 'caustics'], nearMeters: 3 }).method, /Blender/)
})
test('外部資料の制限を同じ制作のやり直しにも引き継ぐ', () => {
  for (const text of [
    'オフラインで',
    '外部素材は勝手に使わない',
    '外部素材を使ってはいけない',
    'ネットを使わずに',
    '手持ちの写真だけで',
    '自分の素材のみ',
    'Web検索をしないで',
    'インターネットなし',
    'do not use external photos',
    'no downloads',
    'only use my footage',
  ]) {
    assert.deepEqual(
      scenePolicy(text, true),
      { version: 2, network: false, referenceRequired: false },
      text,
    )
    assert.equal(scenePolicy('そのまま続きから再開して', true, [text]).network, false)
  }
  assert.equal(scenePolicy('前と同じ。外部素材を使ってもよい', true, ['外部素材は禁止']).network, true)
  assert.equal(scenePolicy('海辺の滑走路', true).referenceRequired, true)
  assert.equal(scenePolicy('外部素材を使ってBGM不要', true).network, true)
  assert.equal(scenePolicy('ネット検索して字幕なしで', true).network, true)
  assert.equal(scenePolicy('外部素材を使ってもよい', false).network, false)
})
test('通信を制限した依頼では再開時も検索、外部ツールと権限の拡大を無効化', async () => {
  for (const resume of [false, true]) {
    const settings: Record<string, any> = {}
    const cwd = process.cwd(),
      thread = id()
    const client = {
      cwd,
      offlineServers: { test: { enabled: false } },
      account: async () => ({ ok: true, models: [{ id: 'test', efforts: ['low'] }] }),
      rpc: async (method: string, params: any) => {
        settings[method] = params
        if (method === 'turn/start') throw Error('test stop')
        return {
          thread: { id: thread },
          cwd,
          model: 'test',
          modelProvider: 'openai',
          sandbox: { type: 'workspaceWrite', networkAccess: false },
        }
      },
    }
    await assert.rejects(
      Client.prototype.run.call(client as unknown as Client, {
        prompt: '外部素材なし',
        model: 'test',
        effort: 'low',
        network: false,
        access: 'full',
        thread: resume ? thread : undefined,
      }),
      /test stop/,
    )
    const setup = settings[resume ? 'thread/resume' : 'thread/start']
    assert.equal(setup.config.web_search, 'disabled')
    assert.equal(setup.config.sandbox_workspace_write.network_access, false)
    assert.deepEqual(setup.config.features, { apps: false, plugins: false })
    assert.deepEqual(setup.config.mcp_servers, { test: { enabled: false } })
    assert.equal(setup.sandbox, 'workspace-write')
    assert.equal(setup.approvalPolicy, 'never')
    assert.equal(settings['turn/start'].approvalPolicy, 'never')
    assert.equal(settings['turn/start'].sandboxPolicy.type, 'workspaceWrite')
    assert.equal(settings['turn/start'].sandboxPolicy.networkAccess, false)
  }
})

function production(t: TestContext) {
  const dir = temp(t),
    db = new Store(dir)
  db.prefs.network = true
  const project = db.save(newProject('駅'), '', true).id
  const agent = new Agents(db, () => {})
  agent.mayUseFull = () => true
  const session = id()
  const args = {
    project,
    session,
    mode: 'direct' as const,
    scope: { type: 'all' },
    fileIds: [],
    model: 'test',
    effort: 'low',
    access: 'full' as const,
  }
  const globals = {
    __VS_SCENE_PROOF__: 'proof',
    __VS_SCOUT__: 'scout',
    __VS_MATERIALS__: { 'studio-world.h': 'world' },
    __VS_RENDER_TOOL__: 'render',
    __VS_METAL_HOST__: 'host',
    __VS_CHECK_SHOTS__: bundle('sceneVerifyWorker'),
  }
  Object.assign(globalThis, globals)
  t.after(() => {
    for (const k of Object.keys(globals)) delete (globalThis as any)[k]
  })
  t.mock.method(Runtime.prototype, 'init', async () => {})
  const root = () => db.projectPath(project, 'ai', session, 'work-' + agent.tasks()[0].id)
  return { agent, db, dir, project, args, root }
}
test('フルアクセス中も外部素材禁止の依頼と続きは制作ツールまで通信無効。設定は保持', async t => {
  const { agent, db, args, root } = production(t)
  const modes: unknown[] = []
  const thread = id()
  t.mock.method(Runtime.prototype, 'run', async function (this: Runtime, o: Turn) {
    o.validate?.()
    o.onThread?.(thread)
    const policy = JSON.parse(fs.readFileSync(path.join(root(), 'studio-realism.json'), 'utf8'))
    modes.push([o.network, o.access, this.full, policy.referenceRequired, policy.network])
    return {
      model: 'test',
      effort: 'low',
      thread,
      images: [],
      text: JSON.stringify({ answer: '確認完了', ops: [] }),
    }
  })
  for (const prompt of [
    'オフラインで駅を歩くリアルな映像',
    '同じ駅をもっとリアルに作り直して',
    '外部素材を使ってもよい。同じ駅の映像を作り直して',
  ]) {
    await agent.start({ ...args, prompt })
    assert.equal(db.prefs.network, true)
  }
  assert.deepEqual(modes, [
    [false, 'workspace', false, false, false],
    [false, 'workspace', false, false, false],
    [true, 'full', true, true, true],
  ])
})
test('制作から保存までで照合を通った動画だけを配置し、破損した試写と差し替えを拒否', async t => {
  const { agent, db, project, args, dir, root } = production(t)
  let expected = '',
    change = ''
  const original = db.get(project)
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.equal(o.network, false)
    process.chdir(root())
    try {
      const shot = { name: 'station', frames: 30, inputs: [] }
      const cfg = { width: 160, height: 90, fps: 30, shots: [shot] }
      const spec = {
        subject: '構内の真鍮手すり',
        light: '構内の蛍光灯',
        features: ['interior'],
        nearMeters: 1,
        criticalFrame: 15,
        sources: [],
        noAssets: '外部の素材は不使用',
        noReference: '比較写真なし。外部取得禁止のため色は未確認',
        modelSearch: 'ローカルの形状のみ',
        materialSearch: 'ローカルの材質のみ',
      }
      put('shots.json', cfg)
      put('station.location.json', spec)
      const stills = ['a.jpg', 'b.jpg', 'c.jpg']
      for (const f of [...stills, 'd.jpg', 'draw', 'proof-7.jpg', 'move.mp4']) fs.writeFileSync(f, f)
      const proof = capture('station', stills, 'move.mp4', 'proof-7.jpg', undefined, [], {
        still: 'd.jpg',
        clip: 'move.mp4',
      })
      put('station.review.json', {
        proof,
        defect: '薄い手すり',
        correction: '継ぎ目を調整',
        remaining: '照明は概算',
        comparison: '外部写真は未使用',
        near: '手すりの形状',
        middle: '車両の位置',
        far: '壁面の時計',
        motion: '窓枠の移動',
        checks: Object.fromEntries(route(spec).checks.map(k => [k, k + 'の確認結果'])),
        blockers: [],
        verdict: 'pass',
        ready: true,
      })
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=160x90:r=30:d=1',
        '-c:v',
        'libx264',
        'station.mp4',
      ])
      expected = digest('station.mp4')
      put('station.delivery.json', delivery(cfg, shot, shotKey(cfg, shot, digest('draw'))))
      if (change) fs.appendFileSync(change, '!')
      return {
        model: 'test',
        effort: 'low',
        images: [],
        text: JSON.stringify({
          imports: [{ file: 'station.mp4', alias: 'clip' }],
          ops: [{ op: 'add', kind: 'video', asset: 'clip', track: 0, start: 0, len: 30 }],
          answer: '配置完了',
          render: true,
        }),
      }
    } finally {
      process.chdir(repo)
    }
  })
  const start = () => agent.start({ ...args, prompt: '外部素材禁止。駅を歩くリアルな動画を作って' })
  for (change of ['d.jpg', 'station.mp4']) {
    await assert.rejects(start(), /再試写|変更|違います|試写/)
    assert.equal(db.get(project).rev, original.rev)
    assert.equal(db.book.assets[expected], undefined)
  }
  change = ''
  await start()
  const reopened = new Store(dir)
  const clips = active(reopened.get(project)).clips
  assert.equal(clips.length, 1)
  assert.equal(clips[0].asset, expected)
  assert.equal(digest(reopened.assetPath(reopened.book.assets[expected])), expected)
  assert.equal(reopened.jobs.length, 0)
})
test('商品紹介・解説と持ち込みの実写素材のトリムに生成の証明を求めない', async t => {
  const { agent, db, project, args, root } = production(t)
  let clip = ''
  t.mock.method(Runtime.prototype, 'run', async (o: Turn) => {
    assert.equal(fs.existsSync(path.join(root(), 'studio-realism.json')), false)
    assert.doesNotMatch(o.prompt, /node scene-render/)
    if (!clip)
      execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=160x90:r=30:d=2',
          '-c:v',
          'libx264',
          'demo.mp4',
        ],
        { cwd: root() },
      )
    return {
      model: 'test',
      effort: 'low',
      images: [],
      text: JSON.stringify({
        imports: clip ? [] : [{ file: 'demo.mp4', alias: 'clip' }],
        ops: clip
          ? [{ op: 'trim', id: clip, side: 'right', delta: -5 }]
          : [{ op: 'add', kind: 'video', asset: 'clip', track: 0, start: 0, len: 60 }],
        answer: '編集しました',
      }),
    }
  })
  for (const [i, prompt] of [
    'リアルな製品の紹介動画を作って',
    'この実写の解説動画は5フレーム短く',
    '持ち込みの実写映像をトリミングして',
  ].entries()) {
    await agent.start({ ...args, prompt })
    const edited = active(db.get(project)).clips[0]
    clip = edited.id
    assert.equal(edited.len, 60 - 5 * i)
  }
  assert.equal(db.jobs.length, 0)
})
test(
  '面取りした部材は隙間のない閉形状。植生は通路外で一定距離を保ち、同じ種で再現する',
  { skip: process.platform !== 'darwin' },
  t => {
    const dir = temp(t)
    fs.writeFileSync(
      path.join(dir, 'detail.cpp'),
      [
        '#include "studio-detail.h"',
        '#include <cassert>',
        '#include <map>',
        'int main(){',
        'FILE* f=std::fopen("block.bin","w+b");assert(f);studio::Detail geometry(f,8);',
        'geometry.block({0,0,0},{1.7,.34,.64},.03,2,1.8,.3,.7);',
        'assert(std::ftell(f)==44*3*12*sizeof(float));std::rewind(f);',
        'using Edge=std::pair<studio::Point,studio::Point>;std::map<Edge,int> edges;',
        'for(int i=0;i<44;i++){float v[3][12];assert(fread(v,sizeof v,1,f)==1);',
        'for(int j=0;j<3;j++){auto a=v[j],b=v[(j+1)%3];',
        'assert(a[8]==34 && a[11]==1);assert(std::abs(std::hypot(a[4],a[5],a[6])-1)<1e-5);',
        'assert(a[0]*a[4]+a[1]*a[5]+a[2]*a[6]>0);',
        'edges[{{a[0],a[1],a[2]},{b[0],b[1],b[2]}}]++;}}std::fclose(f);',
        'assert(edges.size()==132);for(auto& [e,n]:edges){assert(n==1 && edges.at({e.second,e.first})==1);}',
        'auto place=[](){return studio::scatter({-4,-3},{4,3},.35,2000,45,[](float x,float z){return std::abs(x)<1?0:.83;});};',
        'auto a=place(),b=place();assert(a.size()>90&&a.size()==b.size());',
        'for(size_t i=0;i<a.size();++i){assert(a[i].x==b[i].x && a[i].z==b[i].z && std::abs(a[i].x)>=1);',
        'for(size_t j=0;j<i;++j)assert(std::hypot(a[i].x-a[j].x,a[i].z-a[j].z)>=.35f);}}',
      ].join('\n'),
    )
    execFileSync('clang++', ['-std=c++17', '-I', path.join(repo, 'native'), 'detail.cpp', '-o', 'detail'], {
      cwd: dir,
    })
    execFileSync('./detail', [], { cwd: dir })
  },
)
test(
  '曲がった手すりと根を連続UVで作り、葉身は立体で先端だけ強く動く',
  { skip: process.platform !== 'darwin' },
  t => {
    const dir = temp(t)
    fs.writeFileSync(
      path.join(dir, 'curves.cpp'),
      [
        '#include "studio-curves.h"',
        '#include <cassert>',
        'int main(){using namespace studio;using namespace studio::curves;',
        'FILE* f=std::tmpfile();assert(f);',
        'try{stroke(f,{{{0,0,0},.1},{{0,0,0},.2}},12,0,1);return 2;}catch(const std::invalid_argument&){}',
        'try{leaf(f,{0,0,0},{0,1,0},{0,1,0},.05,.1,8,1);return 3;}catch(const std::invalid_argument&){}',
        'std::vector<Knot> curve; for(int i=0;i<=32;i++){float t=(i-16)*.073f;',
        'curve.push_back({{std::cos(t),std::sin(t),.27f*t*t},.08f-.032f*t});}',
        'stroke(f,curve,16,0,1.6);int count=32*16*6;',
        'leaf(f,{0,0,0},{0,1,0},{1,0,0},.11,.18,9,2);',
        'std::vector<RenderPoint> p(count+3*4*8);assert(std::ftell(f)==p.size()*sizeof(RenderPoint));',
        'std::rewind(f);assert(std::fread(p.data(),sizeof(RenderPoint),p.size(),f)==p.size());std::fclose(f);',
        'auto pt=[](auto v)->Point{return {v[0],v[1],v[2]};};auto norm=[](auto v)->Point{return {v[4],v[5],v[6]};};',
        'for(int row=0;row<32;row++){int i=row*16*6;auto first=p[i],last=p[i+15*6+1];',
        'assert(pt(first)==pt(last)&&norm(first)==norm(last)&&first[9]==0&&last[9]==1);',
        'if(row)assert(dot(norm(first),norm(p[i-16*6]))>.95&&first[10]>p[i-16*6][10]);}',
        'bool tip=false,curved=false;for(size_t i=0;i<p.size();i++){auto v=p[i];',
        'assert(finite(pt(v))&&std::abs(length(norm(v))-1)<1e-5);',
        'if(i<count){assert(v[7]==0&&v[8]==32);}else{assert(v[8]==34&&std::abs(v[7]-v[1]*v[1])<1e-6);',
        'if(v[7]==1)tip=true;if(v[2]>.17)curved=true;}',
        'if(i%3==0){auto n=cross(sub(pt(p[i+1]),pt(v)),sub(pt(p[i+2]),pt(v)));assert(dot(n,norm(v))>0);}}',
        'assert(tip&&curved);}',
      ].join('\n'),
    )
    execFileSync('clang++', ['-std=c++17', '-I', path.join(repo, 'native'), 'curves.cpp', '-o', 'curves'], {
      cwd: dir,
    })
    execFileSync('./curves', [], { cwd: dir })
  },
)
test('異なる描画方式を混ぜてもカットごとのシーンと描画ツールだけで試写を失効', t => {
  const dir = temp(t)
  const metal = { name: 'slope', frames: 90, inputs: ['land.cpp'] }
  const eevee = { name: 'lens', frames: 90, renderer: 'eevee' as const, inputs: ['build.py'] }
  const cfg = { width: 960, height: 540, fps: 30, shots: [metal, eevee] }
  const key = (shot: typeof eevee | typeof metal) => shotKey(cfg, shot, drawer(shot, dir), dir)
  for (const f of ['studio-eevee.py', 'build.py', 'draw', 'land.cpp', 'scene.metal'])
    fs.writeFileSync(path.join(dir, f), f)
  assert.throws(() => key(eevee), /lens\.blend/)
  const change = (file: string) => fs.appendFileSync(path.join(dir, file), 'v2')
  change('lens.blend')
  const first = key(eevee),
    terrain = key(metal)
  change('lens.blend')
  const second = key(eevee)
  assert.notEqual(first, second)
  change('studio-eevee.py')
  const third = key(eevee)
  assert.notEqual(second, third)
  assert.equal(key(metal), terrain)
  change('scene.metal')
  assert.notEqual(key(metal), terrain)
  assert.equal(key(eevee), third)
  assert.throws(() => drawer({ ...metal, renderer: 'unknown' as 'metal' }, dir), /描画方式/)
})
test('Terrariumの負の標高、小数と桁を保持。範囲外やネット無効では取得しない', async t => {
  process.chdir(temp(t))
  const rgb = Buffer.alloc(256 * 256 * 3, 128)
  rgb.set([127, 255, 64, 128, 0, 0, 131, 242, 192])
  const data = terrarium(rgb)
  assert.deepEqual(
    [0, 4, 8].map(i => data.readFloatLE(i)),
    [-0.75, 0, 1010.75],
  )
  assert.throws(() => terrarium(Buffer.alloc(3)))
  assert.throws(() => terrarium(Buffer.alloc(rgb.length)))
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected request')
  })
  for (const args of [
    'a 11 2 2 4 1',
    'a 11 2047 2 2 1',
    'a 1 0 2',
    '../a 11 1 1',
    'b 1 1.3 0',
    'c 31 0 0',
    'd 2 0 0 0 0',
  ])
    await assert.rejects(
      terrain(args.split(' '), () => true),
      /公開地域/,
    )
  await assert.rejects(
    terrain(['well', '11', '395', '746'], () => false),
    /無効/,
  )
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(fs.readdirSync('.'), [])
})
test('連結標高タイルの行と方位・縮尺・出典を確認。既存標高は保護', async t => {
  process.chdir(temp(t))
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url)
    const rgb = Buffer.alloc(256 * 256 * 3)
    for (let i = 0; i < 65536; i++) rgb.set([128, urls.length, Math.floor(i / 256)], 3 * i)
    const png = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        '256x256',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        'pipe:1',
      ],
      { input: rgb },
    )
    return new Response(png)
  })
  const args = ['unusual', '9', '200', '255', '2', '2']
  await terrain(args, () => true)
  assert.deepEqual(
    urls.map(u => u.split('/').slice(-2).join('/')),
    ['200/255.png', '201/255.png', '200/256.png', '201/256.png'],
  )
  const file = 'unusual.dem'
  const meta = JSON.parse(fs.readFileSync(file + '.json', 'utf8'))
  assert.equal(meta.sha, digest(file))
  assert.deepEqual(meta.sources, urls)
  const bytes = fs.readFileSync(file)
  assert.equal(bytes.subarray(0, 4).toString(), 'DEM1')
  assert.equal(bytes.readUInt32LE(4), 512)
  assert.equal(bytes.readUInt32LE(8), 512)
  assert.ok(Math.abs(bytes.readFloatLE(12) - 305.748) < 0.01)
  const z = (x: number, y: number) => bytes.readFloatLE(16 + (512 * y + x) * 4)
  assert.deepEqual([z(0, 0), z(511, 255), z(100, 256), z(256, 257)], [1, 2 + 255 / 256, 3, 4 + 1 / 256])
  await assert.rejects(
    terrain(args, () => true),
    /同名/,
  )
  assert.equal(urls.length, 4)
})
test(
  '標高と侵食の繰り返し、質量、空の遮蔽と破損データを検証',
  { skip: process.platform !== 'darwin' },
  t => {
    const dir = temp(t)
    fs.writeFileSync(
      path.join(dir, 'test.cpp'),
      [
        '#include "studio-terrain.h"',
        '#include <cassert>',
        '#include <numeric>',
        'int main(){studio::Terrain t(32,32,2);',
        'for(int y=0;y<32;y++)for(int x=0;x<32;x++)t.at(x,y)=x*.21f+y*.76f;',
        'auto a=t,b=t; a.erode(1800,98); b.erode(1800,98); assert(a.h==b.h && a.h!=t.h);',
        'auto mass=[](auto& v){return std::accumulate(v.h.begin(),v.h.end(),0.);};',
        'assert(std::abs(mass(a)-mass(t))<.02);assert(t.sky(0,0,7)<t.sky(31,31,7));',
        'studio::Terrain f(4,4,1); f.erode(400);assert(mass(f)==0 && f.sky(1,1,3)==1);',
        'try{auto m=studio::Terrain::load("bad.dem");return 1;}catch(const std::exception&){}',
        '}',
      ].join('\n'),
    )
    fs.writeFileSync(path.join(dir, 'bad.dem'), 'DEM1')
    execFileSync('clang++', ['-std=c++17', '-I', path.join(repo, 'native'), 'test.cpp', '-o', 'test'], {
      cwd: dir,
    })
    execFileSync('./test', [], { cwd: dir })
  },
)
test('本番受入は実際の試写・最接近・個別観察・動画と同じ版のみ、既存許可素材は再描画不要', async t => {
  const dir = temp(t)
  const file = path.join(dir, 'accept.cjs')
  fs.writeFileSync(
    file,
    bundle('sceneAccept', { __VS_CHECK_SHOTS__: JSON.stringify(bundle('sceneVerifyWorker')) }),
  )
  const accept: typeof acceptShot = createRequire(file)(file).acceptShot
  process.chdir(dir)
  const name = 'terminal'
  const shot = { name, frames: 300, inputs: ['train.txt'] }
  const cfg = { fps: 60, width: 1920, height: 1080, shots: [shot] }
  const loc = {
    subject: '真鍮のレール',
    nearMeters: 0.7,
    features: ['interior', 'moving', 'lights'],
    light: 'ホームの照明',
    criticalFrame: 294,
    modelSearch: '同型車両なし',
    materialSearch: '実物の表面を選定',
    sources: ['持込撮影素材'],
    referenceSource: '本人撮影の駅の写真',
  }
  const stills = ['start.jpg', 'mid.jpg', 'end.jpg']
  const detail = { still: 'near.jpg', clip: 'near.mp4' }
  for (const f of [
    'draw',
    'train.txt',
    'studio-world.h',
    'terminal.sky',
    'terminal.mesh',
    'motion.mp4',
    ...stills,
    'near.jpg',
    'near.mp4',
    'proof-4.jpg',
    'proof-5.jpg',
    'ref.jpg',
    'terminal.mp4',
  ])
    fs.writeFileSync(f, f)
  put('studio-realism.json', scenePolicy('空港を歩く映像', true))
  put('shots.json', cfg)
  put('terminal.location.json', { ...loc, criticalFrame: 300 })
  assert.throws(() => inspection(name, 300, 60), /criticalFrame/)
  put('terminal.location.json', { ...loc, criticalFrame: 149 })
  assert.equal(inspection(name, 300, 60)?.separate, false)
  put('terminal.location.json', loc)
  assert.deepEqual(inspection(name, 300, 60), {
    focus: 294,
    start: 255,
    count: 45,
    middle: 127,
    separate: true,
  })
  const key = () => shotKey(cfg, shot, digest('draw'))
  const check = () => checkReview(name, key(), dir, true)
  const proof = (sheet: string, ref?: string, d?: typeof detail) =>
    capture(name, stills, 'motion.mp4', sheet, ref, [], d)
  assert.throws(() => proof('proof-4.jpg', 'ref.jpg'), /見せ場/)
  assert.throws(() => proof('proof-4.jpg', undefined, detail), /実写比較用/)
  const receipt = proof('proof-4.jpg', 'ref.jpg', detail)
  const checks = Object.fromEntries(route(loc).checks.map(k => [k, k + 'の寸法と動きを確認']))
  const review = {
    proof: receipt,
    defect: '車体の反復',
    correction: '塗装を調整',
    remaining: '奥は簡略化',
    comparison: '現地と軌間を比較',
    near: 'レールのサビ',
    middle: '車両を検査',
    far: '空の明るさ',
    motion: '前後の視差',
    checks,
    verdict: 'pass',
    blockers: [],
    ready: true,
  }
  for (const patch of [
    { blockers: ['車体が浮く'] },
    { checks: { ...checks, lights: '' } },
    { verdict: 'hold' },
    { comparison: '' },
  ]) {
    put('terminal.review.json', { ...review, ...patch })
    assert.throws(check, /確認|比較/)
  }
  put('terminal.review.json', review)
  check()
  const rejected = previewRecord(name, receipt)
  put('terminal.redo.json', rejected)
  assert.throws(check, /修正待ち/)
  put('terminal.location.json', { ...loc, subject: '真鍮のレールの説明だけを変更' })
  put('terminal.review.json', { ...review, proof: proof('proof-5.jpg', 'ref.jpg', detail) })
  assert.throws(check, /修正待ち/)
  fs.appendFileSync('train.txt', 'correction')
  fs.appendFileSync('near.jpg', 'changed geometry')
  fs.writeFileSync('proof-6.jpg', 'new sheet')
  put('terminal.review.json', { ...review, proof: proof('proof-6.jpg', 'ref.jpg', detail) })
  check()
  const get = () => verifyDelivery(dir, 'terminal.mp4', new Set(), true)
  assert.throws(get, /delivery.json/)
  put('terminal.delivery.json', delivery(cfg, shot, key()))
  const hash = digest('terminal.mp4')
  assert.equal(get(), hash)
  assert.equal(await accept(dir, 'terminal.mp4', new Set(), true, new AbortController().signal), hash)
  assert.throws(() => verifyDelivery(dir, 'terminal.mp4', new Set(), false), /確認条件/)
  assert.throws(() => accept(dir, 'terminal.mp4', new Set(), true, AbortSignal.abort()), /abort/i)
  for (const f of [
    'draw',
    'terminal.sky',
    'terminal.mesh',
    'studio-world.h',
    'train.txt',
    'near.jpg',
    'near.mp4',
    'terminal.mp4',
  ]) {
    const before = fs.readFileSync(f)
    fs.appendFileSync(f, '!')
    assert.throws(get, /再試写|違います|変更/, f)
    fs.writeFileSync(f, before)
  }
  fs.writeFileSync('original.mov', 'user footage')
  assert.equal(
    verifyDelivery(dir, 'original.mov', new Set([digest('original.mov')]), true),
    digest('original.mov'),
  )
  await assert.rejects(
    accept(dir, 'original.mov', new Set(), true, new AbortController().signal),
    /生成カット/,
  )
  fs.linkSync('terminal.mp4', 'hard.mp4')
  assert.throws(get, /通常ファイル/)
  fs.unlinkSync('hard.mp4')
  fs.symlinkSync('terminal.mp4', 'soft.mp4')
  assert.throws(() => verifyDelivery(dir, 'soft.mp4', new Set([hash]), true), /通常ファイル/)
  fs.appendFileSync('terminal.mp4', 'changed')
  await assert.rejects(accept(dir, 'terminal.mp4', new Set(), true, new AbortController().signal), /再試写/)
})
