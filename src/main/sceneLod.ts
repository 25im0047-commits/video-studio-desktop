// Work-folder utility. Input is an already validated triangle primitive from
// scene_assets.py. Output only indices so no new UV seam or material is invented.
import fs from 'node:fs'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
async function run() {
  const input = fs.readFileSync(0)
  const count = input.readUInt32LE(0)
  const target = input.readUInt32LE(4)
  const offset = 8 + count * 20
  if (
    count < 3 ||
    count > 3000000 ||
    offset >= input.length ||
    (input.length - offset) % 12 ||
    input.length - offset > 12000000 ||
    !target ||
    target > 1000000
  )
    throw Error('Invalid LOD primitive')
  const b = Uint8Array.from(input).buffer
  const pos = new Float32Array(b, 8, count * 3)
  const uv = new Float32Array(b, 8 + count * 12, count * 2)
  const index = new Uint32Array(b, offset)
  if (index.some(v => v >= count) || !pos.every(Number.isFinite) || !uv.every(Number.isFinite))
    throw Error('Invalid mesh data')
  await MeshoptSimplifier.ready
  const [simpler] = MeshoptSimplifier.simplifyWithAttributes(
    index,
    pos,
    3,
    uv,
    2,
    [0.035, 0.035],
    null,
    Math.min(target * 3, index.length),
    0.03,
    ['Prune'],
  )
  if (!simpler.length) throw Error('LOD too low for this model')
  process.stdout.write(Buffer.from(simpler.buffer, simpler.byteOffset, simpler.byteLength))
}
run().catch(e => {
  console.error(String(e))
  process.exitCode = 1
})
