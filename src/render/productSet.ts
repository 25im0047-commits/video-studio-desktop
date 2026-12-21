import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

// Props share the product's ground plane, but are outside the model transform.
export function productSet(desk: boolean) {
  const set = new T.Group()
  function put(
    g: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    metalness = 0,
    light = false,
  ) {
    const mat = light
      ? new T.MeshBasicMaterial({ color })
      : new T.MeshStandardMaterial({ color, metalness, roughness: metalness ? 0.26 : 0.76 })
    const m = new T.Mesh(g, mat)
    m.position.set(x, y, z)
    m.castShadow = !light
    m.receiveShadow = !light
    set.add(m)
    return m
  }
  function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, r = 0) {
    return put(r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d), color, x, y, z)
  }
  // Soft occlusion around the contact patches, independent of the moving key light.
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const falloff = ctx.createRadialGradient(64, 64, 1, 64, 64, 64)
  falloff.addColorStop(0, '#160a06db')
  falloff.addColorStop(0.52, '#10060088')
  falloff.addColorStop(1, '#14080000')
  ctx.fillStyle = falloff
  ctx.fillRect(0, 0, 128, 128)
  const matte = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(canvas),
    transparent: true,
    depthWrite: false,
  })
  function shadow(x: number, z: number, w: number, d: number, y = 0.002) {
    const patch = new T.Mesh(new T.PlaneGeometry(w, d), matte)
    patch.rotation.x = -Math.PI / 2
    patch.position.set(x, y, z)
    set.add(patch)
  }
  shadow(0, 0, desk ? 2.9 : 1.9, desk ? 1.94 : 1.1, 0.008)
  const brass = 0xc69d60,
    charcoal = 0x242322
  box(28, 0.14, 9, desk ? 0x897460 : 0x362520, 0, -0.071, 0)
  box(30, 16, 0.1, desk ? 0x82796b : 0x47291d, 0, 4, -2.5)
  for (let i = 0; i < 90; i++) box(0.062, 9, 0.09, desk ? 0x534137 : 0x231610, (i - 45) * 0.115, 3, -2.42)
  if (desk) {
    box(2.5, 0.009, 1.55, 0x25282b, 0, 0.002, 0, 0.004)
    for (let i = 0; i < 3; i++) {
      const x = -1.65 + i * 0.04,
        y = i * 0.11
      box(0.71, 0.09, 0.95, [0xb6aa99, 0x222229, 0xa95c32][i], x, y + 0.05, -0.39, 0.013).rotation.y = 0.11
      box(0.69, 0.062, 0.955, 0xdad1bf, x, y + 0.05, -0.39, 0.012).rotation.y = 0.11
    }
    shadow(1.3, 0.12, 0.76, 0.52)
    shadow(1.81, -1.19, 1, 0.81)
    shadow(-1.65, -0.39, 1.54, 1.9)
    // Cup with a recessed meniscus, rim and loop handle.
    put(new T.CylinderGeometry(0.18, 0.142, 0.345, 56), 0xeee6da, 1.3, 0.173, 0.12)
    put(new T.TorusGeometry(0.173, 0.01, 10, 64), 0xfaf3ec, 1.3, 0.348, 0.12).rotation.x = Math.PI / 2
    put(new T.CircleGeometry(0.167, 48), 0x302116, 1.3, 0.349, 0.12).rotation.x = -Math.PI / 2
    put(new T.TorusGeometry(0.083, 0.019, 12, 40), 0xeee6da, 1.486, 0.19, 0.12)
    put(new T.CylinderGeometry(0.29, 0.29, 0.04, 48), charcoal, 1.81, 0.024, -1.19, 0.45)
    put(new T.CylinderGeometry(0.016, 0.016, 1.45, 12), brass, 1.81, 0.725, -1.19, 0.8)
    put(new T.SphereGeometry(0.26, 48, 24), 0xffe1af, 1.81, 1.45, -1.19, 0, true)
  } else {
    put(new T.CylinderGeometry(1.17, 1.18, 0.12, 80), charcoal, 0, -0.055, 0, 0.46)
    put(new T.TorusGeometry(1.17, 0.009, 8, 80), brass, 0, 0.005, 0, 0.85).rotation.x = Math.PI / 2
    put(new T.CircleGeometry(1.24, 96), 0x503833, -1.3, 1.65, -2.31, 0.95)
    put(new T.TorusGeometry(1.24, 0.022, 16, 100), brass, -1.3, 1.65, -2.3, 0.82)
    for (const [x, z, h] of [
      [1.27, -0.45, 0.54],
      [1.75, -0.9, 0.79],
      [-1.52, -0.86, 0.41],
    ]) {
      shadow(x, z, 0.82, 0.72)
      put(new T.CylinderGeometry(0.2, 0.2, h, 40), 0xeacfb2, x, h * 0.5, z)
      put(new T.SphereGeometry(0.029, 16, 10), 0xffcb84, x, h + 0.061, z, 0, true).scale.y = 2
      const flame = new T.PointLight(0xffaa54, 0.44, 1.9)
      flame.position.set(x, h + 0.12, z)
      set.add(flame)
    }
  }
  return set
}
