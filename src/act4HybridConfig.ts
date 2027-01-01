
export const ACT4_START_SEC = 360;
export const ACT4_DURATION_SEC = 300;
export const ACT4_END_SEC = ACT4_START_SEC + ACT4_DURATION_SEC;
export const ACT4_SCENE_COUNT = 11;
export const ACT4_SCENE_DURATION_SEC = ACT4_DURATION_SEC / ACT4_SCENE_COUNT;
export const ACT4_WARMUP_START_SEC = 340;

export type Act4PerfTier = 'high' | 'mid' | 'low';
export type Act4Backend = 'webgpu' | 'webgl2' | 'canvas2d';

export type Act4CameraMotion =
  | 'abyss_rise'
  | 'wave_tilt_up'
  | 'goat_push'
  | 'meteor_pan'
  | 'herd_orbit'
  | 'ridge_track'
  | 'cliff_watch'
  | 'whale_breach'
  | 'aurora_glide'
  | 'leap_arc'
  | 'niagara_wide'
  | 'finale_crown';

export interface Act4SceneLighting {
  keyHex: string;
  keyIntensity: number;
  hemiSkyHex: string;
  hemiGroundHex: string;
  hemiIntensity: number;
  rimHex: string;
  rimIntensity: number;
  exposure: number;
  heroLight: number;
  midLight: number;
  bgLight: number;
  laserMaxOpacity: number;
}

export interface Act4SceneMeta {
  index: number;
  id: string;
  startOffsetSec: number;
  durationSec: number;
  title: string;
  shortTitle: string;
  cue: string;
  narration: string;
  imageUrl: string;
  accentHex: string;
  secondaryHex: string;
  laserIntensity: number;
  waterfallStrength: number;
  fireworkRate: number;
  sheepVisibility: number;
  whaleVisibility: number;
  stormIntensity: number;
  slowMoWindowSec?: [number, number];
  cameraMotion: Act4CameraMotion;
  lighting: Act4SceneLighting;
}

export const ACT4_SCENES: readonly Act4SceneMeta[] = Object.freeze([
  {
    index: 1,
    id: 'cut_01',
    startOffsetSec: 0,
    durationSec: 25,
    title: '수면 정렬',
    shortTitle: '1. 정렬',
    cue: '수면 파동 · 드론 위치 정렬',
    narration: '밤바다 수면 위에서 드론들이 붉은 파동을 이루며 정렬합니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_01',
    accentHex: '#DC143C',
    secondaryHex: '#FFD166',
    laserIntensity: 0.04,
    waterfallStrength: 0,
    fireworkRate: 0.05,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'abyss_rise',
    lighting: {
      keyHex: '#B8CFFF',
      keyIntensity: 0.72,
      hemiSkyHex: '#1C2E54',
      hemiGroundHex: '#280A12',
      hemiIntensity: 0.42,
      rimHex: '#DC143C',
      rimIntensity: 2.2,
      exposure: 1.02,
      heroLight: 0.96,
      midLight: 0.76,
      bgLight: 0.48,
      laserMaxOpacity: 0.06,
    },
  },
  {
    index: 2,
    id: 'cut_02',
    startOffsetSec: 25,
    durationSec: 25,
    title: '절벽 앞의 산양',
    shortTitle: '2. 산양',
    cue: '황금 발판 · 산양 · 붉은 절벽',
    narration: '산양이 붉은 절벽 앞에 홀로 서 있습니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_02',
    accentHex: '#FFFFFF',
    secondaryHex: '#FFD166',
    laserIntensity: 0.04,
    waterfallStrength: 0,
    fireworkRate: 0.04,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'goat_push',
    lighting: {
      keyHex: '#FFF8EB',
      keyIntensity: 0.88,
      hemiSkyHex: '#1D2944',
      hemiGroundHex: '#2C0A12',
      hemiIntensity: 0.44,
      rimHex: '#FFD166',
      rimIntensity: 2.1,
      exposure: 1.04,
      heroLight: 1.0,
      midLight: 0.78,
      bgLight: 0.45,
      laserMaxOpacity: 0.05,
    },
  },
  {
    index: 3,
    id: 'cut_03',
    startOffsetSec: 50,
    durationSec: 25,
    title: '붉은 절벽',
    shortTitle: '3. 붉은절벽',
    cue: '광안대교 상공 붉은 절벽 · 폭포',
    narration: '광안대교 위로 거대한 붉은 절벽이 펼쳐집니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_03',
    accentHex: '#FF2A3C',
    secondaryHex: '#FF7849',
    laserIntensity: 0.92,
    waterfallStrength: 0.65,
    fireworkRate: 0.06,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'wave_tilt_up',
    lighting: {
      keyHex: '#FFC2B4',
      keyIntensity: 0.84,
      hemiSkyHex: '#261428',
      hemiGroundHex: '#3B0810',
      hemiIntensity: 0.46,
      rimHex: '#FF2A3C',
      rimIntensity: 2.5,
      exposure: 1.04,
      heroLight: 1.0,
      midLight: 0.78,
      bgLight: 0.48,
      laserMaxOpacity: 0.16,
    },
  },
  {
    index: 4,
    id: 'cut_04',
    startOffsetSec: 75,
    durationSec: 30,
    title: '소원의 유성우',
    shortTitle: '4. 유성우',
    cue: '산양에게 모이는 황금 유성우',
    narration: '밤하늘의 금빛 유성우가 산양 곁으로 모여듭니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_04',
    accentHex: '#FFD166',
    secondaryHex: '#FF5E78',
    laserIntensity: 0.08,
    waterfallStrength: 0,
    fireworkRate: 0.25,
    sheepVisibility: 0.18,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'meteor_pan',
    lighting: {
      keyHex: '#FFE8B0',
      keyIntensity: 0.86,
      hemiSkyHex: '#182442',
      hemiGroundHex: '#2B1612',
      hemiIntensity: 0.45,
      rimHex: '#FFD166',
      rimIntensity: 2.3,
      exposure: 1.05,
      heroLight: 1.0,
      midLight: 0.8,
      bgLight: 0.42,
      laserMaxOpacity: 0.07,
    },
  },
  {
    index: 5,
    id: 'cut_05',
    startOffsetSec: 105,
    durationSec: 30,
    title: '양 떼의 다리',
    shortTitle: '5. 양떼다리',
    cue: '양 떼 아치 다리 형성',
    narration: '모여든 빛이 양 떼가 되어 절벽으로 다리를 잇습니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_05',
    accentHex: '#FFE6A7',
    secondaryHex: '#FF4D4F',
    laserIntensity: 0.06,
    waterfallStrength: 0,
    fireworkRate: 0.12,
    sheepVisibility: 1.0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'herd_orbit',
    lighting: {
      keyHex: '#FFF1D0',
      keyIntensity: 0.9,
      hemiSkyHex: '#1C2846',
      hemiGroundHex: '#331214',
      hemiIntensity: 0.48,
      rimHex: '#FFD166',
      rimIntensity: 2.25,
      exposure: 1.06,
      heroLight: 1.0,
      midLight: 0.82,
      bgLight: 0.45,
      laserMaxOpacity: 0.06,
    },
  },
  {
    index: 6,
    id: 'cut_06',
    startOffsetSec: 135,
    durationSec: 25,
    title: '두 번째 절벽',
    shortTitle: '6. 두번째벽',
    cue: '첫 절벽 정상 · 두 번째 붉은 절벽',
    narration: '첫 절벽을 넘자 바다 건너 더 큰 절벽이 나타납니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_06',
    accentHex: '#FF3B30',
    secondaryHex: '#FFE6A7',
    laserIntensity: 0.05,
    waterfallStrength: 0,
    fireworkRate: 0.05,
    sheepVisibility: 0.85,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'cliff_watch',
    lighting: {
      keyHex: '#E5EEFF',
      keyIntensity: 0.8,
      hemiSkyHex: '#152038',
      hemiGroundHex: '#360A12',
      hemiIntensity: 0.42,
      rimHex: '#FF3B30',
      rimIntensity: 2.15,
      exposure: 1.0,
      heroLight: 0.98,
      midLight: 0.74,
      bgLight: 0.42,
      laserMaxOpacity: 0.06,
    },
  },
  {
    index: 7,
    id: 'cut_07',
    startOffsetSec: 160,
    durationSec: 30,
    title: '혹등고래',
    shortTitle: '7. 혹등고래',
    cue: '두 절벽 사이 혹등고래 도약',
    narration: '바다에서 혹등고래가 솟아올라 길을 이어 줍니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_07',
    accentHex: '#38BDF8',
    secondaryHex: '#7AE3DB',
    laserIntensity: 0.1,
    waterfallStrength: 0.15,
    fireworkRate: 0.14,
    sheepVisibility: 0.8,
    whaleVisibility: 1.0,
    stormIntensity: 0,
    cameraMotion: 'whale_breach',
    lighting: {
      keyHex: '#C7F0FF',
      keyIntensity: 0.92,
      hemiSkyHex: '#102A4C',
      hemiGroundHex: '#0A2538',
      hemiIntensity: 0.5,
      rimHex: '#38BDF8',
      rimIntensity: 2.45,
      exposure: 1.06,
      heroLight: 1.0,
      midLight: 0.82,
      bgLight: 0.46,
      laserMaxOpacity: 0.09,
    },
  },
  {
    index: 8,
    id: 'cut_08',
    startOffsetSec: 190,
    durationSec: 30,
    title: '도약',
    shortTitle: '8. 도약',
    cue: '산양 단독 도약 · 레이저 · 불꽃',
    narration: '산양이 밤하늘을 향해 힘차게 도약합니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_08',
    accentHex: '#FFD166',
    secondaryHex: '#FF3B30',
    laserIntensity: 0.88,
    waterfallStrength: 0,
    fireworkRate: 0.88,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    slowMoWindowSec: [12, 18],
    cameraMotion: 'leap_arc',
    lighting: {
      keyHex: '#FFF6DC',
      keyIntensity: 0.95,
      hemiSkyHex: '#1B2542',
      hemiGroundHex: '#331018',
      hemiIntensity: 0.5,
      rimHex: '#FFD166',
      rimIntensity: 2.5,
      exposure: 1.08,
      heroLight: 1.0,
      midLight: 0.84,
      bgLight: 0.48,
      laserMaxOpacity: 0.16,
    },
  },
  {
    index: 9,
    id: 'cut_09',
    startOffsetSec: 220,
    durationSec: 25,
    title: '동반 비상',
    shortTitle: '9. 동반비상',
    cue: '산양 · 혹등고래 상공 비상',
    narration: '산양과 고래가 나란히 광안대교 위를 가릅니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_09',
    accentHex: '#38BDF8',
    secondaryHex: '#FFD166',
    laserIntensity: 0.48,
    waterfallStrength: 0,
    fireworkRate: 0.72,
    sheepVisibility: 0,
    whaleVisibility: 1.0,
    stormIntensity: 0,
    cameraMotion: 'aurora_glide',
    lighting: {
      keyHex: '#E0F7FF',
      keyIntensity: 0.95,
      hemiSkyHex: '#12284A',
      hemiGroundHex: '#241426',
      hemiIntensity: 0.52,
      rimHex: '#38BDF8',
      rimIntensity: 2.5,
      exposure: 1.08,
      heroLight: 1.0,
      midLight: 0.85,
      bgLight: 0.48,
      laserMaxOpacity: 0.14,
    },
  },
  {
    index: 10,
    id: 'cut_10',
    startOffsetSec: 245,
    durationSec: 30,
    title: '2027 착지',
    shortTitle: '10. 2027착지',
    cue: '입체 2027 · 산양 정상 착지',
    narration: '붉은 절벽이 2027로 바뀌고 산양이 그 위에 내려앉습니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_10',
    accentHex: '#FF2A3C',
    secondaryHex: '#FFD166',
    laserIntensity: 0.24,
    waterfallStrength: 0,
    fireworkRate: 0.45,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'finale_crown',
    lighting: {
      keyHex: '#FFF4DE',
      keyIntensity: 0.96,
      hemiSkyHex: '#1D1D3B',
      hemiGroundHex: '#3A0B14',
      hemiIntensity: 0.5,
      rimHex: '#FF2A3C',
      rimIntensity: 2.55,
      exposure: 1.08,
      heroLight: 1.0,
      midLight: 0.84,
      bgLight: 0.46,
      laserMaxOpacity: 0.11,
    },
  },
  {
    index: 11,
    id: 'cut_11',
    startOffsetSec: 275,
    durationSec: 25,
    title: '2027 피날레',
    shortTitle: '11. 피날레',
    cue: '2027 · 황금 나이아가라 · 축포',
    narration: '황금 폭포와 불꽃 속에 2027년이 시작됩니다.',
    imageUrl: './data/act4-drones-11cuts.json#cut_11',
    accentHex: '#FFD166',
    secondaryHex: '#FF2A3C',
    laserIntensity: 0.36,
    waterfallStrength: 1.0,
    fireworkRate: 1.65,
    sheepVisibility: 0,
    whaleVisibility: 0,
    stormIntensity: 0,
    cameraMotion: 'niagara_wide',
    lighting: {
      keyHex: '#FFF7E0',
      keyIntensity: 1.0,
      hemiSkyHex: '#1F223D',
      hemiGroundHex: '#3D1410',
      hemiIntensity: 0.54,
      rimHex: '#FFD166',
      rimIntensity: 2.6,
      exposure: 1.1,
      heroLight: 1.0,
      midLight: 0.86,
      bgLight: 0.5,
      laserMaxOpacity: 0.12,
    },
  },
]);

export interface Act4SceneResolution {
  sceneIndex: number;
  sceneOffsetSec: number;
  localT: number;
  sceneProgress: number;
  meta: Act4SceneMeta;
  nextMeta: Act4SceneMeta | null;
  blendToNext: number;
  isSlowMo: boolean;
  timeScale: number;
  showShareCard: boolean;
}

export function resolveAct4Scene(finaleElapsedSec: number): Act4SceneResolution {
  const clampedGlobal = Math.max(ACT4_START_SEC, Math.min(ACT4_END_SEC - 0.001, finaleElapsedSec));
  const sceneOffsetSec = clampedGlobal - ACT4_START_SEC;

  let idx0 = ACT4_SCENES.length - 1;
  for (let i = 0; i < ACT4_SCENES.length; i++) {
    const s = ACT4_SCENES[i];
    if (sceneOffsetSec >= s.startOffsetSec && sceneOffsetSec < s.startOffsetSec + s.durationSec) {
      idx0 = i;
      break;
    }
  }

  const meta = ACT4_SCENES[idx0];
  const nextMeta = idx0 < ACT4_SCENES.length - 1 ? ACT4_SCENES[idx0 + 1] : null;
  const localT = Math.max(0, sceneOffsetSec - meta.startOffsetSec);
  const sceneProgress = Math.max(0, Math.min(1, localT / Math.max(1, meta.durationSec)));
  const fadeWindow = 2.2;
  const blendToNext =
    nextMeta && localT > meta.durationSec - fadeWindow
      ? Math.max(0, Math.min(1, (localT - (meta.durationSec - fadeWindow)) / fadeWindow))
      : 0;
  const isSlowMo = Boolean(
    meta.slowMoWindowSec &&
    localT >= meta.slowMoWindowSec[0] &&
    localT <= meta.slowMoWindowSec[1]
  );
  const timeScale = isSlowMo ? 0.35 : 1.0;
  const showShareCard = meta.index === ACT4_SCENE_COUNT && localT >= 17;

  return {
    sceneIndex: meta.index,
    sceneOffsetSec,
    localT,
    sceneProgress,
    meta,
    nextMeta,
    blendToNext,
    isSlowMo,
    timeScale,
    showShareCard,
  };
}

export function getAct4SceneJumpSec(sceneIndex: number): number {
  const clamped = Math.max(1, Math.min(ACT4_SCENE_COUNT, Math.floor(sceneIndex)));
  const meta = ACT4_SCENES[clamped - 1];
  return ACT4_START_SEC + meta.startOffsetSec + 0.05;
}

export function mapNyAct4ToHybridSec(
  nyFinaleElapsedSec: number,
  nyAct4StartSec = ACT4_START_SEC,
  nyAct4EndSec = ACT4_END_SEC
): number {
  const span = Math.max(1, nyAct4EndSec - nyAct4StartSec);
  const ratio = Math.max(0, Math.min(0.9999, (nyFinaleElapsedSec - nyAct4StartSec) / span));
  return ACT4_START_SEC + ratio * ACT4_DURATION_SEC;
}

export interface WatermarkPatchRect {
  x: number;
  y: number;
  w: number;
  h: number;
  srcX: number;
  featherPx: number;
}

export function getWatermarkPatchRect(srcW: number, srcH: number): WatermarkPatchRect {
  const x = Math.floor(srcW * 0.908);
  const y = Math.floor(srcH * 0.828);
  const w = Math.max(4, Math.ceil(srcW * 0.088));
  const h = Math.max(4, Math.ceil(srcH * 0.160));
  const srcX = Math.max(0, x - w);
  const featherPx = Math.max(8, Math.round(Math.min(w, h) * 0.24));
  return { x, y, w, h, srcX, featherPx };
}

export interface Act4PerfBudget {
  tier: Act4PerfTier;
  particleCount: number;
  maxDpr: number;
  reflectionScale: number;
  bloomStrength: number;
  allowPostBloom: boolean;
}

export const ACT4_PERF_BUDGETS: Readonly<Record<Act4PerfTier, Act4PerfBudget>> = Object.freeze({
  high: {
    tier: 'high',
    particleCount: 50000,
    maxDpr: 2.0,
    reflectionScale: 1.0,
    bloomStrength: 0.72,
    allowPostBloom: true,
  },
  mid: {
    tier: 'mid',
    particleCount: 24000,
    maxDpr: 1.5,
    reflectionScale: 0.5,
    bloomStrength: 0.48,
    allowPostBloom: true,
  },
  low: {
    tier: 'low',
    particleCount: 10000,
    maxDpr: 1.0,
    reflectionScale: 0.35,
    bloomStrength: 0.22,
    allowPostBloom: false,
  },
});

export interface Act4GovernorState {
  tier: Act4PerfTier;
  lowTimerSec: number;
  highTimerSec: number;
  emaFps: number;
}

export function createPerfGovernor(isMobile: boolean, isSoftwareGl: boolean): Act4GovernorState {
  const initialTier: Act4PerfTier = isSoftwareGl ? 'low' : isMobile ? 'mid' : 'high';
  return {
    tier: initialTier,
    lowTimerSec: 0,
    highTimerSec: 0,
    emaFps: isSoftwareGl ? 24 : 60,
  };
}

export function updatePerfGovernor(
  state: Act4GovernorState,
  fpsSample: number,
  dtSec: number,
  isMobile: boolean,
  isSoftwareGl: boolean
): Act4PerfBudget {
  if (isSoftwareGl) {
    state.tier = 'low';
    state.emaFps = fpsSample;
    return {
      ...ACT4_PERF_BUDGETS.low,
      particleCount: 8000,
    };
  }

  const clampedDt = Math.max(0, Math.min(0.25, dtSec));
  const clampedFps = Math.max(5, Math.min(120, fpsSample));
  state.emaFps = state.emaFps * 0.85 + clampedFps * 0.15;

  const downFromHigh = isMobile ? 42 : 50;
  const downFromMid = 34;
  const upToMid = 39;
  const upToHigh = 55;

  if (state.tier === 'high') {
    if (state.emaFps < downFromHigh) {
      state.lowTimerSec += clampedDt;
      state.highTimerSec = 0;
      if (state.lowTimerSec >= 1.5) {
        state.tier = 'mid';
        state.lowTimerSec = 0;
      }
    } else {
      state.lowTimerSec = 0;
    }
  } else if (state.tier === 'mid') {
    if (state.emaFps < downFromMid) {
      state.lowTimerSec += clampedDt;
      state.highTimerSec = 0;
      if (state.lowTimerSec >= 1.5) {
        state.tier = 'low';
        state.lowTimerSec = 0;
      }
    } else if (!isMobile && state.emaFps >= upToHigh) {
      state.highTimerSec += clampedDt;
      state.lowTimerSec = 0;
      if (state.highTimerSec >= 6.0) {
        state.tier = 'high';
        state.highTimerSec = 0;
      }
    } else {
      state.lowTimerSec = 0;
      state.highTimerSec = 0;
    }
  } else {
    if (state.emaFps >= upToMid) {
      state.highTimerSec += clampedDt;
      state.lowTimerSec = 0;
      if (state.highTimerSec >= 6.0) {
        state.tier = 'mid';
        state.highTimerSec = 0;
      }
    } else {
      state.highTimerSec = 0;
    }
  }

  return ACT4_PERF_BUDGETS[state.tier];
}

export interface ResponsiveCameraParams {
  fov: number;
  distance: number;
  planeScale: number;
  isPortrait: boolean;
}

export function getResponsiveCameraParams(aspect: number, baseFov = 46): ResponsiveCameraParams {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : 16 / 9;
  const isPortrait = safeAspect < 0.9;
  if (isPortrait) {
    return {
      fov: Math.min(68, baseFov + 12 + (0.9 - safeAspect) * 14),
      distance: 15.8 + (0.9 - safeAspect) * 6.5,
      planeScale: 0.92,
      isPortrait: true,
    };
  }
  return {
    fov: safeAspect > 2.0 ? baseFov - 3 : baseFov,
    distance: safeAspect > 1.9 ? 13.4 : 14.0,
    planeScale: 1.0,
    isPortrait: false,
  };
}

export function computeLruEvictions(
  accessOrder: string[],
  maxEntries: number,
  pinnedKeys: ReadonlySet<string> = new Set()
): string[] {
  const evicted: string[] = [];
  if (accessOrder.length <= maxEntries) return evicted;
  const excess = accessOrder.length - maxEntries;
  let removed = 0;
  for (let i = 0; i < accessOrder.length && removed < excess; i++) {
    const key = accessOrder[i];
    if (!pinnedKeys.has(key)) {
      evicted.push(key);
      removed++;
    }
  }
  return evicted;
}
