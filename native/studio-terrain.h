#pragma once
// Heights and spacing in metres. The caller controls the orientation and
// projection of this local height field. North is row 0 for scout downloads.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <random>
#include <stdexcept>
#include <vector>
namespace studio {
struct Terrain {
    int width, height;
    float spacing;
    std::vector<float> h;
    Terrain(int w, int rows, float metres) : width(w), height(rows), spacing(metres) {
        if (w<4 || rows<4 || w>4096 || rows>4096 || !std::isfinite(spacing) || spacing<=0)
            throw std::runtime_error("Invalid terrain bounds");
        h.resize(w*rows);
    }
    static Terrain load(const char* file) {
        std::ifstream in(file, std::ios::binary);
        uint32_t fields[3]={};
        float spacing=0;
        in.read((char*)fields,sizeof(fields));
        in.read((char*)&spacing,4);
        if (!in || fields[0]!=0x314d4544) throw std::runtime_error("Expected DEM1");
        Terrain t(fields[1],fields[2],spacing);
        in.read((char*)t.h.data(),t.h.size()*4);
        if (!in || in.peek()!=EOF || !std::all_of(t.h.begin(),t.h.end(),[](float z){
                return std::isfinite(z) && std::abs(z)<=12000;
            })) throw std::runtime_error("Invalid heights");
        return t;
    }
    float& at(int x,int y) {return h.at(y*width+x);}
    float sample(float x,float y) const {
        x=std::clamp(x,0.f,float(width-1)); y=std::clamp(y,0.f,float(height-1));
        int i=std::min(int(x),width-2), j=std::min(int(y),height-2);
        x-=i; y-=j;
        const float* p=&h[j*width+i];
        return (1-y)*(p[0]*(1-x)+p[1]*x)+y*(p[width]*(1-x)+p[width+1]*x);
    }
    // Move a droplet by about one cell per step. Capacity scales with grade
    // and water retained. Return any residue to the last cell, even at a rim.
    void erode(unsigned drops, unsigned seed=2718, float strength=.16f) {
        std::mt19937 gen(seed);
        auto random=[&](){return gen()*(1./4294967296.);};
        strength=std::clamp(strength,0.f,1.f);
        for(unsigned n=0;n<drops;n++){
            float x=1+(width-3)*random(), y=1+(height-3)*random();
            float vx=0,vy=0,load=0,volume=1;
            auto deposit=[&](float mass){
                int i=int(x), j=int(y);
                float a=x-i, b=y-j;
                at(i,j)+=mass*(1-a)*(1-b);at(i+1,j)+=mass*a*(1-b);
                at(i,j+1)+=mass*(1-a)*b;at(i+1,j+1)+=mass*a*b;
            };
            for(int k=0;k<72;k++) {
                float dx=(sample(x-1,y)-sample(x+1,y))/(2*spacing);
                float dy=(sample(x,y-1)-sample(x,y+1))/(2*spacing);
                vx=.52f*vx+dx;vy=.52f*vy+dy;
                float speed=std::hypot(vx,vy);
                if(speed<.00001f)break;
                float nx=x+vx/speed, ny=y+vy/speed;
                if(nx<1||ny<1||nx>=width-1||ny>=height-1)break;
                float fall=sample(x,y)-sample(nx,ny);
                if(fall<=0)break;
                float capacity=std::min(spacing,fall)*volume*strength;
                float delta=std::min((capacity-load)*(capacity>load?.32f:.55f),fall*.42f);
                deposit(-delta); load+=delta;
                x=nx;y=ny;volume*=.971f;
            }
            deposit(load);
        }
    }
    // Cosine-weighted sky visibility from the horizon at eight bearings.
    float sky(float x, float y, float radius) const {
        float sum=0;
        for(int i=0;i<8;i++){
            float a=i*.785398163f, peak=0;
            for(float r=1;r<=radius;r*=1.85f)
                peak=std::max(peak,(sample(x+r*std::cos(a),y+r*std::sin(a))-sample(x,y))/(r*spacing));
            sum+=1/(1+peak*peak);
        }
        return sum/8;
    }
};
}
