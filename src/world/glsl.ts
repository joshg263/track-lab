// Shared surface colours, so the road verge and the terrain meet without a seam.
export const NOISE = /* glsl */ `
float h21(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return .5*vnoise(p)+.25*vnoise(p*2.03+7.1)+.125*vnoise(p*4.1+3.7)+.125*vnoise(p*8.3); }
vec3 grassCol(vec2 p, float dist){
  float big=fbm(p*.02), mid=fbm(p*.35), fine=mix(vnoise(p*9.),.5,smoothstep(15.,60.,dist));
  vec3 c=mix(vec3(.085,.17,.035),vec3(.19,.26,.06),big*.8+mid*.35);
  return c*(.72+.55*fine);
}
vec3 gravelCol(vec2 p, float dist){
  float fine=mix(vnoise(p*14.),.5,smoothstep(12.,50.,dist));
  return mix(vec3(.42,.34,.23),vec3(.55,.46,.33),fbm(p*.5))*(.7+.6*fine);
}
vec3 earthCol(vec2 p, float h, float dist){
  float band=vnoise(vec2(h*.55+fbm(p*.05)*3.,1.3));
  vec3 c=mix(vec3(.26,.17,.1),vec3(.43,.33,.22),band);
  c=mix(c,vec3(.12,.19,.05),smoothstep(.5,.72,fbm(p*.09+11.))*.75);
  return c*(.75+.5*mix(fbm(p*1.7),.5,smoothstep(60.,200.,dist)));
}`;
