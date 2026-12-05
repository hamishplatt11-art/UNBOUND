import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { Theme } from '../levels/Theme';
import type { MaterialLibrary } from '../rendering/Materials';
import { Lava } from './Lava';
import { Mist } from './Mist';
import { Particles, PARTICLES } from './Particles';
import { caveWallGeometry } from './RockGeometry';

/**
 * Everything around a level that isn't the route: background, fog, hemisphere and sun light,
 * the hazard surface (lava, molten slag or a cloud sea), glow lights, cave walls or a physical
 * sky, ambient particles. Built from the level's theme and thrown away when the level changes.
 */
export class Environment {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly particles: Particles;
  private readonly hazard: { update(t: number): void };
  private readonly sunOffset: THREE.Vector3;
  /** Environment map generated from the sky (outdoor levels), owned by this environment. */
  private skyEnv: THREE.WebGLRenderTarget | null = null;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    readonly theme: Theme,
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    mats: MaterialLibrary,
    caveEnv: THREE.Texture | null,
    particleCount: number,
  ) {
    const g = this.group;
    g.name = 'environment';
    scene.background = new THREE.Color(theme.background);
    scene.fog = new THREE.FogExp2(theme.fog.color, theme.fog.density);

    g.add(new THREE.HemisphereLight(theme.hemi.sky, theme.hemi.ground, theme.hemi.intensity));
    this.sun = new THREE.DirectionalLight(theme.sun.color, theme.sun.intensity);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -16;
    sc.right = sc.top = 16;
    sc.near = 1;
    sc.far = 90;
    g.add(this.sun, this.sun.target);
    this.sunOffset = new THREE.Vector3(...theme.sun.offset);

    for (const l of theme.lights) {
      const p = new THREE.PointLight(l.color, l.intensity, l.distance, 2);
      p.position.set(...l.pos);
      g.add(p);
    }

    const hz = theme.hazard;
    if (hz.kind === 'clouds') {
      const fog = new THREE.Color(theme.fog.color);
      // Cloud tops: near-white lit by the sun, blue-grey in the hollows, a little of the haze mixed in.
      const lit = new THREE.Color(1, 1, 1).lerp(new THREE.Color(theme.sun.color), 0.25).multiplyScalar(1.05);
      const shade = new THREE.Color(0.5, 0.55, 0.64).lerp(fog, 0.35);
      const mist = new Mist(1400, hz.height, lit, shade);
      g.add(mist.mesh);
      this.hazard = mist;
      this.disposables.push(mist.mesh.geometry, mist.mesh.material as THREE.Material);
    } else {
      const lava =
        hz.kind === 'molten'
          ? new Lava(320, hz.height, new THREE.Color(1.0, 0.24, 0.02), new THREE.Color(1.5, 0.85, 0.28))
          : new Lava(320, hz.height);
      g.add(lava.mesh);
      this.hazard = lava;
      this.disposables.push(lava.mesh.geometry, lava.mesh.material as THREE.Material);
    }

    if (theme.cave) {
      const wallMat = mats.pbr(theme.wall.set, { color: theme.wall.tint, normalScale: theme.wall.normal ?? 1.6, envMapIntensity: theme.wall.env ?? 0.3 });
      const wall = new THREE.Mesh(caveWallGeometry(theme.cave.radius, theme.cave.height, 3), wallMat);
      wall.position.set(...theme.cave.center);
      wall.receiveShadow = true;
      g.add(wall);
      this.disposables.push(wall.geometry);
    }

    if (theme.shaft) g.add(lightShaft());

    // Reflections: the cave HDRI underground, the sky itself outdoors.
    if (theme.env.kind === 'sky' && theme.sky) {
      const sky = new Sky();
      sky.scale.setScalar(4500);
      const u = sky.material.uniforms;
      u.turbidity.value = theme.sky.turbidity;
      u.rayleigh.value = theme.sky.rayleigh;
      u.mieCoefficient.value = theme.sky.mieCoefficient;
      u.mieDirectionalG.value = theme.sky.mieDirectionalG;
      const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - theme.sky.elevation), THREE.MathUtils.degToRad(theme.sky.azimuth));
      u.sunPosition.value.copy(sunDir);
      // Bake the sky into an environment map for reflections, then show it as the backdrop.
      const pmrem = new THREE.PMREMGenerator(renderer);
      const skyScene = new THREE.Scene();
      const bake = new Sky();
      bake.scale.setScalar(4500);
      Object.assign(bake.material.uniforms, THREE.UniformsUtils.clone(u));
      bake.material.uniforms.sunPosition.value.copy(sunDir);
      skyScene.add(bake);
      this.skyEnv = pmrem.fromScene(skyScene);
      pmrem.dispose();
      bake.geometry.dispose();
      bake.material.dispose();
      scene.environment = this.skyEnv.texture;
      scene.environmentRotation.set(0, 0, 0);
      scene.background = null;
      // The sky dome sits outside the fog (the far planes stay visible through haze).
      sky.material.fog = false;
      sky.frustumCulled = false;
      sky.renderOrder = -1;
      g.add(sky);
      this.disposables.push(sky.geometry, sky.material);
      // Line the key light up with the sun in the sky.
      this.sunOffset.copy(sunDir).multiplyScalar(44);
      if (this.sunOffset.y < 12) this.sunOffset.y = 12;
    } else {
      scene.environment = caveEnv;
      scene.environmentRotation.set(0, 1.2, 0);
    }
    scene.environmentIntensity = theme.env.intensity;

    this.particles = new Particles(PARTICLES[theme.particles]);
    this.particles.points.geometry.setDrawRange(0, Math.min(particleCount, PARTICLES[theme.particles].count));
    g.add(this.particles.points);
    this.disposables.push(this.particles.points.geometry, this.particles.points.material as THREE.Material);
    scene.add(g);
  }

  setParticleCount(n: number): void {
    this.particles.points.geometry.setDrawRange(0, n);
  }

  update(dt: number, time: number, focus: THREE.Vector3, pixelScale: number): void {
    this.hazard.update(time);
    this.particles.update(dt, time, focus, pixelScale);
    // The shadow frustum follows the team.
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).add(this.sunOffset);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    this.sun.shadow.map?.dispose();
    this.skyEnv?.dispose();
  }
}

/** Visible light shaft from a crack far above: a soft additive cone. */
function lightShaft(): THREE.Mesh {
  const shaftGeo = new THREE.CylinderGeometry(2.5, 9, 70, 32, 1, true);
  shaftGeo.translate(0, -35, 0);
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ float edge=pow(abs(dot(vN,vV)),1.6); float fade=smoothstep(0.0,0.35,vUv.y)*smoothstep(1.0,0.7,vUv.y); gl_FragColor=vec4(vec3(0.55,0.62,0.75)*0.05*edge*fade,1.0); }`,
  });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.set(-6, 52, 20);
  shaft.lookAt(new THREE.Vector3(2, 0, 28));
  shaft.rotateX(Math.PI / 2);
  return shaft;
}
