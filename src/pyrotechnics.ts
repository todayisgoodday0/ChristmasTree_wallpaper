

export const UNIFIED_ACT_PALETTES: Record<number, number[]> = {
  1: [0xf43f5e, 0x3b82f6, 0xfb923c, 0xfde68a],
  2: [0xef4444, 0xf97316, 0xfacc15, 0x22c55e, 0x38bdf8, 0xa855f7],
  3: [0x8b5cf6, 0xc4b5fd, 0xfde68a, 0xfb7185],
  4: [0x10b981, 0x22d3ee, 0xe879f9, 0xfb7185],
  5: [0xf43f5e, 0xfb923c, 0xfde68a, 0x10b981, 0x22d3ee, 0xa855f7, 0xe879f9, 0x3b82f6],
  6: [0xfde68a, 0xfffbeb],
};

export interface Vec3Pos {
  x: number;
  y: number;
  z: number;
}

export interface FestivalParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  delay: number;
  color: number;
  shiftColor?: number | null;
  drag: number;
  gravity: number;
  trailLength: number;
  strobe: boolean;
  crackle: boolean;
  centered?: boolean;
}

export interface FanSweepOptions {
  isMobile?: boolean;
  isHidden?: boolean;
}

type ColorInput = number | string;

function parseColorValue(c: ColorInput | null | undefined): number {
  if (typeof c === 'number' && Number.isFinite(c)) return c;
  if (typeof c === 'string') {
    const clean = c.trim();
    if (clean.startsWith('#')) return parseInt(clean.slice(1), 16);
    const num = Number(clean);
    if (!Number.isNaN(num)) return num;
  }
  return 0xfde68a;
}

function resolveOptionalHiddenAndArg<T>(
  arg4: boolean | T | null | undefined,
  arg5: T | null | undefined,
  fallback: T,
): { isHidden: boolean; value: T } {
  if (typeof arg4 === 'boolean') {
    return { isHidden: arg4, value: arg5 !== undefined && arg5 !== null ? arg5 : fallback };
  }
  return { isHidden: false, value: arg4 !== undefined && arg4 !== null ? arg4 : fallback };
}

export const FestivalPyrotechnics = {
  getTripleColors(
    isHiddenOrColors?: boolean | ColorInput[] | null,
    maybeColors?: ColorInput[] | null,
  ): number[] {
    const { value } = resolveOptionalHiddenAndArg<ColorInput[] | null>(
      isHiddenOrColors,
      maybeColors,
      null,
    );
    if (Array.isArray(value) && value.length >= 3) {
      return value.map(parseColorValue);
    }
    const festivalSets = [
      [0xfde68a, 0xf43f5e, 0x38bdf8],
      [0xfffbeb, 0xfb923c, 0x10b981],
      [0xfde68a, 0x38bdf8, 0xf43f5e],
      [0xfbbf24, 0xa855f7, 0x22d3ee],
    ];
    return festivalSets[Math.floor(Math.random() * festivalSets.length)];
  },

  spawnOmagariTripleShell(
    centerPos: Vec3Pos,
    baseRadius = 4.2,
    customColorsOrHidden: boolean | ColorInput[] | null = null,
    maybeColors: ColorInput[] | null = null,
  ): FestivalParticle[] {
    const { isHidden, value } = resolveOptionalHiddenAndArg<ColorInput[] | null>(
      customColorsOrHidden,
      maybeColors,
      null,
    );
    const colors = this.getTripleColors(value);
    const layers = [
      { count: 90, speed: baseRadius * 0.42, delay: 0.0, color: colors[0], shiftColor: null as number | null, drag: 0.965, crackleRate: 0.0 },
      { count: 160, speed: baseRadius * 0.72, delay: 0.14, color: colors[1], shiftColor: colors[0], drag: 0.96, crackleRate: 0.04 },
      { count: 240, speed: baseRadius * 1.0, delay: 0.28, color: colors[2], shiftColor: colors[1], drag: 0.955, crackleRate: 0.1 },
    ];
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const particles: FestivalParticle[] = [];

    layers.forEach((layer) => {
      for (let i = 0; i < layer.count; i++) {
        const y = 1 - (i / (layer.count - 1)) * 2;
        const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * i;
        const jitter = 0.95 + Math.random() * 0.1;

        particles.push({
          x: centerPos.x,
          y: centerPos.y,
          z: centerPos.z,
          vx: Math.cos(theta) * radiusAtY * layer.speed * jitter,
          vy: y * layer.speed * jitter,
          vz: Math.sin(theta) * radiusAtY * layer.speed * jitter,
          delay: layer.delay,
          color: layer.color,
          shiftColor: layer.shiftColor,
          drag: layer.drag,
          gravity: -0.012,
          trailLength: isHidden ? 1.3 : 1.15,
          strobe: Math.random() < 0.16,
          crackle: Math.random() < layer.crackleRate,
        });
      }
    });
    return particles;
  },

  spawnSeoulDecalcomania(
    offsetX = 8.5,
    heightY = 12.5,
    z = -4.5,
    customColorsOrHidden: boolean | ColorInput[] | null = null,
    maybeColors: ColorInput[] | null = null,
  ): FestivalParticle[] {
    const { isHidden, value } = resolveOptionalHiddenAndArg<ColorInput[] | null>(
      customColorsOrHidden,
      maybeColors,
      null,
    );
    const chosenColors = this.getTripleColors(value);
    const leftShell = this.spawnOmagariTripleShell(
      { x: -offsetX, y: heightY, z },
      4.0,
      isHidden,
      chosenColors,
    );
    const rightShell = leftShell.map((p) => ({ ...p, x: offsetX, vx: -p.vx }));
    return [...leftShell, ...rightShell];
  },

  spawnNishikiKamuro(
    centerPos: Vec3Pos,
    radius = 6.2,
    countOrHidden: boolean | number | null = 320,
    maybeCount: number | null = null,
  ): FestivalParticle[] {
    const { isHidden, value } = resolveOptionalHiddenAndArg<number>(
      countOrHidden,
      maybeCount,
      320,
    );
    const count = Math.max(40, Number(value) || 320);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const particles: FestivalParticle[] = [];
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 1.45;
      const clampedY = Math.max(-0.45, y);
      const r = Math.sqrt(Math.max(0, 1 - clampedY * clampedY));
      const theta = goldenAngle * i;
      const speed = radius * (0.85 + Math.random() * 0.25);

      particles.push({
        x: centerPos.x,
        y: centerPos.y,
        z: centerPos.z,
        vx: Math.cos(theta) * r * speed,
        vy: clampedY * speed,
        vz: Math.sin(theta) * r * speed,
        delay: 0,
        color: i % 3 === 0 ? 0xfffbeb : 0xfde68a,
        shiftColor: i % 5 === 0 ? 0xfb923c : null,
        drag: 0.935,
        gravity: -0.022,
        trailLength: isHidden ? 3.0 : 2.8,
        strobe: i % 4 === 0,
        crackle: i % 19 === 0,
      });
    }
    return particles;
  },

  spawnNagaokaPhoenixPanorama(
    spanWidth = 19.0,
    baseY = 14.5,
    z = -6.0,
    isHidden = false,
  ): FestivalParticle[] {
    const wingCount = 7;
    const wingColors = [0x38bdf8, 0x10b981, 0xfb923c, 0xfde68a, 0xfb923c, 0x10b981, 0x38bdf8];
    const particles: FestivalParticle[] = [];
    for (let w = 0; w < wingCount; w++) {
      const norm = (w / (wingCount - 1)) * 2 - 1;
      const originX = norm * (spanWidth * 0.5);
      const wingAngle = norm * 0.55;
      for (let i = 0; i < 64; i++) {
        const spread = (Math.random() - 0.5) * 0.65;
        const pitch = 0.55 + Math.abs(norm) * 0.35 + (Math.random() - 0.5) * 0.3;
        const speed = 5.2 + Math.random() * 1.9;
        particles.push({
          x: originX,
          y: baseY,
          z,
          vx: Math.sin(wingAngle + spread) * speed,
          vy: Math.cos(spread) * pitch * speed * 1.12,
          vz: (Math.random() - 0.5) * 1.5,
          delay: Math.abs(norm) * 0.14,
          color: Math.random() > 0.3 ? wingColors[w] : 0xfef3c7,
          shiftColor: w === 3 ? 0xfb923c : 0xfde68a,
          drag: 0.958,
          gravity: -0.017,
          trailLength: isHidden ? 2.7 : 2.4,
          strobe: Math.random() < 0.22,
          crackle: i % 16 === 0,
        });
      }
    }
    return particles;
  },

  spawnSeoulNiagaraCurtain(
    width = 24.0,
    topY = 6.2,
    z = -5.5,
    colsOrHidden: boolean | number | null = 64,
    maybeCols: number | null = null,
  ): FestivalParticle[] {
    const { isHidden, value } = resolveOptionalHiddenAndArg<number>(
      colsOrHidden,
      maybeCols,
      64,
    );
    const columns = Math.max(16, Number(value) || 64);
    const particles: FestivalParticle[] = [];
    for (let c = 0; c < columns; c++) {
      const frac = columns > 1 ? c / (columns - 1) : 0.5;
      const norm = frac * 2 - 1;
      const x = norm * (width * 0.5);
      const fuseDelay = frac * 0.68;
      for (let drop = 0; drop < 6; drop++) {
        particles.push({
          x: x + (Math.random() - 0.5) * 0.14,
          y: topY,
          z: z + (Math.random() - 0.5) * 0.2,
          vx: (Math.random() - 0.5) * 0.1,
          vy: -0.45 - Math.random() * 0.35,
          vz: (Math.random() - 0.5) * 0.1,
          delay: fuseDelay + drop * 0.11,
          color: drop % 2 === 0 ? 0xfffbeb : 0xfde68a,
          drag: 0.985,
          gravity: -0.026,
          trailLength: isHidden ? 2.8 : 2.5,
          strobe: drop % 3 === 0,
          crackle: false,
          centered: true,
        });
      }
    }
    return particles;
  },

  spawnDoubleVFanSweep(
    sideOffsetX = 9.2,
    baseY = 0.6,
    z = -2.5,
    raysPerFan = 7,
    customColors: ColorInput[] | null = null,
    opts: FanSweepOptions | null = null,
  ): FestivalParticle[] {
    const palette =
      Array.isArray(customColors) && customColors.length > 0
        ? customColors.map(parseColorValue)
        : [0xfde68a, 0xfbbf24, 0xfffbeb, 0xfb923c];

    const isCompact = Boolean(opts?.isMobile) || raysPerFan <= 5;
    const safeRays = Math.max(3, Math.min(isCompact ? 5 : 9, Number(raysPerFan) || 7));
    const sparksPerRay = isCompact ? 5 : 8;
    const tipIdx = sparksPerRay - 1;
    const trailLen = opts?.isHidden ? 2.6 : 2.45;
    const particles: FestivalParticle[] = [];

    ([-1, 1] as const).forEach((side) => {
      const originX = side * sideOffsetX;
      for (let r = 0; r < safeRays; r++) {
        const frac = safeRays > 1 ? r / (safeRays - 1) : 0.5;
        const norm = frac * 2 - 1;
        const angle = side * (0.28 + frac * 0.72);
        const rayDelay = Math.abs(norm) * 0.18;
        const baseColor = palette[r % palette.length];
        for (let spark = 0; spark < sparksPerRay; spark++) {
          const speed = 5.2 + spark * (isCompact ? 0.92 : 0.56) + (Math.random() - 0.5) * 0.25;
          particles.push({
            x: originX,
            y: baseY,
            z: z + (Math.random() - 0.5) * 0.3,
            vx: Math.sin(angle) * speed,
            vy: Math.cos(angle) * speed * 1.15,
            vz: (Math.random() - 0.5) * 0.4,
            delay: rayDelay + spark * (isCompact ? 0.036 : 0.022),
            color: spark === tipIdx ? 0xfffbeb : baseColor,
            shiftColor: spark === tipIdx ? null : 0xfde68a,
            drag: 0.95,
            gravity: -0.019,
            trailLength: trailLen,
            strobe: spark % 3 === 0,
            crackle: spark === tipIdx && r % 2 === 0,
            centered: true,
          });
        }
      }
    });
    return particles;
  },
};

export interface FestivalParticleLike {
  x?: number;
  centered?: boolean;
}

export interface WaterfallLayout {
  leftX: number;
  rightX: number;
  widthPx: number;
  topY: number;
  bottomY: number;
  heightPx: number;
  columns: number;
  fuseDuration: number;
}

export interface AnchorPoint {
  x: number;
  y: number;
  scale: number;
}

export interface PhotoFinaleLayout {
  waterfall: WaterfallLayout;
  leftFan: AnchorPoint;
  rightFan: AnchorPoint;
  leftChrys: AnchorPoint;
  rightChrys: AnchorPoint;
  leftLowerChrys: AnchorPoint;
  rightLowerChrys: AnchorPoint;
  leftKamuro: AnchorPoint;
  rightKamuro: AnchorPoint;
  centerKamuro: AnchorPoint;
}

export interface NiagaraSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  heat: number;
  size: number;
  seed: number;
}

export interface NiagaraColumnSpec {
  x: number;
  normX: number;
  igniteAt: number;
  speedScale: number;
  alphaScale: number;
  phase: number;
  widthPx: number;
  heightScale: number;
  offsetJitter: number;
  emitAccum: number;
}

export interface NiagaraCurtainState {
  age: number;
  duration: number;
  holdEnd: number;
  layout: WaterfallLayout;
  columns: NiagaraColumnSpec[];
  smokeAlpha: number;
  sparks: NiagaraSpark[];
  maxSparks: number;
}

export interface RibbonFireworkSpec {
  x: number;
  y: number;
  vx: number;
  vy: number;
  al: number;
  dc: number;
  col: string;
  shiftCol: string | null;
  sz: number;
  grav: number;
  drag: number;
  delay: number;
  trail: boolean;
  strobe: boolean;
  crackle: boolean;
  ribbon: boolean;
  maxTrail: number;
  ribbonWidth: number;
  ribbonColor: string;
  arcKind: 'kamuro' | 'chrys' | 'vfan';
  tailSec: number;
  bloomAlpha: number;
}

export function shouldCenterFestivalBatch(particles: FestivalParticleLike[] | null | undefined): boolean {
  if (!Array.isArray(particles) || particles.length === 0) return false;
  if (particles.length > 360) return true;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p && p.centered) return true;
    const px = typeof p?.x === 'number' && Number.isFinite(p.x) ? p.x : 0;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
  }
  const span = maxX - minX;
  return span > 2.0 && minX < -0.5 && maxX > 0.5 && Math.abs(minX + maxX) <= span * 0.25;
}

export function interleaveSymmetricParticles<T>(items: T[] | null | undefined): T[] {
  if (!Array.isArray(items) || items.length <= 2) {
    return Array.isArray(items) ? items.slice() : [];
  }
  const len = items.length;
  const out: T[] = new Array(len);
  const half = Math.ceil(len / 2);
  let write = 0;
  for (let i = 0; i < half; i++) {
    out[write++] = items[i];
    const mirror = i + half;
    if (mirror < len) out[write++] = items[mirror];
  }
  return out;
}

export function computePriorityEvictCount(
  currentCount: number,
  neededCount: number,
  maxCap: number,
): number {
  const safeCurrent = Math.max(0, Math.floor(currentCount));
  const safeNeeded = Math.max(0, Math.floor(neededCount));
  const safeCap = Math.max(0, Math.floor(maxCap));
  const deficit = safeCurrent + safeNeeded - safeCap;
  return deficit > 0 ? Math.min(safeCurrent, deficit) : 0;
}

export function computeWaterfallLayout(
  width: number,
  height: number,
  isPortrait: boolean,
  isMobile: boolean,
): WaterfallLayout {
  const W = Math.max(320, width);
  const H = Math.max(320, height);
  const leftFrac = isPortrait ? 0.04 : 0.14;
  const rightFrac = isPortrait ? 0.96 : 0.86;
  const leftX = W * leftFrac;
  const rightX = W * rightFrac;
  const topY = H * (isPortrait ? 0.55 : 0.525);
  const bottomY = H * 0.668;
  const columns = isMobile ? (isPortrait ? 92 : 120) : Math.min(240, Math.max(168, Math.round((rightX - leftX) / 4.8)));
  return {
    leftX,
    rightX,
    widthPx: rightX - leftX,
    topY,
    bottomY,
    heightPx: Math.max(58, bottomY - topY),
    columns,
    fuseDuration: isPortrait ? 0.55 : 0.68,
  };
}

export function computePhotoFinaleLayout(
  width: number,
  height: number,
  isPortrait: boolean,
  isMobile: boolean,
): PhotoFinaleLayout {
  const W = Math.max(320, width);
  const H = Math.max(320, height);
  const waterfall = computeWaterfallLayout(W, H, isPortrait, isMobile);
  const groundY = waterfall.bottomY + H * 0.012;
  const unit = Math.min(W, H * 1.48);
  const baseScale = Math.max(0.58, Math.min(1.28, unit / 860));

  return {
    waterfall,
    leftFan: { x: W * (isPortrait ? 0.14 : 0.135), y: groundY, scale: baseScale },
    rightFan: { x: W * (isPortrait ? 0.86 : 0.865), y: groundY, scale: baseScale },
    leftChrys: { x: W * (isPortrait ? 0.21 : 0.185), y: H * (isPortrait ? 0.32 : 0.285), scale: baseScale * 1.04 },
    rightChrys: { x: W * (isPortrait ? 0.79 : 0.815), y: H * (isPortrait ? 0.32 : 0.285), scale: baseScale * 1.04 },
    leftLowerChrys: { x: W * (isPortrait ? 0.24 : 0.22), y: H * (isPortrait ? 0.43 : 0.415), scale: baseScale * 0.66 },
    rightLowerChrys: { x: W * (isPortrait ? 0.76 : 0.78), y: H * (isPortrait ? 0.43 : 0.415), scale: baseScale * 0.66 },
    leftKamuro: { x: W * (isPortrait ? 0.35 : 0.395), y: H * (isPortrait ? 0.19 : 0.185), scale: baseScale * 1.18 },
    rightKamuro: { x: W * (isPortrait ? 0.65 : 0.605), y: H * (isPortrait ? 0.19 : 0.185), scale: baseScale * 1.18 },
    centerKamuro: { x: W * 0.50, y: H * (isPortrait ? 0.145 : 0.135), scale: baseScale * 1.28 },
  };
}

function fracHash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function createNiagaraCurtainState(
  width: number,
  height: number,
  isPortrait: boolean,
  isMobile: boolean,
  duration = 7.2,
): NiagaraCurtainState {
  const layout = computeWaterfallLayout(width, height, isPortrait, isMobile);
  const columns: NiagaraColumnSpec[] = [];
  for (let i = 0; i < layout.columns; i++) {
    const normX = layout.columns > 1 ? i / (layout.columns - 1) : 0.5;
    const h1 = fracHash(i + 1.3);
    const h2 = fracHash(i * 3.17 + 7.9);
    const h3 = fracHash(i * 5.71 + 19.3);
    const jitter = (h3 - 0.5) * (isMobile ? 2.2 : 3.4);
    const edgeTaper = Math.min(1, Math.min(normX, 1 - normX) / 0.06);
    columns.push({
      x: layout.leftX + normX * layout.widthPx + jitter,
      normX,
      igniteAt: normX * layout.fuseDuration + h1 * 0.045,
      speedScale: 0.78 + h2 * 0.48,
      alphaScale: (0.42 + h1 * 0.48) * (0.25 + 0.75 * edgeTaper),
      phase: h2 * Math.PI * 2,
      widthPx: (isMobile ? 0.9 : 1.05) + h3 * 0.75,
      heightScale: (0.86 + h2 * 0.20) * (0.84 + 0.16 * edgeTaper),
      offsetJitter: (h1 - 0.5) * 4.2,
      emitAccum: h1 * 0.08,
    });
  }
  return {
    age: 0,
    duration,
    holdEnd: Math.max(layout.fuseDuration + 1.6, duration - 1.6),
    layout,
    columns,
    smokeAlpha: 1,
    sparks: [],
    maxSparks: isMobile ? 420 : 880,
  };
}

export function stepNiagaraCurtainPhysics(
  state: NiagaraCurtainState,
  dt: number,
  isLow = false,
): void {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  state.age += safeDt;
  const { layout, columns, sparks } = state;
  const gravity = Math.max(95, layout.heightPx * 1.48);
  const floorY = layout.bottomY + Math.max(12, layout.heightPx * 0.18);
  const emitActive = state.age <= state.holdEnd;
  const emitFade = state.age > state.holdEnd
    ? Math.max(0, 1 - (state.age - state.holdEnd) / 0.55)
    : 1;
  const colStep = isLow ? 3 : 2;
  const baseRate = isLow ? 6.2 : 9.4;

  if (emitActive || emitFade > 0.05) {
    for (let i = 0; i < columns.length; i += colStep) {
      const col = columns[i];
      if (state.age < col.igniteAt) continue;
      const litTime = state.age - col.igniteAt;
      const ramp = Math.min(1, litTime / 0.12);
      col.emitAccum += safeDt * baseRate * ramp * emitFade * col.speedScale;
      while (col.emitAccum >= 1 && sparks.length < state.maxSparks) {
        col.emitAccum -= 1;
        const r1 = fracHash(state.age * 97.3 + i * 13.7 + sparks.length * 0.71);
        const r2 = fracHash(state.age * 53.1 + i * 7.9 + sparks.length * 1.13);
        const r3 = fracHash(state.age * 29.7 + i * 19.3 + sparks.length * 0.43);
        sparks.push({
          x: col.x + (r1 - 0.5) * 3.8,
          y: layout.topY + r2 * 4.5,
          vx: (r3 - 0.5) * 20,
          vy: 14 + r1 * 34 * col.speedScale,
          age: 0,
          life: (0.72 + r2 * 0.56) * col.heightScale,
          heat: 1,
          size: (isLow ? 1.45 : 1.75) + r3 * 1.15,
          seed: r1 * 6.283,
        });
      }
    }
  }

  const dampX = Math.pow(0.45, safeDt);
  const dampY = Math.pow(0.84, safeDt);
  for (let i = sparks.length - 1; i >= 0; i--) {
    const sp = sparks[i];
    sp.age += safeDt;
    if (sp.age >= sp.life || sp.y > floorY) {
      sparks[i] = sparks[sparks.length - 1];
      sparks.pop();
      continue;
    }
    const flutter = Math.sin(state.age * 4.2 + sp.seed * 19 + sp.y * 0.045) * 14;
    sp.vx = (sp.vx + flutter * safeDt) * dampX;
    sp.vy = (sp.vy + gravity * safeDt) * dampY;
    sp.x += sp.vx * safeDt;
    sp.y += sp.vy * safeDt;
    const p = sp.age / sp.life;
    sp.heat = Math.max(0, 1 - p * p * 0.92 - p * 0.08);
  }
}

export function buildGiantKamuroParticles(
  cx: number,
  cy: number,
  scale: number,
  opts: { isMobile?: boolean; isClimax?: boolean } = {},
): RibbonFireworkSpec[] {
  const isMob = Boolean(opts.isMobile);
  const isClimax = Boolean(opts.isClimax);
  const out: RibbonFireworkSpec[] = [];
  const rings = isMob
    ? [
        { count: 24, speedMin: 145, speedMax: 195 },
        { count: 38, speedMin: 235, speedMax: 305 },
      ]
    : [
        { count: 32, speedMin: 135, speedMax: 195 },
        { count: 48, speedMin: 220, speedMax: 295 },
        { count: isClimax ? 68 : 56, speedMin: 295, speedMax: 385 },
      ];

  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri];
    for (let i = 0; i < ring.count; i++) {
      const frac = i / ring.count;
      const angle = frac * Math.PI * 2 + (Math.random() - 0.5) * 0.09;
      const sp = (ring.speedMin + Math.random() * (ring.speedMax - ring.speedMin)) * scale;
      const vx = Math.cos(angle) * sp * 1.12;
      const vy = Math.sin(angle) * sp * 0.84 - 72 * scale;
      const isHighlight = (i + ri) % 4 === 0;
      out.push({
        x: cx,
        y: cy,
        vx,
        vy,
        al: 1.0,
        dc: (isClimax ? 0.16 : 0.20) + Math.random() * 0.06,
        col: isHighlight ? '#fff0b3' : '#f5be4f',
        shiftCol: '#d99126',
        sz: (isMob ? 2.1 : 2.35) + (ri === rings.length - 1 ? 0.35 : 0),
        grav: 142 * scale + 28,
        drag: 0.962,
        delay: ri * 0.04,
        trail: true,
        strobe: i % 6 === 0,
        crackle: i % 24 === 0,
        ribbon: true,
        maxTrail: isMob ? 10 : 18,
        ribbonWidth: isMob ? 1.15 : (ri === rings.length - 1 ? 1.4 : 1.1),
        ribbonColor: isHighlight ? '#ffd97d' : '#e6a532',
        arcKind: 'kamuro',
        tailSec: isMob ? 1.35 : 1.75,
        bloomAlpha: 0.24,
      });
    }
  }
  return out;
}

export function buildMultiColorChrysParticles(
  cx: number,
  cy: number,
  scale: number,
  opts: { isMobile?: boolean } = {},
): RibbonFireworkSpec[] {
  const isMob = Boolean(opts.isMobile);
  const out: RibbonFireworkSpec[] = [];
  const layers = isMob
    ? [
        { count: 22, speed: 112, colSet: ['#fbbf24', '#fef3c7', '#ef4444'], grav: 58, dc: 0.26 },
        { count: 34, speed: 202, colSet: ['#ef4444', '#10b981', '#fbbf24'], grav: 72, dc: 0.23 },
        { count: 44, speed: 292, colSet: ['#3b82f6', '#ef4444', '#fbbf24', '#10b981', '#60a5fa'], grav: 88, dc: 0.20 },
      ]
    : [
        { count: 26, speed: 115, colSet: ['#fbbf24', '#fef3c7', '#f43f5e'], grav: 56, dc: 0.24 },
        { count: 42, speed: 206, colSet: ['#ef4444', '#10b981', '#f59e0b'], grav: 68, dc: 0.22 },
        { count: 62, speed: 296, colSet: ['#3b82f6', '#ef4444', '#fbbf24', '#10b981', '#60a5fa'], grav: 82, dc: 0.19 },
      ];

  for (let li = 0; li < layers.length; li++) {
    const l = layers[li];
    for (let i = 0; i < l.count; i++) {
      const a = (Math.PI * 2 * i) / l.count + (Math.random() - 0.5) * 0.05;
      const sp = l.speed * scale * (0.90 + Math.random() * 0.16);
      const col = l.colSet[i % l.colSet.length];
      out.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * 0.94,
        al: 1.0,
        dc: l.dc + Math.random() * 0.04,
        col: li === layers.length - 1 && i % 7 === 0 ? '#fff5cc' : col,
        shiftCol: null,
        sz: isMob ? 1.95 : 2.15,
        grav: l.grav * scale + 16,
        drag: 0.970,
        delay: li * 0.03,
        trail: true,
        strobe: i % 8 === 0,
        crackle: li === 2 && i % 20 === 0,
        ribbon: true,
        maxTrail: isMob ? 9 : 14,
        ribbonWidth: isMob ? 1.05 : 1.25,
        ribbonColor: col,
        arcKind: 'chrys',
        tailSec: isMob ? 1.15 : 1.5,
        bloomAlpha: 0.28,
      });
    }
  }
  return out;
}

export function buildBargeVFanParticles(
  layout: PhotoFinaleLayout,
  isMobile: boolean,
): RibbonFireworkSpec[] {
  const out: RibbonFireworkSpec[] = [];
  const wings: Array<{ side: number; anchor: AnchorPoint }> = [
    { side: -1, anchor: layout.leftFan },
    { side: 1, anchor: layout.rightFan },
  ];
  const spokes = isMobile ? 8 : 11;

  for (const wing of wings) {
    const { side, anchor } = wing;
    const sc = anchor.scale;
    for (let s = 0; s < spokes; s++) {
      const frac = spokes > 1 ? s / (spokes - 1) : 0.5;
      const tilt = (-0.26 + frac * 1.20) * side;
      const delay = Math.abs(frac - 0.35) * 0.10;
      const baseSpeed = (390 + (1 - Math.abs(frac - 0.42)) * 155) * sc;
      const launchX = anchor.x + side * (frac - 0.5) * 76 * sc;
      for (let k = 0; k < 2; k++) {
        const speed = baseSpeed * (k === 0 ? 1.0 : 0.78);
        out.push({
          x: launchX,
          y: anchor.y,
          vx: Math.sin(tilt) * speed,
          vy: -Math.cos(tilt) * speed * 1.06,
          al: 1.0,
          dc: 0.22 + k * 0.04,
          col: k === 0 ? '#fff0b3' : '#f5be4f',
          shiftCol: null,
          sz: (k === 0 ? 2.6 : 2.0) * Math.max(0.78, sc),
          grav: 205 * sc + 38,
          drag: 0.964,
          delay: delay + k * 0.03,
          trail: true,
          strobe: false,
          crackle: k === 0 && s % 3 === 0,
          ribbon: true,
          maxTrail: isMobile ? 12 : 18,
          ribbonWidth: (k === 0 ? 1.75 : 1.25) * Math.max(0.78, sc),
          ribbonColor: k === 0 ? '#ffd97d' : '#e6a532',
          arcKind: 'vfan',
          tailSec: 1.45,
          bloomAlpha: 0.30,
        });
      }
    }

    const sprayCount = isMobile ? 14 : 24;
    for (let j = 0; j < sprayCount; j++) {
      const f = sprayCount > 1 ? j / (sprayCount - 1) : 0.5;
      const a = (-0.86 + f * 1.72) * 0.92;
      const sp = (180 + Math.random() * 145) * sc;
      out.push({
        x: anchor.x + (f - 0.5) * 62 * sc,
        y: anchor.y,
        vx: Math.sin(a) * sp,
        vy: -Math.cos(a) * sp * 0.96,
        al: 0.92,
        dc: 0.30 + Math.random() * 0.08,
        col: j % 2 === 0 ? '#ffe599' : '#f5be4f',
        shiftCol: null,
        sz: 1.9 * Math.max(0.75, sc),
        grav: 215 * sc + 38,
        drag: 0.958,
        delay: 0.03 + Math.random() * 0.12,
        trail: true,
        strobe: true,
        crackle: false,
        ribbon: true,
        maxTrail: isMobile ? 7 : 11,
        ribbonWidth: 1.05,
        ribbonColor: '#e6a532',
        arcKind: 'vfan',
        tailSec: 0.85,
        bloomAlpha: 0.24,
      });
    }
  }
  return interleaveSymmetricParticles(out);
}
