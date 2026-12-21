#import <Vision/Vision.h>
#import <CoreML/CoreML.h>
#import <ImageIO/ImageIO.h>
#include <algorithm>
#include <cstdio>
#include <vector>
using namespace std;
int main(int argc,char **argv) {
 @autoreleasepool {
    if(argc!=3&&argc!=4) return 2;
    auto url=[](const char *file){return (__bridge CFURLRef)[NSURL fileURLWithPath:[NSString stringWithUTF8String:file]];};
    auto source=CGImageSourceCreateWithURL(url(argv[1]),nullptr);
    if(!source)return 2;
    auto image=CGImageSourceCreateThumbnailAtIndex(source,0,(__bridge CFDictionaryRef)@{
        (__bridge NSString*)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
        (__bridge NSString*)kCGImageSourceCreateThumbnailWithTransform:@YES,
        (__bridge NSString*)kCGImageSourceThumbnailMaxPixelSize:@2400 });
    if(!image)return 2;
    int w=CGImageGetWidth(image),h=CGImageGetHeight(image),n=w*h;
    if(w<2||h<2||w>2400||h>2400)return 2;
    auto ctx=CGBitmapContextCreate(nullptr,w,h,8,w*4,CGColorSpaceCreateWithName(kCGColorSpaceSRGB),
        (uint32_t)kCGImageAlphaPremultipliedLast | (uint32_t)kCGBitmapByteOrder32Big);
    if(!ctx)return 2;
    CGContextDrawImage(ctx,CGRectMake(0,0,w,h),image);
    auto p=(uint8_t*)CGBitmapContextGetData(ctx);
    const char *mode="frame";
    int clear=0, sweepLight=-1;
    // Measure the actual negative space before foreground segmentation. A flat
    // margin can carry type while retaining the original light and shadows.
    double sum=0,squares=0; int samplesLeft=0;
    for(int y=h/5;y<4*h/5;y+=4)for(int x=w/40;x<w*38/100;x+=4){
      auto v=p+4*(w*y+x);
      if(v[3]<254)continue;
      double level=v[0]*.299+v[1]*.587+v[2]*.114;
      sum+=level; squares+=level*level;samplesLeft++;
    }
    if(samplesLeft>160) {
      double light=sum/samplesLeft;
      if(squares/samplesLeft-light*light<20*20 && (light<85 || light>168))
        sweepLight=round(light);
    }
    for(int i=3;i<n*4;i+=16) clear+=p[i]<12;
    if(clear>n/100){mode="alpha";sweepLight=-1;}
    else if (@available(macOS 14.0,*)) {
      auto req=[VNGenerateForegroundInstanceMaskRequest new];
      auto handler=[[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
      bool ready=min(w,h)>=96 && [handler performRequests:@[req] error:nil];
      if(!ready && min(w,h)>=96) {
        // The Neural Engine sometimes cannot allocate a compiled-model file.
        // Retry once, with the exact devices supported by this request.
        req=[VNGenerateForegroundInstanceMaskRequest new];
        auto choices=[req supportedComputeStageDevicesAndReturnError:nil];
        bool assigned=false;
        for(VNComputeStage stage in choices) {
          for(id<MLComputeDeviceProtocol> d in choices[stage]) {
            if([d isKindOfClass:MLCPUComputeDevice.class]){
              [req setComputeDevice:d forComputeStage:stage];assigned=true;break;
            }
          }
        }
        if(assigned) {
          handler=[[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
          ready=[handler performRequests:@[req] error:nil];
        }
      }
      if(ready){
        VNInstanceMaskObservation *obs=req.results.firstObject;
        auto mask=obs.allInstances.count ? [obs generateScaledMaskForImageForInstances:obs.allInstances fromRequestHandler:handler error:nil] : nullptr;
        if(mask && CVPixelBufferGetWidth(mask)==(size_t)w && CVPixelBufferGetHeight(mask)==(size_t)h &&
            CVPixelBufferGetPixelFormatType(mask)==kCVPixelFormatType_OneComponent32Float &&
            !CVPixelBufferLockBaseAddress(mask,kCVPixelBufferLock_ReadOnly)) {
          auto m=(float*)CVPixelBufferGetBaseAddress(mask);
          int row=CVPixelBufferGetBytesPerRow(mask)/4,inside=0,edge=0,uncertain=0;
          for(int y=0;y<h;y++)for(int x=0;x<w;x++){
            float v=m[y*row+x];
            inside+=v>.5; edge+=v>.5 && (!x||!y||x==w-1||y==h-1);
            uncertain+=v>.1 && v<.9;
          }
          if(inside>n/20 && inside<n*86/100 && edge<(w+h)/20 && uncertain<inside/3) {
            mode="vision";
            for(int y=0;y<h;y++)for(int x=0;x<w;x++){
              float a=fminf(1,fmaxf(0,m[y*row+x]));
              int i=4*(y*w+x);
              for(int k=i;k<i+4;k++) p[k]=roundf(p[k]*a);
            }
          }
          CVPixelBufferUnlockBaseAddress(mask,kCVPixelBufferLock_ReadOnly);
        }
        if(mask)CVPixelBufferRelease(mask);
      }
    }
    // If the system segmentation service is unavailable, accept only a single,
    // saturated sweep around all four edges. Reject patterns, low contrast, and
    // edge-touching products. Keep the original photo for ambiguous scenes.
    if(mode[0]=='f' && min(w,h)>=96) {
      double border[3]={};
      int cnt=0; double edgeLight=0; int margin=max(2,min(w,h)/35);
      for(int y=0;y<h;y+=3)for(int x=0;x<w;x+=3)if(x<margin||x>=w-margin||y<margin||y>=h-margin){
        auto v=&p[(y*w+x)*4];
        double sum=v[0]+v[1]+v[2]+1.;
        for(int i=0;i<3;i++)border[i]+=v[i]/sum;
        edgeLight+=v[0]*.299+v[1]*.587+v[2]*.114;
        cnt++;
      }
      for(auto& v:border)v/=cnt;
      const double mean=(border[0]+border[1]+border[2])/3;
      const double br=border[0]-mean,bg=border[1]-mean,bb=border[2]-mean;
      const double norm=sqrt(br*br+bg*bg+bb*bb);
      auto keyAlpha=[&](const uint8_t* v){
        const double grey=(v[0]+v[1]+v[2])/3.,vr=v[0]-grey,vg=v[1]-grey,vb=v[2]-grey;
        const double length=sqrt(vr*vr+vg*vg+vb*vb);
        const double alignment=(br*vr+bg*vg+bb*vb)/max(1.e-6,norm*length);
        const double saturation=length/max(20.,grey);
        // Compare chromatic direction, not brightness. Soft shadows on a colored
        // background retain its hue and should not become a second silhouette.
        const double dist=max({(.93-alignment)/.085,(.37-saturation)/.17,(28.-grey)/13.});
        return min(1.,max(0.,dist));
      };
      if(*max_element(border,border+3)-*min_element(border,border+3)>.30) {
        int inside=0,edge=0,uncertain=0;
        for(int y=0;y<h;y++)for(int x=0;x<w;x++){
          double a=keyAlpha(p+(y*w+x)*4);
          inside+=a>.5;
          edge+=a>.15&&(x<margin||x>=w-margin||y<margin||y>=h-margin);
          uncertain+=a>.1 && a<.9;
        }
        if(inside>n/18 && inside<n*.68 && edge==0 && uncertain<inside*.37) {
          mode="key";sweepLight=round(edgeLight/cnt);
          // Suppress isolated compression holes without closing real openings
          // such as the centre of a handle or the gap below a headband.
          vector<unsigned char> matte(n);
          for(int i=0;i<n;i++) matte[i]=round(255*keyAlpha(p+4*i));
          for(int y=0;y<h;y++)for(int x=0;x<w;x++){
            int i=y*w+x;
            auto v=p+4*i;
            double a=matte[i]/255.;
            if(x>=2 && y>=2 && x<w-2 && y<h-2) {
              int nearby=0;
              for(int j=-2;j<=2;j++)for(int k=-2;k<=2;k++)nearby+=matte[i+j*w+k];
              double average=nearby/(25.*255.);
              if(average>.84)a=max(a,average);
              else if(average<.17)a=min(a,average*.3);
              else a=.83*a+.17*average;
            }
            for(int k=0;k<4;k++)v[k]=round(v[k]*a);
          }
        }
      }
    }
    int l=w,r=0,t=h,b=0,count=0,hist[512]={},brightness=0;
    for(int y=0;y<h;y++)for(int x=0;x<w;x++){
        int i=4*(w*y+x);
        if(p[i+3]<18)continue;
        l=min(l,x);r=max(r,x);t=min(t,y);b=max(b,y);
        if(p[i+3]<164||(x+y)%4)continue;
        int a=p[i],g=p[i+1],c=p[i+2],sat=max({a,g,c})-min({a,g,c});
        hist[(a/32)*64+(g/32)*8+c/32]+=1+sat*sat/550;
        brightness+=(a*3+g*6+c)/10;count++;
    }
    if(!count||r<=l||b<=t)return 3;
    int key=max_element(hist,hist+512)-hist,pad=max(w,h)/100;
    int x0=max(0,l-pad),y0=max(0,t-pad),cw=min(w,r+pad+1)-x0,ch=min(h,b+pad+1)-y0;
    auto out=CGImageCreateWithImageInRect(CGBitmapContextCreateImage(ctx),CGRectMake(x0,y0,cw,ch));
    auto dest=CGImageDestinationCreateWithURL(url(argv[2]),CFSTR("public.png"),1,nil);
    if(!dest||!out)return 3;
    CGImageDestinationAddImage(dest,out,nil);
    if(!CGImageDestinationFinalize(dest))return 3;
    if(argc==4) {
      const double scale=min(1.,320./max(cw,ch));
      const size_t pw=max(1,(int)round(cw*scale)),ph=max(1,(int)round(ch*scale));
      auto small=CGBitmapContextCreate(nullptr,pw,ph,8,pw*4,CGColorSpaceCreateWithName(kCGColorSpaceSRGB),
        (uint32_t)kCGImageAlphaPremultipliedLast | (uint32_t)kCGBitmapByteOrder32Big);
      if(small) {
        CGContextSetInterpolationQuality(small,kCGInterpolationHigh);
        CGContextDrawImage(small,CGRectMake(0,0,pw,ph),out);
        auto thumbnail=CGBitmapContextCreateImage(small);
        auto destination=CGImageDestinationCreateWithURL(url(argv[3]),CFSTR("public.png"),1,nil);
        if(destination&&thumbnail){
          CGImageDestinationAddImage(destination,thumbnail,nil);
          CGImageDestinationFinalize(destination);
        }
      }
    }
    // Rank possible detail shots on the cropped subject. A close-up of a hollow
    // object (handles, headphones, straps) must not drift into the transparent hole.
    constexpr int grid=17;
    double feature[grid][grid]={}, coverage[grid][grid]={}, samples[grid][grid]={};
    int stride=max(1,min(cw,ch)/240);
    for(int y=0;y<ch;y+=stride)for(int x=0;x<cw;x+=stride) {
      int j=min(grid-1,grid*y/ch),i=min(grid-1,grid*x/cw);
      const auto a=&p[((y+y0)*w+x+x0)*4];
      samples[j][i]++;
      if(a[3]<190)continue;
      coverage[j][i]++;
      int contrast=0;
      auto edge=[&](const uint8_t *v){
        if(v[3]<190)return 0;
        return (abs(a[0]-v[0])+2*abs(a[1]-v[1])+abs(a[2]-v[2]))/4;
      };
      if(x>=stride)contrast+=edge(a-4*stride);
      if(y>=stride)contrast+=edge(a-4*stride*w);
      feature[j][i]+=min(80,contrast)/30.+(max({a[0],a[1],a[2]})-min({a[0],a[1],a[2]}))/520.;
    }
    double best=-1,fx=.5,fy=.5;
    for(int j=3;j<grid-3;j++)for(int i=3;i<grid-3;i++){
      double score=0;
      for(int dy=-2;dy<=2;dy++)for(int dx=-2;dx<=2;dx++){
        int sy=j+dy,sx=i+dx;
        double weight=1./(1.+dx*dx+dy*dy);
        score+=weight*(coverage[sy][sx]+feature[sy][sx])/max(1.,samples[sy][sx]);
      }
      score*=.74+.26*coverage[j][i]/max(1.,samples[j][i]);
      score-=.024*((i-8)*(i-8)+(j-8)*(j-8));
      if(score>best){best=score;fx=(i+.5)/grid;fy=(j+.5)/grid;}
    }
    // On-device hints select staging only. Never use a classification as a product claim.
    NSString *hint=@"";
    if (@available(macOS 10.15,*)) {
      auto req=[VNClassifyImageRequest new];
      auto handler=[[VNImageRequestHandler alloc] initWithCGImage:image options:@{}];
      if(min(w,h)>=96 && [handler performRequests:@[req] error:nil]){
        for(VNClassificationObservation *obs in req.results){
          if(obs.confidence<.25)break;
          NSString *label=obs.identifier.lowercaseString;
          NSDictionary *looks=@{@"headphones":@"sound",@"headphone":@"sound",@"earphone":@"sound",
            @"sofa":@"home",@"couch":@"home",@"chair":@"home",@"furniture":@"home",
            @"footwear":@"sprint",@"shoe":@"sprint",@"sneaker":@"sprint",
            @"laptop":@"desk",@"computer":@"desk",@"perfume":@"salon",@"fragrance":@"salon",
            @"food":@"table",@"fruit":@"table",@"dessert":@"table",@"bread":@"table",
            @"jewelry":@"salon",@"cosmetics":@"salon"};
          if(looks[label]){hint=looks[label];break;}
        }
      }
    }
    // Sample opaque spans in texture coordinates. Interior gaps are retained as a
    // rejection signal, so a set of products is not joined into one solid.
    printf("{\"mode\":\"%s\",\"rgb\":[%d,%d,%d],\"light\":%d,\"width\":%d,\"height\":%d,\"density\":%.3f,\"detail\":[%.3f,%.3f],\"hint\":\"%s\",\"rows\":[",
       mode,key/64*32+16,key/8%8*32+16,key%8*32+16,brightness/count,cw,ch,4.*count/(cw*ch),fx,fy,hint.UTF8String);
    for(int j=0;j<128;j++){
        int y=y0+(2*j+1)*ch/256,lo=cw,hi=0,n=0;
        for(int x=0;x<cw;x++)if(p[(w*y+x0+x)*4+3]>170){
            lo=min(lo,x);hi=x;n++;
        }
        printf("%s[%d,%d,%d]",j?",":"",lo,hi,n);
    }
    printf("]");
    if(sweepLight>=0)printf(",\"sweepLight\":%d",sweepLight);
    printf(",\"bounds\":[%.4f,%.4f,%.4f,%.4f],\"foot\":\"",double(l)/w,double(t)/h,double(r)/w,double(b)/h);
    // Lower contour for a perspective-aware contact shadow in a tabletop or room.
    for(int j=0;j<48;j++){
      int x=x0+(2*j+1)*cw/96, y=ch-1;
      while(y>=0 && p[((y+y0)*w+x)*4+3]<168)y--;
      printf("%02x",y<0?0:1+(254*y)/ch);
    }
    printf("\"}\n");
 }
}
