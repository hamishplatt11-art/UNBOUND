import * as THREE from 'three';

export interface ParticleStyle {
  count: number;
  radius: number;
  /** HDR colour; additive styles glow, others are drawn as soft discs. */
  color: [number, number, number];
  additive: boolean;
  /** Vertical speed range (m/s): positive rises (embers), negative falls (snow). */
  vy: [number, number];
  drift: number;
  size: [number, number];
  /** Spawn band relative to the focus point (y). */
  band: [number, number];
  flicker: boolean;
}

export const PARTICLES: Record<'embers' | 'sparks' | 'snow' | 'dust', ParticleStyle> = {
  embers: { count: 900, radius: 38, color: [2.6, 0.9, 0.25], additive: true, vy: [0.6, 2.2], drift: 0.35, size: [0.025, 0.075], band: [-14, 22], flicker: true },
  sparks: { count: 700, radius: 30, color: [3.2, 1.6, 0.5], additive: true, vy: [1.2, 3.4], drift: 0.25, size: [0.015, 0.045], band: [-12, 18], flicker: true },
  snow: { count: 1400, radius: 34, color: [0.95, 0.97, 1.0], additive: false, vy: [-1.6, -0.7], drift: 0.6, size: [0.03, 0.07], band: [-10, 18], flicker: false },
  dust: { count: 600, radius: 30, color: [1.4, 1.1, 0.65], additive: true, vy: [-0.05, 0.12], drift: 0.25, size: [0.015, 0.04], band: [-6, 14], flicker: true },
};

/** Ambient particles around the players (embers, sparks, snow, dust). One draw call, recycled. */
export class Particles {
  readonly points: THREE.Points;
  private readonly vel: Float32Array;
  private readonly style: ParticleStyle;
  private readonly center = new THREE.Vector3();

  constructor(style: ParticleStyle, count = style.count) {
    this.style = style;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    this.vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      seed[i] = Math.random();
      this.respawn(i, pos, true);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const c = style.color;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 300 },
        uColor: { value: new THREE.Vector3(c[0], c[1], c[2]) },
        uSize: { value: new THREE.Vector2(style.size[0], style.size[1]) },
        uFlicker: { value: style.flicker ? 1 : 0 },
        uCenterY: { value: 0 },
        uBand: { value: new THREE.Vector2(style.band[0], style.band[1]) },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed; uniform float uTime; uniform float uScale; uniform vec2 uSize; uniform float uFlicker;
        uniform float uCenterY; uniform vec2 uBand; varying float vA;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position,1.0);
          float flick = mix(1.0, 0.6 + 0.4*sin(uTime*(3.0+aSeed*5.0)+aSeed*40.0), uFlicker);
          float rel = position.y - uCenterY;
          vA = flick * smoothstep(uBand.x, uBand.x + 3.0, rel) * (1.0 - smoothstep(uBand.y - 4.0, uBand.y, rel));
          gl_PointSize = mix(uSize.x, uSize.y, aSeed) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA;
        void main(){ vec2 c=gl_PointCoord-0.5; float d=dot(c,c); if(d>0.25) discard;
          float a=smoothstep(0.25,0.0,d)*vA; gl_FragColor=vec4(uColor*a, a); }`,
      transparent: true,
      depthWrite: false,
      blending: style.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  private respawn(i: number, pos: Float32Array, initial = false): void {
    const s = this.style;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * s.radius;
    pos[i * 3] = this.center.x + Math.cos(a) * r;
    const falling = s.vy[1] < 0;
    pos[i * 3 + 1] = this.center.y + (initial ? s.band[0] + Math.random() * (s.band[1] - s.band[0]) : falling ? s.band[1] : s.band[0]);
    pos[i * 3 + 2] = this.center.z + Math.sin(a) * r;
    this.vel[i * 3] = (Math.random() - 0.5) * s.drift;
    this.vel[i * 3 + 1] = s.vy[0] + Math.random() * (s.vy[1] - s.vy[0]);
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * s.drift;
  }

  update(dt: number, time: number, focus: THREE.Vector3, pixelScale: number): void {
    this.center.copy(focus);
    const s = this.style;
    const attr = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pos = attr.array as Float32Array;
    const n = this.vel.length / 3;
    for (let i = 0; i < n; i++) {
      const wob = Math.sin(time * 0.9 + i) * s.drift;
      pos[i * 3] += (this.vel[i * 3] + wob) * dt;
      pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += (this.vel[i * 3 + 2] + Math.cos(time * 0.7 + i) * s.drift) * dt;
      const rel = pos[i * 3 + 1] - focus.y;
      if (rel > s.band[1] || rel < s.band[0] || Math.hypot(pos[i * 3] - focus.x, pos[i * 3 + 2] - focus.z) > s.radius * 1.2) this.respawn(i, pos);
    }
    attr.needsUpdate = true;
    const m = this.points.material as THREE.ShaderMaterial;
    m.uniforms.uTime.value = time;
    m.uniforms.uScale.value = pixelScale;
    m.uniforms.uCenterY.value = focus.y;
  }
}
