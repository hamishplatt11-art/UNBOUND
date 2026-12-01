export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  quality: QualityPreset;
  /** Multiplier on device pixel ratio (render scale). */
  renderScale: number;
  fov: number;
  mouseSensitivity: number;
  padSensitivity: number;
  invertY: boolean;
  master: number;
  music: number;
  effects: number;
  ambience: number;
  showPerf: boolean;
  reduceShake: boolean;
  fpsLimit: 0 | 30 | 60 | 120;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'high',
  renderScale: 1,
  fov: 68,
  mouseSensitivity: 1,
  padSensitivity: 1,
  invertY: false,
  master: 0.8,
  music: 0.6,
  effects: 0.9,
  ambience: 0.7,
  showPerf: false,
  reduceShake: false,
  fpsLimit: 0,
};

export interface PresetValues {
  pixelRatioCap: number;
  shadowMapSize: number;
  shadows: boolean;
  bloom: boolean;
  msaa: number;
  anisotropy: number;
  embers: number;
  ao: boolean;
}

export const PRESETS: Record<QualityPreset, PresetValues> = {
  low: { pixelRatioCap: 1, shadowMapSize: 1024, shadows: true, bloom: false, msaa: 0, anisotropy: 2, embers: 250, ao: false },
  medium: { pixelRatioCap: 1.25, shadowMapSize: 2048, shadows: true, bloom: true, msaa: 2, anisotropy: 4, embers: 500, ao: false },
  high: { pixelRatioCap: 1.5, shadowMapSize: 2048, shadows: true, bloom: true, msaa: 4, anisotropy: 8, embers: 900, ao: false },
  ultra: { pixelRatioCap: 2, shadowMapSize: 4096, shadows: true, bloom: true, msaa: 4, anisotropy: 16, embers: 1400, ao: true },
};

const KEY = 'unbound.settings.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* storage unavailable */
  }
  // Lighter default on machines that report little memory / few cores (e.g. 8 GB laptops).
  const nav = navigator as Navigator & { deviceMemory?: number };
  const weak = (nav.deviceMemory !== undefined && nav.deviceMemory <= 8) || (navigator.hardwareConcurrency ?? 8) <= 6;
  return { ...DEFAULT_SETTINGS, quality: weak ? 'medium' : 'high' };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
