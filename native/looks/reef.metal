float hash2(float2 v){
 float3 p=fract(v.xyx*float3(.1031,.1030,.0973));
 p+=dot(p,p.yzx+33.33);
 return fract((p.x+p.y)*p.z);
}
float noise(float2 p){
 float2 c=floor(p),r=fract(p);r=r*r*(3.-2.*r);
 return mix(mix(hash2(c),hash2(c+float2(1,0)),r.x),mix(hash2(c+float2(0,1)),hash2(c+1.),r.x),r.y);
}
float fb(float2 p){return .52*noise(p)+.25*noise(p*2.31)+.15*noise(p*4.83)+.08*noise(p*10.2);}
float waves(float2 p,float t){
 float2 q=float2(fb(p+float2(t*.12,0)),fb(p.yx+float2(t*.09,3.9)));
 float g=noise(p*1.4+q*2.7+t*.14);
 return .26*q.y+.32*g+.27*exp(-abs(g-.59)*22.)+.17*exp(-abs(g-.58)*62.);
}
float3 eye(float t){return float3(.11*sin(t*.88)+.028*sin(t*5.31),1.59+.019*sin(t*10.62),t*.98);}
float nod(float t){return .13+.13*smoothstep(1.,4.9,t)+.035*sin(t*.89)+.003*sin(t*10.62-.23);}
float2 rot(float2 a,float t){return a*cos(t)+float2(-a.y,a.x)*sin(t);}
float3 ray(float2 uv,float t){
 float3 r=normalize(float3(uv,.93));
 r.yz=rot(r.yz,-nod(t));r.xz=rot(r.xz,.039*sin(t*.94)-.014);return r;
}
float glass(float3 e,float3 d){
 float2 a=(e.xy-float2(0,.78))/float2(1,1.14),b=d.xy/float2(1,1.14);
 float k=dot(a,b),m=dot(b,b);
 return (sqrt(k*k+(2.34*2.34-dot(a,a))*m)-k)/max(.00001,m);
}
float3 glow(float3 d,float t){
 float2 p=d.xy/(d.z+.28);
 float u=atan2(p.x+.26,.73-p.y);
 float a=noise(float2(u*20,t*.12))+.24*noise(float2(u*127,t*.3));
 float f=length((p-float2(-.26,.68))*float2(1.,1.25));
 float z=saturate(d.y*1.2+.18);
 return mix(float3(.014,.19,.268),float3(.018,.55,.68),z)+float3(.82,.99,.95)*exp(-f*3.5)+float3(.11,.31,.31)*pow(a,3.)*exp(-f*1.7);
}
float3 water(float3 d,float3 e,float t){
 float3 fog=glow(d,t);
 if(d.y>.09){
 float2 p=e.xz+d.xz*(10.5-e.y)/d.y;
 float q=waves(p*float2(.64,.84),t);
 fog+=smoothstep(.09,.68,d.y)*(q-.38)*float3(.64,.88,.87);
 }
 float depth=glass(e,d);
 float2 a=float2(atan2(d.x,d.y+.001),depth+e.z);
 float rim=pow(saturate(1.0-2.14/depth),5.);
 float ghost=abs(fract(a.y/8.4-.155)-.5);
 fog+=float3(.19,.34,.41)*(rim*.85+.11*exp(-ghost*67.));
 float2 s=e.xy+float2(.017,-.044)*t+d.xy*(22.-e.z);
 float2 grid=s*float2(4.5,5.);
 float2 id=floor(grid);
 float2 center=float2(hash2(id),hash2(id+30.))*.8+.1;
 float dotSize=length(fract(grid)-center);
 fog+=.19*exp(-dotSize*24.)*step(.68,hash2(id+6.58));
 float2 q=(e+d*depth).xy;
 float glint=exp(-abs(q.y-1.14)*7.)*smoothstep(0.,.25,d.y+.2);
 fog+=glint*float3(.029,.078,.105);
 return fog;
}
float3 background(float2 uv,float t){
 float3 e=eye(t),d=ray(uv,t);
 float depth=glass(e,d);
 float k=-e.y/min(d.y,-.0001);
 float3 p=e+d*k;
 float3 col=water(d,e,t);
 if(k<depth&&abs(p.x)<2.29){
 float x=abs(p.x);
 float2 cell=abs(fract(p.xz*float2(1.35,.79)+.5)-.5);
 float edge=max(cell.x,cell.y);
 float f=fb(p.xz*3.1);
 float gr=noise(p.xz*float2(253.,94.));
 float c=waves(p.xz*.62,t);
 float3 refl=water(d*float3(1,-1,1),e,t);
 col=float3(.043,.067,.083)*(.31+f+.6*gr+.4*c)+refl*float3(.18,.28,.32)*(.36+c+.36*gr);
 col+=float3(.19,.66,.78)*(.18+c*.6)*exp(-abs(x-1.9)*6.);
 col*=1.-.4*smoothstep(.492,.499,edge)*saturate(1.-k*.055);
 if(x>1.73)col*=.35;
 col+=float3(.0,.21,.24)*exp(-abs(x-1.78)*8.);
 if(abs(x-1.698)<.012)col+=float3(.18,.41,.47);
 col*=.85+.15*sin(p.z*.75);
 float lamp=exp(-abs(x-1.62)*6.)*(.46+.54*noise(float2(x*47.,p.z*6.)));
 col+=float3(.075,.158,.194)*lamp;
 col*=1.-.22*exp(-abs(abs(fract((p.z-1.3)/8.4)-.5)-.5)*30.);
 }
 if(abs(d.x)>.001){
 float l=(2.31-sign(d.x)*e.x)/abs(d.x);
 float3 b=e+d*l;
 if(b.y<.8&&b.y>-.13&&l<k+.8){
 float g=abs(b.y-.67);
 col=float3(.015,.043,.061)*(.6+noise(b.yz*25.)) +float3(.21,.8,1.)*(1.3*exp(-g*61.)+.11*exp(-g*9.));
 }
 }
 float s=32./max(d.z,.01);
 if(min(k,depth)>s){
 float2 q=(e+d*s).xy;
 float rim=abs(length((q-float2(0,.72))*float2(1,.9))-2.19);
 float2 door=abs(q-float2(0,1.03));
 float light=exp(-length(door)*1.2);
 col=float3(.012,.055,.081)+light*float3(.042,.12,.14)+float3(.14,.51,.6)*exp(-rim*14.);
 if(door.x<1.18&&door.y<1.14){
 col=float3(.034,.083,.095)+float3(1,.82,.61)*(.08+.15*noise(q*3.9)+.21*light);
 col+=float3(.32,.36,.35)*exp(-abs(door.y-.94)*17.);
 col*=smoothstep(.016,.038,door.x);
 }
 }
 return col*(1.-.24*dot(uv,uv))+.009*(hash2(floor(uv*1050.))-.5);
}
World project(Vertex v,float t,float aspect){
 float3 p=v.pos.xyz,n=v.normal.xyz;
 float4 a=v.attr;
 if(a.x==1){
 float span=abs(p.x);
 float beat=t*2.24-span*2.18+p.z*.32;
 p.y+=sin(beat)*span*span*.33;
 n.x-=n.y*sign(p.x)*(.66*span*sin(beat)-.71*span*span*cos(beat));
 p.x+=.043*sin(p.z*4.+t*3.)*smoothstep(.2,.78,-p.z);
 p.xz=rot(p.xz,-1.94+.14*sin(t*.78));
 n.xz=rot(n.xz,-1.94+.14*sin(t*.78));
 p*=2.49;
 p+=float3(-3.65+t*1.37,4.54+.14*cos(t*1.25),12.25-.39*t);
 }else if(a.x==5||a.x==6){
 float phase=a.w;
 p.x+=t*a.z+.03*sin(t*3.+phase);
 p.y+=.082*sin(phase+t*1.8);
 p.z+=.036*a.y*a.y*sin(8.5*t+phase+a.y*3.);
 if(a.z<0){n.x*=-1.;}
 }
 float3 q=p-eye(t);q.xz=rot(q.xz,-.039*sin(t*.94)+.014);q.yz=rot(q.yz,nod(t));
 return World{float4(q.x*1.86/aspect,q.y*1.86,q.z-.03,q.z),p,n,a};
}
float3 surface(World v,float t){
 float3 p=v.pos,d=normalize(p-eye(t)),n=normalize(v.normal);
 float k=length(p-eye(t));
 float4 a=v.attr;
 float3 l=normalize(float3(-.45,1,.38));
 float3 haze=glow(d,t);
 float g=glass(eye(t),d);
 if(a.x>4.5||a.x<1.5){
 if(k<g+.02 || p.y<-.23 || (p.y<.8 && abs(p.x)<2.54))discard_fragment();
 float dep=k-g;
 float3 col;
 if(a.x<1.5){
 float2 uv=a.yw;
 float flecks=fb(uv*27.);
 float vents=exp(-pow((abs(uv.x)-.117)*33.,2.))*smoothstep(.27,.32,uv.y)*smoothstep(.56,.51,uv.y)*smoothstep(.47,.55,sin(uv.y*142.+abs(uv.x)*18.));
 float belly=saturate(-n.y+.32);
 float white=saturate(1.35-abs(uv.x)*2.1+flecks*.35-.37);
 float patches=smoothstep(.67,.81,noise(uv*45.))*smoothstep(.22,.05,abs(uv.x))*smoothstep(.27,.18,uv.y);
 float skin=belly*white*(.47+.16*flecks-.21*patches-.21*vents);
 col=float3(.007,.042,.065)+float3(.53,.84,.89)*skin*(.53+.42*abs(n.y)+.4*dot(n,l));
 col+=float3(.15,.49,.63)*pow(1.-abs(dot(n,d)),3.)*.58;
 }else if(a.x<6.5){
 float y=saturate(dot(n,l)*.74+.37);
 float silver=.17+.28*y+.31*pow(saturate(dot(n,normalize(l-d))),12.);
 col=(a.x<5.5?float3(.54,.91,.98):mix(float3(.88,.63,.21),float3(.17,.56,.83),step(3.,a.w)))*silver;
 col*=1.-.44*smoothstep(.5,.91,cos(a.y*12.))*(a.x>5.5?1.:0.);
 if(abs(a.y-.67)<.077&&abs(n.y-.18)<.14)col*=.09;
 }else{
 float2 xy=float2(p.z,p.y)+float2(.57,.97)*p.x;
 float tex=fb(xy*3.)*.55+.45*fb(xy*19.);
 float3 fac=normalize(cross(dfdx(p),dfdy(p)));
 if(dot(fac,d)>0.)fac=-fac;
 float m=saturate(dot(normalize(n+fac*.8+float3(noise(xy*27.),noise(xy*35.),noise(xy*29.))-.5),l));
 float c=waves(xy*.77,t);
 col=mix(float3(.085,.159,.178),float3(.32,.42,.35),smoothstep(.39,.72,tex));
 col*=(.11+.48*m+1.89*m*c)*(.3+tex)*smoothstep(-1.25,1.83,p.y);
 if(a.x>7.5)col=mix(float3(.08,.14,.17),float3(.44,.195,.112),smoothstep(.4,1.2,a.y))*(.32+m*.81+c*.35)*(.46+.4*smoothstep(.12,.96,p.y));

 }
 return mix(col,haze,1.-exp(-dep*float3(.245,.103,.079)))+float3(.011,.028,.034);
 }
 if(a.x>3.5)return float3(.43,.86,.93);
 if(a.x<2.5){
 float seam=abs(a.w);
 return mix(haze,float3(.065,.26,.32),.33)+.17*exp(-abs(seam-.062)*180.)-.11*exp(-seam*95.);
 }
 float reflection=pow(abs(dot(n,normalize(float3(0,.8,-.58)))),12.);
 float3 col=float3(.013,.032,.044)+float3(.15,.47,.56)*(reflection+.19*saturate(n.y));
 col+=float3(.28,.54,.63)*pow(1.-abs(dot(n,d)),7.);
 return col;
}
