// Dune crest at the onset of a sandstorm. World units in metres.
float hash2(float2 p){float3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(float2 p){float2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash2(i),hash2(i+float2(1,0)),f.x),mix(hash2(i+float2(0,1)),hash2(i+1.),f.x),f.y);}
float fb(float2 p){return .52*n(p)+.25*n(2.06*p)+.13*n(4.12*p)+.07*n(p*8.24)+.03*n(p*17.2);}
float2 turn(float2 xy,float a){return xy*cos(a)+float2(-xy.y,xy.x)*sin(a);}
float dune(float a){
 float b=sin(a);
 return .51-sqrt(.000014+.64*b*b)+.14*sin(2.*a);
}
float terrain(float2 p){
 float2 q=p*.042;
 float a=.086*p.x+.023*p.y+1.37*n(q*.51)+.35*sin(p.y*.13+.04*p.x);
 float b=a*.53+1.4*n(q*.32)+.036*p.y+.014*p.x;
 return (3.85+1.6*n(q*.54))*dune(a)+4.5*dune(b)+5.5*n(q*.3)+.31*n(q*3.);
}
float ripple(float2 p){
 float2 q=turn(p,.39);
 float x=42.*q.x+2.3*sin(q.y*2.1+q.x*1.64)+13.*n(q*1.4)+.43*n(p*18.);
 return sin(x)+.26*sin(2.*x)+.17*n(p*71.);
}
float3 sky(float3 d,float3 sun,float t){
 float k=length(d-sun);
 float3 s=mix(float3(1.05,.7,.48),float3(.25,.44,.605),1.-exp(-max(d.y,0.)*4.1));
 float2 p=d.xz/(.15+max(.005,d.y));
 float cloud=fb(p*float2(2.7,7.8)+t*.01);
 s=mix(s,float3(.97,.81,.748),.43*smoothstep(.48,.79,cloud));
 return s+float3(1.,.65,.28)*(.39*exp(-k*6.)+1.65*exp(-k*39.)+1.82*smoothstep(.018,.013,k));
}
float3 sandView(float2 uv,float t){
 float2 c=float2(-9.2+.035*sin(t*5.4)+t*-.21,4.58+t*1.02);
 float3 e=float3(c.x,1.57+terrain(c)+.018*sin(t*10.8),c.y);
 float3 d=normalize(float3(uv,.969));
 d.yz=turn(d.yz,.162+.022*sin(t*.75)+.002*sin(t*10.8));
 d.xz=turn(d.xz,.068-.036*t);
 float3 sun=normalize(float3(-.64,.139,1.));
 float l=.03,lo=0.;
 bool hit=false;
 for(int i=0;i<127;i++){
  float3 p=e+l*d;
  float h=p.y-terrain(p.xz);
  if(h<.00012+l*.000059){hit=true;break;}
  lo=l;l+=h*.85;
  if(l>265.||p.y>15.)break;
 }
 float3 col=sky(d,sun,t);
 if(hit){
  for(int j=0;j<5;j++){
   float m=(l+lo)*.5;
   if(e.y+m*d.y-terrain(e.xz+m*d.xz)<.00012+l*.000059)l=m;
   else lo=m;
  }
  float3 p=e+d*l;
  float h=terrain(p.xz);
  float2 dx=float2(.009,0);
  float2 g=float2(h-terrain(p.xz+dx),h-terrain(p.xz+dx.yx));
  float3 N=normalize(float3(g.x,dx.x,g.y));
  float shadow=1.;
  float dist=.15;
  for(int j=0;j<28;j++){
   float height=h+sun.y*dist-terrain(p.xz+sun.xz*dist);
   shadow=min(shadow,saturate(.62+height*17./dist));
   dist*=1.29;
   if(height<-.05)break;
  }
  float r=0.;
  if(l<22.){
   float2 eps=float2(.0025,0);
   r=ripple(p.xz);
   float2 fine=float2(r-ripple(p.xz+eps),r-ripple(p.xz+eps.yx));
   float weight=smoothstep(11.,2.,l)*smoothstep(.28,.08,abs(N.x))*(.4+.78*fb(.51*p.xz));
   N=normalize(N+float3(fine.x,0,fine.y)*weight*1.48);
  }
  float lit=saturate(dot(sun,N));
  float variation=fb(p.xz*.61);
  float grain=n(p.xz*132.)-.5;
  float3 amb=float3(.36,.247,.215)*(.78+.35*saturate(N.y));
  float3 direct=float3(1.06,.634,.287)*pow(lit,.79)*shadow;
  col=(amb+direct)*(.91+.125*variation+.108*grain*smoothstep(17.,4.,l));
  col+=float3(.23,.123,.043)*shadow*pow(1.-saturate(dot(N,-d)),5.);
  float wind=fb(p.xz*float2(.22,2.1)-float2(1.4*t,.16*t));
  col+=float3(.16,.094,.041)*smoothstep(.48,.75,wind)*exp(-l*.094);
  float f=1.-exp(-l*.0068);
  col=mix(col,float3(.975,.681,.486),f);
  col+=float3(.42,.24,.123)*exp(-length(d-sun)*3.5);
 }
 col=col/(1.+.245*col)*1.16;
 return col*(1.-dot(uv,uv)*.14)+.009*(hash2(floor(uv*1080.))-.5);
}
float3 background(float2 uv,float t){
 float2 offset=float2(.25,.18)/1080.;
 return .5*(sandView(uv+offset,t)+sandView(uv-offset,t));
}
