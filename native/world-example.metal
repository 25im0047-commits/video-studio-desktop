// A camera and lighting example for location-specific meshes. Use real
// material slots and fit studioSunSpace to the actual walking route.
// STUDIO_WORLD requires <shot>.mesh. The depth pass also sees the bed of
// the water. Do not draw a separate opaque plane at the water level.
// For dry scenes remove STUDIO_WATER. For a panorama enable
// STUDIO_ENVIRONMENT after running scene_assets.environment("sky.hdr",shot).
#define STUDIO_WORLD
#define STUDIO_WATER
// #define STUDIO_ENVIRONMENT
// #define STUDIO_ATMOSPHERE
#ifdef STUDIO_ATMOSPHERE
float3 studioAtmosphere(float3 c,float3 eye,float3 ray,float distance,float t){
 float a=studioMist(eye,ray,distance,float3(.6,.4,13),float3(4.,2.,4.),float3(.1,.27,-.14),t,.08);
 return mix(c,float3(.81,.84,.87),a);
}
#endif
StudioCamera studioCamera(float t){
 float a=.12+.06*sin(t*.61),b=-.10;
 float3 z=float3(sin(a)*cos(b),sin(b),cos(a)*cos(b)),x=float3(cos(a),0,-sin(a));
 return StudioCamera{float3(.023*sin(t*5.4),1.62+.018*sin(t*10.8),t*.87),
     float3x3(x,cross(z,x),z),.94,.04};
}
float3 studioSunDirection(float t){return normalize(float3(-.42,.7,.51));}
#ifdef STUDIO_TEXTURES
#define STUDIO_SUN
float4 studioSunSpace(float3 p,float t){
 float3 L=studioSunDirection(t), up=abs(L.y)>.99?float3(0,0,1):float3(0,1,0);
 float3 u=normalize(cross(up,L)),v=cross(L,u),q=p-float3(0,2,8);
 return float4(dot(u,q)/14.,dot(v,q)/14.,.5-dot(q,L)/52.,1.);
}
#endif
float3 studioSky(float3 ray,float t){
 return mix(float3(.86,.82,.75),float3(.23,.48,.76),smoothstep(-.04,.62,ray.y));
}
#ifdef STUDIO_ENVIRONMENT
// Substitute the actual six RGB triples returned by
// scene_assets.environment("sky.hdr",shot,sky_limit=2.4).
constant float3 dome[6]={float3(.36,.42,.57),float3(.24,.28,.35),
  float3(.39,.45,.63),float3(.12,.12,.11),float3(.38,.46,.61),float3(.16,.19,.28)};
float skyRotation(float t){return -.24+.001*t;}
float3 studioSky(float3 ray,float t,texture2d<float> hdr){
 float3 light=studioEnvironment(hdr,ray,skyRotation(t));
 return pow(light/(light+.48),float3(1./2.2));
}
#endif
float3 background(float2 uv,float t){
 StudioCamera c=studioCamera(t);
 return studioSky(normalize(c.basis*float3(uv,c.lens)),t);
}
float studioLevel(float t){return -.12;}
StudioWater studioWater(float3 p,float t){
 float shore=abs(p.x)-2.2;
 // A sheltered pool. Increase wave slope for open water. Use foam only
 // at breaking crests or downstream from an actual obstruction.
 return StudioWater{studioLevel(t),float3(1.38,.51,.42),float3(.075,.235,.256),.31,
          float2(.004,-.02),.005,0.,1.-smoothstep(-.06,.01,shore)};
}
World project(Vertex v,float t,float aspect){
 return World{studioProject(studioCamera(t),v.pos.xyz,aspect),v.pos.xyz,v.normal.xyz,v.attr};
}
#ifdef STUDIO_TEXTURES
float3 surface(World v,float t,STUDIO_MATERIALS){
#else
float3 surface(World v,float t){
#endif
 float3 n=normalize(v.normal),view=normalize(studioCamera(t).origin-v.pos);
 if(dot(n,view)<0.)n=-n;
 float3 wear=studioWeather(v.pos,n,.36,v.pos.y+.1,.77);
 float3 color=mix(float3(.38,.29,.22)*(1.-.46*wear.y),float3(.076,.105,.035),wear.z);
 #ifdef STUDIO_TEXTURES
 Finish mat=Finish{color,n,.72,0.};
 if(v.attr.x>=31.5){
  mat=sampleFinish(maps,params,uint(v.attr.x-31.5),v.attr.yz,v.pos,n);
  color=mat.color;n=mat.normal;
 }
 #endif
 #ifdef STUDIO_ENVIRONMENT
 float3 light=studioIrradiance(n,skyRotation(t),dome);
 #else
 float3 light=studioHemisphere(n,float3(.46,.59,.78),float3(.18,.135,.082),.78);
 #endif
 light+=studioLamp(v.pos,n,float3(2.7,2,4),.18,float3(16,8,4),1.);
 #ifdef STUDIO_TEXTURES
 float3 c=lightFinish(mat,view,studioSunDirection(t),float3(3.7,3.35,2.94))*v.attr.w;
 c+=color*light*(1.-mat.metal);
 c*=1.-.5*wear.x;
 #else
 light+=float3(1.6,1.4,1.25)*saturate(dot(n,studioSunDirection(t)));
 float3 c=color*light*(1.-.5*wear.x);
 #endif
 return pow(c/(c+.74),float3(1./2.2));
}
