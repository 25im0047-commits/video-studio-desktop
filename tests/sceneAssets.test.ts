import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { environment } from '../src/main/media'

test('GLBの実寸・UV・材質係数を保持し、未対応の発光や貼り付けマスク欠落を拒否', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-material-'))
  try {
    fs.copyFileSync('native/scene_assets.py', path.join(cwd, 'scene_assets.py'))
    execFileSync(
      'ffmpeg',
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=16x16', '-frames:v', '1', 'tile.jpg'],
      { cwd, env: environment() },
    )
    const snippet = String.raw`
import json, struct, pathlib
from scene_assets import Surfaces
P=pathlib.Path
maps=P('tile.jpg').read_bytes()
raw=struct.pack('<24f',0,0,0,1,0,0,0,1,0, *([0,0,1]*3),0,0,1,0,0,1)+maps
raw+=bytes(-len(raw)%4)
mat={'pbrMetallicRoughness': {'baseColorTexture':{'index':0}, 'metallicFactor':0.15,
     'baseColorFactor':[.5,.25,1,1],'roughnessFactor':0.4}, 'normalTexture': {'index':0,'scale':0.3}}
g={'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'scale':[2,3,1]}],
 'meshes':[{'primitives':[{'material':0,'attributes':{'POSITION':0,'NORMAL':1,'TEXCOORD_0':2}}]}],
 'accessors':[{'bufferView':i,'componentType':5126,'count':3,'type':t} for i,t in enumerate(['VEC3','VEC3','VEC2'])],
 'bufferViews':[{'byteOffset':offset,'byteLength':length,'buffer':0} for offset,length in [(0,36),(36,36),(72,24),(96,len(maps))]],
 'textures':[{'source':0}],'images':[{'bufferView':3,'mimeType':'image/jpeg'}],'materials':[mat]}
def encode():
 j=json.dumps(g).encode()
 j+=b' '*(-len(j)%4)
 P('test.glb').write_bytes(struct.pack('<4sIIII',b'glTF',2,len(j)+28+len(raw),len(j),0x4e4f534a)+j+struct.pack('<II',len(raw),0x004e4942)+raw)
encode()
kit=Surfaces()
tri=kit.glb('test.glb')
with open('test.mesh','xb') as out: tri(out,(0,0,1))
kit.save('test')
verts=list(struct.iter_unpack('<12f',P('test.mesh').read_bytes()))
assert len(verts)==3 and verts[2][1]==3 and verts[1][0]==1 and verts[2][9:11]==(0,1)
for key,value,reason in [('emissiveFactor',[1,1,1],'emission'),('alphaMode','MASK','opaque')]:
 mat[key]=value
 encode()
 try: Surfaces().glb('test.glb')
 except ValueError as e: assert reason in str(e)
 else: raise AssertionError('unsupported property')
 del mat[key]
`
    execFileSync('python3', ['-B', '-c', snippet], { cwd, env: environment() })
    const [row] = JSON.parse(fs.readFileSync(path.join(cwd, 'test.surfaces.json'), 'utf8'))
    assert.deepEqual(row.factors, [0.5, 0.25, 1, 1, 0.4, 0.3])
    assert.deepEqual(row.params, [1, -1, 0, 0.15])
    assert.equal(row.maps[0], row.maps[1])
    assert.equal(row.maps[2], '')
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})
