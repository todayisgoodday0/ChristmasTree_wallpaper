

export type SeasonMode = 'xmas' | 'ny2027';

export type NySceneId =
  | 'busan_bridge'
  | 'east_coast'
  | 'orangdae'
  | 'ferris_wheel'
  | 'lighthouse';

export type NySkyPhase = 'night' | 'dawn' | 'day' | 'sunset';

export interface NySceneMeta {
  id: NySceneId;
  order: number;
  label: string;
  shortLabel: string;
  subtitle: string;
  defaultSky: NySkyPhase;
}

export interface NySkyPhaseMeta {
  id: NySkyPhase;
  label: string;
}

export interface NyViewPreset {
  id: string;
  label: string;
  subtitle: string;
  yaw: number;
  pitch: number;
  camY: number;
  horizonRatio: number;
  fovMul: number;
  zoom: number;
}

export type NyDriveViewId = 'panorama' | 'driver' | 'chase';

export interface NyDriveViewMeta {
  id: NyDriveViewId;
  label: string;
  subtitle: string;
}

export type NyWishKind = 'lantern' | 'bottle';

export interface NyWishItem {
  id: string;
  kind: NyWishKind;
  text: string;
  author: string;
  createdAt: number;
  plazaSynced?: boolean;
}

export interface NyFinaleActMeta {
  act: number;
  jumpSec: number;
  endSec: number;
  shortLabel: string;
  label: string;
  cue: string;
  narration: string;
  color: string;
}

export interface NyDDayInfo {
  targetMs: number;
  switchoverMs: number;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isArrived: boolean;
  fillProgress: number;
  pillText: string;
}

export interface NyDriveWindowState {
  activeWindow: boolean;
  minutesToArrival: number;
  sunriseLabel: string;
  arrivalLabel: string;
  label: string;
}

export type WaterfallMode = 'none' | 'full' | 'center' | 'soft';

export interface NyFinalePhaseInfo {
  act: number;
  label: string;
  cue: string;
  narration: string;
  sectionColor: string;
  progress: number;
  countdownNum: number | null;
  show2027Burst: boolean;
  showWaterfall: boolean;
  waterfallMode: WaterfallMode;
  bellPulse: number;
  droneSubIndex: number;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface NyPrologueState {
  elapsedSec: number;
  remainingSec: number;
  countdownNum: number | null;
  label: string;
  cue: string;
  narration: string;
  progress: number;
}

export interface NySunriseCountdown {
  targetMs: number;
  remainingMs: number;
  totalSec: number;
  hours: number;
  minutes: number;
  seconds: number;
  sunriseLabel: string;
  text: string;
}

export const NY_FINALE_DURATION_SEC = 720;
export const NY_PRE_MIDNIGHT_SEC = 180;
export const NY_SUNRISE_MINUTES_KST = 7 * 60 + 47;
export const NY_DRIVE_END_MINUTES_KST = 7 * 60 + 42;

export const NY_PALETTE = Object.freeze({
  luminousBlue: '#1A4BB8',
  aquaLight: '#7AE3DB',
  crimsonRed: '#E63946',
  vermilion: '#FF3B30',
  sunriseGold: '#F4D35E',
  pureWhite: '#FFFFFF',
  silverWhite: '#E2E8F0',
  pastelPink: '#FFC4D6',
  rose: '#FF5C8A',
  emerald: '#34D399',
  ivory: '#FAF3E0',
});

export const NY_SCENES: readonly NySceneMeta[] = Object.freeze([
  {
    id: 'busan_bridge',
    order: 1,
    label: '1. 부산대교',
    shortLabel: '부산대교',
    subtitle: '광안대교풍 현수교 & 야경',
    defaultSky: 'night',
  },
  {
    id: 'east_coast',
    order: 2,
    label: '2. 동해안',
    shortLabel: '동해안',
    subtitle: '방파제 & 수평선 여명',
    defaultSky: 'dawn',
  },
  {
    id: 'orangdae',
    order: 3,
    label: '3. 오랑대',
    shortLabel: '오랑대',
    subtitle: '바위 절벽 위 해안 정자',
    defaultSky: 'dawn',
  },
  {
    id: 'ferris_wheel',
    order: 4,
    label: '4. 대관람차',
    shortLabel: '대관람차',
    subtitle: '해변 부두 네온 관람차',
    defaultSky: 'night',
  },
  {
    id: 'lighthouse',
    order: 5,
    label: '5. 등대',
    shortLabel: '등대',
    subtitle: '전망대 등대 & 아침 바다',
    defaultSky: 'dawn',
  },
]);

export const NY_SKY_PHASES: readonly NySkyPhaseMeta[] = Object.freeze([
  { id: 'night', label: '밤하늘' },
  { id: 'dawn', label: '새벽 여명' },
  { id: 'day', label: '겨울낮' },
  { id: 'sunset', label: '해질녘' },
]);

export const NY_VIEW_PRESETS: readonly NyViewPreset[] = Object.freeze([
  { id: 'default', label: '기본', subtitle: '아이레벨 히어로 뷰', yaw: 0, pitch: 0.04, camY: -12, horizonRatio: 0.56, fovMul: 1.0, zoom: 1.0 },
  { id: 'top_shot', label: '탑샷', subtitle: '수직 드론 오버헤드', yaw: 0, pitch: 0.36, camY: -115, horizonRatio: 0.28, fovMul: 0.90, zoom: 0.92 },
  { id: 'birds_eye', label: '버즈아이뷰', subtitle: '대각 항공 파노라마', yaw: -0.26, pitch: 0.24, camY: -78, horizonRatio: 0.35, fovMul: 0.88, zoom: 0.90 },
  { id: 'worms_eye', label: '웜즈아이뷰', subtitle: '수면 밀착 상향 웅장 뷰', yaw: 0.06, pitch: -0.18, camY: 24, horizonRatio: 0.69, fovMul: 1.12, zoom: 1.18 },
  { id: 'low_angle', label: '로우앵글', subtitle: '3/4 시네마틱 앙각', yaw: 0.22, pitch: -0.09, camY: 10, horizonRatio: 0.62, fovMul: 1.06, zoom: 1.12 },
]);

export const NY_DRIVE_VIEWS: readonly NyDriveViewMeta[] = Object.freeze([
  { id: 'panorama', label: '파노라마', subtitle: '조수석 창밖 해안·불꽃 광각 뷰' },
  { id: 'driver', label: '운전석', subtitle: '운전석 1인칭 핸들·도로 몰입 뷰' },
  { id: 'chase', label: '추격뷰', subtitle: '달리는 차량 후방 외부 추격 뷰' },
]);

export function normalizeDriveViewId(raw: string | null | undefined): NyDriveViewId {
  if (raw === 'driver' || raw === 'chase' || raw === 'panorama') return raw;
  return 'panorama';
}

export const NY_FINALE_ACTS: readonly NyFinaleActMeta[] = Object.freeze([
  {
    act: 1, jumpSec: 0, endSec: 120, shortLabel: '1막',
    label: '1막 · 새해의 시작',
    cue: '제야종 · 붉은 타상 불꽃',
    narration: '2027년 새해가 열립니다. 첫 불꽃이 밤바다 위로 오릅니다.',
    color: '#E63946',
  },
  {
    act: 2, jumpSec: 120, endSec: 240, shortLabel: '2막',
    label: '2막 · 은빛 물결',
    cue: '파스텔 불꽃 · 은빛 나이아가라',
    narration: '부드러운 불빛과 은빛 폭포가 바다를 채웁니다.',
    color: '#FFC4D6',
  },
  {
    act: 3, jumpSec: 240, endSec: 360, shortLabel: '3막',
    label: '3막 · 깊은 바다',
    cue: '3단 레이어 카무로 · 부채꼴 불꽃',
    narration: '세 층의 불꽃이 광안리 밤하늘을 넓게 비춥니다.',
    color: '#FF8A3D',
  },
  {
    act: 4, jumpSec: 360, endSec: 660, shortLabel: '4막 드론쇼',
    label: '4막 · 2027 드론쇼',
    cue: '3D 드론쇼 (11장면)',
    narration: '붉은 절벽을 넘어 2027로 향하는 드론쇼가 시작됩니다.',
    color: '#FF3B30',
  },
  {
    act: 5, jumpSec: 660, endSec: 720, shortLabel: '커튼콜',
    label: '커튼콜 · 여운',
    cue: '잔광 · 수상 등불',
    narration: '불빛이 잦아들고, 새해의 밤이 이어집니다.',
    color: '#F4D35E',
  },
]);

export const NY_STORAGE_KEYS = Object.freeze({
  season: 'app_season_mode_v1',
  scene: 'ny2027_scene_v1',
  sky: 'ny2027_sky_v1',
  wishes: 'ny2027_wishes_v1',
  hiddenUnlocked: 'ny2027_hidden_unlocked_v1',
  hiddenActive: 'ny2027_hidden_active_v1',
});

export const PRESERVED_XMAS_STORAGE_KEYS: readonly string[] = Object.freeze([
  'xmas_wish_text',
  'xmas_my_wishes',
  'xmas_hidden_unlocked',
  'xmas_room_id',
  'xmas_nick',
  'xmas_uuid',
]);

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function lerpHex(a: string, b: string, t: number): string {
  const c = clamp01(t);
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const r = Math.round(lerp(ca.r, cb.r, c));
  const g = Math.round(lerp(ca.g, cb.g, c));
  const bl = Math.round(lerp(ca.b, cb.b, c));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

export function rgbaFromHex(hex: string, alpha: number): string {
  const c = hexToRgb(hex);
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamp01(alpha).toFixed(3)})`;
}

export function normalizeSeasonMode(val: string | null | undefined): SeasonMode {
  return val === 'ny2027' ? 'ny2027' : 'xmas';
}

export function normalizeSceneId(val: string | null | undefined): NySceneId {
  return NY_SCENES.some(s => s.id === val) ? (val as NySceneId) : 'busan_bridge';
}

export function getPostChristmasSwitchoverMs(christmasYear = 2026): number {
  const xmasUtc = new Date(Date.UTC(christmasYear, 11, 25, 0, 0, 0));
  const day = xmasUtc.getUTCDay();
  const daysUntilMonday = ((8 - day) % 7) || 7;

  return Date.UTC(christmasYear, 11, 25 + daysUntilMonday, 0, 0, 0, 0);
}

export function shouldAutoEnableNewYear(nowMs: number, christmasYear = 2026): boolean {
  return nowMs >= getPostChristmasSwitchoverMs(christmasYear);
}

export function getNyDDayInfo(nowMs: number, targetYear = 2027): NyDDayInfo {
  const switchoverMs = getPostChristmasSwitchoverMs(targetYear - 1);

  const targetMs = Date.UTC(targetYear - 1, 11, 31, 15, 0, 0, 0);
  const remainingMs = Math.max(0, targetMs - nowMs);
  const isArrived = remainingMs <= 0;

  const totalSec = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const span = Math.max(1, targetMs - switchoverMs);
  const rawProgress = clamp01((nowMs - switchoverMs) / span);
  const fillProgress = isArrived ? 1 : Math.max(0.04, rawProgress);

  const pad = (n: number) => String(n).padStart(2, '0');
  const pillText = isArrived
    ? `HAPPY NEW YEAR ${targetYear}`
    : days > 0
      ? `D-${days} (${pad(hours)}:${pad(minutes)}:${pad(seconds)})`
      : `D-DAY ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;

  return {
    targetMs,
    switchoverMs,
    remainingMs,
    days,
    hours,
    minutes,
    seconds,
    isArrived,
    fillProgress,
    pillText,
  };
}

export function getNyDriveWindowState(nowMs: number): NyDriveWindowState {

  const kstDate = new Date(nowMs + 9 * 3600 * 1000);
  const curMin = kstDate.getUTCHours() * 60 + kstDate.getUTCMinutes();
  const activeWindow = curMin >= 3 && curMin < NY_DRIVE_END_MINUTES_KST;
  const minutesToArrival = curMin < NY_DRIVE_END_MINUTES_KST
    ? NY_DRIVE_END_MINUTES_KST - curMin
    : (24 * 60 - curMin) + NY_DRIVE_END_MINUTES_KST;
  const h = Math.floor(minutesToArrival / 60);
  const m = minutesToArrival % 60;
  const eta = h > 0 ? `${h}시간 ${m}분 후 도착` : `${m}분 후 일출 5분 전 도착`;

  return {
    activeWindow,
    minutesToArrival,
    sunriseLabel: '07:47',
    arrivalLabel: '07:42',
    label: activeWindow ? `일출 드라이빙 · ${eta}` : `일출 5분 전(07:42) 도착 코스`,
  };
}

export function getNySunriseCountdown(nowMs: number, targetYear = 2027): NySunriseCountdown {

  let targetMs = Date.UTC(targetYear - 1, 11, 31, 22, 47, 0, 0);
  if (nowMs >= targetMs) {

    const kst = new Date(nowMs + 9 * 3600 * 1000);
    const todaySunriseUtc = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), -9 + 7, 47, 0, 0);
    targetMs = nowMs < todaySunriseUtc ? todaySunriseUtc : todaySunriseUtc + 86400_000;
  }
  const remainingMs = Math.max(0, targetMs - nowMs);
  const totalSec = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    targetMs,
    remainingMs,
    totalSec,
    hours,
    minutes,
    seconds,
    sunriseLabel: '07:47',
    text: `일출까지 ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
  };
}

export function resolvePreMidnightEvent(elapsedSec: number): NyPrologueState {
  const t = Math.max(0, Math.min(NY_PRE_MIDNIGHT_SEC, elapsedSec));
  const remainingSec = Math.max(0, NY_PRE_MIDNIGHT_SEC - t);
  const countdownNum = (t >= NY_PRE_MIDNIGHT_SEC - 10 && t < NY_PRE_MIDNIGHT_SEC)
    ? Math.max(1, Math.min(10, Math.ceil(remainingSec)))
    : null;
  return {
    elapsedSec: t,
    remainingSec,
    countdownNum,
    label: '새해 3분 전 · 카운트다운',
    cue: countdownNum ? `새해 카운트다운 ${countdownNum}!` : '자정 카운트다운 대기',
    narration: countdownNum ? `${countdownNum}` : '잠시 후 2027년 새해가 밝아옵니다.',
    progress: clamp01(t / NY_PRE_MIDNIGHT_SEC),
  };
}

export function resolveAutoSkyPhase(hourFloat: number): NySkyPhase {
  const h = ((hourFloat % 24) + 24) % 24;
  if (h >= 5.5 && h < 8.0) return 'dawn';
  if (h >= 8.0 && h < 17.0) return 'day';
  if (h >= 17.0 && h < 19.2) return 'sunset';
  return 'night';
}

export function getSkyLightingFactor(phase: NySkyPhase): {
  dayLight: number;
  warmGlow: number;
  nightLights: number;
  sunElev: number;
} {
  switch (phase) {
    case 'day':
      return { dayLight: 1.0, warmGlow: 0.08, nightLights: 0.06, sunElev: 0.52 };
    case 'dawn':
      return { dayLight: 0.42, warmGlow: 0.92, nightLights: 0.48, sunElev: 0.04 };
    case 'sunset':
      return { dayLight: 0.36, warmGlow: 0.88, nightLights: 0.65, sunElev: 0.08 };
    case 'night':
    default:
      return { dayLight: 0.0, warmGlow: 0.0, nightLights: 1.0, sunElev: -0.35 };
  }
}

export function computeWaveHeightAt(
  xNorm: number,
  timeSec: number,
  waveLevel: number
): number {
  const lvl = Math.max(0, Math.min(2, waveLevel));
  const amp = lvl === 0 ? 0.35 : lvl === 1 ? 1.0 : 2.15;
  const spd = 0.8 + lvl * 0.72;
  const swell = Math.sin(xNorm * Math.PI * 3.0 + timeSec * spd) * 0.62;
  const chop = Math.sin(xNorm * Math.PI * 7.5 - timeSec * (spd * 1.45)) * 0.28;
  const tide = Math.sin(timeSec * (0.28 + lvl * 0.14)) * 0.45;
  return (swell + chop + tide) * amp;
}

export function resolveNyFinalePhase(elapsedSec: number): NyFinalePhaseInfo {
  const t = Math.max(0, Math.min(NY_FINALE_DURATION_SEC, elapsedSec));
  const progress = clamp01(t / Math.max(1, NY_FINALE_DURATION_SEC));
  const meta = NY_FINALE_ACTS.find(a => t < a.endSec) ?? NY_FINALE_ACTS[NY_FINALE_ACTS.length - 1];
  const bellPulse = (t >= 0 && t < 14)
    ? clamp01(1 - (t % 3.5) / 3.5)
    : 0;
  const waterfallMode: WaterfallMode =
    meta.act === 2 ? 'full'
      : meta.act === 3 ? 'soft'
        : (meta.act === 4 && t >= 635) ? 'full'
          : 'none';

  return {
    act: meta.act,
    label: meta.label,
    cue: meta.cue,
    narration: meta.narration,
    sectionColor: meta.color,
    progress,
    countdownNum: null,
    show2027Burst: (meta.act === 4 && t >= 605) || meta.act === 5 || (meta.act === 1 && t < 20),
    showWaterfall: waterfallMode !== 'none',
    waterfallMode,
    bellPulse,
    droneSubIndex: 0,
  };
}

export function getPreMidnightAutoStartOffsetSec(nowMs: number, targetYear = 2027): number | null {
  const targetMs = Date.UTC(targetYear - 1, 11, 31, 15, 0, 0, 0);
  const remSec = (targetMs - nowMs) / 1000;
  if (remSec > 0 && remSec <= NY_PRE_MIDNIGHT_SEC) {
    return NY_PRE_MIDNIGHT_SEC - remSec;
  }
  return null;
}

export function sanitizeResolutionText(raw: string, maxLen = 45): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}
