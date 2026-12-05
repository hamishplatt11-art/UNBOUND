import * as THREE from 'three';

/**
 * Cloud sea far below outdoor levels: rolling, sun-lit fbm cloud tops. Falling into it is death,
 * like the lava in the caves. Shaded with the level's sun and sky colours and blended into fog.
 */
export class Mist {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(size: number, height: number, lit: THREE.Color, shade: THREE.Color) {
    const geo = new THREE.PlaneGeometry(size, size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uLit: { value: lit }, uShade: { value: shade } }]),
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * vec4(position,1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uLit; uniform vec3 uShade; varying vec3 vWorld;
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),u.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x), u.y); }
        float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<6;i++){ s+=a*noise(p); p=p*2.02+vec2(3.1,1.7); a*=0.5; } return s; }
        void main(){
          vec2 p = vWorld.xz*0.025 + vec2(uTime*0.006, uTime*0.004);
          float n = fbm(p);
          float n2 = fbm(p*2.3 - vec2(uTime*0.01, 0.0));
          float h = smoothstep(0.3, 0.8, n*0.7 + n2*0.4);
          // Fake lighting: lit cloud tops, shadowed valleys.
          float lightN = fbm(p + vec2(0.02, 0.03)) - n;
          vec3 col = mix(uShade, uLit, clamp(h*0.8 + 0.25 - lightN*3.0, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
      fog: true,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.y = height;
    this.mesh.name = 'mist';
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }
}
