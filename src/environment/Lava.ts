import * as THREE from 'three';

/**
 * Lava lake: slow convection cells of cooling crust over bright molten cracks.
 * Outputs HDR values above 1 so the bloom pass picks up only the hottest parts.
 */
export class Lava {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor(size = 260, height = -6) {
    const geo = new THREE.PlaneGeometry(size, size, 160, 160);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uTime: { value: 0 }, uHeat: { value: 1 } },
      ]),
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorld;
        #include <fog_pars_vertex>
        float h(vec2 p){ return sin(p.x*0.35+uTime*0.6)*0.08 + sin(p.y*0.27-uTime*0.45)*0.08 + sin((p.x+p.y)*0.9+uTime)*0.03; }
        void main(){
          vec3 p = position;
          vec4 wp = modelMatrix * vec4(p,1.0);
          wp.y += h(wp.xz);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uHeat;
        varying vec3 vWorld;
        #include <fog_pars_fragment>
        vec2 hash2(vec2 p){ p = vec2(dot(p,vec2(127.1,311.7)), dot(p,vec2(269.5,183.3))); return fract(sin(p)*43758.5453); }
        float noise(vec2 p){
          vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
          float a=dot(hash2(i)-0.5,f), b=dot(hash2(i+vec2(1,0))-0.5,f-vec2(1,0));
          float c=dot(hash2(i+vec2(0,1))-0.5,f-vec2(0,1)), d=dot(hash2(i+vec2(1,1))-0.5,f-vec2(1,1));
          return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
        }
        float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=0.5;} return s; }
        // Distance to the nearest Voronoi edge: the cracks between crust plates.
        float cells(vec2 p){
          vec2 n=floor(p), f=fract(p); float md=8.0; vec2 mr;
          for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
            vec2 g=vec2(float(i),float(j)); vec2 o=hash2(n+g); o=0.5+0.45*sin(uTime*0.15+6.2831*o);
            vec2 r=g+o-f; float d=dot(r,r); if(d<md){md=d;mr=r;}
          }
          md=8.0;
          for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){
            vec2 g=vec2(float(i),float(j)); vec2 o=hash2(n+g); o=0.5+0.45*sin(uTime*0.15+6.2831*o);
            vec2 r=g+o-f; if(dot(mr-r,mr-r)>0.00001) md=min(md, dot(0.5*(mr+r), normalize(r-mr)));
          }
          return md;
        }
        void main(){
          vec2 p = vWorld.xz*0.22;
          vec2 flow = vec2(fbm(p*0.7+uTime*0.03), fbm(p*0.7-uTime*0.025+4.0));
          float e = cells(p + flow*1.6);
          float crack = 1.0 - smoothstep(0.0, 0.07, e);
          float glow = 1.0 - smoothstep(0.0, 0.3, e);
          float n = fbm(p*3.0 + flow*3.0 + uTime*0.05);
          // Large regions of thick, cooler crust where the cracks barely show.
          float activity = smoothstep(-0.25, 0.3, fbm(vWorld.xz*0.035 + vec2(uTime*0.004, 0.0)));
          vec3 crust = mix(vec3(0.018,0.012,0.010), vec3(0.06,0.024,0.012), smoothstep(-0.2,0.4,n));
          vec3 hot = mix(vec3(0.75,0.09,0.008), vec3(1.0,0.36,0.05), crack);
          float pulse = 0.85 + 0.15*sin(uTime*1.3 + n*6.0);
          vec3 col = crust + hot * (crack*1.9 + glow*0.22) * pulse * uHeat * mix(0.25, 1.0, activity);
          col += vec3(0.35,0.05,0.005) * smoothstep(0.15,0.55,n) * 0.18 * activity;
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
      fog: true,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.y = height;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'lava';
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }

  get height(): number {
    return this.mesh.position.y;
  }
}

/** Embers and ash drifting up from the lava. Recycled in place, one draw call. */
export class Embers {
  readonly points: THREE.Points;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly center = new THREE.Vector3();
  private readonly radius: number;

  constructor(count = 900, radius = 40) {
    this.radius = radius;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.respawn(i, pos, true);
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
      vertexShader: /* glsl */ `
        attribute float aSeed; uniform float uTime; uniform float uScale; varying float vA;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          float flick = 0.6 + 0.4*sin(uTime*(3.0+aSeed*5.0)+aSeed*40.0);
          vA = flick * smoothstep(-6.0,-2.0,position.y) * (1.0 - smoothstep(14.0, 26.0, position.y));
          gl_PointSize = (0.025 + aSeed*0.05) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main(){ vec2 c=gl_PointCoord-0.5; float d=dot(c,c); if(d>0.25) discard;
          float a=smoothstep(0.25,0.0,d)*vA; gl_FragColor=vec4(vec3(2.6,0.9,0.25)*a, a); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  private respawn(i: number, pos: Float32Array, initial = false): void {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * this.radius;
    pos[i * 3] = this.center.x + Math.cos(a) * r;
    pos[i * 3 + 1] = initial ? -6 + Math.random() * 24 : -6;
    pos[i * 3 + 2] = this.center.z + Math.sin(a) * r;
    this.vel[i * 3] = (Math.random() - 0.5) * 0.4;
    this.vel[i * 3 + 1] = 0.6 + Math.random() * 1.6;
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
    this.life[i] = 0;
  }

  update(dt: number, time: number, focus: THREE.Vector3, pixelScale: number): void {
    this.center.copy(focus);
    const attr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pos = attr.array as Float32Array;
    const n = this.life.length;
    for (let i = 0; i < n; i++) {
      this.life[i] += dt;
      const wob = Math.sin(time * 0.9 + i) * 0.35;
      pos[i * 3] += (this.vel[i * 3] + wob) * dt;
      pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += (this.vel[i * 3 + 2] + Math.cos(time * 0.7 + i) * 0.35) * dt;
      if (pos[i * 3 + 1] > 26 || Math.hypot(pos[i * 3] - focus.x, pos[i * 3 + 2] - focus.z) > this.radius * 1.2) this.respawn(i, pos);
    }
    attr.needsUpdate = true;
    const m = this.points.material as THREE.ShaderMaterial;
    m.uniforms.uTime.value = time;
    m.uniforms.uScale.value = pixelScale;
  }
}
