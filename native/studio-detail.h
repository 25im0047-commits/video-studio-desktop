#pragma once
// Local geometry helpers for studio-metal.mm. Metres, +Y up, yaw in radians.
// Example: studio::Detail out(stdout, 7);
// out.block({0,.16,5}, {1.3,.32,.55}, .016, 0, 1.8, .0, .5);
//          centre     full dimensions  bevel slot UV metres yaw wear
// Slots index the surfaces array. Append scans or custom geometry separately.
// A block is one member (a stone, step, slat, sill, jamb...), not a prop.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <random>
#include <stdexcept>
#include <vector>
namespace studio {
using Point = std::array<float,3>;
class Detail {
    FILE* file;
    std::mt19937 rng;
    float rand01() { return float(rng() >> 8) / 16777216.f; }
public:
    explicit Detail(FILE* target, unsigned seed=173) : file(target), rng(seed) {
        if (!target) throw std::invalid_argument("Missing mesh output");
    }
    // Faces share exact positions. Give all 12 edges and 8 corners their own
    // normals rather than rounding the entire member. Wear varies the inset at
    // each joint, inside the requested bounds. No camera-dependent deformation.
    void block(Point centre, Point size, float bevel, int slot, float metres,
               float yaw=0, float wear=0) {
        auto finite=[](float f){return std::isfinite(f);};
        if (!std::all_of(centre.begin(),centre.end(),finite) ||
            !std::all_of(size.begin(),size.end(),finite) ||
            !finite(bevel)|| !finite(metres)|| !finite(yaw)|| !finite(wear)||
            bevel<0 || slot<0 || slot>7 || metres<=0 ||
            *std::min_element(size.begin(),size.end())<=bevel*2)
            throw std::invalid_argument("Check dimensions, bevel, slot, UV scale");
        float c=std::cos(yaw),s=std::sin(yaw);
        auto turn=[=](Point p)->Point{return {p[0]*c+p[2]*s,p[1],p[2]*c-p[0]*s};};
        float baseU=rand01(),baseV=rand01();
        Point points[8][3];
        for (int i=0;i<8;i++) {
            float gap=bevel*(1.f-.8f*std::clamp(wear,0.f,1.f)*rand01());
            for(int axis=0;axis<3;axis++) for(int d=0;d<3;d++)
                points[i][axis][d]=((i>>d)&1?1.f:-1.f)*(.5f*size[d]-(d==axis?0.f:gap));
        }
        auto triangle=[&](Point a,Point b,Point d) {
            Point n{};
            for(int j=0;j<3;j++){
                int k=(j+1)%3,l=(j+2)%3;
                n[j]=(b[k]-a[k])*(d[l]-a[l])-(b[l]-a[l])*(d[k]-a[k]);
            }
            float len=std::hypot(n[0],n[1],n[2]);
            if (!(len>0)) throw std::runtime_error("Invalid bevel geometry");
            if (a[0]*n[0]+a[1]*n[1]+a[2]*n[2]<0) {std::swap(b,d);len=-len;}
            for(float& v:n)v/=len;
            int dominant=0;
            for(int j=1;j<3;j++)if(std::abs(n[j])>std::abs(n[dominant]))dominant=j;
            int u=(dominant+1)%3,v=(u+1)%3;
            if (dominant==1) std::swap(u,v);
            Point N=turn(n);
            for(auto q:{a,b,d}){
                Point p=turn(q);
                float vertex[12]={p[0]+centre[0],p[1]+centre[1],p[2]+centre[2],1,
                     N[0],N[1],N[2],0,32.f+slot,baseU+q[u]/metres,baseV-q[v]/metres,1};
                if (std::fwrite(vertex,sizeof vertex,1,file)!=1)
                    throw std::runtime_error("Could not write mesh");
            }
        };
        auto quad=[&](Point a, Point b, Point c, Point d){triangle(a,b,c);triangle(c,d,a);};
        for(int j=0;j<3;j++) {
            int k=(j+1)%3,l=(j+2)%3;
            for (int side=0;side<=1;side++) {
                int i=side<<j;
                quad(points[i][j],points[i|(1<<k)][j],points[i|(1<<k)|(1<<l)][j],points[i|(1<<l)][j]);
            }
            if(bevel>0) for(int i=0;i<8;i++)if(!(i&(1<<j))) {
                int end=i|(1<<j);
                quad(points[i][k],points[i][l],points[end][l],points[end][k]);
            }
        }
        if(bevel>0) for(auto& p:points)triangle(p[0],p[1],p[2]);
    }
};

// For vegetation, debris, gravel or small props. density(x,z) is in [0,1].
// Exclude the camera route and doorways with zero density. Sample the actual
// floor height at each returned (x,z); spacing is centre-to-centre in metres.
struct Site {float x,z;};
template<class Density>
std::vector<Site> scatter(Site low,Site high,float spacing,unsigned attempts,
                          unsigned seed,Density density) {
    double nx=std::ceil(double(high.x-low.x)/spacing),nz=std::ceil(double(high.z-low.z)/spacing);
    if (!(spacing>0 && nx>=1 && nz>=1 && nx*nz<=4000000 && attempts<=10000000))
        throw std::invalid_argument("Check scatter extent, spacing and budget");
    int w=int(nx),h=int(nz);
    std::vector<int> cells(w*h,-1),next;
    std::vector<Site> sites;
    std::mt19937 gen(seed);
    auto u=[&](){return float(gen() >> 8)/16777216.f;};
    for(unsigned i=0;i<attempts;i++){
        float x=low.x+u()*(high.x-low.x), z=low.z+u()*(high.z-low.z);
        if(!(u()<density(x,z)))continue;
        int ix=std::min(w-1,int((x-low.x)/spacing)), iz=std::min(h-1,int((z-low.z)/spacing));
        bool ok=true;
        for(int j=std::max(0,iz-1);ok && j<=std::min(iz+1,h-1);j++)
            for(int k=std::max(0,ix-1);ok && k<=std::min(ix+1,w-1);k++)
                for(int m=cells[j*w+k];m>=0;m=next[m]){
                    float dx=x-sites[m].x,dz=z-sites[m].z;
                    if(dx*dx+dz*dz<spacing*spacing){ok=false;break;}
                }
        if(!ok)continue;
        int& head=cells[iz*w+ix];
        next.push_back(head); head=int(sites.size()); sites.push_back({x,z});
    }
    return sites;
}
} // namespace studio
