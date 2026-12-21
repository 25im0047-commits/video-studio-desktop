// Example material function for studio-metal.mm. Adapt the actual geometry, camera,
// incident light, indirect light, shadows and local reflections to the location.
// Link MetalKit and ImageIO. Only use this function under #ifdef STUDIO_TEXTURES.
// To project a tiled scan onto organic surfaces use three world-aligned planes.
#ifdef STUDIO_TEXTURES
// Directional light and moving, alpha-tested geometry shadows. Shadow bounds
// are world-space metres. Fit to the path, not to individual camera frames.
#define STUDIO_SUN
float3 studioSunDirection(float time){return normalize(float3(-.63,.74,-.30));}
float4 studioSunSpace(float3 p,float time) {
 float3 L=studioSunDirection(time);
 float3 up=abs(L.y)>.99?float3(0,0,1):float3(0,1,0);
 float3 u=normalize(cross(up,L)),v=cross(L,u);
 float3 q=p-float3(0,2,6);
 return float4(dot(u,q)/10.,dot(v,q)/10.,.5-dot(q,L)/40.,1.);
}
Finish projectScan(STUDIO_MATERIALS, uint slot, float3 p, float3 N, float metres) {
 float3 w=pow(abs(N),float3(4.));
 w/=max(dot(w,float3(1.)),.00001);
 float3 q=p/metres;
 Finish a=sampleFinish(maps,params,slot,q.zy,p,N);
 Finish b=sampleFinish(maps,params,slot,q.xz,p,N);
 Finish c=sampleFinish(maps,params,slot,q.xy,p,N);
 return Finish{a.color*w.x+b.color*w.y+c.color*w.z,
               normalize(a.normal*w.x+b.normal*w.y+c.normal*w.z),
               dot(w,float3(a.roughness,b.roughness,c.roughness)),a.metal};
}
float3 surface(World v,float time, STUDIO_MATERIALS) {
 float3 N=normalize(v.normal), V=normalize(eye(time)-v.pos);
 if(dot(N,V)<0.) N=-N;
 // Procedural triangles below attr.x=32 have a projection scale in metres;
 // imported instances pass 32+slot and UV in attr.yz. Preserve attr in project().
 Finish mat;
 if(v.attr.x>=31.5)mat=sampleFinish(maps,params,uint(v.attr.x-31.5),v.attr.yz,v.pos,N);
 else mat=projectScan(maps,params,0,v.pos,N,2.);
 float3 sun=studioSunDirection(time);
 float3 direct=lightFinish(mat,V,sun,float3(3.2,2.64,1.95))*v.attr.w;
 float3 sky=mix(float3(.098,.069,.044),float3(.35,.44,.52),.5+.5*mat.normal.y);
 float3 indirect=mat.color*sky*(1.-mat.metal);
 float3 reflected=reflect(-V,mat.normal);
 indirect+=mix(float3(.04),mat.color,mat.metal)*(.5+.5*reflected.y)*sky;
 float3 radiance=direct+indirect;
 return pow(radiance/(radiance+.88),float3(1./2.2));
}
#endif
