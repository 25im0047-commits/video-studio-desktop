import * as T from 'three'
import { tr } from '../shared/locale'

// Adjacency by shared geometric edge. STL duplicates vertices, and UV seams split indexed ones.
// A third face on an edge makes its direction ambiguous, so selection stops on that edge.
type Graph = { normals: Float32Array; neighbor: Int32Array; count: number }
const graphs = new WeakMap<T.BufferGeometry, Graph>()
function topology(g: T.BufferGeometry): Graph {
  const cache = graphs.get(g)
  if (cache) return cache
  const p = g.attributes.position
  const count = Math.floor((g.index?.count ?? p.count) / 3)
  if (count > 180000 || p.count > 1000000)
    throw Error(tr('面数が多いため、Shiftクリックで選択してください'))
  const neighbor = new Int32Array(count * 3).fill(-1),
    normals = new Float32Array(count * 3)
  const ids = new Uint32Array(p.count),
    unique = new Map<string, number>()
  const xyz = new T.Vector3()
  const span = new T.Box3().setFromBufferAttribute(p as T.BufferAttribute).getSize(xyz)
  const precision = 1e6 / Math.max(1e-12, span.x, span.y, span.z)
  for (let i = 0; i < p.count; i++) {
    const key =
      Math.round(p.getX(i) * precision) +
      ',' +
      Math.round(p.getY(i) * precision) +
      ',' +
      Math.round(p.getZ(i) * precision)
    let id = unique.get(key)
    if (id === undefined) {
      id = unique.size
      unique.set(key, id)
    }
    ids[i] = id
  }
  const edges = new Map<number, number>(),
    stride = unique.size
  const triangle = new T.Triangle(),
    indices = [0, 0, 0]
  for (let f = 0; f < count; f++) {
    for (let j = 0; j < 3; j++) indices[j] = g.index ? g.index.getX(f * 3 + j) : f * 3 + j
    triangle.a.fromBufferAttribute(p, indices[0])
    triangle.b.fromBufferAttribute(p, indices[1])
    triangle.c.fromBufferAttribute(p, indices[2])
    triangle.getNormal(xyz)
    if (xyz.lengthSq() < 0.9) continue
    xyz.toArray(normals, f * 3)
    for (let j = 0; j < 3; j++) {
      const a = ids[indices[j]],
        b = ids[indices[(j + 1) % 3]]
      if (a === b) continue
      const edge = Math.min(a, b) * stride + Math.max(a, b)
      const slot = f * 3 + j,
        prev = edges.get(edge)
      if (prev === undefined) edges.set(edge, slot)
      else if (prev >= 0) {
        if (neighbor[prev] >= 0) {
          neighbor[neighbor[prev]] = -1
          neighbor[prev] = -1
          edges.set(edge, -1)
        } else {
          neighbor[slot] = prev
          neighbor[prev] = slot
        }
      }
    }
  }
  const graph = { normals, neighbor, count }
  graphs.set(g, graph)
  return graph
}
export function region(g: T.BufferGeometry, seed: number, degrees: number): number[] {
  const { normals, neighbor, count } = topology(g)
  if (!Number.isInteger(seed) || seed < 0 || seed >= count) return []
  const limit = Math.cos(T.MathUtils.degToRad(T.MathUtils.clamp(degrees, 0, 180))) - 1e-7
  const seen = new Uint8Array(count),
    ids = [seed]
  seen[seed] = 1
  for (let n = 0; n < ids.length; n++) {
    const offset = ids[n] * 3
    for (let j = 0; j < 3; j++) {
      const slot = neighbor[offset + j]
      if (slot < 0) continue
      const next = Math.floor(slot / 3)
      if (seen[next]) continue
      let dot = 0
      for (let k = 0; k < 3; k++) dot += normals[offset + k] * normals[next * 3 + k]
      if (dot >= limit) {
        seen[next] = 1
        ids.push(next)
      }
    }
  }
  return ids
}

export function toggleFace(previous: number[], hit: number, add: boolean) {
  if (!add) return [hit]
  return previous.includes(hit) ? previous.filter(f => f !== hit) : [hit, ...previous]
}

// Render a separate silhouette using the current scene depth. Never change a project,
// a media asset or the canvas used for posters, playback and export.
export function surfaceMask(
  renderer: T.WebGLRenderer,
  camera: T.PerspectiveCamera,
  scene: T.Scene,
  mesh: T.Mesh,
  indices: number[],
) {
  const g = mesh.geometry,
    p = g.attributes.position
  const positions = new Float32Array(indices.length * 9)
  const vertex = new T.Vector3()
  let n = 0
  for (const f of indices) {
    if (f < 0 || f * 3 + 2 >= (g.index?.count ?? p.count)) continue
    for (let j = 0; j < 3; j++) {
      const i = f * 3 + j
      mesh.getVertexPosition(g.index ? g.index.getX(i) : i, vertex)
      vertex.toArray(positions, n)
      n += 3
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(positions, 3))
  geo.setDrawRange(0, n / 3)
  const tint = new T.MeshBasicMaterial({
    color: '#35d9ff',
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: T.DoubleSide,
  })
  const mask = new T.Mesh(geo, tint)
  mask.frustumCulled = false
  mask.matrixAutoUpdate = false
  mask.matrix.copy(mesh.matrixWorld)
  mask.updateMatrixWorld(true)
  const depth = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: T.DoubleSide })
  const bg = scene.background,
    material = scene.overrideMaterial,
    shadow = renderer.shadowMap.enabled,
    clear = renderer.autoClear
  try {
    scene.background = null
    scene.overrideMaterial = depth
    renderer.shadowMap.enabled = false
    renderer.autoClear = true
    renderer.render(scene, camera)
    renderer.autoClear = false
    renderer.render(mask, camera)
    return renderer.domElement
  } finally {
    scene.background = bg
    scene.overrideMaterial = material
    renderer.autoClear = clear
    renderer.shadowMap.enabled = shadow
    geo.dispose()
    tint.dispose()
    depth.dispose()
  }
}
