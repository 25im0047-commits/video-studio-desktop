// Stringified into the existing sandboxed worker; it must be self-contained.
// No script evaluation for GLSL, network, module loader or privileged bridge.
export function glslWorker() {
  const port = self as any
  let canvas: OffscreenCanvas, gl: WebGL2RenderingContext, program: WebGLProgram
  const textures = new Map<string, WebGLTexture>()
  const uniforms = new Map<string, WebGLUniformLocation>()
  const uniform = (name: string) => {
    if (!uniforms.has(name)) {
      const u = gl.getUniformLocation(program, name)
      if (u) uniforms.set(name, u)
    }
    return uniforms.get(name) || null
  }
  const compile = (type: number, src: string) => {
    const shader = gl.createShader(type)
    if (!shader) throw Error('シェーダーを開始できません')
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader)
      gl.deleteShader(shader)
      throw Error(log || 'コンパイル失敗')
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  const init = (w: number, h: number, code: string) => {
    canvas = new OffscreenCanvas(w, h)
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      premultipliedAlpha: false,
    })
    if (!context) throw Error('WebGL 2 を初期化できません')
    gl = context
    program = gl.createProgram()!
    compile(
      gl.VERTEX_SHADER,
      '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.);}',
    )
    compile(
      gl.FRAGMENT_SHADER,
      '#version 300 es\nprecision highp float;\nprecision highp int;\nuniform vec2 uResolution;\nuniform float uTime, uDuration;\nuniform int uFrame;\nout vec4 vsPixel;\n#line 1\n' +
        code +
        '\nvoid main(){mainImage(vsPixel,gl_FragCoord.xy);}',
    )
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program) || 'リンク失敗')
    gl.useProgram(program)
  }
  port.onmessage = (ev: MessageEvent) => {
    const { w, h, p, t, f, duration, images, glsl } = ev.data
    try {
      if (!canvas) init(w, h, glsl)
      if (gl.isContextLost()) throw Error('GPUへの接続を再開してください')
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      gl.viewport(0, 0, w, h)
      gl.uniform2f(uniform('uResolution'), w, h)
      gl.uniform1f(uniform('uTime'), t)
      gl.uniform1f(uniform('uDuration'), duration)
      gl.uniform1i(uniform('uFrame'), f)
      for (const [k, v] of Object.entries(p)) {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(k)) continue
        const loc = uniform('p_' + k)
        if (loc === null) continue
        if (typeof v === 'number') gl.uniform1f(loc, v)
        else if (typeof v === 'boolean') gl.uniform1i(loc, +v)
        else if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) {
          const c = parseInt(v.slice(1), 16)
          gl.uniform3f(loc, (c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255)
        }
      }
      let unit = 0
      for (const [key, img] of Object.entries(images) as [string, ImageBitmap][]) {
        if (unit >= Math.min(16, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)))
          throw Error('テクスチャ数の上限です')
        const loc = uniform('p_' + key)
        if (loc === null) continue
        const texture = textures.get(key) || gl.createTexture()!
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.uniform1i(loc, unit++)
        textures.set(key, texture)
      }
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      const err = gl.getError()
      if (err !== gl.NO_ERROR) throw Error('GLSL の型・テクスチャを確認してください ／ ' + err)
      const bitmap = canvas.transferToImageBitmap()
      port.postMessage({ bitmap }, [bitmap])
    } catch (e) {
      port.postMessage({ error: String(e) })
    } finally {
      for (const img of Object.values(images) as ImageBitmap[]) img.close()
    }
  }
}

export const defaultShader =
  'uniform vec3 p_color;\nvoid mainImage(out vec4 color, in vec2 pixel){\n  vec2 uv = (pixel - uResolution * .5) / uResolution.y;\n  float ring = .24 + .07 * sin(uTime * 3.);\n  float ink = smoothstep(.05, .053, abs(length(uv) - ring));\n  color = vec4(p_color, 1. - ink);\n}'
