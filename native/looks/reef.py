import json,struct,random as rnd
from math import *
rnd.seed(88)
R=rnd.uniform
data=open('giant-manta-ray.glb','rb').read()
l=struct.unpack_from('<I',data,12)[0]
d=json.loads(data[20:20+l])
def get(i,f):
 b=d['bufferViews'][i]
 a=28+l+b.get('byteOffset',0)
 return list(struct.iter_unpack('<'+f,data[a:a+b['byteLength']]))
pos,nor,ind=get(0,'3f'),get(1,'3f'),get(3,'I')
out=open('aqua.mesh','xb')
def V(p,n,a):out.write(struct.pack('<12f',*p,1,*n,0,*a))
for i in range(-8,8,2):
 a=[p for p in pos if i<=p[2]*10<i+2]
 print(i,len(a),round(max(abs(p[0]) for p in a),3))
for i, in ind:V(pos[i],nor[i],(1,*pos[i]))
def panel(a,b,c,d):
 for v in a,b,c,c,d,a:V(*v)
def arc(z,off,r):
 def at(u,w):
  a=pi*u/96
  return ((cos(a)*r,.78+sin(a)*r*1.14,z+w),(cos(a),sin(a),w*14),(2,u,z,w))
 for j in range(96):
  panel(at(j,-off),at(j+1,-off),at(j+1,off),at(j,off))
for z in [1.3,9.7,18.1,26.5,34.9,43.3]:
 arc(z,.074,2.336)
for side in [-1,1]:
 def beam(x,y,r,z1,z2,kind):
  def at(i,z):
   a=2*pi*i/16
   return ((x+r*cos(a),y+r*sin(a),z),(cos(a),sin(a),0),(kind,i,z,side))
  for j in range(16):panel(at(j,z1),at(j+1,z1),at(j+1,z2),at(j,z2))
 for j in range(18):
  z=j*2.46
  for x0,x1,y1 in [(1.92,1.92,.96),(1.92,2.26,.64)]:
   def post(i,u):
    a=2*pi*i/9
    return ((side*(x0+(x1-x0)*u)+.026*cos(a),u*y1,z+.026*sin(a)),(cos(a),0,sin(a)),(3,i,z,side))
   for i in range(9):panel(post(i,0),post(i,1),post(i+1,1),post(i+1,0))
 beam(1.92*side,.95,.038,-1,43,3)
 beam(1.92*side,.895,.011,-1,43,4)
 for y in [.37,.58,.76]:beam(1.92*side,y,.006,-1,43,3)
def fish(x,y,z,r,v,phase,tier):
 # tapered trunk, caudal peduncle, forked tail and paired stabilizers
 def pt(u,h,w,n):
  return ((x+copysign(1,v)*r*u,y+r*h,z+w*r),n,(tier,u,v,phase))
 def at(u,j):
  w=j*tau/7
  g=max(0,1-u*u)**.57*(.75+.34*u)
  return pt(u,.34*g*cos(w),.165*g*sin(w),(u*.39,cos(w)*.72,sin(w)))
 for u,b in [(-.96,-.72),(-.72,-.3),(-.3,.27),(.27,.7),(.7,1)]:
  for j in range(7):panel(at(u,j),at(b,j),at(b,j+1),at(u,j+1))
 for s in [-1,1]:
  for u,h in [(-.77,0),(-1.47,.39),(-1.22,0),(-.47,.14),(-.56,.42),(.34,.18)]:V(*pt(u,h*s,0,(0,.2,1)))
for X,Y,Z,direction,count in [(-3,5.88,15.3,1,80),(1.2,5.7,19,-1,112),(-6.1,2.33,10,1,24),(5.85,2.3,11,-1,28),(-5.7,2.92,6,1,13),(4.6,3.28,6.6,-1,11)]:
 for j in range(count):
  x=rnd.gauss(0,2 if count>40 else .62)
  y=max(4.22 if count>40 else 1,Y+.43*sin(x)+rnd.gauss(0,.4))
  fish(X+x,y,Z+R(-1.75,1.75),R(.081,.22),direction*R(.35,.72) if count>40 else direction*R(.08,.24),R(0,tau),5 if count>40 else 6)
# rocky ledges, crevices
for side in [-1,1]:
 for j in range(136):
  x=R(3.32,11);z=R(-1,31);r=R(.34,1.84);y=R(-1.4,-.36)
  h=(.69+.132*x+.55*cos(z*.85+side*1.9))*r
  a=R(0,12)
  def rock(i,k):
   l=i*pi/12;w=k*pi/9
   f=1+sin(l)*(.135*sin(4*l+3*w+a)+.086*cos(l*13+w*4))+.043*cos(l*7+a)
   u,v,t=sin(l)*cos(w),cos(l),sin(l)*sin(w)
   return ((side*(x+u*f*min(r,x-2.55)*.78),y+v*f*h,z+t*r*f),(side*u,v*.7,t),(7,a,u,v))
  for i in range(6):
   for k in range(18):panel(rock(i,k),rock(i+1,k),rock(i+1,k+1),rock(i,k+1))
# branching sea fans
for side in [-1,1]:
 for j in range(31):
  x=side*R(3.06,4.28);z=R(0,22);h=R(.44,1.14)
  def branch(o,theta,L,w,level):
   b=(o[0]+L*sin(theta)*.44,o[1]+L*cos(theta),o[2]+L*sin(theta))
   def cc(i,t):
    a=tau*i/4
    return ((b[0]+w*cos(a) if t else o[0]+w*cos(a), (b[1] if t else o[1])-w*sin(a)*sin(theta),(b[2] if t else o[2])+w*sin(a)*cos(theta)),(cos(a),-sin(a)*sin(theta),sin(a)*cos(theta)),(8,h,level,t))
   for i in range(4):panel(cc(i,0),cc(i+1,0),cc(i+1,1),cc(i,1))
   if level:
    for f in [-1,1]:branch(b,theta+f*R(.27,.72),L*R(.49,.77),w*.74,level-1)
  branch((x,-.27,z),R(-.37,.37),h*.51,.069,6)
out.close()
