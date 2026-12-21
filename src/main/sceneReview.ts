import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
export type Shot = { name: string; frames: number; inputs: string[]; renderer?: 'metal' | 'eevee' }
type Config = { width: number; height: number; fps: number; shots: Shot[] }

function fileOK(f: string, root = '.') {
  if (typeof f !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(f))
    throw Error('作業直下のファイルが必要です ' + String(f).slice(0, 100))
  const file = path.join(root, f)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) throw Error('作業ファイルが見つかりません ' + f)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('作業直下の通常ファイルが必要です ' + f)
  return file
}
function read(f: string, root = '.') {
  const file = fileOK(f, root)
  if (fs.statSync(file).size > 128 * 1024) throw Error(f + ' is too large')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
export function digest(file: string) {
  if (!fs.lstatSync(file).isFile()) throw Error('通常のファイルを指定してください')
  const h = createHash('sha256'),
    b = Buffer.alloc(1024 * 256),
    fd = fs.openSync(file, 'r')
  try {
    for (;;) {
      const n = fs.readSync(fd, b)
      if (!n) break
      h.update(b.subarray(0, n))
    }
  } finally {
    fs.closeSync(fd)
  }
  return h.digest('hex')
}
export function drawer(s: Shot, root = '.') {
  if (s.renderer !== undefined && s.renderer !== 'metal' && s.renderer !== 'eevee')
    throw Error('描画方式は metal または eevee を指定してください')
  return digest(fileOK(s.renderer === 'eevee' ? 'studio-eevee.py' : 'draw', root))
}
export function shotKey(cfg: Config, s: Shot, binary: string, root = '.') {
  nameCheck(s.name)
  if (!Array.isArray(s.inputs) || s.inputs.length > 128) throw Error('カット入力数が不正です')
  const { width, height, fps } = cfg
  const layout = s.name + '.surfaces.json'
  const defaults =
    s.renderer === 'eevee'
      ? [
          s.name + '.blend',
          ...[s.name + '.location.json', 'studio-realism.json'].filter(f =>
            fs.existsSync(path.join(root, f)),
          ),
        ]
      : [
          'scene.metal',
          s.name + '.mesh',
          layout,
          s.name + '.sky',
          s.name + '.camera.json',
          s.name + '.dem',
          s.name + '.location.json',
          'studio-world.h',
          'studio-terrain.h',
          'studio-detail.h',
          'studio-curves.h',
          'studio-pbr.h',
          'studio-metal.mm',
          'studio-realism.json',
        ].filter(f => fs.existsSync(path.join(root, f)))
  if (defaults.includes(layout)) {
    const sets = read(layout, root)
    if (!Array.isArray(sets) || !sets.length || sets.length > 8) throw Error('材質数を確認してください')
    for (const row of sets) {
      if (
        !Array.isArray(row.maps) ||
        row.maps.length !== 3 ||
        !row.maps[0] ||
        !row.maps.every((m: unknown) => typeof m === 'string')
      )
        throw Error('材質マップが不正です')
      defaults.push(...row.maps.filter(Boolean))
    }
  }
  const inputs = [...new Set([...s.inputs, ...defaults])].sort()
  if (!inputs.length) throw Error('カットの入力ファイルが必要です')
  const hashes = inputs.map(file => {
    return [file, digest(fileOK(file, root))]
  })
  return createHash('sha256')
    .update(JSON.stringify([1, width, height, fps, s, binary, hashes]))
    .digest('hex')
}
export function route(brief: { features: string[]; nearMeters: number }) {
  const { features, nearMeters } = brief
  if (
    !Array.isArray(features) ||
    !features.length ||
    features.length > 32 ||
    !features.every(x => typeof x === 'string' && /^[a-z][a-zA-Z0-9_-]{0,39}$/.test(x)) ||
    !Number.isFinite(nearMeters) ||
    nearMeters < 0
  )
    throw Error('features と nearMeters を指定してください')
  const has = (s: string) => features.includes(s)
  const geometry =
    has('built') ||
    has('moving') ||
    has('plants') ||
    has('water') ||
    has('lights') ||
    has('interior') ||
    nearMeters < 5
  const complex = has('glass') || has('rig') || has('caustics') || has('volumeLighting')
  // Preserve location-specific phenomena even when they have no preset.
  // A new feature must always get its own inspection, including custom ones.
  const checks = [...new Set(['scale', 'lighting', 'material', ...features])]
  const steps = [
    geometry
      ? '実寸メッシュを配置。最接近時の輪郭と遮蔽を優先。'
      : '地形の起伏と遠景の大気散乱を専用に描画。手前の小物を無理に加えない。',
    '実写資料に対し寸法、遠中近の奥行き、質感、光源方向、接地と周囲からの反射光を点検。Metalの立体はSTUDIO_WORLDとstudioProjectで深度と焦点距離を一致させる。',
    has('built')
      ? '建具・接合部・経年差を区画別に作り、直線と開口部を固定。部材はstudio-detail.hで面取り。目地の奥に下地を置き、背景の光漏れ、浮きと反復、studioWeatherの雨筋を点検。'
      : '',
    has('relief')
      ? '地形は現地または類似地形の標高を優先。studio-terrain.h のTerrain::loadとerode、skyで侵食・堆積と地形遮蔽。稜線の重なりと岸の連続を検査。'
      : '',
    has('plants')
      ? '近くはスキャンした幹・岩・下草、遠くはtarget_facesで軽量化。生育条件で密度を分け、葉の透過と地面の遮蔽を連動。'
      : '',
    has('water')
      ? 'STUDIO_WATERで水底を描き、鏡像視点の反射、屈折、深さによる吸収、波と飛沫を流れに合わせる。静水の泡はゼロ。砕波と着水の周囲だけに泡を置き、岸・水面の交差と時間方向を確認。'
      : '',
    has('interior') ? '窓の外と室内の露出差、建具の奥行き、家具の接地、床や壁の照り返しを確認。' : '',
    complex
      ? '多層透過・集光・リグや体積光は対応する既存のGPU経路で先に短く試写。非対応なら代替と制約を伝える。'
      : '',
    has('wet') ? '水膜と乾湿差を分離し、反射視点と粗さを連動。' : '',
    has('moving') ? '動く部品と固定部を分け、実時間の軌道と隙間を検査。' : '',
    has('volume') ? '深度と遮蔽で吸収・散乱を積分し、手前のコントラストを保持。' : '',
    has('lights') ? 'studioLampで光源ごとの距離減衰、遮蔽、周囲への色移りとハイライトを検査。' : '',
  ].filter(Boolean)
  return {
    checks,
    method: complex
      ? 'Blender / 変形・透過・体積光の必要な機能だけをGPUで試写して計測'
      : geometry
        ? 'Metal / メッシュと物理材質'
        : 'Metal / 地形と大気',
    texture: nearMeters < 1.5 ? '4K' : nearMeters < 6 ? '2K' : '1K',
    steps,
  }
}
function details(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length >= 4
}
const nameCheck = (name: string) => {
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) throw Error('カット名が不正です')
}
export function plan(name: string, root = '.') {
  nameCheck(name)
  const spec = read(name + '.location.json', root)
  if (!details(spec.subject) || !details(spec.light))
    throw Error('最接近する対象と主光源を指定してください')
  return route(spec)
}
function evidence(files: string[]) {
  return Object.fromEntries(
    files.map(f => {
      fileOK(f)
      return [f, digest(f)]
    }),
  )
}
export function inspection(name: string, frames: number, fps: number, root = '.') {
  nameCheck(name)
  const marker = 'studio-realism.json'
  if (!fs.existsSync(path.join(root, marker)) || read(marker, root).version !== 2) return
  const spec = read(name + '.location.json', root)
  if (
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    frames > 100000 ||
    !Number.isSafeInteger(fps) ||
    fps < 1 ||
    fps > 120
  )
    throw Error('フレーム数とfpsを確認してください')
  const focus = spec.criticalFrame
  if (!Number.isSafeInteger(focus) || focus < 0 || focus >= frames)
    throw Error(name + ' の最接近・見せ場をcriticalFrameに指定してください（0始まり）')
  const count = Math.min(frames, Math.ceil(fps * 0.75))
  const middle = Math.floor((frames - count) / 2)
  const start = Math.max(0, Math.min(frames - count, focus - Math.floor(count / 2)))
  return { focus, start, count, middle, separate: Math.abs(start - middle) > Math.floor(count * 0.25) }
}
// Bind a rejection to the rendered views, independent of file names, the
// comparison sheet and written observations. Keep the close view separate:
// a small local correction can legitimately affect only this part of a shot.
export function previewRecord(name: string, receipt: string, root = '.') {
  nameCheck(name)
  const proof = read(receipt, root)
  if (proof.name !== name || !proof.detail || !Array.isArray(proof.stills) || proof.stills.length !== 3)
    throw Error('修正対象の試写が見つかりません')
  return {
    key: proof.key,
    focus: proof.points.focus,
    views: [...proof.stills, proof.motion].map(file => proof.files[file]).join(':'),
    close: [proof.detail.still, proof.detail.clip].map(file => proof.files[file]).join(':'),
  }
}
export function capture(
  name: string,
  stills: string[],
  motion: string,
  sheet: string,
  ref: string | undefined,
  warnings: string[],
  detail?: { still: string; clip: string },
) {
  nameCheck(name)
  const cfg: Config = read('shots.json')
  const s = cfg.shots.find(x => x.name === name)
  if (!s) throw Error('shots.json のカット名を確認してください')
  const spec = read(name + '.location.json')
  const method = plan(name)
  const files = [...stills, motion, sheet]
  if (stills.length !== 3 || new Set(files).size !== 5)
    throw Error('代表3地点に別々のファイルを指定してください')
  const points = inspection(name, s.frames, cfg.fps)
  if (points) {
    if (
      !detail ||
      !/\.jpg$/.test(detail.still) ||
      !/\.mp4$/.test(detail.clip) ||
      files.includes(detail.still) ||
      (points.separate ? files.includes(detail.clip) : detail.clip !== motion)
    )
      throw Error('見せ場の静止画と連続試写が必要です')
    files.push(detail.still)
    if (points.separate) files.push(detail.clip)
    if (!ref && read('studio-realism.json').referenceRequired === true)
      throw Error(
        '実写比較用の写真が必要です。適切な写真が見つからなければ試写を残し、制約を伝えてください',
      )
  }
  let reference
  if (ref) {
    fileOK(ref)
    if (files.includes(ref)) throw Error('試写と別の比較資料が必要です')
    if (fs.existsSync(ref + '.json')) {
      const meta = read(ref + '.json')
      if (
        typeof meta.author !== 'string' ||
        !meta.author.trim() ||
        !details(meta.url) ||
        typeof meta.license !== 'string' ||
        !meta.license.trim() ||
        meta.sha !== digest(ref)
      )
        throw Error('参照写真の出所・一致を確認してください')
      files.push(ref + '.json')
      reference = meta
    } else if (!details(spec.referenceSource))
      throw Error('許可済み写真の出典・利用条件をreferenceSourceに記入')
    else reference = spec.referenceSource
    files.push(ref)
  } else if (!details(spec.noReference)) throw Error('写真がない場合は検索内容と理由をnoReferenceに記入')
  const key = shotKey(cfg, s, drawer(s))
  const receipt = name + '-' + sheet.slice(0, -4) + '.json'
  const data = {
    name,
    key,
    method,
    reference,
    referenceFile: ref,
    warnings,
    files: evidence(files),
    sheet,
    stills,
    motion,
    points,
    detail,
  }
  fs.writeFileSync(receipt, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 })
  return receipt
}
export function checkReview(name: string, key: string, root = '.', strict = false) {
  nameCheck(name)
  const method = plan(name, root)
  const spec = read(name + '.location.json', root)
  const review = read(name + '.review.json', root)
  if (
    !Array.isArray(spec.sources) ||
    !spec.sources.every((x: unknown) => details(x)) ||
    (!spec.sources.length && !details(spec.noAssets))
  )
    throw Error(name + ' 出典と利用条件、または素材を使えなかった理由を記録')
  if (!details(spec.modelSearch) || !details(spec.materialSearch))
    throw Error(name + ' モデルと材質の検討を個別に記録')
  if (![review.defect, review.correction, review.remaining, review.near, review.motion].every(details))
    throw Error(name + ' 試写で確認した問題・修正・近景・動き・残る課題を記録')
  const proof = read(review.proof, root)
  if (
    proof.name !== name ||
    proof.key !== key ||
    !Array.isArray(proof.warnings) ||
    !proof.files?.[proof.sheet] ||
    !/^proof-\d+\.jpg$/.test(proof.sheet) ||
    review.proof !== name + '-' + proof.sheet.slice(0, -4) + '.json' ||
    Object.keys(proof.files).filter(f => /\.(png|jpe?g)$/i.test(f)).length < 4 ||
    !Object.keys(proof.files).some(f => /\.(mov|mp4|m4v)$/i.test(f))
  )
    throw Error(name + ' 試写後に入力が変更されました。再試写してください')
  if (!proof.reference && !details(spec.noReference))
    throw Error(name + ' 実写資料との比較、または利用できなかった理由が必要です')
  if (
    proof.reference &&
    (typeof proof.reference === 'string'
      ? proof.reference !== spec.referenceSource
      : !proof.reference.sha ||
        proof.files[proof.reference.file] !== proof.reference.sha ||
        !proof.files[proof.reference.file + '.json'])
  )
    throw Error(name + ' 比較資料の出所と写真が一致しません')
  const marker = 'studio-realism.json'
  const policy = fs.existsSync(path.join(root, marker)) ? read(marker, root) : null
  if (strict && policy?.version !== 2) throw Error(name + ' の制作条件が変更されました')
  if (policy?.version === 2) {
    const cfg: Config = read('shots.json', root)
    const shot = cfg.shots.find(v => v.name === name)
    if (!shot) throw Error(name + ' のカットが見つかりません')
    const points = inspection(name, shot.frames, cfg.fps, root)!
    const stills = proof.stills
    if (
      !Array.isArray(stills) ||
      stills.length !== 3 ||
      !proof.detail ||
      JSON.stringify(points) !== JSON.stringify(proof.points) ||
      (points.separate ? proof.motion === proof.detail.clip : proof.motion !== proof.detail.clip) ||
      ![proof.motion, proof.detail.clip].every(f => /\.mp4$/.test(f) && proof.files[f]) ||
      ![...stills, proof.detail.still, proof.sheet].every(f => /\.jpg$/.test(f) && proof.files[f]) ||
      new Set([...stills, proof.detail.still, proof.sheet]).size !== 5
    )
      throw Error(name + ' 見せ場の試写が一致しません。再試写してください')
    if (
      (policy.referenceRequired && !proof.reference) ||
      (proof.reference &&
        (!proof.files[proof.referenceFile] ||
          (typeof proof.reference !== 'string' && proof.referenceFile !== proof.reference.file) ||
          [proof.sheet, ...stills, proof.detail.still].some(
            f => proof.files[f] === proof.files[proof.referenceFile],
          )))
    )
      throw Error(name + ' 実写資料と試写を分けて比較してください')
    if (
      !details(review.comparison) ||
      !details(review.middle) ||
      !details(review.far) ||
      !Array.isArray(review.blockers) ||
      review.blockers.length ||
      review.verdict !== 'pass'
    )
      throw Error(name + ' 実写との比較・中遠景・未解決点を確認し、問題を直して再試写してください')
    for (const property of method.checks) {
      if (!details(review.checks?.[property])) throw Error(name + ' の比較結果が必要です ' + property)
    }
    const flag = name + '.redo.json'
    if (fs.existsSync(path.join(root, flag))) {
      const rejected = read(flag, root)
      const candidate = previewRecord(name, review.proof, root)
      if (
        rejected.key === key ||
        (rejected.views === candidate.views &&
          (rejected.focus !== candidate.focus || rejected.close === candidate.close))
      )
        throw Error(name + ' は修正待ちです。描画入力を修正して再試写してください')
    }
  }
  if (Object.keys(proof.files).length > 16) throw Error('試写記録が大きすぎます')
  for (const [f, hash] of Object.entries(proof.files)) {
    if (digest(fileOK(f, root)) !== hash)
      throw Error(name + ' 試写ファイルの更新を検出しました。再試写してください')
  }
  if (proof.warnings.length && !details(review.warningCheck))
    throw Error(name + ' 試写の警告に対する点検結果を記録')
  if (review.ready !== true) throw Error(name + ' 試写の修正と目視確認が必要です')
  return { review: digest(fileOK(name + '.review.json', root)), proof: digest(fileOK(review.proof, root)) }
}

// A local consistency record. The artist makes the visual decision; a hash
// catches stale or mixed-up files but is not evidence of photographic quality.
export function delivery(cfg: Config, s: Shot, key: string, root = '.') {
  const review = checkReview(s.name, key, root, true)
  const file = s.name + '.mp4'
  return {
    version: 2,
    name: s.name,
    file,
    key,
    width: cfg.width,
    height: cfg.height,
    fps: cfg.fps,
    frames: s.frames,
    ...review,
    video: digest(fileOK(file, root)),
  }
}

export function verifyDelivery(
  root: string,
  video: string,
  known: Set<string>,
  referenceRequired: boolean,
) {
  const hash = digest(fileOK(video, root))
  if (known.has(hash)) return hash
  if (!/^[a-z][a-z0-9_]{0,39}\.mp4$/.test(video))
    throw Error('生成カットは試写を確認し、カット名のMP4で配置してください')
  const name = video.slice(0, -4)
  const policy = read('studio-realism.json', root)
  if (
    policy.version !== 2 ||
    policy.referenceRequired !== referenceRequired ||
    policy.network !== referenceRequired
  )
    throw Error('実写資料の確認条件が変わりました')
  const cfg: Config = read('shots.json', root)
  if (
    ![cfg.width, cfg.height].every(n => Number.isSafeInteger(n) && n >= 16 && n <= 4096 && n % 2 === 0) ||
    !Array.isArray(cfg.shots) ||
    cfg.shots.length > 100 ||
    cfg.shots.filter(s => s.name === name).length !== 1
  )
    throw Error(name + ' に対応するカットがありません')
  const shot = cfg.shots.find(v => v.name === name)!
  const receipt = read(name + '.delivery.json', root)
  const key = shotKey(cfg, shot, drawer(shot, root), root)
  const expected = delivery(cfg, shot, key, root)
  for (const k of Object.keys(expected) as (keyof typeof expected)[]) {
    if (expected[k] !== receipt[k]) throw Error(name + ' の試写と本番の記録が違います。再試写してください')
  }
  if (hash !== expected.video) throw Error(name + ' の動画が変わりました')
  return hash
}
