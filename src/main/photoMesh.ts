import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { Still } from './product'

export type Form = 'bottle' | 'cylinder' | 'carton' | 'laptop' | 'shoe'
export type Subject = { index: number; form: Form; hinge?: number }
export function subject(
  photos: Still[],
  category: string,
  hint?: { form: string; front: number },
): Subject | undefined {
  const type =
    hint?.form ||
    (/ノート(?:型|パソコン|PC)|laptop|macbook/i.test(category)
      ? 'laptop'
      : /スニーカー|靴|シューズ|shoe/i.test(category)
        ? 'shoe'
        : /香水|ボトル|perfume/i.test(category)
          ? 'bottle'
          : /缶|円筒|タンブラー/.test(category)
            ? 'cylinder'
            : /箱|パッケージ/.test(category)
              ? 'carton'
              : '')
  if (type === 'other') return
  for (const [index, p] of photos.entries()) {
    if (hint && hint.front !== index) continue
    if (p.mode === 'frame' || !p.rows || Math.min(p.width, p.height) < 120) continue
    const rows = p.rows,
      valid = rows.filter(r => r[2] > 0)
    if (valid.length < 106 || rows.indexOf(valid.at(-1)!) - rows.indexOf(valid[0]) + 1 !== valid.length)
      continue
    const span = (i: number) => (rows[i][1] - rows[i][0] + 1) / p.width
    const gaps = valid.filter(([l, r, n]) => n < 0.969 * (r - l + 1)).length
    const off = valid.filter(([l, r]) => Math.abs((r + l) / p.width - 1) > 0.12).length
    const ratio = p.width / p.height
    if (gaps > 3) continue
    if (type === 'shoe' && ratio > 1.15 && ratio < 3.6 && off > 15 && p.density > 0.38 && span(64) > 0.55)
      return { index, form: 'shoe' }
    if (off > 6) continue
    if (
      (!type || type === 'laptop') &&
      ratio > 1.13 &&
      ratio < 2.1 &&
      span(36) > 0.52 &&
      span(36) < 0.89 &&
      Math.abs(span(22) - span(60)) < 0.05 &&
      span(107) > span(60) + 0.092
    ) {
      const hinge = rows.findIndex((_, i) => i > 55 && span(i) > span(54) + 0.024)
      if (hinge > 60 && hinge < 99) return { index, form: 'laptop', hinge: hinge - 2 }
    }
    if (ratio > 0.17 && ratio < 1.4 && span(68) > 0.79 && Math.abs(span(65) - span(99)) < 0.085) {
      if (type === 'cylinder' || type === 'carton' || type === 'bottle') return { index, form: type }
      if (!type && ratio < 0.82 && Math.min(span(16), span(32)) < 0.72 && p.density > 0.52)
        return { index, form: 'bottle' }
    }
  }
}

// Standalone glTF 2 binary. Only the selected cutout is embedded. No external URIs or image re-encoding.
function pack(png: Buffer, parts: { name: string; g: T.BufferGeometry; lit?: boolean; metal: number }[]) {
  const chunks: Buffer[] = [],
    views: object[] = [],
    accessors: object[] = []
  let size = 0
  function view(b: Buffer) {
    const idx = views.push({ buffer: 0, byteOffset: size, byteLength: b.length }) - 1
    const pad = Buffer.alloc((4 - (b.length % 4)) % 4)
    chunks.push(b, pad)
    size += b.length + pad.length
    return idx
  }
  const image = view(png)
  const meshes = parts.map(({ name, g }, material) => {
    g.computeBoundingBox()
    const attr = (key: string) => {
      const a = g.getAttribute(key)
      const range =
        key === 'position' ? { min: g.boundingBox!.min.toArray(), max: g.boundingBox!.max.toArray() } : {}
      return (
        accessors.push({
          bufferView: view(Buffer.from(a.array.buffer, a.array.byteOffset, a.array.byteLength)),
          componentType: 5126,
          count: a.count,
          type: a.itemSize === 3 ? 'VEC3' : 'VEC2',
          ...range,
        }) - 1
      )
    }
    return {
      name,
      primitives: [
        {
          attributes: { POSITION: attr('position'), NORMAL: attr('normal'), TEXCOORD_0: attr('uv') },
          material,
        },
      ],
    }
  })
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'VIDEO STUDIO · estimated depth' },
    scene: 0,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: meshes.map(({ name }, mesh) => ({ name, mesh })),
    meshes,
    materials: parts.map(({ lit, metal }) => ({
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0 },
        metallicFactor: metal,
        roughnessFactor: metal > 0.2 ? 0.28 : 0.55,
      },
      ...(lit ? { emissiveTexture: { index: 0 }, emissiveFactor: [0.45, 0.45, 0.45] } : {}),
    })),
    textures: [{ source: 0 }],
    images: [{ bufferView: image, mimeType: 'image/png' }],
    buffers: [{ byteLength: size }],
    bufferViews: views,
    accessors,
  })
  const len = (Buffer.byteLength(json) + 3) & ~3
  const head = Buffer.alloc(28 + len, 32)
  ;[0x46546c67, 2, head.length + size, len, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4))
  head.write(json, 20)
  head.writeUInt32LE(size, 20 + len)
  head.writeUInt32LE(0x004e4942, 24 + len)
  return Buffer.concat([head, ...chunks])
}
export function reconstruct(p: Still, source: Subject, png: Buffer) {
  const rows = p.rows!,
    first = rows.findIndex(a => a[2] > 0),
    last = rows.findLastIndex(a => a[2] > 0)
  function uv(i: number, x: number) {
    const [l, r] = rows[i]
    return [(l + 1 + (r - l - 2) * x) / p.width, (i + 0.5) / 128]
  }
  if (source.form === 'laptop') {
    const hinge = source.hinge!,
      bottom = last - 4
    const height = ((hinge - first) * p.height) / 128 / (rows[hinge][1] - rows[hinge][0])
    const lid = new RoundedBoxGeometry(1, height, 0.021, 3, 0.01).translate(0, height / 2 + 0.017, -0.326)
    const base = new RoundedBoxGeometry(1, 0.034, 0.665, 3, 0.012)
    for (const g of [lid, base]) {
      const { position: a, uv: t } = g.attributes
      for (let i = 0; i < a.count; i++) {
        const x = a.getX(i) + 0.5,
          y = a.getY(i),
          z = a.getZ(i)
        const row =
          g === lid
            ? first + 1 + (1 - (y - 0.017) / height) * (hinge - first - 2)
            : hinge + 1 + ((z + 0.3325) / 0.665) * (bottom - hinge - 1)
        const r = Math.max(first + 1, Math.min(last - 1, Math.floor(row)))
        const u = g === lid ? (z > -0.326 ? x : 0.012) : y > 0.002 ? x : 0.08
        const [a0, b0] = uv(r, u),
          [a1] = uv(r + 1, u)
        t.setXY(
          i,
          a0 + (a1 - a0) * (row - r),
          g === base && y <= 0.002 ? (bottom + 1) / 128 : b0 + (row - r) / 128,
        )
      }
    }
    return pack(png, [
      { name: 'Display', g: lid, lit: true, metal: 0.07 },
      { name: 'Keyboard', g: base, metal: 0.35 },
    ])
  }
  // Loft successive horizontal sections. Keep the label on the front;
  // sample the margins for unseen side/rear surfaces.
  const pos: number[] = [],
    tex: number[] = [],
    idx: number[] = []
  const shoe = source.form === 'shoe',
    round = source.form === 'cylinder',
    N = 64
  const power = round ? 1 : shoe ? 0.82 : 0.21
  const curve = (v: number) => Math.sign(v) * Math.pow(Math.abs(v) < 1e-7 ? 0 : Math.abs(v), power)
  for (let j = first; j <= last; j++) {
    const [l, r] = rows[j],
      radius = (r - l + 1) / p.height / 2
    const depth = round
      ? radius
      : shoe
        ? Math.min((0.18 * p.width) / p.height, Math.sqrt(radius) * 0.34)
        : Math.min((0.29 * p.width) / p.height, radius * 0.72)
    for (let k = 0; k < N; k++) {
      const a = (2 * Math.PI * k) / N,
        x = curve(Math.sin(a)),
        z = curve(Math.cos(a))
      pos.push(((r + l) / 2 - p.width / 2) / p.height + radius * x, (64 - j) / 128, z * depth)
      tex.push(...uv(j, 0.5 + 0.49 * x))
      if (j > first) {
        const v = (j - first) * N + k,
          w = (j - first) * N + ((k + 1) % N)
        idx.push(v, w, v - N, w, w - N, v - N)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(tex, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  const body = g.toNonIndexed()
  // Split texture coordinates at both side seams after smoothing. Otherwise
  // a triangle from the right margin to the left replays the label in reverse.
  const { position, uv: map } = body.attributes
  for (let i = 0; i < position.count; i += 3) {
    if (Math.max(position.getZ(i), position.getZ(i + 1), position.getZ(i + 2)) > 0) continue
    for (let j = i; j < i + 3; j++) {
      const row = Math.round(64 - position.getY(j) * 128)
      map.setX(j, uv(row, 0.06)[0])
    }
  }
  const capPos: number[] = [],
    capUV: number[] = []
  for (const j of [first, last]) {
    const start = (j - first) * N
    for (let k = 1; k < N - 1; k++) {
      for (const v of j === first ? [0, k, k + 1] : [0, k + 1, k]) {
        const at = (start + v) * 3
        capPos.push(...pos.slice(at, at + 3))
        capUV.push(...uv(j, 0.5))
      }
    }
  }
  const cap = new T.BufferGeometry()
  cap.setAttribute('position', new T.Float32BufferAttribute(capPos, 3))
  cap.setAttribute('uv', new T.Float32BufferAttribute(capUV, 2))
  cap.computeVertexNormals()
  const metal = shoe || source.form === 'carton' ? 0.04 : 0.38
  return pack(png, [
    { name: 'Profile', g: body, metal },
    { name: 'Ends', g: cap, metal },
  ])
}
