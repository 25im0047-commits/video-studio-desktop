#pragma once
// Continuous geometry for a camera moving through real spaces. Metres, +Y up.
// Pair with studio-detail.h. Feed the triangles into the existing .mesh stream.
// stroke(file, {{{0,0,0},.12},{{.12,.5,0},.1},{{.4,.8,.01},.04}}, 16, 0, 1.6);
// leaf(file, {0,0,0}, {.09,.14,.1}, {1,0,0}, .032, .13, 7, 1);
// Sample your own curve first. Sink open ends into a joint or the ground.
// Rotate leaves around the stem. Use the missing gaps, not a regular grid.
// normal.w is a free bending weight for leaves. Keep it out of the UVs.
// In project(Vertex v...) move the tip by e.g. wind * v.normal.w before
// computing world position and the shadow. Hard structures carry weight 0.
#include "studio-detail.h"
namespace studio {
struct Knot { Point centre; float radius; };
namespace curves {
inline Point sub(Point p,Point q){return {p[0]-q[0],p[1]-q[1],p[2]-q[2]};}
inline Point add(Point p,Point q){return {p[0]+q[0],p[1]+q[1],p[2]+q[2]};}
inline Point mul(Point p,float a){return {p[0]*a,p[1]*a,p[2]*a};}
inline float dot(Point p,Point q){return p[0]*q[0]+p[1]*q[1]+p[2]*q[2];}
inline Point cross(Point p,Point q){
    return {p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0]};
}
inline float length(Point p){return std::sqrt(dot(p,p));}
inline Point unit(Point p){
    float d=length(p);
    if(!std::isfinite(d)||d<1e-10f)throw std::invalid_argument("Coincident or invalid curve points");
    return mul(p,1.f/d);
}
using RenderPoint=std::array<float,12>;
inline RenderPoint vertex(Point p,Point n,float bend,int slot,float u,float v){
    return {p[0],p[1],p[2],1,n[0],n[1],n[2],bend,32.f+slot,u,v,1};
}
inline void triangle(FILE* out,const RenderPoint& a,const RenderPoint& b,const RenderPoint& c){
    for(const auto* p:{&a,&b,&c})
        if(std::fwrite(p->data(),sizeof(float),12,out)!=12)throw std::runtime_error("Could not write mesh");
}
inline bool finite(Point p){
    return std::isfinite(p[0])&&std::isfinite(p[1])&&std::isfinite(p[2]);
}
} // namespace curves

// A radius per centre sample accommodates tapered roots or a column profile.
// Use close samples at an elbow instead of overlapping separate cylinders.
// Parallel transport keeps the rings from flipping when the tangent is vertical.
inline void stroke(FILE* file,const std::vector<Knot>& path,int sides,int slot,float uvMetres){
    using namespace curves;
    int rows=int(path.size());
    if(!file||rows<2||rows>4096||sides<3||sides>64||slot<0||slot>7||
       !std::isfinite(uvMetres)||uvMetres<=0)throw std::invalid_argument("Invalid curve budget, slot or UV scale");
    std::vector<Point> radial(rows*sides),positions(rows*sides);
    std::vector<float> distance(rows,0);
    Point u{},previous{};
    for(int i=0;i<rows;i++){
        Point p=path[i].centre;
        if(!finite(p)||!(path[i].radius>0)||!std::isfinite(path[i].radius))
            throw std::invalid_argument("A knot needs a finite centre and positive radius");
        Point tangent{};
        if(i){
            Point d=sub(p,path[i-1].centre);
            distance[i]=distance[i-1]+length(d);
            tangent=unit(d);
        }
        if(i+1<rows)tangent=add(tangent,unit(sub(path[i+1].centre,p)));
        tangent=unit(tangent);
        if(!i){
            Point up=std::abs(tangent[1])<.90f?Point{0,1,0}:Point{0,0,1};
            u=unit(cross(up,tangent));
        }else{
            Point axis=cross(previous,tangent);
            float d=1.f+dot(previous,tangent);
            if(d<1e-4f)throw std::invalid_argument("Subdivide the turn before building the curve");
            Point r=cross(axis,u);
            u=add(add(u,r),mul(cross(axis,r),1.f/d));
            u=unit(sub(u,mul(tangent,dot(tangent,u))));
        }
        Point v=cross(tangent,u);
        for(int j=0;j<sides;j++){
            float angle=6.28318530718f*j/sides;
            int k=i*sides+j;
            radial[k]=add(mul(u,std::cos(angle)),mul(v,std::sin(angle)));
            positions[k]=add(p,mul(radial[k],path[i].radius));
        }
        previous=tangent;
    }
    int repeats=std::max(1,int(std::min(4096.f,std::round(6.2831853f*path[0].radius/uvMetres))));
    std::vector<RenderPoint> current(sides+1),last(sides+1);
    for(int i=0;i<rows;i++){
        for(int j=0;j<=sides;j++){
            int s=j%sides,k=i*sides+s;
            Point along=sub(positions[std::min(rows-1,i+1)*sides+s],positions[std::max(0,i-1)*sides+s]);
            Point around=sub(positions[i*sides+(s+1)%sides],positions[i*sides+(s+sides-1)%sides]);
            Point n=unit(cross(around,along));
            if(dot(n,radial[k])<=0)throw std::invalid_argument("Bend too tight for the radius");
            current[j]=vertex(positions[k],n,0,slot,float(j*repeats)/sides,distance[i]/uvMetres);
            if(i&&j){
                triangle(file,last[j-1],last[j],current[j]);
                triangle(file,current[j],current[j-1],last[j-1]);
            }
        }
        std::swap(current,last);
    }
}

// Blade or leaf with two curved halves. The guide sets width direction.
// Orient the front face using cross(width, tip - base). halfWidth is measured
// in metres, curl as a fraction of leaf length. No alpha cards are required.
inline void leaf(FILE* file,Point base,Point tip,Point guide,float halfWidth,float curl,
                 int segments,int slot){
    using namespace curves;
    if(!file||!finite(base)||!finite(tip)||!finite(guide)||!std::isfinite(halfWidth)||halfWidth<=0||
       !std::isfinite(curl)||segments<3||segments>32||slot<0||slot>7)
        throw std::invalid_argument("Invalid leaf profile");
    Point delta=sub(tip,base),along=unit(delta);
    Point side=unit(sub(guide,mul(along,dot(guide,along))));
    Point normal=cross(side,along);
    float len=length(delta);
    std::array<RenderPoint,3> last{};
    for(int i=0;i<=segments;i++){
        float t=float(i)/segments;
        float width=(i==0||i==segments)?0:halfWidth*std::sin(3.14159265f*std::pow(t,.71f));
        Point mid=add(add(base,mul(delta,t)),mul(normal,curl*len*4*t*(1-t)));
        Point spine=unit(add(along,mul(normal,4*curl*(1-2*t))));
        std::array<RenderPoint,3> row{};
        for(int s=-1;s<=1;s++){
            Point n=unit(cross(sub(side,mul(normal,.3f*s)),spine));
            Point p=s?add(mid,mul(sub(mul(side,float(s)),mul(normal,.3f)),width)):mid;
            row[s+1]=vertex(p,n,t*t,slot,.5f+.5f*s,1-t);
        }
        if(i)for(int j=0;j<2;j++){
            if(i>1)triangle(file,last[j],last[j+1],row[j+1]);
            if(i<segments)triangle(file,row[j+1],row[j],last[j]);
        }
        last=row;
    }
}
} // namespace studio
