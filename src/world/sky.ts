import * as THREE from 'three';
import { NOISE } from './glsl.ts';

export const SUN = new THREE.Vector3(-0.55, 0.62, 0.48).normalize();

export function buildSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uSun: { value: SUN } },
    vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: /* glsl */ `varying vec3 vD; uniform vec3 uSun; ${NOISE}
      void main(){ vec3 d=normalize(vD); float h=max(d.y,0.);
        vec3 c=mix(vec3(.47,.6,.66),vec3(.09,.24,.5),pow(smoothstep(0.,.75,h),.6));
        float s=max(dot(d,uSun),0.); c+=vec3(1.,.82,.55)*(pow(s,6.)*.12+pow(s,900.)*8.);
        vec2 p=d.xz/(h+.16)*1.7; float cl=smoothstep(.44,.72,fbm(p+fbm(p*2.)*.5))*smoothstep(.02,.22,h);
        c=mix(c,vec3(.95,.95,.93)*(.75+.3*fbm(p*3.)),cl*.72);
        gl_FragColor=vec4(c,1.); #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`.replace('gl_FragColor=vec4(c,1.); #include', 'gl_FragColor=vec4(c,1.);\n#include'),
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(8000, 32, 20), mat); m.renderOrder = -1; m.frustumCulled = false; return m;
}
