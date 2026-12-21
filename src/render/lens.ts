import * as T from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { BokehShader } from 'three/examples/jsm/shaders/BokehShader.js'

// Apply the Three.js lens in linear light. Preserve alpha for layered compositions.
// Sample colour and depth in the same render, including animated part transforms.
export class Lens {
  target = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1), type: T.HalfFloatType })
  material = new T.ShaderMaterial({
    defines: { ...BokehShader.defines, DEPTH_PACKING: 0 },
    uniforms: T.UniformsUtils.clone(BokehShader.uniforms),
    vertexShader: BokehShader.vertexShader,
    fragmentShader: BokehShader.fragmentShader.replace(
      'gl_FragColor.a = 1.0;',
      [
        'gl_FragColor.rgb /= max(gl_FragColor.a, 0.0001);',
        '#include <tonemapping_fragment>',
        '#include <colorspace_fragment>',
        'gl_FragColor.rgb *= gl_FragColor.a;',
      ].join('\n'),
    ),
    depthTest: false,
    depthWrite: false,
  })
  quad = new FullScreenQuad(this.material)
  draw(
    renderer: T.WebGLRenderer,
    scene: T.Scene,
    cam: T.PerspectiveCamera,
    focus: number,
    aperture: number,
  ) {
    const { width, height } = renderer.domElement
    this.target.samples = width * height <= 2400000 ? Math.min(2, renderer.capabilities.maxSamples) : 0
    this.target.setSize(width, height)
    const r = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(this.target)
      renderer.render(scene, cam)
    } finally {
      renderer.setRenderTarget(r)
    }
    const u = this.material.uniforms
    u.tColor.value = this.target.texture
    u.tDepth.value = this.target.depthTexture
    u.aspect.value = cam.aspect
    u.aperture.value = aperture
    u.focus.value = focus
    u.nearClip.value = cam.near
    u.farClip.value = cam.far
    u.maxblur.value = 0.012
    this.quad.render(renderer)
  }
  dispose() {
    this.target.dispose()
    this.material.dispose()
    this.quad.dispose()
  }
}
