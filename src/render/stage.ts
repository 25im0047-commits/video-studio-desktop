import { productSet } from './productSet'
import { tr } from '../shared/locale'
import * as T from 'three'
import { materialList, materialText } from '../shared/obj'
import { Lens } from './lens'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { type Clip, type Asset, type Assets, type Values, media, clamp } from '../shared/model'

export const materials: Record<string, Values> = {
  'マット PLA': { color: '#c6c0ae', roughness: 0.81, metalness: 0 },
  光沢プラスチック: { color: '#f55f32', roughness: 0.14, metalness: 0.06, coat: 1 },
  チタン: { color: '#ccd0d6', roughness: 0.2, metalness: 1 },
  ブラッシュドメタル: { color: '#a6acb6', roughness: 0.37, metalness: 0.96, anisotropy: 0.8 },
  真鍮: { color: '#c3944d', roughness: 0.27, metalness: 1 },
  フロストガラス: { color: '#abdcf7', roughness: 0.19, metalness: 0.0, transmission: 0.88 },
  ウォールナット: { color: '#84523b', roughness: 0.62, metalness: 0, pattern: 'wood' },
  ゴム: { color: '#232429', roughness: 0.86, metalness: 0 },
  ファブリック: { color: '#665a80', roughness: 0.92, metalness: 0, sheen: 0.9, pattern: 'cloth' },
  発光: { color: '#66caff', roughness: 0.22, metalness: 0, emission: 1.25 },
}
const deg = (v: any) => (Number(v || 0) * Math.PI) / 180
const manager = new T.LoadingManager()
manager.setURLModifier(u => {
  if (/^(data:|blob:|studio:\/\/app\/media\/[\w-]+\/\w+$)/.test(u)) return u
  throw Error('外部参照を埋め込んだGLBで取り込んでください')
})
const plain = () => new T.MeshStandardMaterial({ color: 0x98999b })
const array = async (a: Asset) => {
  const r = await fetch(media(a.id))
  if (!r.ok) throw Error('モデルを読み込めません')
  return r.arrayBuffer()
}
async function load(a: Asset | undefined, p: Values) {
  if (!a) {
    const geo =
      p.geometry === 'sphere'
        ? new T.SphereGeometry(1, 72, 48)
        : p.geometry === 'box'
          ? new T.BoxGeometry(1.3, 1.3, 1.3)
          : p.geometry === 'ring'
            ? new T.TorusGeometry(0.8, 0.19, 48, 120)
            : p.geometry === 'diamond'
              ? new T.IcosahedronGeometry(1, 0)
              : new T.TorusKnotGeometry(0.68, 0.21, 224, 44)
    return new T.Mesh(geo, plain())
  }
  const b = await array(a)
  switch (a.ext) {
    case 'glb':
    case 'gltf': {
      const g = await new GLTFLoader(manager).parseAsync(b, '')
      g.scene.animations = g.animations
      return g.scene
    }
    case 'obj': {
      const links = materialList(a),
        text = new TextDecoder().decode(b)
      if (!links.length) return new OBJLoader(manager).parse(text)
      const mtls = await Promise.all(
        links.map(async m => {
          const r = await fetch(media(m.file))
          if (!r.ok) throw Error('OBJの材質を読み込めません')
          return materialText(await r.text(), m)
        }),
      )
      let pending = false,
        failed = false,
        finish!: () => void
      const done = new Promise<void>(resolve => {
        finish = resolve
      })
      const textures = new Set(links.flatMap(x => Object.values(x.maps).map(key => media(key))))
      const local = new T.LoadingManager(finish, undefined, () => {
        failed = true
      })
      local.onStart = () => {
        pending = true
      }
      local.setURLModifier(url => {
        if (!textures.has(url)) throw Error('登録されていないテクスチャです')
        return url
      })
      const mats = new MTLLoader(local).parse(mtls.join('\n'), '')
      const root = new OBJLoader(local).setMaterials(mats).parse(text)
      if (pending) await done
      if (failed) {
        dispose(root)
        throw Error('OBJのテクスチャを読み込めません')
      }
      return root
    }
    case 'stl':
      return new T.Mesh(new STLLoader().parse(b), plain())
    case '3mf': {
      const obj = new ThreeMFLoader(manager).parse(b)
      obj.rotation.x = -Math.PI / 2
      return obj
    }
    case 'fbx':
      return new FBXLoader(manager).parse(b, '')
    default:
      throw Error('変換が必要な3D形式です')
  }
}
function planarUV(geometry: T.BufferGeometry) {
  geometry.computeBoundingBox()
  const box = geometry.boundingBox!,
    spans = box.getSize(new T.Vector3())
  const [u, v] = [0, 1, 2].sort((i, j) => spans.getComponent(j) - spans.getComponent(i))
  const pos = geometry.attributes.position,
    uv = new T.Float32BufferAttribute(new Float32Array(pos.count * 2), 2)
  const pt = new T.Vector3()
  for (let i = 0; i < pos.count; i++) {
    pt.fromBufferAttribute(pos, i).sub(box.min)
    uv.setXY(
      i,
      pt.getComponent(u) / (spans.getComponent(u) || 1),
      pt.getComponent(v) / (spans.getComponent(v) || 1),
    )
  }
  geometry.setAttribute('uv', uv)
}
function dispose(root: T.Object3D) {
  const seen = new Set<any>()
  root.traverse((o: any) => {
    o.geometry?.dispose()
    for (const m of [o.material, o.userData.original, o.userData.paint].flat().filter(Boolean)) {
      if (seen.has(m)) continue
      seen.add(m)
      for (const v of Object.values(m)) if (v instanceof T.Texture && !v.userData.shared) v.dispose()
      m.dispose()
    }
  })
}
type Part = {
  mesh: T.Mesh
  center: T.Vector3
  position: T.Vector3
  scale: T.Vector3
  rotation: T.Euler
  material: T.MeshPhysicalMaterial
  label: string
  original: T.Material | T.Material[]
  overlay?: T.Mesh
}
type SceneModel = {
  obj: T.Object3D
  group: T.Group
  parts: Part[]
  mixer?: T.AnimationMixer
  faceKey?: string
}
// An infinity wall for product photography. The floor transitions tangentially
// into a curved, camera-facing backdrop, eliminating the horizon seam.
function cyclorama() {
  const geometry = new T.PlaneGeometry(60, 1, 1, 66),
    a = geometry.attributes.position
  for (let i = 0; i < a.count; i++) {
    const row = 66 - Math.floor(i / 2),
      theta = (clamp((row - 1) / 64, 0, 1) * Math.PI) / 2
    const depth = row === 0 ? -30 : 3 + 3 * Math.sin(theta),
      height = row === 66 ? 30 : 3 * (1 - Math.cos(theta))
    a.setY(i, depth)
    a.setZ(i, height)
  }
  geometry.computeVertexNormals()
  return geometry
}
export class Stage {
  lens?: Lens
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  cam = new T.PerspectiveCamera(35, 1, 0.01, 150)
  world = new T.Group()
  key = new T.DirectionalLight()
  fill = new T.HemisphereLight(0xffffff, 0x474459, 0.9)
  rim = new T.DirectionalLight(0xbddfff, 2.5)
  plane = new T.PlaneGeometry(120, 120)
  sweep = cyclorama()
  floor = new T.Mesh(this.plane, new T.ShadowMaterial({ opacity: 0.24 }))
  models = new Map<string, SceneModel>()
  maps = new Map<string, T.Texture>()
  room: T.WebGLRenderTarget
  sets = new Map<string, T.Group>()
  live?: SceneModel
  constructor() {
    this.renderer = new T.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.key.castShadow = true
    this.key.shadow.mapSize.set(1024, 1024)
    Object.assign(this.key.shadow.camera, {
      left: -2.8,
      right: 2.8,
      top: 2.8,
      bottom: -2.8,
      near: 0.1,
      far: 40,
    })
    this.key.shadow.normalBias = 0.006
    this.floor.rotation.x = -Math.PI / 2
    this.floor.receiveShadow = true
    this.rim.position.set(-4, 2, -4)
    this.scene.add(this.world, this.key, this.fill, this.rim, this.floor)
    const pmrem = new T.PMREMGenerator(this.renderer),
      env = new RoomEnvironment()
    this.room = pmrem.fromScene(env, 0.035)
    env.dispose()
    pmrem.dispose()
  }
  async model(c: Clip, p: Values, assets: Assets) {
    let a = assets[c.asset || '']
    const step = a?.ext === 'step' || a?.ext === 'stp'
    if (a?.derived) a = assets[a.derived]
    const key = (step ? 'step-' : '') + (a?.id || String(p.geometry || 'knot'))
    let m = this.models.get(key)
    if (m) {
      this.models.delete(key)
      this.models.set(key, m)
      return m
    }
    if (c.asset && !a) throw Error('3D素材の参照切れ')
    const obj = await load(a, p),
      group = new T.Group()
    if (step) obj.rotation.x = -Math.PI / 2
    const bounds = new T.Box3().setFromObject(obj),
      max = Math.max(...bounds.getSize(new T.Vector3()).toArray())
    if (!Number.isFinite(max) || !max) throw Error('寸法がないモデルです')
    const center = bounds.getCenter(new T.Vector3()),
      parts: Part[] = []
    obj.traverse((o: any) => {
      if (!o.isMesh) return
      const mat = new T.MeshPhysicalMaterial({ side: T.DoubleSide })
      o.userData.original = o.material
      o.userData.paint = mat
      o.receiveShadow = true
      o.castShadow = true
      const mid = new T.Box3().setFromObject(o).getCenter(new T.Vector3()).sub(center)
      const inverse = new T.Matrix4().copy(o.parent?.matrixWorld || new T.Matrix4()).invert()
      mid.transformDirection(inverse)
      parts.push({
        mesh: o,
        center: mid,
        scale: o.scale.clone(),
        position: o.position.clone(),
        rotation: o.rotation.clone(),
        material: mat,
        label: o.name || tr('部品 ') + (parts.length + 1),
        original: o.material,
      })
    })
    if (!parts.length) {
      dispose(obj)
      throw Error('メッシュがありません')
    }
    const offset = new T.Group()
    offset.position.copy(center).negate()
    offset.add(obj)
    group.add(offset)
    group.scale.setScalar(1.8 / max)
    m = { obj, group, parts }
    if (obj.animations.length) {
      m.mixer = new T.AnimationMixer(obj)
      m.mixer.clipAction(obj.animations[0]).play()
    }
    if (this.models.size >= 4) {
      const oldest = this.models.keys().next().value!
      dispose(this.models.get(oldest)!.group)
      this.models.delete(oldest)
    }
    this.models.set(key, m)
    return m
  }
  async texture(k: string, a: Assets) {
    if (this.maps.has(k)) return this.maps.get(k)!
    let tex: T.Texture
    if (k === 'wood' || k === 'cloth') {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const ctx = canvas.getContext('2d')!,
        img = ctx.createImageData(256, 256)
      for (let i = 0; i < 65536; i++) {
        const x = i % 256,
          y = i >> 8,
          n =
            k === 'wood'
              ? 202 + 39 * Math.sin(x * 0.65 + Math.sin(y * 0.04) * 2 + Math.sin(0.08 * x + y * 0.01) * 4)
              : 202 + 23 * (Math.cos(x * 1.57) + Math.sin(y * 1.57))
        img.data.set([n, n, n, 255], 4 * i)
      }
      ctx.putImageData(img, 0, 0)
      tex = new T.CanvasTexture(canvas)
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      tex.repeat.set(3, 3)
    } else {
      const ext = a[k]?.ext
      tex =
        ext === 'hdr'
          ? await new HDRLoader(manager).loadAsync(media(k))
          : ext === 'exr'
            ? await new EXRLoader(manager).loadAsync(media(k))
            : await new T.TextureLoader(manager).loadAsync(media(k))
      if (ext === 'hdr' || ext === 'exr') tex.mapping = T.EquirectangularReflectionMapping
      else tex.colorSpace = T.SRGBColorSpace
    }
    tex.userData.shared = true
    this.maps.set(k, tex)
    return tex
  }
  async draw(c: Clip, p: Values, a: Assets, t: number, w: number, h: number) {
    const m = await this.model(c, p, a)
    this.live = m
    this.world.clear()
    this.world.add(m.group)
    this.world.rotation.set(deg(p.pitch), deg(p.yaw) + deg(p.turn) * t, deg(p.roll), 'YXZ')
    this.world.position.set(0, Number(p.float || 0) * Math.sin(t * 2.2), 0)
    const faceKey = JSON.stringify(c.faces || {}),
      change = m.faceKey !== faceKey
    for (const [i, part] of m.parts.entries()) {
      const { mesh, material: mat } = part,
        local = { ...c.parts?.[i] }
      for (const [key, v] of Object.entries(p))
        if (key.startsWith('part.' + i + '.')) local[key.split('.')[2]] = v
      const q = { ...p, ...local }
      const painted = q.paint ?? !!q.texture
      mesh.material = painted ? mat : part.original
      if (painted) {
        mat.color.set(String(q.color))
        mat.metalness = Number(q.metalness ?? 0.2)
        mat.roughness = Number(q.roughness ?? 0.4)
        const map = q.texture || q.pattern ? await this.texture(String(q.texture || q.pattern), a) : null
        const shape = [!!map, !!q.transmission, !!q.coat, !!q.anisotropy, !!q.sheen].join()
        if (mat.userData.shape !== shape) {
          mat.needsUpdate = true
          mat.userData.shape = shape
        }
        if (map && !mesh.geometry.attributes.uv) planarUV(mesh.geometry)
        mat.map = map
        mat.transmission = Number(q.transmission || 0)
        mat.thickness = 0.4
        mat.clearcoat = Number(q.coat || 0)
        mat.anisotropy = Number(q.anisotropy || 0)
        mat.sheen = Number(q.sheen || 0)
        mat.sheenColor.copy(mat.color)
        mat.emissive.copy(mat.color)
        mat.emissiveIntensity = Number(q.emission || 0)
        mat.opacity = Number(q.alpha ?? 1)
        mat.transparent = mat.opacity < 1
      }
      const direction = part.center.clone()
      if (p.axis === 'x' || p.axis === 'y' || p.axis === 'z') {
        const v = p.axis === 'x' ? 0 : p.axis === 'y' ? 1 : 2
        direction.set(0, 0, 0).setComponent(v, i < m.parts.length / 2 ? -1 : 1)
      }
      const ordinal = Number(local.order ?? (p.reverseOrder ? m.parts.length - i - 1 : i))
      const run = clamp((t - ordinal * Number(p.delay || 0)) * Number(p.explodeSpeed ?? 20), 0, 1)
      const stage =
        p.explodeEase === 'smooth'
          ? run * run * (3 - 2 * run)
          : p.explodeEase === 'out'
            ? 1 - (1 - run) ** 3
            : run
      const offset = Number(q.explode || 0) * (p.assemble ? 1 - stage : stage)
      const scale = new T.Vector3()
      mesh.parent?.getWorldScale(scale)
      mesh.position
        .copy(part.position)
        .addScaledVector(direction, m.parts.length > 1 ? offset / Math.max(0.00001, scale.x) : 0)
      mesh.position.add(
        new T.Vector3(Number(local.dx || 0), Number(local.dy || 0), Number(local.dz || 0)).multiplyScalar(
          1 / Math.max(0.00001, scale.x),
        ),
      )
      mesh.rotation.copy(part.rotation)
      mesh.rotation.y += deg(local.spin)
      if (local.hinge && mesh.name === 'Display') {
        const pivot = new T.Vector3(0, 0.017, -0.326)
        mesh.rotation.x += deg(local.hinge)
        mesh.position.add(pivot.clone().sub(pivot.applyEuler(mesh.rotation)))
      }
      mesh.scale.copy(part.scale).multiplyScalar(Number(local.zoom ?? 1))
      mesh.visible = !local.hidden
      if (change) {
        if (part.overlay) {
          mesh.remove(part.overlay)
          dispose(part.overlay)
          delete part.overlay
        }
        const verts: number[] = [],
          colors: number[] = [],
          g = mesh.geometry
        for (const [k, color] of Object.entries(c.faces || {}))
          if (k.startsWith(i + ':')) {
            const face = Number(k.split(':')[1]),
              col = new T.Color(color)
            if (face * 3 + 2 >= (g.index?.count ?? g.attributes.position.count)) continue
            for (let j = 0; j < 3; j++) {
              const vi = g.index ? g.index.getX(face * 3 + j) : face * 3 + j
              verts.push(...new T.Vector3().fromBufferAttribute(g.attributes.position, vi).toArray())
              colors.push(...col.toArray())
            }
          }
        if (verts.length) {
          const geo = new T.BufferGeometry()
          geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
          geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
          geo.computeVertexNormals()
          const overlay = new T.Mesh(
            geo,
            new T.MeshStandardMaterial({
              vertexColors: true,
              side: T.DoubleSide,
              polygonOffset: true,
              polygonOffsetFactor: -1,
              polygonOffsetUnits: -1,
            }),
          )
          mesh.add(overlay)
          part.overlay = overlay
        }
      }
    }
    m.faceKey = faceKey
    m.mixer?.setTime(Math.max(0, t * Number(p.animRate ?? 1) + Number(p.animOffset || 0)))
    this.floor.visible = !!p.shadow || !!p.floor
    this.floor.position.y = Number(p.floorY ?? -0.94)
    for (const set of this.sets.values()) set.visible = false
    if (p.productSet === 'desk' || p.productSet === 'vanity') {
      let set = this.sets.get(p.productSet)
      if (!set) {
        set = productSet(p.productSet === 'desk')
        this.sets.set(p.productSet, set)
        this.scene.add(set)
      }
      set.position.y = this.floor.position.y - 0.005
      set.visible = true
      this.floor.visible = false
    }
    if (p.floor !== !!(this.floor.material as any).isMeshStandardMaterial) {
      if (!!p.floor !== !!(this.floor.material as any).isMeshStandardMaterial) {
        this.floor.material.dispose()
        ;(this.floor as T.Mesh).material = p.floor
          ? new T.MeshStandardMaterial({ roughness: 0.55 })
          : new T.ShadowMaterial({ opacity: 0.25 })
      }
    }
    if (p.floor) this.floor.material.color.set(String(p.floorColor || '#22242c'))
    this.key.castShadow = !!p.shadow
    this.key.position.set(Number(p.lightX ?? 4), Number(p.lightY ?? 5), Number(p.lightZ ?? 3))
    this.key.color.set(String(p.lightColor || '#ffffff'))
    this.key.intensity = Number(p.light ?? 3)
    this.rim.intensity = Number(p.rim ?? 2.5)
    this.fill.intensity = Number(p.ambient ?? 1)
    this.scene.environment = p.hdri ? await this.texture(String(p.hdri), a) : this.room.texture
    this.scene.background = p.environment ? this.scene.environment : null
    this.scene.environmentIntensity = Number(p.reflection ?? 1.1)
    this.renderer.toneMappingExposure = Number(p.exposure ?? 1.1)
    const el = this.renderer.domElement
    if (el.width !== w || el.height !== h) this.renderer.setSize(w, h, false)
    const az = deg(p.azimuth) + deg(p.orbit) * t,
      elv = deg(p.elevation),
      distance = Number(p.distance || 3.5)
    this.floor.geometry = p.floor && p.sweep ? this.sweep : this.plane
    this.floor.rotation.set(-Math.PI / 2, p.floor && p.sweep ? az : 0, 0, 'YXZ')
    const target = new T.Vector3(Number(p.panX || 0), Number(p.panY || 0), 0)
    this.cam.aspect = w / h
    this.cam.fov = Number(p.fov || 35)
    this.cam.position.setFromSphericalCoords(distance, Math.PI / 2 - elv, az).add(target)
    this.cam.lookAt(target)
    this.cam.updateProjectionMatrix()
    if (Number(p.aperture) > 0) {
      this.lens ??= new Lens()
      this.lens.draw(this.renderer, this.scene, this.cam, Number(p.focus || distance), Number(p.aperture))
    } else this.renderer.render(this.scene, this.cam)
    return el
  }
  pick(x: number, y: number) {
    if (!this.live) return
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2(x * 2 - 1, 1 - y * 2), this.cam)
    const parts = this.live.parts,
      hit = ray.intersectObjects(
        parts.map(p => p.mesh).filter(o => o.visible),
        false,
      )[0]
    if (hit) return { part: parts.findIndex(p => p.mesh === hit.object), face: hit.faceIndex ?? 0 }
  }
  dispose() {
    for (const set of this.sets.values()) dispose(set)
    for (const m of this.models.values()) dispose(m.group)
    for (const t of this.maps.values()) t.dispose()
    this.lens?.dispose()
    this.room.dispose()
    this.plane.dispose()
    this.sweep.dispose()
    this.floor.material.dispose()
    this.key.shadow.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
