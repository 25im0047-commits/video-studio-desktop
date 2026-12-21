// Included by studio-metal.mm when present. Texture indices 2..25, buffer 2.
// clang++ ... -framework MetalKit -framework Metal -framework Foundation
#import <MetalKit/MetalKit.h>
#include <sys/stat.h>
#import <ImageIO/ImageIO.h>
static const char* materialsMSL=R"MSL(
#define STUDIO_MATERIALS array<texture2d<float>,24> maps, constant float4* params
#define STUDIO_BIND array<texture2d<float>,24> maps [[texture(2)]], constant float4* params [[buffer(2)]]
struct Finish { float3 color, normal; float roughness, metal; };
// World-space derivative frame, also works for transformed UVs and mirrored islands.
// Return linear reflectance, perturbed world normal, perceptual roughness and metalness.
Finish sampleFinish(STUDIO_MATERIALS, uint slot,float2 uv,float3 p,float3 N) {
 constexpr sampler tr(coord::normalized,address::repeat,filter::linear,mip_filter::linear,max_anisotropy(4));
 slot=min(slot,7u); uint i=slot*3; float4 k=params[slot];
 float4 tint=params[8+slot]; float2 factors=params[16+slot].xy;
 float4 c=maps[i].sample(tr,uv);
 if(c.a*tint.a<k.z) discard_fragment();
 float3 tangentN=maps[i+1].sample(tr,uv).xyz*2.-1.;
 float3 arm=maps[i+2].sample(tr,uv).rgb;
 float2 u=dfdx(uv),v=dfdy(uv);
 float3 dx=cross(dfdy(p),N),dy=cross(N,dfdx(p));
 float3 T=dx*u.x+dy*v.x, B=dx*u.y+dy*v.y;
 float d=rsqrt(max(1e-20,max(dot(T,T),dot(B,B))));
 float3 normal=normalize(N*max(tangentN.z,.12)+k.x*factors.y*d*(T*tangentN.x+B*tangentN.y));
 float rough=(k.y<0.?-k.y:(k.y>.5?arm.g:arm.r))*factors.x;
 float metal=k.w<0.?arm.b*(-k.w):k.w;
 return Finish{pow(max(c.rgb,.001),float3(2.2))*tint.rgb,normal,clamp(rough,.055,1.),saturate(metal)};
}
// Single directional light with GGX / Smith visibility and Schlick Fresnel.
// V points from the surface to the camera. Light and output in linear RGB.
float3 lightFinish(Finish f,float3 V,float3 L,float3 radiance){
 float3 H=normalize(L+V);
 float nl=saturate(dot(f.normal,L)),nv=max(dot(f.normal,V),.001);
 float nh=saturate(dot(f.normal,H)),vh=saturate(dot(V,H));
 float a=f.roughness*f.roughness,a2=a*a;
 float b=nh*nh*(a2-1.)+1.;
 float D=a2/(M_PI_F*b*b+.0000001);
 float vis=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 float3 F0=mix(float3(.04),f.color,f.metal);
 float3 F=F0+(1.-F0)*pow(1.-vh,5.);
 return radiance*nl*((1.-F)*(1.-f.metal)*f.color/M_PI_F+D*vis*F);
}
)MSL";
struct SurfaceSet {
 id<MTLTexture> textures[24];
 // First 8 rows preserve the original flags, next 8 carry linear tint, then roughness and normal factors.
 float parameters[24][4]={};
 bool active=false;
 bool load(id<MTLDevice> gpu, NSString* shot) {
  NSString* list=[shot stringByAppendingString:@".surfaces.json"];
  struct stat st;
  if(lstat(list.fileSystemRepresentation,&st))return errno==ENOENT;
  if(!S_ISREG(st.st_mode)||st.st_size>65536)return false;
  NSData* data=[NSData dataWithContentsOfFile:list];
  if(!data)return false;
  NSArray *rows=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if(![rows isKindOfClass:[NSArray class]]||!rows.count||rows.count>8)return false;
  MTKTextureLoader* loader=[[MTKTextureLoader alloc] initWithDevice:gpu];
  NSDictionary *options=@{MTKTextureLoaderOptionSRGB:@NO,MTKTextureLoaderOptionGenerateMipmaps:@YES,
                           MTKTextureLoaderOptionOrigin:MTKTextureLoaderOriginTopLeft};
  uint64_t pixels=0;
  for(NSUInteger s=0;s<rows.count;s++) {
   NSDictionary* row=rows[s];
   if(![row isKindOfClass:[NSDictionary class]])return false;
   NSArray* files=row[@"maps"],*args=row[@"params"];
   if(![files isKindOfClass:[NSArray class]]||files.count!=3||
      ![args isKindOfClass:[NSArray class]]||args.count!=4)return false;
   for(int k=0;k<4;k++) {
    if(![args[k] isKindOfClass:[NSNumber class]])return false;
    parameters[s][k]=[args[k] floatValue];
   }
   NSArray* factors=row[@"factors"];
   if(factors&&(![factors isKindOfClass:[NSArray class]]||factors.count!=6))return false;
   for(int k=0;k<6;k++) {
    if(factors&&![factors[k] isKindOfClass:[NSNumber class]])return false;
    float value=factors?[factors[k] floatValue]:1.f;
    if(!std::isfinite(value)||(k<5&&(value<0||value>1)))return false;
    parameters[(k<4?8:16)+s][k%4]=value;
   }
   for(int k=0;k<3;k++) {
    NSString* f=files[k];
    if(![f isKindOfClass:[NSString class]])return false;
    if(k && !f.length){textures[s*3+k]=textures[s*3];continue;}
    if(!std::regex_match(f.UTF8String,std::regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}\\.(png|jpg|jpeg)"))||
       lstat(f.fileSystemRepresentation,&st)||!S_ISREG(st.st_mode)||st.st_size>67108864)return false;
    NSURL* url=[NSURL fileURLWithPath:f];
    auto src=CGImageSourceCreateWithURL((__bridge CFURLRef)url,nullptr);
    if(!src)return false;
    NSDictionary *meta=CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(src,0,nullptr));
    CFRelease(src);
    NSUInteger w=[meta[@"PixelWidth"] unsignedIntegerValue], h=[meta[@"PixelHeight"] unsignedIntegerValue];
    if(!w||!h||w>8192||h>8192||(pixels+=w*h)>144000000)return false;
    NSError* error=nil;
    textures[s*3+k]=[loader newTextureWithContentsOfURL:url options:options error:&error];
    if(!textures[s*3+k]){NSLog(@"texture %@ %@",f,error);return false;}
   }
  }
  for(NSUInteger j=rows.count*3;j<24;j++) textures[j]=textures[j%3];
  active=true; return true;
 }
 void bind(id<MTLRenderCommandEncoder> pass){
  if(!active)return;
  for(int j=0;j<24;j++) [pass setFragmentTexture:textures[j] atIndex:2+j];
  [pass setFragmentBytes:parameters length:sizeof(parameters) atIndex:2];
 }
};
