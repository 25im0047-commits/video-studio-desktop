"""Static Sozai assets for studio-metal. Run in this turn's work directory only.
kit = Surfaces()
slot = kit.material('pine_bark_4k/material.json')
fern = kit.glb('fern_02_1k.glb',alpha='fern_02_alpha_1k.png')
fern(out, (1,0,4), scale=1.0, yaw=.2, node=0)  # selected part, bottom-centred
kit.save('forest')  # after all geometry has been written
All distances in metres, Y up. Vertex attr=(32+slot,U,V,1). See studio-pbr.h.
Only embedded, static triangles with normals and UV0. For skins, compression,
custom shaders, blended transparency or unsupported transforms use Blender.
"""
import hashlib
import os
import tempfile
import subprocess
import json
import math
from pathlib import Path
import re
import struct


def local(name, limit=128 << 20):
    f = Path(name)
    if (f.is_absolute() or '..' in f.parts or not f.is_file() or
            any(p.is_symlink() for p in (f, *f.parents)) or f.stat().st_size > limit):
        raise ValueError('Expected a local regular asset: ' + str(f))
    return f


def stage(data, ext):
    if not data.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff')):
        raise ValueError('Use JPEG or PNG')
    sig = hashlib.sha256(data).hexdigest()
    f = Path('tex-' + sig[:24] + ext)
    # Publish only a complete file. Two shots may prepare the same maps concurrently.
    if not f.exists():
        with tempfile.NamedTemporaryFile(dir='.') as tmp:
            tmp.write(data)
            tmp.flush()
            try:
                os.link(tmp.name, f)
            except FileExistsError:
                pass
    if hashlib.sha256(local(f).read_bytes()).hexdigest() != sig:
        raise ValueError('Texture collision')
    return f.name


def unit(n):
    length = math.hypot(*n)
    if not math.isfinite(length) or length < 1e-10:
        raise ValueError('Invalid normal')
    return tuple(v / length for v in n)


def transform(node):
    if 'matrix' in node or 'skin' in node:
        raise ValueError('Bake matrix and skin transforms before import')
    s = node.get('scale', [1]*3)
    off = node.get('translation', [0]*3)
    x,y,z,w = node.get('rotation', [0,0,0,1])
    rows = [(1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)),
            (2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)),
            (2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y))]
    def apply(v, normal=False):
        a,b,c = (n/k if normal else n*k for n,k in zip(v,s))
        return tuple(i*a+j*b+k*c+(0 if normal else t) for (i,j,k),t in zip(rows,off))
    return apply


def instance(parts):
    def put(out, at, scale=1., yaw=0., node=None):
        selected = [v for i,vs in parts if node is None or node == i for v in vs]
        if not selected or scale<=0:
            raise ValueError('Empty model or invalid scale')
        bounds = [(min(ax), max(ax)) for ax in zip(*(v[0] for v in selected))]
        ox,oy,oz = [lo if i==1 else (hi+lo)/2 for i,(lo,hi) in enumerate(bounds)]
        c,s = math.cos(yaw),math.sin(yaw)
        pack = struct.Struct('<12f').pack
        for (x,y,z),(a,b,d),uv,slot in selected:
            x,z = x-ox,z-oz
            out.write(pack(at[0]+scale*(x*c-z*s),at[1]+scale*(y-oy),at[2]+scale*(x*s+z*c),
                           1,a*c-d*s,b,a*s+d*c,0,32+slot,*uv,1))
    put.parts = [(i,len(v)//3) for i,v in parts]
    return put


class Surfaces:
    def __init__(self):
        self.rows = []

    def add(self, name, color, normal=None, rough=None, *, arm=False, metal=0, cutoff=0, meters=None,
            factors=None):
        def load(f):
            if not f:
                return ''
            b = f if isinstance(f,bytes) else local(f,64<<20).read_bytes()
            return stage(b,'.png' if b.startswith(b'\x89PNG') else '.jpg')
        row = dict(asset=name, maps=list(map(load,[color,normal,rough])),
                   params=[int(bool(normal)),int(arm) if rough else -.74,cutoff,metal], meters=meters)
        if factors:
            tint, roughness, scale = factors
            if (len(tint) != 4 or any(not 0 <= v <= 1 for v in [*tint, roughness]) or
                    not math.isfinite(scale)):
                raise ValueError('Invalid material factors')
            row['factors'] = [*tint, roughness, scale]
            if not rough:
                row['params'][1] = -1  # glTF uses 1 * roughnessFactor when no texture is present
        if not row['maps'][0]:
            raise ValueError('Color texture required')
        if row not in self.rows:
            if len(self.rows)==8:
                raise ValueError('At most eight material sets per cut; combine distant surfaces')
            self.rows.append(row)
        return self.rows.index(row)

    def material(self, manifest):
        f = local(manifest, 65536)
        doc = json.loads(f.read_bytes())
        maps = doc['maps']
        if 'directx' in str(doc.get('normal','')).lower():
            raise ValueError('Use OpenGL normals')
        def image(k):
            return f.parent / maps[k] if maps.get(k) else None
        return self.add(doc['asset'], image('color'), image('normal'),
                        image('roughness') or image('arm'), arm=not maps.get('roughness'),
                        meters=doc.get('tile_size_m'))

    def obj(self, file, slot):
        # Single-material triangulated OBJ, no MTL traversal.
        p,uv,n,vertices = [],[],[],[]
        with local(file).open() as src:
            for line in src:
                k,*v = line.strip().split() or ['']
                if k=='v': p.append(tuple(map(float,v[:3])))
                if k=='vn': n.append(unit(tuple(map(float,v))))
                if k=='vt': uv.append((float(v[0]),1-float(v[1])))
                if k=='f':
                    if len(v)!=3 or len(vertices)>=3000000:
                        raise ValueError('Use a triangulated model of at most 1M triangles')
                    for token in v:
                        i,j,l = map(int,token.split('/'))
                        if min(i,j,l)<=0: raise ValueError('Use absolute indices')
                        vertices.append((p[i-1],n[l-1],uv[j-1],slot))
        return instance([(0,vertices)])

    def glb(self, file, *, skip_glass=False, alpha=None, target_faces=None):
        """target_faces is a soft limit per primitive. Keep originals for close views."""
        if target_faces is not None and (not isinstance(target_faces, int) or not 1<=target_faces<=1000000):
            raise ValueError('Specify a positive triangle target')
        buf = local(file).read_bytes()
        magic,version,total,length,tag = struct.unpack_from('<4sIIII',buf)
        if magic!=b'glTF' or version!=2 or total!=len(buf) or tag!=0x4e4f534a:
            raise ValueError('Expected GLB 2.0')
        doc = json.loads(buf[20:20+length])
        size,kind = struct.unpack_from('<II',buf,20+length)
        binary = memoryview(buf)[28+length:]
        if kind!=0x004e4942 or size!=len(binary) or doc.get('extensionsRequired'):
            raise ValueError('Only self-contained uncompressed GLB supported')
        def view(i):
            v = doc['bufferViews'][i]
            start = v.get('byteOffset',0)
            end = start+v['byteLength']
            if v['buffer'] or not 0<=start<end<=size: raise ValueError('Bad view')
            return binary[start:end],v.get('byteStride')
        def read(i,t):
            a = doc['accessors'][i]
            if a['type']!=t or 'sparse' in a or a.get('normalized') or a['count']>3000000:
                raise ValueError('Use uncompressed UV0, normal and 32-bit float coordinates')
            data,stride = view(a['bufferView'])
            fmt = struct.Struct('<'+{'SCALAR':{5121:'B',5123:'H',5125:'I'},'VEC3':{5126:'3f'},'VEC2':{5126:'2f'}}[t][a['componentType']])
            return [fmt.unpack_from(data,a.get('byteOffset',0)+j*(stride or fmt.size)) for j in range(a['count'])]
        def image(t):
            if not t:return None
            if t.get('texCoord',0) or t.get('extensions'): raise ValueError('Bake UV transformations')
            ix = doc['textures'][t['index']]['source']
            return bytes(view(doc['images'][ix]['bufferView'])[0])
        slots,parts,seen = {},[],set()
        def visit(index,parents):
            if index in seen or len(parents)>64: raise ValueError('Invalid node tree')
            seen.add(index)
            node = doc['nodes'][index]
            chain = [transform(node),*parents]
            for child in node.get('children',[]):visit(child,chain)
            if 'mesh' not in node:return
            for prim in doc['meshes'][node['mesh']]['primitives']:
                if prim.get('mode',4)!=4: raise ValueError('Triangles required')
                mat = prim['material']
                if mat not in slots:
                    m = doc['materials'][mat]
                    pbr = m['pbrMetallicRoughness']
                    arm = image(pbr.get('metallicRoughnessTexture'))
                    factor = pbr.get('metallicFactor',1)
                    if m.get('alphaMode')=='BLEND':
                        if skip_glass: continue
                        raise ValueError('Use a custom glass shader')
                    if m.get('emissiveTexture') or any(m.get('emissiveFactor', [])) or m.get('extensions'):
                        raise ValueError('Bake emission or extended materials before using this loader')
                    color = image(pbr.get('baseColorTexture'))
                    if m.get('alphaMode')=='MASK' and color and color.startswith(b'\xff\xd8'):
                        if not alpha:
                            raise ValueError('MASK material has opaque JPEG. Supply alpha="local_opacity.png" from the asset provider or change assets.')
                        mask = local(alpha, 16<<20)
                        # Only the approved local still, no glob, playlist, external URI or movie.
                        if mask.suffix.lower() not in ('.png','.jpg','.jpeg'):
                            raise ValueError('Use a grayscale PNG or JPEG alpha mask')
                        color = subprocess.run([
                            'ffmpeg','-v','error','-nostdin','-max_pixels','16777216','-f','mjpeg','-i','pipe:0',
                            '-max_pixels','16777216','-protocol_whitelist','file','-f','image2','-pattern_type','none',
                            '-i',str(mask.resolve()),'-filter_complex','[0]format=rgb24[c];[1]format=gray[a];[c][a]alphamerge',
                            '-pix_fmt','rgba','-frames:v','1','-f','image2pipe','-c:v','png','pipe:1'],
                            input=color,stdout=subprocess.PIPE,check=True,timeout=20).stdout
                    slots[mat] = self.add(str(file)+'#'+str(mat),color,
                            image(m.get('normalTexture')),arm,arm=True,metal=-factor if arm else factor,
                            factors=(pbr.get('baseColorFactor',[1]*4), pbr.get('roughnessFactor',1),
                                     m.get('normalTexture',{}).get('scale',1)),
                            cutoff=m.get('alphaCutoff',.5) if m.get('alphaMode')=='MASK' else 0)
                a = prim['attributes']
                pos = read(a['POSITION'],'VEC3')
                nor = read(a['NORMAL'],'VEC3')
                uv = read(a['TEXCOORD_0'],'VEC2')
                for apply in chain:
                    pos = [apply(v) for v in pos]
                    nor = [unit(apply(v,True)) for v in nor]
                ids = [j for j, in read(prim['indices'],'SCALAR')] if 'indices' in prim else range(len(pos))
                if len(pos)!=len(nor) or len(pos)!=len(uv) or len(ids)%3 or any(j>=len(pos) for j in ids):
                    raise ValueError('Invalid triangle indices')
                if target_faces and len(ids)>3*target_faces:
                    import array
                    data = (struct.pack('<II',len(pos),target_faces) +
                            array.array('f',(x for v in pos for x in v)).tobytes() +
                            array.array('f',(x for v in uv for x in v)).tobytes() +
                            array.array('I',ids).tobytes())
                    raw = subprocess.run(['node',str(local('scene-lod.cjs'))],
                                         input=data,stdout=subprocess.PIPE,check=True,timeout=30).stdout
                    ids = array.array('I',raw)
                    if not ids: raise ValueError('Empty simplified model')
                points = [(pos[j],nor[j],uv[j],slots[mat]) for j in ids]
                if len(points)%3 or sum(len(v) for _,v in parts)+len(points)>3000000:
                    raise ValueError('Invalid mesh or more than 1M triangles')
                parts.append((index,points))
        for root in doc['scenes'][doc.get('scene',0)]['nodes']:visit(root,[])
        return instance(parts)

    def save(self, shot):
        if not re.fullmatch('[a-z][a-z0-9_]{0,39}',shot) or not self.rows:
            raise ValueError('Invalid shot or no materials')
        with open(shot+'.surfaces.json','x') as f: json.dump(self.rows,f,indent=2)


def environment(hdr, shot, sky_limit=None):
    """Prepare a local radiance panorama for STUDIO_ENVIRONMENT.
    Returns six irradiance averages (+X,-X,+Y,-Y,+Z,-Z) in the
    original environment frame. Rotate normals by the sky offset to match.
    sky_limit optionally caps sun peaks for *diffuse* lighting only when a
    separate direct light is used. The saved panorama remains unchanged.
    """
    import array
    if sky_limit is not None and (not math.isfinite(sky_limit) or sky_limit <= 0):
        raise ValueError('Use a positive irradiance limit')
    if not re.fullmatch('[a-z][a-z0-9_]{0,39}',shot):
        raise ValueError('Invalid shot')
    source = local(hdr, 64<<20)
    if source.suffix.lower() != '.hdr':
        raise ValueError('Use a Radiance HDR panorama')
    raw = subprocess.run(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','pipe',
        '-max_pixels','33554432','-f','image2pipe','-c:v','hdr','-i','pipe:0',
        '-frames:v','1','-vf','scale=2048:1024','-pix_fmt','gbrpf32le','-f','rawvideo','pipe:1'],
        input=source.read_bytes(),stdout=subprocess.PIPE,check=True,timeout=30).stdout
    pixels = array.array('f', raw)
    count = 2048*1024
    if len(pixels) != count*3:
        raise ValueError('Invalid HDR panorama')
    pack = struct.Struct('<4e').pack
    sums = [[0.]*4 for _ in range(6)]
    # Sample the sphere with solid-angle weights. Half-float texture, linear RGB.
    with tempfile.NamedTemporaryFile(dir='.') as stream:
        for j in range(1024):
            lat = (.5-(j+.5)/1024)*math.pi
            h = math.cos(lat)
            line = bytearray()
            for i in range(2048):
                k = i+j*2048
                rgb = (pixels[k+2*count],pixels[k],pixels[k+count])
                if not all(math.isfinite(v) and v>=0 for v in rgb):
                    raise ValueError('Invalid HDR radiance')
                # Saturate only the brightest solar core for the half-float texture.
                line.extend(pack(*(min(v,65504.) for v in rgb),1.))
                if (j%4,i%4)!=(2,2): continue
                if sky_limit is not None:
                    scale = sky_limit / max(sky_limit,max(rgb))
                    rgb = tuple(v*scale for v in rgb)
                lon = ((i+.5)/2048-.5)*2*math.pi
                for a,coord in enumerate((h*math.sin(lon),math.sin(lat),h*math.cos(lon))):
                    row = sums[2*a+int(coord<0)]
                    weight = h * abs(coord)
                    for c in range(3): row[c] += weight*rgb[c]
                    row[3] += weight
            stream.write(line)
        stream.flush()
        os.link(stream.name,shot+'.sky')
    return [[round(c/s[3],6) for c in s[:3]] for s in sums]
