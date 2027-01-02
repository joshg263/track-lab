import * as THREE from 'three';
import { KERB, sectionHeight, type Track } from '../core/track.ts';
import { APEX, EXIT, KERB_RISE } from '../core/kerbs.ts';
import { smooth } from '../core/smooth.ts';
import { PIT } from '../core/pits.ts';
import { STRIP } from '../core/runoff.ts';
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
      float stripe=smoothstep(-.06,.06,sin(sAt*3.14159/(kerb>1.5?2.4:1.2))/max(1.,fwidth(sAt)*2.));
      vec3 kc=mix(vec3(.62,.03,.025),vec3(.82),stripe)*(.8+.25*grain);
      kc*=mix(1.,.72+.4*step(.45,fract(al*7.)),near*step(kerb,1.5)); // ribs
      vec3 grass=grassCol(p,dist);
      if(al>=hw-.02) c=mix(grass,kc,k*step(.5,kerb));
      diffuseColor.rgb=c;`);
};

export function buildRoad(t: Track) {
  const n = t.n, w = t.half;
  const kerbs = [t.kerbL, t.kerbR];
  // Apex kerbs rise to 5 cm at the back, exit kerbs drop by 5 cm; both ramp in and out.
  const lift = kerbs.map((k) => smooth(Float64Array.from(k, (v) => (v === APEX ? KERB_RISE : v === EXIT ? -KERB_RISE : 0)), 1.2));
  // Lateral stations: kerb face, kerb, asphalt, kerb, kerb face. Run-off carries on from there.
  const lat = [w + KERB + 0.1, w + KERB, w + KERB * 0.5, w, w * 0.5, 0, -w * 0.5, -w, -w - KERB * 0.5, -w - KERB, -w - KERB - 0.1];
  const m = lat.length, rows = n + 1;
  const pos = new Float32Array(rows * m * 3), road = new Float32Array(rows * m * 4), info = new Float32Array(rows * m * 4), nor = new Float32Array(rows * m * 3);
  for (let r = 0; r < rows; r++) {
    const i = r % n, nx = -t.ty[i], ny = t.tx[i];
    const accel = (t.speed[mod(i + 4, n)] ** 2 - t.speed[mod(i - 4, n)] ** 2) / (16 * t.ds) / 40;
    for (let q = 0; q < m; q++) {
      const l = lat[q], o = r * m + q, al = Math.abs(l), side = l > 0 ? 0 : 1;
      const kerb = kerbs[side][i];
      let h = t.z[i] + t.camber[i] * l;
      if (q === 0 || q === m - 1) h -= 0.12;
      else if (al > w + KERB - 0.1) h += kerb ? lift[side][i] : 0.004;
      else if (al > w + 0.1) h += kerb ? lift[side][i] * 0.6 : -0.01;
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

// Everything between the kerb and the barrier: grass strip, then asphalt and/or gravel as the sizing asked for.
const apron = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0, side: THREE.DoubleSide });
apron.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aRun; varying vec4 vRun; varying vec3 vW;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRun=aRun; vW=(modelMatrix*vec4(position,1.)).xyz;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vRun; varying vec3 vW;${NOISE}`)
    .replace('#include <map_fragment>', /* glsl */ `
      // vRun: metres beyond the road edge, metres along, asphalt until, gravel from
      float off=vRun.x, dist=length(vViewPosition), w=fwidth(off)+.01; vec2 p=vW.xz;
      float rag=(fbm(p*.6)-.5)*.5;
      float px=max(fwidth(p.x),fwidth(p.y));
      vec3 c=grassCol(p,dist);
      float gr=smoothstep(-w-.12,w+.12,off-vRun.w+rag);
      float rake=mix(.5+.5*sin(off*9.),.5,smoothstep(.02,.12,px));
      c=mix(c,gravelCol(p,dist)*(.82+.3*rake),gr);
      float tar=smoothstep(-w,w,off-${STRIP.toFixed(2)})*(1.-smoothstep(-w,w,off-vRun.z))*step(${(STRIP + 0.6).toFixed(2)},vRun.z);
      float grain=mix(.5,vnoise(p*40.),1.-smoothstep(.008,.03,px));
      vec3 a=mix(vec3(.15,.152,.158),vec3(.2,.2,.205),fbm(p*.05))*(.8+.4*grain);
      float marks=smoothstep(.72,.9,vnoise(vec2(off*1.3+vRun.y*.22,vRun.y*.015)));
      a*=1.-.35*marks;
      float edge=smoothstep(-w,w,off-${(STRIP + 0.3).toFixed(2)})*(1.-smoothstep(-w,w,off-${(STRIP + 1.5).toFixed(2)}));
      a=mix(a,vec3(.03,.13,.24),edge*.85);
      c=mix(c,a,tar);
      diffuseColor.rgb=c;`);
};
export function buildRunoff(t: Track) {
  const group = new THREE.Group(); if (!t.runoff) return group;
  const n = t.n, m = 7, e = t.half + KERB;
  for (const side of [1, -1]) {
    const drop = side > 0 ? t.kerbL : t.kerbR;
    const r = side > 0 ? t.runoff.left : t.runoff.right, pos: number[] = [], nor: number[] = [], run: number[] = [], idx: number[] = [];
    for (let q = 0; q <= n; q++) {
      const i = q % n, nx = -t.ty[i], ny = t.tx[i];
      for (let k = 0; k < m; k++) {
        const al = k === 0 ? e - 0.05 : e + ((r.bar[i] + 3 - e) * k) / (m - 1), l = al * side;
        pos.push(t.x[i] + nx * l, sectionHeight(t, i, l) - (k === 0 ? (drop[i] === EXIT ? KERB_RISE : 0.02) : 0), -(t.y[i] + ny * l));
        const out = (sectionHeight(t, i, (e + 5) * side) - sectionHeight(t, i, (e + 1) * side)) / 4 * side;
        const ux = -t.grade[i] * t.tx[i] - out * nx, uy = -t.grade[i] * t.ty[i] - out * ny, u = Math.hypot(ux, uy, 1);
        nor.push(ux / u, 1 / u, -uy / u); run.push(al - t.half, q * t.ds, r.tarOut[i], r.graIn[i]);
      }
      if (q < n) for (let k = 0; k < m - 1; k++) { const a = q * m + k; if (side < 0) idx.push(a, a + 1, a + m, a + 1, a + m + 1, a + m); else idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aRun', new THREE.Float32BufferAttribute(run, 4)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, apron); mesh.receiveShadow = true; group.add(mesh);
  }
  return group;
}

// Pit lane, garage apron and paddock surface.
const pitMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
pitMat.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aPit; varying vec4 vPit; varying vec3 vW;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPit=aPit; vW=(modelMatrix*vec4(position,1.)).xyz;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec4 vPit; varying vec3 vW;${NOISE}
    float band(float x,float a,float b){ float w=fwidth(x)+.001; return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x)); }`)
    .replace('#include <map_fragment>', /* glsl */ `
      // vPit: metres from lane centre, metres from first garage, lane width (0 on the paddock), 1 beside the garages
      float l=vPit.x, m=vPit.y, w=vPit.z*.5; vec2 p=vW.xz; float px=max(fwidth(p.x),fwidth(p.y));
      float grain=mix(.5,vnoise(p*40.),1.-smoothstep(.008,.03,px));
      vec3 c=mix(vec3(.1,.102,.108),vec3(.135),fbm(p*.08))*(.8+.4*grain); vec3 white=vec3(.78);
      if(w>0.){
        c=mix(c,white,max(band(l,-w+.1,-w+.25),band(l,w-.25,w-.1)*(1.-vPit.w)));
        if(vPit.w>.5){
          c=mix(c,white,band(l,-1.9,-1.75)); // fast lane, then the working lane
          c=mix(c,vec3(.24,.245,.25),step(2.6,l));
          float b=mod(m,${PIT.team}.)-${PIT.team / 2}.;
          float box=max(band(abs(b),3.1,3.25)*band(l,-1.,2.4),band(l,2.25,2.4)*step(abs(b),3.1)); c=mix(c,vec3(.85,.62,.05),box);
        }
      } else {
        c=vec3(.2,.202,.205)*(.85+.3*fbm(p*.2))*(.85+.3*grain);
      }
      diffuseColor.rgb=c;`);
};
export function buildPitGround(t: Track) {
  const p = t.pit, group = new THREE.Group(); if (!p) return group;
  const strip = (from: number, to: number, cols: (i: number) => number[], lane: boolean) => {
    const pos: number[] = [], nor: number[] = [], info: number[] = [], idx: number[] = [], a = Math.ceil(from / t.ds), b = Math.floor(to / t.ds); let m = 0;
    for (let r = a; r <= b; r++) {
      const i = mod(r, t.n), c = cols(i); m = c.length;
      for (const d of c) {
        const l = d * p.side; pos.push(t.x[i] - t.ty[i] * l, sectionHeight(t, i, l) + (Math.abs(l) < t.half + KERB ? 0.012 : 0.05), -(t.y[i] + t.tx[i] * l)); nor.push(0, 1, 0);
        info.push(lane ? d - p.centre[i] : d, r * t.ds - p.boxFrom - 7, lane ? p.width[i] : 0, lane && r * t.ds > p.boxFrom && r * t.ds < p.boxTo ? 1 : 0);
      }
      if (r < b) for (let q = 0; q < m - 1; q++) { const o = (r - a) * m + q; idx.push(o, o + m, o + 1, o + 1, o + m, o + m + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aPit', new THREE.Float32BufferAttribute(info, 4)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, pitMat); mesh.receiveShadow = true; mesh.renderOrder = 1; group.add(mesh);
  };
  // The lane starts at the edge line, so the ramps never paint over the racing surface.
  strip(p.from, p.to, (i) => { const a = Math.max(t.half - 0.1, p.centre[i] - p.width[i] / 2), b = Math.max(a, p.centre[i] + p.width[i] / 2); return [a, (a + b) / 2, b]; }, true);
  const front = p.wallAt + PIT.wall + PIT.platform + PIT.lane, far = t.half + p.depth;
  strip(p.boxFrom - 12, p.boxTo + 12, () => [front, front + PIT.garage, (front + PIT.garage + far) / 2, far], false);
  strip(p.boxFrom - 20, p.boxTo + 20, () => [p.wallAt, front - PIT.lane], false);
  return group;
}
