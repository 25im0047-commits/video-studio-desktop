#pragma once
// Shared Metal functions. Opt in via #define STUDIO_WORLD in scene.metal.
// All camera quantities and water parameters use metres, seconds and radians.
static const char* studioWorldTypes=R"MSL(
struct StudioCamera {float3 origin; float3x3 basis; float lens; float nearZ;};
float3 studioEnvironment(texture2d<float> sky,float3 ray,float rotation){
 constexpr sampler sphere(coord::normalized,s_address::repeat,t_address::clamp_to_edge,filter::linear);
 float2 uv=float2(.5+(atan2(ray.x,ray.z)+rotation)/(2.*M_PI_F),.5-asin(clamp(ray.y,-1.,1.))/M_PI_F);
 return sky.sample(sphere,uv).rgb;
}
float4 studioProject(StudioCamera c, float3 p, float aspect){
 float3 q=(p-c.origin)*c.basis;
 // The framebuffer spans two NDC units. Lens is focal length / image height.
 return float4(2.*q.x*c.lens/aspect,2.*q.y*c.lens,q.z-c.nearZ,q.z);
}
float2 studioHash(float2 p){
 float3 q=fract(p.xyx*float3(.1031,.11369,.13787));
 q+=dot(q,q.yzx+19.19);return fract((q.xx+q.yz)*q.zy);
}
float studioNoise(float2 uv){
 float2 p=floor(uv),f=fract(uv);f=f*f*(3.-2.*f);
 return mix(mix(studioHash(p).x,studioHash(p+float2(1,0)).x,f.x),
            mix(studioHash(p+float2(0,1)).x,studioHash(p+1.).x,f.x),f.y);
}
// Eroded porous masonry. Avoid equal staining across sill, joint and shelter.
// x is retained moisture, y is mineral run/staining and z is lichen coverage.
float3 studioWeather(float3 p,float3 N,float shelter,float groundDistance,float age){
 float2 q=p.xz+float2(1.1,-.36)*p.y;
 float patch=.64*studioNoise(q*.83)+.25*studioNoise(q*4.5)+.11*studioNoise(q*17.);
 float drip=studioNoise(float2(dot(p.xz,float2(3.73,4.91))+.27*patch,p.y*.34));
 float damp=saturate(.74*exp(-1.8*max(0.,groundDistance))+.35*max(0.,N.y)+.23*shelter+.29*patch);
 float streak=smoothstep(.48,.86,drip*.65+patch*.35)*(1.-abs(N.y));
 return saturate(age*float3(damp,streak,smoothstep(.68,.96,patch+.44*damp+.2*streak)));
}
// Inverse square local source, finite radius. Supply visibility from a light
// map, analytic occluder or a secondary shadow pass, never a screen mask.
float3 studioLamp(float3 p,float3 N,float3 point,float radius,float3 power,float visible){
 float3 l=point-p;float d=max(1e-5,dot(l,l));
 return visible*saturate(dot(N,l*rsqrt(d)))*power/(d+radius*radius);
}
float3 studioHemisphere(float3 n,float3 zenith,float3 ground,float skyVisibility){
 return mix(ground,zenith,.5+.5*n.y)*saturate(skyVisibility);
}
// Supply the six cosine-weighted radiances from scene_assets.environment.
// Sky rotation is the same azimuth used for the visible environment. Limit
// solar radiance in the supplied light when adding a separate direct light.
float3 studioIrradiance(float3 n,float azimuth,constant float3 *light){
 float s=sin(azimuth),c=cos(azimuth);
 float3 a=float3(n.x*c+n.z*s,n.y,n.z*c-n.x*s);
 float3 w=a*a;
 return light[a.x<0.?1:0]*w.x+light[a.y<0.?3:2]*w.y+light[a.z<0.?5:4]*w.z;
}
// Localised, moving mist or spray. Integrate only the visible segment of
// an ellipsoid, clipped by scene depth. velocity is in metres per second.
float studioMist(float3 eye,float3 ray,float distance,float3 center,float3 radii,
                 float3 velocity,float t,float extinction){
 float3 inv=1./max(.0001,radii);
 float3 a=(eye-center)*inv,b=ray*inv;
 float dd=dot(b,b),mid=-dot(a,b)/dd;
 float3 closest=a+b*mid;
 float half2=(1.-dot(closest,closest))/dd;
 if(half2<=0.)return 0.;
 float start=max(0.,mid-sqrt(half2)),end=min(distance,mid+sqrt(half2));
 if(start>=end)return 0.;
 float step=(end-start)/9.,depth=0.;
 for(int i=0;i<9;i++){
  float3 p=eye+ray*(start+step*(i+.5))-center;
  float3 d=p*inv;
  float density=saturate(1.-dot(d,d));
  float3 q=p-velocity*t;
  float2 u=q.xy+float2(.34,-.53)*q.z;
  float cloud=.64*studioNoise(u*.47)+.27*studioNoise(u*1.17+t*.22)
                +.09*studioNoise(u*3.58-t*.31);
  depth+=density*density*(.12+cloud*cloud*3.1);
 }
 return 1.-exp(-depth*step*max(.0,extinction));
}
struct StudioWater {
 float level; float3 absorption; float3 scatter; float roughness;
 float2 current; float amplitude; float foam; float coverage;
};
// Sum travelling waves and turbulence. Attenuate subpixel frequencies as
// the footprint grows so distant reflections stay stable during movement.
float2 studioWaves(float2 p,float t,float footprint){
 // Irregular long swells remain visible when individual ripples become
 // subpixel. Vary the phase continuously in world space, never per frame.
 float2 swell=p*.064+float2(-.042,.037)*t;
 float2 wind=float2(studioNoise(swell),studioNoise(swell.yx+15.7))-.5;
 float2 gust=p*.014+float2(.014,-.022)*t;
 float2 grad=1.2*wind+float2(studioNoise(gust),studioNoise(gust.yx-8.6))-.5;
 float k=.91;
 for(int j=0;j<8;j++){
   float az=.83+j*2.399963+sin(j*12.481)*.6;
   float2 d=float2(cos(az),sin(az));
   float f=k*dot(d,p)+dot(wind,d)*6.-t*sqrt(9.81*k)+j*32.57;
   grad+=d*(sin(f)+.23*sin(2.*f))*(1.-smoothstep(.12,1.47,k*footprint));
   k*=1.93;
 }
 return grad;
}
)MSL";

static const char* studioWorldFinish=R"MSL(
#ifdef STUDIO_ENVIRONMENT
kernel void studioNeedsEnvironment(uint i [[thread_position_in_grid]]){}
#endif
#if defined(STUDIO_WORLD) && defined(HAS_MESH)
// Integrate sub-frame radiance from independent geometry and shadow passes.
// No previous-frame blending or reprojection across cuts or disocclusions.
fragment float4 studioAccumulate(float4 p [[position]], texture2d<float> frame [[texture(0)]]) {
 float3 c=frame.read(uint2(p.xy)).rgb;
 return float4(pow(c,float3(2.2)),1.);
}
fragment float4 studioExpose(float4 p [[position]], texture2d<float> sum [[texture(0)]]) {
 float4 accumulated=sum.read(uint2(p.xy));
 return float4(pow(accumulated.rgb/max(1.,accumulated.a),float3(1./2.2)),1.);
}
#ifdef STUDIO_WATER
vertex World studioReflect(uint i [[vertex_id]],constant float4 &r [[buffer(0)]],device const Vertex* v [[buffer(1)]]){
 World w=project(v[i],r.z,r.x/r.y);
 float3 mirror=w.pos;mirror.y=2.*studioLevel(r.z)-mirror.y;
 w.p=studioProject(studioCamera(r.z),mirror,r.x/r.y);
 return w;
}
#endif
#if STUDIO_SAMPLES > 1
#define STUDIO_DEPTH depth2d_ms<float,access::read>
float studioZ(STUDIO_DEPTH z,uint2 p,float nearZ){return nearZ/max(.0000001,1.-z.read(p,0));}
#else
#define STUDIO_DEPTH depth2d<float,access::read>
float studioZ(STUDIO_DEPTH z,uint2 p,float nearZ){return nearZ/max(.0000001,1.-z.read(p));}
#endif
// Symmetric horizon samples compensate sloping surfaces. Accumulate
// short-range diffuse colour transfer only from depth-connected neighbours.
float3 studioIndirect(float3 rgb,float z,float nearZ,float2 p,float2 size,float lens,
 texture2d<float> source,STUDIO_DEPTH depth){
 if(z>140.)return rgb;
 float pixels=lens*size.y/z;
 float2 axis=float2(.965926,.258819);
 float occlusion=0.,weight=0.; float3 light=0.;
 for(int i=0;i<12;i++){
  float r=clamp(pixels*(.021+.0031*i*i),2.,size.y*.062);
  float2 v=r*axis;
  axis=float2(.39875*axis.x-.91706*axis.y,.91706*axis.x+.39875*axis.y);
  uint2 a=uint2(clamp(p+v,0.,size-1.)),b=uint2(clamp(p-v,0.,size-1.));
  float2 dz=z-float2(studioZ(depth,a,nearZ),studioZ(depth,b,nearZ));
  float2 u=dz/(r/pixels);
  float2 fall=(1.-smoothstep(2.5,7.,abs(u)))*(1.-smoothstep(.48,1.7,abs(dz)));
  float2 angle=(u*rsqrt(1.+u*u))*fall;
  float amount=max(0.,angle.x+angle.y-.085);
  occlusion+=amount;
  float3 neighbour=source.read(angle.x>angle.y?a:b).rgb;
  light+=neighbour*neighbour*amount;
  weight+=amount;
 }
 float ao=min(.66,occlusion*.064)*(1.-smoothstep(44.,140.,z));
 float3 bounce=light/max(weight,.001);
 return rgb*sqrt(1.-ao)+.23*ao*bounce*sqrt(max(.0,rgb));
}
fragment float4 studioResolve(float4 p [[position]],constant float4 &r [[buffer(0)]],
 texture2d<float> source [[texture(0)]],STUDIO_DEPTH depth [[texture(1)]],
 texture2d<float> mirror [[texture(2)]]){
 float2 uv=p.xy/r.xy;
 StudioCamera cam=studioCamera(r.z);
 float3 ray=cam.basis*float3((p.xy-r.xy*.5)*float2(1.,-1.)/(r.y*cam.lens),1.);
 float3 dir=normalize(ray);
 float z=studioZ(depth,uint2(p.xy),cam.nearZ);
 float3 col=studioIndirect(source.read(uint2(p.xy)).rgb,z,cam.nearZ,p.xy,r.xy,cam.lens,source,depth);
 float dist=z*length(ray);
 #ifdef STUDIO_WATER
 float level=studioLevel(r.z);
 float path=(level-cam.origin.y)/min(dir.y,-.00001);
 if(dir.y<-.00001 && path>0. && path<dist){
  float3 hit=cam.origin+dir*path;
  StudioWater w=studioWater(hit,r.z);
  if(w.coverage>0.){
   float footprint=path/(cam.lens*r.y*sqrt(max(.023,-dir.y)));
   float2 q=hit.xz-w.current*r.z;
   float2 g=studioWaves(q,r.z,footprint)*w.amplitude;
   float3 normal=normalize(float3(g.x,1.,g.y));
   float nv=saturate(dot(-dir,normal));
   float fresnel=.0204+.9796*pow(1.-nv,5.);
   float thickness=clamp((dist-path)*max(.14,-dir.y),0.,180.);
   float2 bend=float2(dot(normal-float3(0,1,0),cam.basis[0]),dot(normal-float3(0,1,0),cam.basis[2]));
   float2 shift=bend*min(.055,thickness/max(path,.05)*.36);
   float2 duv=clamp(uv+shift,0.,1.);
   uint2 look=uint2(min(duv*r.xy,r.xy-1.));
   float3 dray=cam.basis*float3((duv-.5)*float2(r.x/r.y,-1.)/cam.lens,1.);
   float bottom=cam.origin.y+dray.y*studioZ(depth,look,cam.nearZ);
   constexpr sampler lin(coord::normalized,filter::linear,address::clamp_to_edge);
   float3 base=bottom<level?source.sample(lin,duv).rgb:col;
   float3 transmission=exp(-max(w.absorption,.001)*thickness/max(.55,nv));
   float3 under=mix(w.scatter*w.scatter,base*base,transmission);
   float2 m=uv+bend*float2(.115,.22)*(.42+w.roughness);
   float3 gloss=mirror.sample(lin,m).rgb;
   float2 blur=float2(.002,.009)*w.roughness;
   gloss=.4*gloss+.2*(mirror.sample(lin,m+blur).rgb+mirror.sample(lin,m-blur).rgb);
   gloss+=.1*(mirror.sample(lin,m+blur*float2(-1.4,2.2)).rgb+mirror.sample(lin,m-blur*float2(-1.4,2.2)).rgb);
   float3 water=mix(under,gloss*gloss,fresnel);
   float sun=saturate(dot(reflect(dir,normal),studioSunDirection(r.z)));
   water+=float3(1.,.91,.72)*pow(sun,mix(1800.,100.,w.roughness))*.9;
   float2 eddy=float2(studioNoise(q*1.8),studioNoise(q.yx*1.6+r.z*.22))-.5;
   float2 sheet=q+.26*eddy;
   float lace=.5+(.53*studioNoise(sheet*3.1)+.29*studioNoise(sheet*10.+r.z*.46)+
      .18*studioNoise(sheet*23.)-.5)*(1.-smoothstep(.012,.45,footprint));
   float foam=smoothstep(.61,.83,lace+.52*w.foam+.23*(1.-smoothstep(.0,.24,thickness)));
   water=mix(water,float3(.71,.83,.82)*(.55+.55*lace),foam*saturate(w.foam*2.));
   col=mix(col,sqrt(max(.0,water)),saturate(w.coverage));
   if(w.coverage>.5)dist=path;
  }
 }
 #endif
 #ifdef STUDIO_ATMOSPHERE
 col=studioAtmosphere(col,cam.origin,dir,dist,r.z);
 #endif
 // Dither after composition. No animated pixel noise or moving geometry.
 return float4(col+(studioHash(p.xy).x-.5)/255.,1.);
}
#endif
)MSL";
