// clang++ -std=c++17 -O3 -fobjc-arc -framework Foundation -framework Metal -framework MetalKit -framework ImageIO studio-metal.mm -o draw
// ./draw --check    (probe Metal before spending time on assets and modelling)
// ./draw cave 0 12 1920 1080 60 > frames.bgra
// Supply scene.metal. Use #if defined(SHOT_cave) for individual shots. No headers needed.
// Implement float3 background(float2 uv,float time) in sRGB. uv=(pixel-center)/height, +Y up.
// For geometry, write <shot>.mesh (unindexed triangles; 3 float4 per vertex: pos, normal, attributes).
// Implement World project(Vertex v,float t,float aspect) returning clip-space p (0<=z<=w), interpolated
// world position, normal and attributes. float3 surface(World v,float t) returns final sRGB.
// With <shot>.surfaces.json use surface(World v,float t,STUDIO_MATERIALS).
// Call sampleFinish(maps,params,slot,uv,v.pos,N) and lightFinish; see studio-pbr.h.
// Optional STUDIO_SUN pass: see finish-example.metal. Reserves attr.w for visibility.
// Optional STUDIO_DISTANT_SUN adds a second, larger fixed shadow volume.
// Implement float4 studioDistantSpace(float3 p,float t) like studioSunSpace.
// Without that file the original two-argument surface is used.
// Optional STUDIO_WORLD <shot>.camera.json {"shutterSamples":2,"shutterAngle":180}
// renders several instants during one exposure. Measure first; the default is one.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <vector>
#include <regex>
#include <cmath>
#include <cstring>
#include <cstdint>
#include <sys/stat.h>
#if __has_include("studio-pbr.h")
#include "studio-pbr.h"
#endif
#if __has_include("studio-world.h")
#include "studio-world.h"
#else
static const char *studioWorldTypes="", *studioWorldFinish="";
#endif
static const char* header=R"MSL(
#include <metal_stdlib>
using namespace metal;
struct Vertex {float4 pos,normal,attr;};
struct World {float4 p [[position]];float3 pos,normal;float4 attr;};
)MSL";
static const char* screen=R"MSL(
vertex float4 vsFull(uint i [[vertex_id]]) {
 return float4(i==1?3.0:-1.0,i==2?3.0:-1.0,1,1);
}
fragment float4 fsFull(float4 p [[position]],constant float4 &r [[buffer(0)]],texture2d<float> env [[texture(0)]]) {
#ifdef STUDIO_ENVIRONMENT
 float3 view=normalize(studioCamera(r.z).basis*float3((p.xy-.5*r.xy)*float2(1,-1)/r.y,studioCamera(r.z).lens));
 if(r.w<0.)view.y=-view.y;
 return float4(studioSky(view,r.z,env),1);
#else
#ifdef STUDIO_WATER
 if(r.w<0.){
   float3 d=normalize(studioCamera(r.z).basis*float3((p.xy-.5*r.xy)*float2(1,-1)/r.y,studioCamera(r.z).lens));
   return float4(studioSky(float3(d.x,-d.y,d.z),r.z),1);
 }
#endif
 return float4(background((p.xy-.5*r.xy)*float2(1,-1)/r.y,r.z),1);
#endif
}
#ifdef HAS_MESH
vertex World vsMesh(uint i [[vertex_id]],constant float4 &r [[buffer(0)]],device const Vertex* v [[buffer(1)]]){
 return project(v[i],r.z,r.x/r.y);
}
#ifdef STUDIO_TEXTURES
#ifdef STUDIO_SUN
// project() also applies the current motion to the world position of each caster.
vertex World studioCaster(uint i [[vertex_id]],constant float4 &r [[buffer(0)]],device const Vertex* v [[buffer(1)]]){
 World w=project(v[i],r.z,r.x/r.y);
 w.p=studioSunSpace(w.pos,r.z);
 return w;
}
#ifdef STUDIO_DISTANT_SUN
vertex World studioDistantCaster(uint i [[vertex_id]],constant float4 &r [[buffer(0)]],device const Vertex* v [[buffer(1)]]){
 World w=project(v[i],r.z,r.x/r.y);
 w.p=studioDistantSpace(w.pos,r.z);
 return w;
}
#endif
fragment void studioMask(World v [[stage_in]],STUDIO_BIND) {
#ifdef STUDIO_CASTS
 if(!studioCasts(v))discard_fragment();
#endif
 if(v.attr.x>=31.5) {
  uint slot=min(uint(v.attr.x-31.5),7u);
  float threshold=params[slot].z;
  constexpr sampler linearUV(coord::normalized,address::repeat,filter::linear,mip_filter::linear);
  if(threshold>0. && maps[3*slot].sample(linearUV,v.attr.yz).a*params[slot+8].a<threshold)
   discard_fragment();
 }
}
float studioVisibility(float4 sp,float3 N,float3 L,depth2d<float> cover,float outside) {
 float2 uv=sp.xy*float2(.5,-.5)+.5;
 float margin=min(min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)),min(sp.z,1.-sp.z));
 if(margin>0.){
  constexpr sampler pc(coord::normalized,address::clamp_to_edge,filter::linear,compare_func::less_equal);
  float lit=0.,texel=1./float(cover.get_width());
  float cosine=saturate(abs(dot(normalize(N),L)));
  float slope=sqrt(max(0.,1.-cosine*cosine))/max(.05,cosine);
  float z=sp.z-texel*(.12+1.15*min(slope,3.));
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)
   lit+=cover.sample_compare(pc,uv+float2(i,j)*texel,z)/9.;
  return mix(outside,lit,smoothstep(0.,.045,margin));
 }
 return outside;
}
fragment float4 fsMesh(World v [[stage_in]],constant float4 &r [[buffer(0)]],
#ifdef STUDIO_DISTANT_SUN
 depth2d<float> distant [[texture(0)]],
#endif
 depth2d<float> cover [[texture(1)]],STUDIO_BIND) {
 float4 sp=studioSunSpace(v.pos,r.z);
 float3 L=studioSunDirection(r.z);
 float farVisibility=1.;
#ifdef STUDIO_DISTANT_SUN
 if(any(abs(sp.xy)>.909)||sp.z<.046||sp.z>.954)
    farVisibility=studioVisibility(studioDistantSpace(v.pos,r.z),v.normal,L,distant,1.);
#endif
 v.attr.w=studioVisibility(sp,v.normal,L,cover,farVisibility);
#else
fragment float4 fsMesh(World v [[stage_in]],constant float4 &r [[buffer(0)]],STUDIO_BIND) {
#endif
#ifdef STUDIO_WATER
 if(r.w<0. && v.pos.y<studioLevel(r.z))discard_fragment();
#endif
 return float4(surface(v,r.z,maps,params),1);
}
#else
fragment float4 fsMesh(World v [[stage_in]],constant float4 &r [[buffer(0)]]) {
#ifdef STUDIO_WATER
 if(r.w<0. && v.pos.y<studioLevel(r.z))discard_fragment();
#endif
 return float4(surface(v,r.z),1);
}
#endif
#endif
)MSL";
int main(int argc,char** argv){@autoreleasepool{
 if(argc==2&&std::string(argv[1])=="--check"){
   auto device=MTLCreateSystemDefaultDevice();
   if(!device||![device newCommandQueue]){NSLog(@"Metal device unavailable in this execution context");return 3;}
   puts("Metal OK");return 0;
 }
 if(argc!=7||!std::regex_match(argv[1],std::regex("[a-z][a-z0-9_]{0,39}")))return 2;
 int begin=atoi(argv[2]),count=atoi(argv[3]),w=atoi(argv[4]),h=atoi(argv[5]);double fps=atof(argv[6]);
 if(w<16||h<16||w>4096||h>4096||!(fps>0)||count<1||begin<0)return 2;
 auto gpu=MTLCreateSystemDefaultDevice();
 if(!gpu){NSLog(@"Metal device unavailable");return 3;}
 NSString* shot=[NSString stringWithUTF8String:argv[1]];
 NSString* cameraFile=[shot stringByAppendingString:@".camera.json"];
 int temporal=1; double shutter=0;
 if([[NSFileManager defaultManager] fileExistsAtPath:cameraFile]){
   struct stat st;
   if(lstat(cameraFile.fileSystemRepresentation,&st)||!S_ISREG(st.st_mode)||st.st_size>4096)return 4;
   NSData* data=[NSData dataWithContentsOfFile:cameraFile];if(!data)return 4;
   NSDictionary* cfg=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
   if(![cfg isKindOfClass:[NSDictionary class]]||![cfg[@"shutterSamples"] isKindOfClass:[NSNumber class]]||
      ![cfg[@"shutterAngle"] isKindOfClass:[NSNumber class]])return 4;
   double times=[cfg[@"shutterSamples"] doubleValue],angle=[cfg[@"shutterAngle"] doubleValue];
   if(!(angle>0&&angle<=360&&times>=1&&times<=6&&floor(times)==times))return 4;
   temporal=int(times); shutter=angle/360.;
 }
 NSString* skyFile=[shot stringByAppendingString:@".sky"];
 id<MTLTexture> sky=nil;
 if([[NSFileManager defaultManager] fileExistsAtPath:skyFile]){
   struct stat st;
   if(lstat(skyFile.fileSystemRepresentation,&st)||!S_ISREG(st.st_mode)||st.st_size!=2048*1024*8)return 4;
   NSData* hdr=[NSData dataWithContentsOfFile:skyFile options:NSDataReadingMappedIfSafe error:nil];
   if(hdr.length!=2048*1024*8)return 4;
   auto td=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA16Float width:2048 height:1024 mipmapped:NO];
   td.usage=MTLTextureUsageShaderRead;td.storageMode=MTLStorageModeShared;
   sky=[gpu newTextureWithDescriptor:td];if(!sky)return 4;
   [sky replaceRegion:MTLRegionMake2D(0,0,2048,1024) mipmapLevel:0 withBytes:hdr.bytes bytesPerRow:2048*8];
 }
 NSString* file=[shot stringByAppendingString:@".mesh"];
 NSData* raw=[NSData dataWithContentsOfFile:file options:NSDataReadingMappedIfSafe error:nil];
 if(([[NSFileManager defaultManager] fileExistsAtPath:file]&&!raw.length)||raw.length%144)return 4;
 // The mesh format stays streamable. Reuse *identical* vertices locally across
 // triangles in all passes, preserving UV seams, hard normals and triangle
 // order. A hash collision is only a missed reuse, never a different vertex.
 const size_t countVertices=raw.length/48;
 if(countVertices>UINT32_MAX)return 4;
 const bool indexMesh=countVertices>=8192;
 auto verts=raw.length?[gpu newBufferWithLength:raw.length options:MTLResourceStorageModeShared]:nil;
 if(raw.length&&!verts)return 4;
 id<MTLBuffer> indices=nil;
 if(indexMesh){
   indices=[gpu newBufferWithLength:countVertices*4 options:MTLResourceStorageModeShared];
   if(!indices)return 4;
   auto out=(uint32_t*)indices.contents;
   auto src=(const unsigned char*)raw.bytes;
   auto dst=(unsigned char*)verts.contents;
   std::vector<uint32_t> last(65536,UINT32_MAX);
   uint32_t used=0;
   for(size_t i=0;i<countVertices;i++){
     auto ptr=src+48*i;
     uint32_t p[3];std::memcpy(p,ptr,12);
     uint32_t key=(p[0]*2654435761u)^(p[1]*2246822519u)^(p[2]*3266489917u);
     auto &prev=last[key>>16];
     if(prev==UINT32_MAX||std::memcmp(dst+size_t(prev)*48,ptr,48)!=0){
       prev=used++;std::memcpy(dst+size_t(prev)*48,ptr,48);
     }
     out[i]=prev;
   }
 }else if(verts)std::memcpy(verts.contents,raw.bytes,raw.length);
 raw=nil;
 auto drawMesh=[&](id<MTLRenderCommandEncoder> enc){
   if(indices)[enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle indexCount:countVertices indexType:MTLIndexTypeUInt32 indexBuffer:indices indexBufferOffset:0];
   else [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:countVertices];
 };
 NSError* err=nil;
 NSString* text=[NSString stringWithContentsOfFile:@"scene.metal" encoding:NSUTF8StringEncoding error:&err];
 if(!text){NSLog(@"%@",err);return 5;}
#if __has_include("studio-pbr.h")
 SurfaceSet surfaces;
 if(!surfaces.load(gpu,shot)){NSLog(@"Check material files for %@",shot);return 5;}
 if(surfaces.active)text=[NSString stringWithFormat:@"#define STUDIO_TEXTURES 1\n%s\n%@",materialsMSL,text];
#endif
 const int samples=verts && [gpu supportsTextureSampleCount:4]?4:1;
 auto source=[NSString stringWithFormat:@"#define SHOT_%@ 1\n#define STUDIO_SAMPLES %d\n%@\n%s\n%s\n%@\n%s\n%s",shot,samples,verts?@"#define HAS_MESH 1":@"",header,studioWorldTypes,text,screen,studioWorldFinish];
 auto lib=[gpu newLibraryWithSource:source options:nil error:&err];
 if(!lib){NSLog(@"%@",err);return 5;}
 if(!sky&&[lib.functionNames containsObject:@"studioNeedsEnvironment"]){NSLog(@"Missing %@",skyFile);return 5;}
 auto pipeline=[&](NSString* v,NSString* f,int n,bool z=true,bool sum=false){
 auto pd=[MTLRenderPipelineDescriptor new];pd.rasterSampleCount=n;pd.vertexFunction=[lib newFunctionWithName:v];pd.fragmentFunction=[lib newFunctionWithName:f];
 pd.colorAttachments[0].pixelFormat=MTLPixelFormatBGRA8Unorm;if(z)pd.depthAttachmentPixelFormat=MTLPixelFormatDepth32Float;
 if(sum){
   auto dest=pd.colorAttachments[0];
   dest.pixelFormat=MTLPixelFormatRGBA16Float;dest.blendingEnabled=YES;
   dest.sourceRGBBlendFactor=dest.sourceAlphaBlendFactor=MTLBlendFactorOne;
   dest.destinationRGBBlendFactor=dest.destinationAlphaBlendFactor=MTLBlendFactorOne;
 }
 NSError* e=nil;auto pipeline=[gpu newRenderPipelineStateWithDescriptor:pd error:&e];if(!pipeline){NSLog(@"%@",e);exit(6);}return pipeline;};
 auto bg=pipeline(@"vsFull",@"fsFull",samples);
 id<MTLRenderPipelineState> mesh=verts?pipeline(@"vsMesh",@"fsMesh",samples):nil;
 const bool world=verts && [lib.functionNames containsObject:@"studioResolve"];
 if(temporal>1&&!world){NSLog(@"Shutter sampling requires STUDIO_WORLD and a mesh");return 5;}
 id<MTLRenderPipelineState> integrate=temporal>1?pipeline(@"vsFull",@"studioAccumulate",1,false,true):nil;
 id<MTLRenderPipelineState> expose=temporal>1?pipeline(@"vsFull",@"studioExpose",1,false):nil;
 const bool water=world && [lib.functionNames containsObject:@"studioReflect"];
 id<MTLRenderPipelineState> finish=world?pipeline(@"vsFull",@"studioResolve",1,false):nil;
 id<MTLRenderPipelineState> reflected=water?pipeline(@"studioReflect",@"fsMesh",1):nil;
 id<MTLRenderPipelineState> mirroredSky=water?pipeline(@"vsFull",@"fsFull",1):nil;
 auto target=[&](MTLPixelFormat fmt,int n,int divisor=1){
 auto td=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:fmt width:w/divisor height:h/divisor mipmapped:NO];
 if(n>1){td.textureType=MTLTextureType2DMultisample;td.sampleCount=n;}
 td.storageMode=n>1||fmt==MTLPixelFormatDepth32Float?MTLStorageModePrivate:MTLStorageModeShared;
 td.usage=world?MTLTextureUsageRenderTarget|MTLTextureUsageShaderRead:MTLTextureUsageRenderTarget;return [gpu newTextureWithDescriptor:td];};
 auto color=target(MTLPixelFormatBGRA8Unorm,1),depth=target(MTLPixelFormatDepth32Float,samples);
 auto surface=samples>1?target(MTLPixelFormatBGRA8Unorm,samples):color;
 id<MTLTexture> result=world?target(MTLPixelFormatBGRA8Unorm,1):color;
 id<MTLTexture> radiance=temporal>1?target(MTLPixelFormatRGBA16Float,1):nil;
 if(temporal>1&&!radiance)return 6;
 id<MTLTexture> mirror=water?target(MTLPixelFormatBGRA8Unorm,1,2):nil;
 id<MTLTexture> mirrorZ=water?target(MTLPixelFormatDepth32Float,1,2):nil;
 if(!surface||!result||(water&&(!mirror||!mirrorZ)))return 6;
 auto pass=[MTLRenderPassDescriptor renderPassDescriptor];
 pass.colorAttachments[0].texture=surface;if(samples>1)pass.colorAttachments[0].resolveTexture=color;
 pass.colorAttachments[0].storeAction=samples>1?MTLStoreActionMultisampleResolve:MTLStoreActionStore;
 pass.depthAttachment.texture=depth;pass.depthAttachment.loadAction=MTLLoadActionClear;pass.depthAttachment.clearDepth=1;
 if(world)pass.depthAttachment.storeAction=MTLStoreActionStore;
 auto ds=[MTLDepthStencilDescriptor new];ds.depthCompareFunction=MTLCompareFunctionLessEqual;ds.depthWriteEnabled=true;
 auto depthState=[gpu newDepthStencilStateWithDescriptor:ds];
 auto queue=[gpu newCommandQueue];if(!color||!depth||!queue||!depthState)return 6;
#if __has_include("studio-pbr.h")
 id<MTLTexture> cover[2]={nil,nil};
 id<MTLRenderPipelineState> shadow[2]={nil,nil};
 for(int level=0;level<2;level++){
  auto caster=[lib newFunctionWithName:level?@"studioDistantCaster":@"studioCaster"];
  if(!caster||!verts||!surfaces.active)break;
  auto td=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float width:2048 height:2048 mipmapped:NO];
  td.usage=MTLTextureUsageRenderTarget|MTLTextureUsageShaderRead;td.storageMode=MTLStorageModePrivate;
  cover[level]=[gpu newTextureWithDescriptor:td];
  auto pd=[MTLRenderPipelineDescriptor new];
  pd.vertexFunction=caster;pd.fragmentFunction=[lib newFunctionWithName:@"studioMask"];
  pd.depthAttachmentPixelFormat=MTLPixelFormatDepth32Float;
  shadow[level]=[gpu newRenderPipelineStateWithDescriptor:pd error:&err];
  if(!cover[level]||!shadow[level]){NSLog(@"Shadow pass failed: %@",err);return 6;}
 }
#endif
 std::vector<unsigned char> pixels(w*h*4);
 for(int i=0;i<count;i++){@autoreleasepool{
 auto cb=[queue commandBuffer];
 for(int sample=0;sample<temporal;sample++){
 double phase=shutter*((sample+.5)/temporal-.5);
 float r[4]={(float)w,(float)h,float(fmax(0.,begin+i+phase)/fps),float(begin+i)};
#if __has_include("studio-pbr.h")
 for(int level=0;level<2&&shadow[level];level++){
  auto map=[MTLRenderPassDescriptor renderPassDescriptor];map.depthAttachment.texture=cover[level];
  map.depthAttachment.loadAction=MTLLoadActionClear;map.depthAttachment.clearDepth=1;
  map.depthAttachment.storeAction=MTLStoreActionStore;
  auto enc=[cb renderCommandEncoderWithDescriptor:map];
  [enc setRenderPipelineState:shadow[level]];[enc setDepthStencilState:depthState];
  [enc setVertexBytes:r length:16 atIndex:0];[enc setVertexBuffer:verts offset:0 atIndex:1];
  surfaces.bind(enc);
  drawMesh(enc);
  [enc endEncoding];
 }
#endif
 for(int bounce=water?1:0;bounce>=0;bounce--){
 auto scene=pass;
 float frame[4]={r[0],r[1],r[2],r[3]};
 if(bounce){
   scene=[MTLRenderPassDescriptor renderPassDescriptor];
   scene.colorAttachments[0].texture=mirror;scene.colorAttachments[0].storeAction=MTLStoreActionStore;
   scene.depthAttachment.texture=mirrorZ;scene.depthAttachment.loadAction=MTLLoadActionClear;
   scene.depthAttachment.clearDepth=1;frame[0]=w/2;frame[1]=h/2;frame[3]=-1;
 }
 auto enc=[cb renderCommandEncoderWithDescriptor:scene];
 [enc setDepthStencilState:depthState];[enc setRenderPipelineState:bounce?mirroredSky:bg];[enc setFragmentBytes:frame length:16 atIndex:0];
 if(sky)[enc setFragmentTexture:sky atIndex:0];
 [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
 if(verts){
#if __has_include("studio-pbr.h")
 if(cover[0])[enc setFragmentTexture:cover[0] atIndex:1];
 if(cover[1])[enc setFragmentTexture:cover[1] atIndex:0];
 surfaces.bind(enc);
#endif
 [enc setRenderPipelineState:bounce?reflected:mesh];[enc setVertexBytes:frame length:16 atIndex:0];[enc setVertexBuffer:verts offset:0 atIndex:1];drawMesh(enc);}
 [enc endEncoding];
 }
 if(world){
   auto out=[MTLRenderPassDescriptor renderPassDescriptor];
   out.colorAttachments[0].texture=result;out.colorAttachments[0].storeAction=MTLStoreActionStore;
   auto enc=[cb renderCommandEncoderWithDescriptor:out];
   [enc setRenderPipelineState:finish];[enc setFragmentBytes:r length:16 atIndex:0];
   [enc setFragmentTexture:color atIndex:0];[enc setFragmentTexture:depth atIndex:1];
   if(water)[enc setFragmentTexture:mirror atIndex:2];
   [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];[enc endEncoding];
 }
 if(temporal>1) {
   auto gather=[MTLRenderPassDescriptor renderPassDescriptor];
   auto dest=gather.colorAttachments[0];
   dest.texture=radiance;
   dest.loadAction=sample?MTLLoadActionLoad:MTLLoadActionClear;
   dest.clearColor=MTLClearColorMake(0,0,0,0);dest.storeAction=MTLStoreActionStore;
   auto enc=[cb renderCommandEncoderWithDescriptor:gather];
   [enc setRenderPipelineState:integrate];[enc setFragmentTexture:result atIndex:0];
   [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];[enc endEncoding];
 }
 }
 if(temporal>1){
   auto out=[MTLRenderPassDescriptor renderPassDescriptor];
   out.colorAttachments[0].texture=result;out.colorAttachments[0].storeAction=MTLStoreActionStore;
   auto enc=[cb renderCommandEncoderWithDescriptor:out];
   [enc setRenderPipelineState:expose];[enc setFragmentTexture:radiance atIndex:0];
   [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];[enc endEncoding];
 }
 [cb commit];[cb waitUntilCompleted];
 if(!cb||cb.error){NSLog(@"%@",cb.error);return 7;}
 [result getBytes:pixels.data() bytesPerRow:w*4 fromRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:0];
 if(fwrite(pixels.data(),1,pixels.size(),stdout)!=pixels.size())return 8;
 }}
 return fflush(stdout)?8:0;
}}
