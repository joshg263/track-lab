import * as THREE from 'three';
import { KERB, type Track } from '../core/track.ts';
import { NOISE } from './glsl.ts';

const mod = (i: number, n: number) => ((i % n) + n) % n;
export const lineAid = { value: 1 };

const material = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0 });
material.onBeforeCompile = (s) => {
  s.uniforms.uAid = lineAid;
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
    attribute vec4 aRoad; attribute vec4 aInfo; varying vec4 vRoad; varying vec4 vInfo; varying vec3 vW;`)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad=aRoad; vInfo=aInfo; vW=(modelMatrix*vec4(position,1.)).xyz;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
    varying vec4 vRoad; varying vec4 vInfo; varying vec3 vW; uniform float uAid;${NOISE}
    float band(float x,float a,float b){ float w=fwidth(x)+.001; return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x)); }`)
    .replace('#include <map_fragment>', /* glsl */ `
      // vRoad: metres left of centre, metres along, half width, racing line offset
      // vInfo: left kerb, right kerb, accelerate(+)/brake(-), lap length
      float l=vRoad.x, sAt=vRoad.y, hw=vRoad.z, al=abs(l), dist=length(vViewPosition);
      vec2 p=vW.xz;
      vec2 rq=vec2(l,mod(sAt,40.)); float px=max(fwidth(l),fwidth(sAt));
      float near=1.-smoothstep(20.,70.,dist);
      float grain=mix(.5,mix(vnoise(rq*30.),vnoise(rq*70.),.4),1.-smoothstep(.008,.03,px));
      vec3 tar=mix(vec3(.082,.084,.09),vec3(.125,.126,.13),fbm(p*.07)+.25*fbm(vec2(l*.9,sAt*.05)))*(.72+.56*grain);
      float off=l-vRoad.w;
      float rubber=exp(-off*off/3.2)*(.55+.25*vnoise(vec2(l*3.,sAt*.04)));
      tar*=1.-.5*rubber;
      float seam=band(abs(l),.0,.03)*step(.45,vnoise(vec2(sAt*.03,3.)));
      tar*=1.-.35*seam*near;
      vec3 c=tar;
      vec3 paint=vec3(.8)*(.85+.15*grain);
      c=mix(c,paint,band(al,hw-.32,hw-.12));
      float toLine=sAt>vInfo.w*.5?sAt-vInfo.w:sAt;
      if(al<hw-.3){
        float chk=mod(floor(l/.7)+floor((toLine)/.7),2.);
        c=mix(c,mix(vec3(.03),vec3(.85),chk),band(toLine,0.,1.4));
        float slot=mod(-toLine-6.,8.);
        float lane=mod(floor((-toLine-6.)/8.),2.)<.5?1.:-1.;
        if(toLine<-6.&&toLine>-166.) c=mix(c,paint,max(band(slot,0.,.18)*step(abs(l-lane*2.6),1.3),band(slot,0.,1.6)*step(abs(abs(l-lane*2.6)-1.3),.08)));
        vec3 aid=vInfo.z<-.12?vec3(.85,.07,.03):vInfo.z<.12?vec3(.9,.6,.05):vec3(.05,.62,.25);
        float chev=step(mod(sAt+abs(off)*1.2,5.),2.6);
        c=mix(c,aid,uAid*band(abs(off),-1.,.42)*chev*.8*smoothstep(3.,9.,dist)*(1.-smoothstep(220.,340.,dist)));
      }
      float kerb=l>0.?vInfo.x:vInfo.y;
      float k=band(al,hw-.02,hw+${KERB.toFixed(2)});
      float stripe=smoothstep(-.06,.06,sin(sAt*3.14159/1.4)/max(1.,fwidth(sAt)*2.));
      vec3 kc=mix(vec3(.62,.03,.025),vec3(.82),stripe)*(.8+.25*grain);
      vec3 grass=grassCol(p,dist);
      if(al>=hw-.02) c=mix(grass,kc,k*step(.5,kerb));
      diffuseColor.rgb=c;`);
};

export function buildRoad(t: Track) {
  const n = t.n, w = t.half;
  const kerbs = [new Uint8Array(n), new Uint8Array(n)];
  const mark = (side: number, i: number, a: number, b: number) => { for (let d = a; d <= b; d++) kerbs[side][mod(i + d, n)] = 1; };
  for (const c of t.corners) {
    if (c.radius > 330) continue;
    const i = Math.round(c.s / t.ds), arc = Math.min(28, Math.max(7, Math.round((c.radius * 0.45) / t.ds)));
    const inside = c.left ? 0 : 1;
    mark(inside, i, -arc, arc);
    mark(1 - inside, i, arc + 3, arc + 24);
    mark(1 - inside, i, -arc - 22, -arc - 8);
  }
  // Lateral stations: verge skirt, verge, kerb, asphalt, kerb, verge, skirt.
  const lat = [w + 5, w + 4.4, w + KERB, w + KERB, w + KERB * 0.5, w, w * 0.5, 0, -w * 0.5, -w, -w - KERB * 0.5, -w - KERB, -w - KERB, -w - 4.4, -w - 5];
  const m = lat.length, rows = n + 1;
  const pos = new Float32Array(rows * m * 3), road = new Float32Array(rows * m * 4), info = new Float32Array(rows * m * 4), nor = new Float32Array(rows * m * 3);
  for (let r = 0; r < rows; r++) {
    const i = r % n, nx = -t.ty[i], ny = t.tx[i];
    const accel = (t.speed[mod(i + 4, n)] ** 2 - t.speed[mod(i - 4, n)] ** 2) / (16 * t.ds) / 40;
    for (let q = 0; q < m; q++) {
      const l = lat[q], o = r * m + q, al = Math.abs(l), side = l > 0 ? 0 : 1;
      const kerb = kerbs[side][i];
      let h = t.z[i] + t.camber[i] * l;
      if (al > w + 4.5) h -= 0.8; else if (al > w + KERB + 0.1) h -= 0.05;
      else if (al > w + KERB - 0.1 && (q === 3 || q === 11)) h += kerb ? 0.05 : -0.02;
      else if (al > w + 0.1) h += kerb ? 0.045 : -0.01;
      pos[o * 3] = t.x[i] + nx * l; pos[o * 3 + 1] = h; pos[o * 3 + 2] = -(t.y[i] + ny * l);
      const ux = -t.grade[i] * t.tx[i] - t.camber[i] * nx, uy = -t.grade[i] * t.ty[i] - t.camber[i] * ny, ul = Math.hypot(ux, uy, 1);
      nor[o * 3] = ux / ul; nor[o * 3 + 1] = 1 / ul; nor[o * 3 + 2] = -uy / ul;
      road.set([l, r * t.ds, w, t.line[i]], o * 4);
      info.set([kerbs[0][i], kerbs[1][i], accel, t.length], o * 4);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < n; r++) for (let q = 0; q < m - 1; q++) { const a = r * m + q; idx.push(a, a + 1, a + m, a + 1, a + m + 1, a + m); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aRoad', new THREE.BufferAttribute(road, 4));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, material);
  material.side = THREE.DoubleSide;
  mesh.receiveShadow = true;
  return mesh;
}
