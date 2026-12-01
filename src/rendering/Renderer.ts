import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { PRESETS, type QualityPreset } from '../settings/Settings';

/**
 * WebGL2 renderer + post-processing chain:
 *   scene (HDR, MSAA) → [GTAO, Ultra only] → subtle bloom → AgX filmic tone mapping + sRGB output.
 * Quality presets change resolution, shadow resolution, MSAA, bloom and AO.
 */
export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  private composer!: EffectComposer;
  private bloom: UnrealBloomPass | null = null;
  private gtao: GTAOPass | null = null;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  preset: QualityPreset = 'high';
  renderScale = 1;
  readonly canvas: HTMLCanvasElement;

  constructor(container: HTMLElement, scene: THREE.Scene, camera: THREE.Camera) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
    if (!this.renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required.');
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    container.appendChild(this.canvas);
    this.build();
  }

  private build(): void {
    const p = PRESETS[this.preset];
    const dpr = Math.min(window.devicePixelRatio || 1, p.pixelRatioCap) * this.renderScale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: p.msaa });
    this.composer?.dispose();
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = null;
    if (p.ao) {
      this.gtao = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
      this.gtao.blendIntensity = 0.75;
      this.composer.addPass(this.gtao);
    }
    this.bloom = null;
    if (p.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.32, 0.55, 0.92);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.renderer.shadowMap.enabled = p.shadows;
  }

  setQuality(preset: QualityPreset, renderScale: number): void {
    this.preset = preset;
    this.renderScale = renderScale;
    this.build();
  }

  resize(): void {
    this.build();
  }

  render(): void {
    this.composer.render();
  }

  get info(): THREE.WebGLInfo {
    return this.renderer.info;
  }
}
