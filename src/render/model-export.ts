import * as T from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { Stage } from './stage'
import { type Clip, type Assets, clamp, end } from '../shared/model'
import { sample } from '../shared/edit'

// Export a separate scene at a chosen time. The model's original unit scale is
// preserved, while the viewport transform, camera, floor and lights stay out.
export async function modelExport(c: Clip, frame: number, fps: number, assets: Assets) {
  const view = new Stage()
  try {
    const f = clamp(frame, c.start, end(c) - 1)
    await view.draw(c, { ...sample(c, f), aperture: 0 }, assets, (f - c.start + c.phase) / fps, 360, 240)
    const { obj, parts } = view.live!
    for (const [index, part] of parts.entries()) {
      const mesh = part.mesh
      if ((mesh as T.SkinnedMesh).isSkinnedMesh)
        throw Error('スキン付きのモデルは編集可能な別バージョンとして保存してください')
      if (!part.overlay) continue
      // Bake the face overrides as material groups, avoiding coplanar faces in the GLB.
      mesh.remove(part.overlay)
      part.overlay.geometry.dispose()
      for (const m of [part.overlay.material].flat()) m.dispose()
      const geo = mesh.geometry.clone(),
        count = geo.index?.count || geo.attributes.position.count
      const mats = Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material]
      const byColor = new Map<string, number>()
      const groups = geo.groups.slice()
      geo.clearGroups()
      let prev = -1,
        group = 0
      for (let i = 0; i < count; i += 3) {
        while (group + 1 < groups.length && groups[group].start + groups[group].count <= i) group++
        const color = c.faces?.[index + ':' + i / 3]
        let material = Array.isArray(mesh.material) ? groups[group]?.materialIndex || 0 : 0
        if (color) {
          if (!byColor.has(color))
            byColor.set(color, mats.push(new T.MeshStandardMaterial({ color, side: T.DoubleSide })) - 1)
          material = byColor.get(color)!
        }
        if (prev === material) geo.groups.at(-1)!.count += 3
        else geo.addGroup(i, 3, material)
        prev = material
      }
      mesh.geometry = geo
      mesh.material = mats
    }
    const saved = new Map<T.Object3D, T.Object3D['userData']>()
    obj.traverse(o => {
      saved.set(o, o.userData)
      o.userData = {}
    })
    try {
      const data = await new GLTFExporter().parseAsync(obj, { binary: true, onlyVisible: true, trs: true })
      if (!(data instanceof ArrayBuffer)) throw Error('GLBへの変換に失敗しました')
      return new Uint8Array(data)
    } finally {
      saved.forEach((v, o) => (o.userData = v))
    }
  } finally {
    view.dispose()
  }
}
