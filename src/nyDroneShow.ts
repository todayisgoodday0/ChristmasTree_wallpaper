

import { clamp01, hexToRgb, lerp, lerpHex, rgbaFromHex, type NyFinalePhaseInfo } from './newYear2027State.ts';
import { BUSAN_BRIDGE_CONSTANTS, project3D, type Camera3D } from './ny3dGeometry.ts';

export type DroneChapterId =
  | 'fireworks_only'
  | 'fog_voyage'
  | 'sheep_flock'
  | 'goat_lantern'
  | 'goat_climb'
  | 'white_goat_gallop'
  | 'goat_leap'
  | 'red_sun_2027'
  | 'curtain_embers';

export type RawDroneTuple = [number, number, number, number, number, number, number, number?];

export interface NyDrone3DDataset {
  version: number;
  formations: Partial<Record<DroneChapterId, { aspect?: number; points: RawDroneTuple[] }>>;
}

export interface DronePoint {
  nx: number;
  ny: number;
  nz: number;
  color: string;
  size: number;
  intensity: number;
  layer: 'body' | 'rim' | 'horn' | 'eye' | 'wing' | 'ring' | 'text' | 'trail' | 'fog' | 'hoof';
}

export interface SeaRipple {
  xNorm: number;
  yNorm: number;
  age: number;
  maxAge: number;
  color: string;
}

export interface BridgeStageLighting {
  deckLight: number;
  towerLight: number;
  tintHex: string;
  accentHex: string;
  blackout: boolean;
}

export interface BusanPaletteV7 {
  readonly midnight: '#0A0E1A';
  readonly pureWhite: '#FFFFFF';
  readonly silverWhite: '#E2E8F0';
  readonly crimson: '#E63946';
  readonly vermilion: '#FF3B30';
  readonly champagneGold: '#F4D35E';
  readonly softIvory: '#FAF3E0';
  readonly aquaIce: '#7AD7F0';
  readonly pastelPink: '#FFC4D6';
  readonly deepAmber: '#FF8A3D';
  readonly silverFog: '#CBE8FF';
}

export const V7_PALETTE: BusanPaletteV7 = Object.freeze({
  midnight: '#0A0E1A',
  pureWhite: '#FFFFFF',
  silverWhite: '#E2E8F0',
  crimson: '#E63946',
  vermilion: '#FF3B30',
  champagneGold: '#F4D35E',
  softIvory: '#FAF3E0',
  aquaIce: '#7AD7F0',
  pastelPink: '#FFC4D6',
  deepAmber: '#FF8A3D',
  silverFog: '#CBE8FF',
});

export const V5_PALETTE = V7_PALETTE;

export const V7_MIXER_COLORS = Object.freeze([
  { id: 'white', label: '순백', hex: '#FFFFFF', secondary: '#E2E8F0' },
  { id: 'red', label: '진홍', hex: '#E63946', secondary: '#FF6B35' },
  { id: 'gold', label: '골드', hex: '#F4D35E', secondary: '#FAF3E0' },
  { id: 'pastel', label: '파스텔', hex: '#FFC4D6', secondary: '#F4D35E' },
]);
export const V5_MIXER_COLORS = V7_MIXER_COLORS;

export type MixerTier = 'top' | 'mid' | 'base';

export interface WishTrailBadge {
  text: string;
  author: string;
  joinedAt: number;
  isPrior: boolean;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GLYPH_2027: Record<string, string[]> = {
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
};

export function getBridgeStageLighting(elapsedSec: number, isPrologue = false): BridgeStageLighting {
  const t = Math.max(0, elapsedSec);
  if (isPrologue) {

    const ramp = t > 165 ? clamp01((t - 165) / 15) * 0.45 : 0;
    return { deckLight: 0.14 + ramp, towerLight: 0.18 + ramp, tintHex: '#E63946', accentHex: '#FF8A3D', blackout: t < 170 };
  }
  if (t < 120) {

    return { deckLight: 0.86, towerLight: 0.92, tintHex: '#E63946', accentHex: '#FF9E44', blackout: false };
  }
  if (t < 240) {

    return { deckLight: 0.92, towerLight: 0.95, tintHex: '#FFF1DB', accentHex: '#FFC4D6', blackout: false };
  }
  if (t < 360) {

    return { deckLight: 1.0, towerLight: 1.0, tintHex: '#FF6B35', accentHex: '#F4D35E', blackout: false };
  }

  return { deckLight: 0.68, towerLight: 0.74, tintHex: '#F4D35E', accentHex: '#D8B4A0', blackout: false };
}

const _nySpriteCache = new Map<string, HTMLCanvasElement>();

export function getNyGlowSprite(r: number, g: number, b: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const qr = Math.min(255, Math.max(0, Math.round(r / 12) * 12));
  const qg = Math.min(255, Math.max(0, Math.round(g / 12) * 12));
  const qb = Math.min(255, Math.max(0, Math.round(b / 12) * 12));
  const k = `${qr},${qg},${qb}`;
  const hit = _nySpriteCache.get(k);
  if (hit) return hit;

  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const gctx = cv.getContext('2d');
  if (!gctx) return null;
  const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  const cr = Math.round(qr + (255 - qr) * 0.68);
  const cg = Math.round(qg + (255 - qg) * 0.68);
  const cb = Math.round(qb + (255 - qb) * 0.68);
  grad.addColorStop(0.0, `rgba(${cr},${cg},${cb},1.0)`);
  grad.addColorStop(0.18, `rgba(${qr},${qg},${qb},0.92)`);
  grad.addColorStop(0.44, `rgba(${qr},${qg},${qb},0.36)`);
  grad.addColorStop(0.76, `rgba(${qr},${qg},${qb},0.08)`);
  grad.addColorStop(1.0, `rgba(${qr},${qg},${qb},0.0)`);
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 64, 64);

  if (_nySpriteCache.size > 180) {
    const firstKey = _nySpriteCache.keys().next().value;
    if (firstKey !== undefined) _nySpriteCache.delete(firstKey);
  }
  _nySpriteCache.set(k, cv);
  return cv;
}

export function drawNyGlowDot(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radius: number,
  hex: string,
  alpha: number
): void {
  if (alpha <= 0.01 || radius <= 0.25) return;
  const { r, g, b } = hexToRgb(hex);
  const sp = getNyGlowSprite(r, g, b);
  ctx.globalAlpha = clamp01(alpha);
  if (sp) {
    ctx.drawImage(sp, sx - radius, sy - radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawNyCrossFlare(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  size: number,
  hex: string,
  alpha: number
): void {
  if (alpha <= 0.02 || size <= 1.2) return;
  const { r, g, b } = hexToRgb(hex);
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(sx, sy);
  const sp = getNyGlowSprite(r, g, b);
  if (sp) ctx.drawImage(sp, -size * 0.9, -size * 0.9, size * 1.8, size * 1.8);
  const beam = (rot: number, len: number, thick: number) => {
    ctx.save();
    ctx.rotate(rot);
    const grad = ctx.createLinearGradient(-len, 0, len, 0);
    grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
    grad.addColorStop(0.5, 'rgba(255,255,255,0.98)');
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, 0, len, thick, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  beam(0, size * 1.38, Math.max(0.65, size * 0.075));
  beam(Math.PI / 2, size * 1.38, Math.max(0.65, size * 0.075));
  beam(Math.PI / 4, size * 0.62, Math.max(0.45, size * 0.05));
  beam(-Math.PI / 4, size * 0.62, Math.max(0.45, size * 0.05));
  ctx.restore();
}

export function drawNyEmberThread(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  len: number,
  hex: string,
  alpha: number,
  seed: number
): void {
  if (alpha <= 0.02 || len < 4) return;
  const { r, g, b } = hexToRgb(hex);
  const grad = ctx.createLinearGradient(sx, sy, sx, sy + len);
  grad.addColorStop(0, `rgba(${r},${g},${b},${(alpha * 0.42).toFixed(3)})`);
  grad.addColorStop(0.7, `rgba(${r},${g},${b},${(alpha * 0.14).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = grad;
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx, sy + len);
  ctx.stroke();
  const beadT = 0.45 + (Math.abs(Math.sin(seed * 127.1 + 311.7) * 43758.5453) % 1) * 0.5;
  drawNyGlowDot(ctx, sx, sy + len * beadT, 2.5, hex, alpha * 0.68);
  ctx.restore();
}

function pushEllipsoid3D(
  out: DronePoint[],
  cx: number, cy: number, cz: number,
  rx: number, ry: number, rz: number,
  pitchRad: number,
  count: number,
  baseHex: string,
  rimHex: string,
  size: number,
  layer: DronePoint['layer'],
  rng: () => number,
  baseIntensity = 1.0
): void {
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  for (let i = 0; i < count; i++) {

    const u = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const shell = 0.86 + rng() * 0.14;
    const sr = Math.sqrt(Math.max(0, 1 - u * u)) * shell;
    const lx = sr * Math.cos(phi) * rx;
    const ly = u * ry * shell;
    const lz = sr * Math.sin(phi) * rz;

    const x = cx + lx * cp - ly * sp;
    const y = cy + lx * sp + ly * cp;
    const z = cz + lz;
    const rim = (u < -0.45 || Math.abs(lz / Math.max(0.001, rz)) > 0.72);
    out.push({
      nx: x, ny: y, nz: z,
      color: rim ? rimHex : baseHex,
      size: size * (0.86 + (rim ? 0.24 : rng() * 0.18)),
      intensity: baseIntensity * (rim ? 1.28 : (0.76 + (1 - (u + 1) * 0.5) * 0.34)),
      layer: rim ? 'rim' : layer,
    });
  }
}

function pushTube3D(
  out: DronePoint[],
  p0: [number, number, number],
  p1: [number, number, number],
  r0: number,
  r1: number,
  count: number,
  baseHex: string,
  tipHex: string,
  size: number,
  layer: DronePoint['layer'],
  rng: () => number,
  baseIntensity = 1.0
): void {
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const ang = rng() * Math.PI * 2;
    const rad = lerp(r0, r1, t);
    const cx = lerp(p0[0], p1[0], t) + Math.cos(ang) * rad * 0.55;
    const cy = lerp(p0[1], p1[1], t);
    const cz = lerp(p0[2], p1[2], t) + Math.sin(ang) * rad;
    out.push({
      nx: cx, ny: cy, nz: cz,
      color: t > 0.72 ? tipHex : baseHex,
      size: size * (t > 0.8 ? 1.15 : 0.92),
      intensity: baseIntensity * (t > 0.8 ? 1.32 : 0.95),
      layer: t > 0.86 && layer === 'body' ? 'hoof' : layer,
    });
  }
}

function pushHorns3D(
  out: DronePoint[],
  headX: number, headY: number, headZ: number,
  leanX: number,
  count: number,
  hornHex: string,
  tipHex: string,
  rng: () => number
): void {
  const half = Math.max(12, Math.floor(count / 2));
  for (const side of [-1, 1]) {
    for (let i = 0; i < half; i++) {
      const t = i / Math.max(1, half - 1);
      const hx = headX + leanX * t * 0.14 + Math.sin(t * Math.PI) * side * 0.012;
      const hy = headY - t * 0.17 + t * t * 0.04;
      const hz = headZ + side * (0.022 + t * 0.055);
      out.push({
        nx: hx + (rng() - 0.5) * 0.004,
        ny: hy + (rng() - 0.5) * 0.004,
        nz: hz,
        color: t > 0.55 ? tipHex : hornHex,
        size: 1.9 + t * 0.75,
        intensity: 1.35 + t * 0.25,
        layer: 'horn',
      });
    }
  }
}

function buildFogSwarm3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202766);
  const pts: DronePoint[] = [];
  for (let i = 0; i < targetCount; i++) {
    const u = rng();
    const angle = u * Math.PI * 2;
    const band = Math.sqrt(rng());
    const col = rng() < 0.28 ? '#7AD7F0' : (rng() < 0.10 ? '#F4D35E' : '#CBE8FF');
    pts.push({
      nx: Math.cos(angle) * band * 0.88,
      ny: 0.44 + Math.sin(angle) * band * 0.34 + Math.sin(u * 10) * 0.04,
      nz: (rng() - 0.5) * 0.72,
      color: col,
      size: 1.3 + rng() * 1.6,
      intensity: 0.72 + rng() * 0.62,
      layer: 'fog',
    });
  }
  return pts;
}

function buildStandingGoat3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202767);
  const pts: DronePoint[] = [];
  const main = '#E63946';
  const rim = '#FF9C7A';
  const gold = '#F4D35E';

  pushEllipsoid3D(pts, 0.02, 0.50, 0, 0.21, 0.115, 0.095, -0.05, Math.floor(targetCount * 0.36), main, rim, 1.9, 'body', rng, 1.05);
  pushEllipsoid3D(pts, -0.13, 0.37, 0, 0.07, 0.11, 0.06, -0.45, Math.floor(targetCount * 0.13), main, rim, 1.9, 'body', rng, 1.1);
  pushEllipsoid3D(pts, -0.19, 0.25, 0, 0.075, 0.055, 0.055, 0.28, Math.floor(targetCount * 0.11), main, gold, 1.9, 'body', rng, 1.18);

  pushTube3D(pts, [-0.15, 0.22, -0.04], [-0.11, 0.19, -0.08], 0.012, 0.005, 8, main, gold, 1.6, 'rim', rng, 1.1);
  pushTube3D(pts, [-0.15, 0.22, 0.04], [-0.11, 0.19, 0.08], 0.012, 0.005, 8, main, gold, 1.6, 'rim', rng, 1.1);

  const legN = Math.max(12, Math.floor(targetCount * 0.05));
  pushTube3D(pts, [-0.12, 0.58, -0.048], [-0.14, 0.89, -0.046], 0.024, 0.012, legN, main, gold, 1.85, 'body', rng, 1.02);
  pushTube3D(pts, [-0.08, 0.58, 0.048], [-0.06, 0.89, 0.046], 0.024, 0.012, legN, main, gold, 1.85, 'body', rng, 1.02);
  pushTube3D(pts, [0.13, 0.58, -0.050], [0.15, 0.89, -0.048], 0.026, 0.013, legN, main, gold, 1.85, 'body', rng, 1.02);
  pushTube3D(pts, [0.17, 0.58, 0.050], [0.21, 0.89, 0.048], 0.026, 0.013, legN, main, gold, 1.85, 'body', rng, 1.02);

  pushTube3D(pts, [0.22, 0.45, 0], [0.27, 0.41, 0], 0.012, 0.006, 8, gold, '#FFF8E0', 1.8, 'rim', rng, 1.2);
  pushHorns3D(pts, -0.17, 0.21, 0, 0.65, Math.floor(targetCount * 0.11), gold, '#FFF8D6', rng);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      pts.push({ nx: -0.23, ny: 0.245, nz: side * 0.036, color: '#FFFDF4', size: 2.8, intensity: 1.6, layer: 'eye' });
    }
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildSheepFlock3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202769);
  const pts: DronePoint[] = [];
  const herdCount = 22;
  const ptsPerSheep = Math.max(12, Math.floor((targetCount * 0.78) / herdCount));
  const flockColors = ['#FFFFFF', '#FFE4EC', '#F4D35E', '#FAF3E0', '#FFC4D6'];

  for (let s = 0; s < herdCount; s++) {
    const colIdx = s % 6;
    const rowIdx = Math.floor(s / 6);
    const sx = lerp(-0.56, 0.56, (colIdx + (rowIdx % 2) * 0.35 + (rng() - 0.5) * 0.18) / 5.5);
    const sy = lerp(0.28, 0.76, (rowIdx + (rng() - 0.5) * 0.25) / 3.2);
    const sz = lerp(-0.36, 0.36, rng());
    const col = flockColors[s % flockColors.length];
    const scale = 0.056 + (rng() - 0.5) * 0.012;

    pushEllipsoid3D(pts, sx, sy, sz, scale * 1.15, scale * 0.78, scale * 0.75, 0, Math.floor(ptsPerSheep * 0.75), col, '#FFFDF4', 1.6, 'body', rng, 1.12);

    pushEllipsoid3D(pts, sx - scale * 1.05, sy - scale * 0.15, sz, scale * 0.36, scale * 0.30, scale * 0.30, 0, 3, '#FFF8E0', '#F4D35E', 1.5, 'rim', rng, 1.25);
    for (const lx of [-0.55, 0.52]) {
      pts.push({ nx: sx + lx * scale, ny: sy + scale * 1.05, nz: sz, color: '#F4D35E', size: 1.4, intensity: 0.95, layer: 'hoof' });
    }
  }

  const arcN = Math.floor(targetCount * 0.22);
  for (let i = 0; i < arcN; i++) {
    const t = i / Math.max(1, arcN - 1);
    const a = lerp(-0.5, 2.25, t);
    const ax = -0.34 - Math.cos(a) * 0.36;
    const ay = 0.20 + Math.sin(a) * 0.14 - t * 0.08;
    const az = Math.sin(t * Math.PI) * 0.28;
    pts.push({
      nx: ax + (rng() - 0.5) * 0.024,
      ny: ay + (rng() - 0.5) * 0.024,
      nz: az,
      color: t > 0.7 ? '#FF6B6B' : '#E63946',
      size: 1.5 + t * 1.1,
      intensity: 1.05 + t * 0.4,
      layer: 'trail',
    });
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildClimbingGoat3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202770);
  const pts: DronePoint[] = [];
  const main = '#E63946';
  const gold = '#F4D35E';

  pushEllipsoid3D(pts, -0.02, 0.45, 0, 0.20, 0.105, 0.095, -0.38, Math.floor(targetCount * 0.30), main, '#FF8A5B', 1.85, 'body', rng, 1.08);
  pushEllipsoid3D(pts, 0.14, 0.31, 0, 0.068, 0.105, 0.06, 0.36, Math.floor(targetCount * 0.11), main, '#FF9E64', 1.85, 'body', rng, 1.12);
  pushEllipsoid3D(pts, 0.21, 0.22, 0, 0.068, 0.05, 0.05, -0.25, Math.floor(targetCount * 0.09), main, gold, 1.85, 'body', rng, 1.2);

  const legN = Math.max(10, Math.floor(targetCount * 0.04));
  pushTube3D(pts, [0.10, 0.42, -0.045], [0.22, 0.56, -0.04], 0.022, 0.011, legN, main, gold, 1.8, 'body', rng, 1.05);
  pushTube3D(pts, [0.14, 0.44, 0.045], [0.18, 0.64, 0.045], 0.022, 0.011, legN, main, gold, 1.8, 'body', rng, 1.05);
  pushTube3D(pts, [-0.14, 0.53, -0.048], [-0.17, 0.80, -0.045], 0.024, 0.012, legN, main, gold, 1.8, 'body', rng, 1.05);
  pushTube3D(pts, [-0.10, 0.55, 0.048], [-0.22, 0.84, 0.045], 0.024, 0.012, legN, main, gold, 1.8, 'body', rng, 1.05);
  pushHorns3D(pts, 0.19, 0.18, 0, -0.78, Math.floor(targetCount * 0.09), gold, '#FFF8D6', rng);

  const trailN = Math.floor(targetCount * 0.25);
  for (let i = 0; i < trailN; i++) {
    const t = i / Math.max(1, trailN - 1);
    pts.push({
      nx: lerp(-0.84, 0.82, t),
      ny: lerp(0.94, 0.26, t) + Math.sin(t * Math.PI * 3.2) * 0.03 + (rng() - 0.5) * 0.04,
      nz: (rng() - 0.5) * 0.34,
      color: t < 0.45 ? '#F4D35E' : (rng() < 0.55 ? '#E63946' : '#FF8A3D'),
      size: 1.5 + rng() * 1.2,
      intensity: 1.05 + rng() * 0.42,
      layer: 'trail',
    });
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildLeapingWingedGoat3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202771);
  const pts: DronePoint[] = [];
  const main = '#E63946';
  const gold = '#F4D35E';

  pushEllipsoid3D(pts, 0.0, 0.48, 0, 0.18, 0.095, 0.088, -0.68, Math.floor(targetCount * 0.22), main, gold, 1.9, 'body', rng, 1.15);
  pushEllipsoid3D(pts, 0.10, 0.30, 0, 0.06, 0.09, 0.055, 0.18, Math.floor(targetCount * 0.08), main, gold, 1.9, 'body', rng, 1.2);
  pushEllipsoid3D(pts, 0.14, 0.20, 0, 0.06, 0.045, 0.048, -0.25, Math.floor(targetCount * 0.07), main, '#FAF3E0', 1.9, 'body', rng, 1.25);

  const legN = Math.max(8, Math.floor(targetCount * 0.03));
  pushTube3D(pts, [0.09, 0.36, -0.04], [0.22, 0.44, -0.04], 0.02, 0.01, legN, main, gold, 1.8, 'body', rng, 1.1);
  pushTube3D(pts, [0.11, 0.40, 0.04], [0.23, 0.50, 0.04], 0.02, 0.01, legN, main, gold, 1.8, 'body', rng, 1.1);
  pushTube3D(pts, [-0.10, 0.62, -0.045], [-0.24, 0.84, -0.04], 0.022, 0.011, legN, main, gold, 1.8, 'body', rng, 1.1);
  pushTube3D(pts, [-0.06, 0.66, 0.045], [-0.15, 0.90, 0.04], 0.022, 0.011, legN, main, gold, 1.8, 'body', rng, 1.1);
  pushHorns3D(pts, 0.12, 0.16, 0, -0.72, Math.floor(targetCount * 0.07), gold, '#FFF8D6', rng);

  const feathers = 13;
  const ptsPerF = Math.max(6, Math.floor((targetCount * 0.44) / (feathers * 2)));
  for (const side of [-1, 1]) {
    for (let f = 0; f < feathers; f++) {
      const ft = f / (feathers - 1);
      const ang = lerp(-1.05, 0.38, ft);
      const len = lerp(0.58, 0.24, Math.pow(ft, 0.85));
      for (let s = 0; s < ptsPerF; s++) {
        const st = s / Math.max(1, ptsPerF - 1);
        const wx = side * (0.07 + Math.cos(ang) * len * st);
        const wy = 0.36 + Math.sin(ang) * len * st - Math.sin(st * Math.PI) * 0.07;
        const wz = -0.10 - st * 0.22 - (ft - 0.5) * 0.08;
        pts.push({
          nx: wx + (rng() - 0.5) * 0.008,
          ny: wy + (rng() - 0.5) * 0.008,
          nz: wz,
          color: st > 0.72 ? '#FAF3E0' : (f % 2 === 0 ? gold : main),
          size: 1.7 + st * 0.9,
          intensity: 1.05 + st * 0.45,
          layer: 'wing',
        });
      }
    }
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildWhiteGoatGallop3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202773);
  const pts: DronePoint[] = [];
  const white = '#FFFFFF';
  const silver = '#E2E8F0';
  const gold = '#F4D35E';

  pushEllipsoid3D(pts, -0.02, 0.44, 0, 0.22, 0.115, 0.105, -0.32, Math.floor(targetCount * 0.34), white, silver, 2.0, 'body', rng, 1.42);
  pushEllipsoid3D(pts, 0.15, 0.28, 0, 0.076, 0.115, 0.068, 0.35, Math.floor(targetCount * 0.13), white, silver, 2.0, 'body', rng, 1.46);
  pushEllipsoid3D(pts, 0.24, 0.21, 0, 0.076, 0.052, 0.054, -0.18, Math.floor(targetCount * 0.11), white, '#FAF3E0', 2.05, 'body', rng, 1.52);

  pushTube3D(pts, [0.18, 0.19, -0.04], [0.14, 0.16, -0.085], 0.014, 0.006, 8, silver, white, 1.7, 'rim', rng, 1.38);
  pushTube3D(pts, [0.18, 0.19, 0.04], [0.14, 0.16, 0.085], 0.014, 0.006, 8, silver, white, 1.7, 'rim', rng, 1.38);
  pushTube3D(pts, [-0.22, 0.47, 0], [-0.28, 0.44, 0], 0.015, 0.008, 8, white, silver, 1.85, 'rim', rng, 1.35);

  const legN = Math.max(11, Math.floor(targetCount * 0.045));
  pushTube3D(pts, [0.12, 0.40, -0.05], [0.32, 0.47, -0.05], 0.025, 0.012, legN, white, gold, 1.9, 'body', rng, 1.4);
  pushTube3D(pts, [0.14, 0.43, 0.05], [0.29, 0.56, 0.05], 0.025, 0.012, legN, silver, gold, 1.9, 'body', rng, 1.38);
  pushTube3D(pts, [-0.14, 0.52, -0.052], [-0.30, 0.72, -0.05], 0.027, 0.013, legN, white, gold, 1.9, 'body', rng, 1.4);
  pushTube3D(pts, [-0.12, 0.54, 0.052], [-0.25, 0.80, 0.05], 0.027, 0.013, legN, silver, gold, 1.9, 'body', rng, 1.38);

  pushHorns3D(pts, 0.21, 0.16, 0, -0.82, Math.floor(targetCount * 0.11), gold, '#FFFDF4', rng);

  const roadN = Math.floor(targetCount * 0.16);
  for (let i = 0; i < roadN; i++) {
    const t = i / Math.max(1, roadN - 1);
    pts.push({
      nx: lerp(-0.88, 0.88, t),
      ny: lerp(0.84, 0.34, t) + (rng() - 0.5) * 0.025,
      nz: (rng() - 0.5) * 0.24,
      color: rng() < 0.35 ? '#FF6B35' : '#FF3B30',
      size: 1.7 + rng() * 1.1,
      intensity: 1.25 + rng() * 0.35,
      layer: 'trail',
    });
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildRedSun20273D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202774);
  const pts: DronePoint[] = [];
  const sunCy = 0.50;

  const rings = [
    { r: 0.21, c: '#E63946', z: 0.08, n: 0.12, int: 1.25 },
    { r: 0.27, c: '#FF8A3D', z: 0.04, n: 0.14, int: 1.32 },
    { r: 0.33, c: '#F4D35E', z: 0.00, n: 0.16, int: 1.42 },
    { r: 0.39, c: '#FAF3E0', z: -0.04, n: 0.18, int: 1.36 },
  ];
  for (const ring of rings) {
    const cnt = Math.floor(targetCount * ring.n);
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * Math.PI * 2;
      pts.push({
        nx: Math.cos(a) * ring.r,
        ny: sunCy + Math.sin(a) * ring.r,
        nz: ring.z,
        color: ring.c,
        size: ring.r > 0.34 ? 2.0 : 1.75,
        intensity: ring.int,
        layer: 'ring',
      });
    }
  }

  const rayCount = 24;
  const ptsPerRay = Math.max(5, Math.floor((targetCount * 0.40) / rayCount));
  for (let r = 0; r < rayCount; r++) {
    const a = (r / rayCount) * Math.PI * 2;
    for (let s = 0; s < ptsPerRay; s++) {
      const t = s / Math.max(1, ptsPerRay - 1);
      const rad = lerp(0.40, 0.59, t);
      pts.push({
        nx: Math.cos(a) * rad,
        ny: sunCy + Math.sin(a) * rad,
        nz: -0.06 - t * 0.12,
        color: t > 0.62 ? '#E63946' : '#F4D35E',
        size: 1.7 - t * 0.4,
        intensity: 1.35 - t * 0.35,
        layer: 'ring',
      });
    }
  }
  return padOrTrim3D(pts, targetCount, rng);
}

function buildCurtainEmbers3D(targetCount: number): DronePoint[] {
  const rng = mulberry32(202799);
  const pts: DronePoint[] = [];
  for (let i = 0; i < targetCount; i++) {
    pts.push({
      nx: (rng() - 0.5) * 1.76,
      ny: rng() * 0.94,
      nz: (rng() - 0.5) * 0.85,
      color: rng() < 0.66 ? '#F4D35E' : (rng() < 0.88 ? '#FF8A3D' : '#E63946'),
      size: 1.3 + rng() * 2.0,
      intensity: 0.72 + rng() * 0.68,
      layer: 'trail',
    });
  }
  return pts;
}

function padOrTrim3D(pts: DronePoint[], targetCount: number, rng: () => number): DronePoint[] {
  if (pts.length === targetCount) return pts;
  if (pts.length > targetCount) {
    const out: DronePoint[] = [];
    for (let i = 0; i < targetCount; i++) {
      out.push(pts[Math.floor((i / targetCount) * pts.length)]);
    }
    return out;
  }
  const out = pts.slice();
  while (out.length < targetCount && pts.length > 0) {
    const ref = pts[Math.floor(rng() * pts.length)];
    out.push({
      ...ref,
      nx: ref.nx + (rng() - 0.5) * 0.015,
      ny: ref.ny + (rng() - 0.5) * 0.015,
      nz: ref.nz + (rng() - 0.5) * 0.02,
    });
  }
  return out;
}

const FORMATION_CACHE = new Map<string, DronePoint[]>();
let NY_DRONE_3D_DATA: NyDrone3DDataset | null = null;
let _nyDataPromise: Promise<boolean> | null = null;

function rgbToHex(r: number, g: number, b: number): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return `#${cr.toString(16).padStart(2, '0')}${cg.toString(16).padStart(2, '0')}${cb.toString(16).padStart(2, '0')}`;
}

const LAYER_CODE_MAP: DronePoint['layer'][] = ['body', 'rim', 'horn', 'wing', 'trail', 'fog', 'ring', 'eye'];

export function setNyDrone3DData(dataset: NyDrone3DDataset | null): void {
  NY_DRONE_3D_DATA = dataset;
  FORMATION_CACHE.clear();
}

export function hasLoadedNyDrone3DData(): boolean {
  return Boolean(NY_DRONE_3D_DATA && NY_DRONE_3D_DATA.formations);
}

export function getDroneFormationAspect(chapter: DroneChapterId): number {
  const loaded = NY_DRONE_3D_DATA?.formations?.[chapter]?.aspect;
  if (typeof loaded === 'number' && Number.isFinite(loaded) && loaded > 0.25 && loaded < 6) {
    return loaded;
  }
  switch (chapter) {
    case 'fog_voyage': return 2.8;
    case 'sheep_flock': return 2.4;
    case 'goat_lantern': return 1.05;
    case 'goat_climb': return 2.1;
    case 'white_goat_gallop': return 1.38;
    case 'goat_leap': return 1.85;
    case 'red_sun_2027': return 1.0;
    default: return 1.85;
  }
}

export async function loadNyDrone3DData(url = './data/ny-drone-3d.json'): Promise<boolean> {
  if (NY_DRONE_3D_DATA) return true;
  if (typeof fetch !== 'function') return false;
  if (_nyDataPromise) return _nyDataPromise;
  _nyDataPromise = (async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const json = (await res.json()) as NyDrone3DDataset;
      if (!json || typeof json !== 'object' || !json.formations) return false;
      setNyDrone3DData(json);
      return true;
    } catch {
      return false;
    } finally {
      _nyDataPromise = null;
    }
  })();
  return _nyDataPromise;
}

export function getDroneFormation(chapter: DroneChapterId, count = 520): DronePoint[] {
  if (chapter === 'fireworks_only') return [];
  const bucket = Math.max(160, Math.round(count / 40) * 40);
  const key = `v8:${NY_DRONE_3D_DATA ? 'json' : 'proc'}:${chapter}:${bucket}`;
  const cached = FORMATION_CACHE.get(key);
  if (cached) return cached;

  const entry = NY_DRONE_3D_DATA?.formations?.[chapter];
  if (entry && Array.isArray(entry.points) && entry.points.length > 0) {
    const raw = entry.points;
    const rng = mulberry32(chapter.length * 1009 + bucket);
    const converted: DronePoint[] = raw.map((t) => {
      const [nx, ny, nz, r, g, b, inten, lc] = t;
      const layer = LAYER_CODE_MAP[(lc ?? 0) % LAYER_CODE_MAP.length] ?? 'body';
      return {
        nx,
        ny,
        nz,
        color: rgbToHex(r, g, b),
        size: layer === 'eye' ? 2.4 : (layer === 'rim' || layer === 'horn' ? 1.95 : 1.72),
        intensity: Number.isFinite(inten) ? inten : 1.0,
        layer,
      };
    });
    const resampled = padOrTrim3D(converted, bucket, rng);
    FORMATION_CACHE.set(key, resampled);
    return resampled;
  }

  let built: DronePoint[];
  switch (chapter) {
    case 'fog_voyage': built = buildFogSwarm3D(bucket); break;
    case 'sheep_flock': built = buildSheepFlock3D(bucket); break;
    case 'goat_lantern': built = buildStandingGoat3D(bucket); break;
    case 'goat_climb': built = buildClimbingGoat3D(bucket); break;
    case 'white_goat_gallop': built = buildWhiteGoatGallop3D(bucket); break;
    case 'goat_leap': built = buildLeapingWingedGoat3D(bucket); break;
    case 'red_sun_2027': built = buildRedSun20273D(bucket); break;
    default: built = buildCurtainEmbers3D(bucket); break;
  }
  FORMATION_CACHE.set(key, built);
  return built;
}

export function resolveDroneChapterForPhase(
  elapsedSec: number,
  durationSec = 900
): { chapter: DroneChapterId; next: DroneChapterId; morphT: number } {
  const t = Math.max(0, Math.min(durationSec, elapsedSec));
  if (t < 540) return { chapter: 'fireworks_only', next: 'fireworks_only', morphT: 0 };
  if (t < 582) return { chapter: 'fog_voyage', next: 'sheep_flock', morphT: clamp01((t - 574) / 8) };
  if (t < 626) return { chapter: 'sheep_flock', next: 'goat_lantern', morphT: clamp01((t - 618) / 8) };
  if (t < 672) return { chapter: 'goat_lantern', next: 'goat_climb', morphT: clamp01((t - 664) / 8) };
  if (t < 720) return { chapter: 'goat_climb', next: 'white_goat_gallop', morphT: clamp01((t - 712) / 8) };
  if (t < 766) return { chapter: 'white_goat_gallop', next: 'goat_leap', morphT: clamp01((t - 758) / 8) };
  if (t < 802) return { chapter: 'goat_leap', next: 'red_sun_2027', morphT: clamp01((t - 794) / 8) };
  if (t < 840) return { chapter: 'red_sun_2027', next: 'curtain_embers', morphT: clamp01((t - 832) / 8) };
  return { chapter: 'curtain_embers', next: 'curtain_embers', morphT: 0 };
}

function drawVFanComets(
  ctx: CanvasRenderingContext2D,
  ox: number, oy: number,
  radius: number,
  spokes: number,
  colorA: string,
  colorB: string,
  alpha: number,
  phase: number,
  horizonY: number,
  h: number
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const fanHalf = Math.PI * 0.34;
  for (let i = 0; i < spokes; i++) {
    const u = spokes > 1 ? i / (spokes - 1) : 0.5;
    const ang = -Math.PI * 0.5 + lerp(-fanHalf, fanHalf, u);
    const pulse = 0.72 + 0.28 * Math.sin(phase * 3.8 + i * 0.65);
    const len = radius * pulse;
    const ex = ox + Math.cos(ang) * len;
    const ey = oy + Math.sin(ang) * len;
    const col = i % 2 === 0 ? colorA : colorB;
    const g = ctx.createLinearGradient(ox, oy, ex, ey);
    g.addColorStop(0, rgbaFromHex('#FFFDF4', alpha * 0.92));
    g.addColorStop(0.35, rgbaFromHex(col, alpha * 0.78));
    g.addColorStop(1, rgbaFromHex(col, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = 2.0 + pulse * 0.9;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    ctx.fillStyle = rgbaFromHex('#FFFDF4', alpha * pulse * 0.92);
    ctx.beginPath();
    ctx.arc(ex, ey, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  const rg = ctx.createRadialGradient(ox, Math.min(h, horizonY + 18), 4, ox, Math.min(h, horizonY + 18), radius * 0.65);
  rg.addColorStop(0, rgbaFromHex(colorA, alpha * 0.34));
  rg.addColorStop(1, rgbaFromHex(colorA, 0));
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.arc(ox, Math.min(h, horizonY + 18), radius * 0.65, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSeaMistCurtain(
  ctx: CanvasRenderingContext2D,
  w: number,
  horizonY: number,
  colorHex: string,
  alpha: number,
  elapsedSec: number
): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const puffs = 8;
  for (let i = 0; i < puffs; i++) {
    const u = i / (puffs - 1);
    const px = u * w + Math.sin(elapsedSec * 0.25 + i * 1.4) * 32;
    const py = horizonY - 6 + Math.cos(elapsedSec * 0.3 + i) * 6;
    const rw = w * 0.20;
    const rh = 34 + (i % 3) * 14;
    const mg = ctx.createRadialGradient(px, py, 6, px, py, rw);
    mg.addColorStop(0, rgbaFromHex(colorHex, alpha * 0.42));
    mg.addColorStop(0.55, rgbaFromHex(colorHex, alpha * 0.14));
    mg.addColorStop(1, rgbaFromHex(colorHex, 0));
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.ellipse(px, py, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBeachSpectators(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tintHex: string,
  ambient: number
): void {

  ctx.save();
  const baseH = Math.min(46, Math.max(24, h * 0.055));
  const topY = h - baseH;
  const sg = ctx.createLinearGradient(0, topY, 0, h);
  sg.addColorStop(0, 'rgba(6, 9, 18, 0)');
  sg.addColorStop(0.45, 'rgba(6, 9, 18, 0.56)');
  sg.addColorStop(1, 'rgba(5, 7, 14, 0.90)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, topY, w, baseH);

  const count = Math.min(72, Math.max(28, Math.floor(w / 20)));
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * (w / count) + Math.sin(i * 4.7) * 5;
    const hr = 3.2 + (i % 4) * 0.7;
    const hy = h - 10 - (i % 3) * 4.5;
    ctx.fillStyle = 'rgba(7, 9, 16, 0.88)';
    ctx.beginPath();
    ctx.arc(x, hy, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x - hr * 1.15, hy + hr * 0.7, hr * 2.3, 14);
    if (ambient > 0.15 && i % 3 === 0) {
      ctx.strokeStyle = rgbaFromHex(tintHex, ambient * 0.34);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(x, hy, hr, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderInteractiveSeaRipples(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  ripples: SeaRipple[]
): void {
  if (!ripples.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const seaH = Math.max(40, h - horizonY);
  for (const r of ripples) {
    const t = clamp01(r.age / Math.max(0.01, r.maxAge));
    const cx = r.xNorm * w;
    const cy = horizonY + r.yNorm * seaH;
    const rx = 18 + t * (90 + r.yNorm * 110);
    const ry = rx * (0.20 + r.yNorm * 0.12);
    const a = (1 - t) * (1 - t) * 0.72;
    ctx.strokeStyle = rgbaFromHex(r.color, a);
    ctx.lineWidth = 2.4 - t * 1.3;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (t > 0.14) {
      ctx.strokeStyle = rgbaFromHex('#FFFFFF', a * 0.48);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 0.62, ry * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderVertical3TierStage(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  cam: Camera3D,
  phase: NyFinalePhaseInfo,
  elapsedSec: number,
  droneBudget: number,
  beatEnergy: number,
  zeroGravity: boolean,
  wishBadges: WishTrailBadge[],
  sceneId: string
): void {
  const droneCenterZ = 215;
  const beatBoost = 0.85 + beatEnergy * 0.45;
  const isPrologue = phase.act === 0;
  const isAct1 = phase.act === 1;
  const isAct2 = phase.act === 2;
  const isAct3 = phase.act === 3;
  const isDroneAct = false;
  const isCurtain = phase.act === 5;
  const chapter: DroneChapterId = isCurtain ? 'curtain_embers' : 'fireworks_only';
  const next: DroneChapterId = chapter;
  const morphT = 0;
  const smoothMorph = 0;
  const dim2sBlackout = false;

  const brZ = 232;
  const brDeckY = BUSAN_BRIDGE_CONSTANTS.deckY;
  const brTowerX = BUSAN_BRIDGE_CONSTANTS.towerX;
  const brTowerTopY = BUSAN_BRIDGE_CONSTANTS.towerTopY;
  const brAnchorX = BUSAN_BRIDGE_CONSTANTS.anchorX;

  const deckLeft = project3D({ x: -brAnchorX - 65, y: brDeckY, z: brZ }, cam) ?? { x: w * 0.12, y: horizonY - 8, s: 1 };
  const deckRight = project3D({ x: brAnchorX + 65, y: brDeckY, z: brZ }, cam) ?? { x: w * 0.88, y: horizonY - 8, s: 1 };
  const towerL = project3D({ x: -brTowerX, y: brTowerTopY + 12, z: brZ }, cam) ?? { x: w * 0.30, y: horizonY - 70, s: 1 };
  const towerR = project3D({ x: brTowerX, y: brTowerTopY + 12, z: brZ }, cam) ?? { x: w * 0.70, y: horizonY - 70, s: 1 };

  if (isPrologue) {
    drawSeaMistCurtain(ctx, w, horizonY, '#E63946', 0.24, elapsedSec);
  } else if (isAct1 || isAct3) {
    drawSeaMistCurtain(ctx, w, horizonY, '#E63946', 0.30, elapsedSec);
  } else if (isAct2) {
    drawSeaMistCurtain(ctx, w, horizonY, '#FFC4D6', 0.28, elapsedSec);
  } else if (isCurtain) {
    drawSeaMistCurtain(ctx, w, horizonY, '#F4D35E', 0.22, elapsedSec);
  }

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  if (isPrologue) {
    const pLines = [
      [w * 0.02, h * 0.22, w * 0.96, h * 0.50],
      [w * 0.98, h * 0.20, w * 0.06, h * 0.54],
      [w * 0.22, h * 0.52, w * 0.78, h * 0.34],
    ];
    for (let i = 0; i < pLines.length; i++) {
      const [x0, y0, x1, y1] = pLines[i];
      ctx.strokeStyle = rgbaFromHex('#E63946', 0.30 + 0.12 * Math.sin(elapsedSec * 1.4 + i));
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }

    for (let i = 0; i < 11; i++) {
      const fx = lerp(w * 0.16, w * 0.84, i / 10) + Math.sin(elapsedSec * 0.7 + i) * 3;
      const fy = horizonY + 8 + (i % 3) * 11;
      const fl = 0.60 + 0.40 * Math.sin(elapsedSec * 4.8 + i * 2.1);
      const tilt = (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 3) * 0.15);

      for (let s = 0; s < 5; s++) {
        const ang = -Math.PI * 0.5 + tilt + (s - 2) * 0.14;
        const len = (18 + s * 4.5 + Math.sin(elapsedSec * 8 + i + s) * 6) * fl;
        const ex = fx + Math.cos(ang) * len;
        const ey = fy + Math.sin(ang) * len;
        const sg = ctx.createLinearGradient(fx, fy, ex, ey);
        sg.addColorStop(0, rgbaFromHex('#FFF5D6', 0.85 * fl));
        sg.addColorStop(0.45, rgbaFromHex('#FF6B35', 0.62 * fl));
        sg.addColorStop(1, 'rgba(230, 57, 70, 0)');
        ctx.strokeStyle = sg;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(ex, ey); ctx.stroke();
      }

      const fg = ctx.createRadialGradient(fx, fy, 1, fx, fy, 18 * fl);
      fg.addColorStop(0, rgbaFromHex('#FFF5D6', 0.90 * fl));
      fg.addColorStop(0.4, rgbaFromHex('#FF5E2B', 0.58 * fl));
      fg.addColorStop(1, 'rgba(230, 57, 70, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(fx, fy, 18 * fl, 0, Math.PI * 2); ctx.fill();

      for (let r = 0; r < 6; r++) {
        const ry = fy + 8 + r * ((h - fy - 24) / 7);
        const rw = (8 + r * 3.8) * fl;
        ctx.fillStyle = rgbaFromHex(r < 2 ? '#FF6B35' : '#E63946', (0.34 - r * 0.048) * fl);
        ctx.beginPath();
        ctx.ellipse(fx + Math.sin(elapsedSec * 2.2 + i + r) * 5, ry, rw, 1.8 + r * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (isAct1) {
    [0.20, 0.40, 0.60, 0.80].forEach((u, idx) => {
      const bx = lerp(deckLeft.x, deckRight.x, u);
      const by = lerp(deckLeft.y, deckRight.y, u) + 18;
      drawVFanComets(ctx, bx, by, Math.min(w * 0.14, 155), 7, '#FFFDF4', '#E63946', 0.72 * beatBoost, elapsedSec + idx * 0.6, horizonY, h);
    });
  }

  if (isAct3) {
    for (let i = 0; i < 9; i++) {
      const u = i / 8;
      const bx = lerp(deckLeft.x, deckRight.x, u);
      const by = (i === 2 || i === 6) ? towerL.y + 8 : lerp(deckLeft.y, deckRight.y, u) + 4;
      drawVFanComets(ctx, bx, by, Math.min(w * 0.13, 145), 9, '#E63946', '#F4D35E', 0.78 * beatBoost, elapsedSec + i * 0.3, horizonY, h);
    }
    [0.37, 0.63].forEach((u, idx) => {
      const bx = lerp(deckLeft.x, deckRight.x, u);
      drawVFanComets(ctx, bx, horizonY + 10, Math.min(w * 0.12, 128), 9, '#FF6B35', '#F4D35E', 0.74 * beatBoost, elapsedSec + idx, horizonY, h);
    });
  }

  if (!isPrologue && !dim2sBlackout && phase.act !== 4) {
    const drawVolumetricCone = (
      ox: number, oy: number, angle: number, len: number,
      baseHalfW: number, tipHalfW: number, hexCol: string, alpha: number
    ) => {
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const px = -dy;
      const py = dx;
      const ex = ox + dx * len;
      const ey = oy + dy * len;

      const hazeG = ctx.createLinearGradient(ox, oy, ex, ey);
      hazeG.addColorStop(0, rgbaFromHex(hexCol, alpha * 0.56));
      hazeG.addColorStop(0.32, rgbaFromHex(hexCol, alpha * 0.24));
      hazeG.addColorStop(0.75, rgbaFromHex(hexCol, alpha * 0.06));
      hazeG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hazeG;
      ctx.beginPath();
      ctx.moveTo(ox - px * baseHalfW, oy - py * baseHalfW);
      ctx.lineTo(ox + px * baseHalfW, oy + py * baseHalfW);
      ctx.lineTo(ex + px * tipHalfW, ey + py * tipHalfW);
      ctx.lineTo(ex - px * tipHalfW, ey - py * tipHalfW);
      ctx.closePath();
      ctx.fill();

      const midG = ctx.createLinearGradient(ox, oy, ex, ey);
      midG.addColorStop(0, rgbaFromHex('#FFF9E8', alpha * 0.72));
      midG.addColorStop(0.22, rgbaFromHex(hexCol, alpha * 0.44));
      midG.addColorStop(0.8, rgbaFromHex(hexCol, alpha * 0.08));
      midG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = midG;
      ctx.beginPath();
      ctx.moveTo(ox - px * Math.max(1, baseHalfW * 0.34), oy - py * Math.max(1, baseHalfW * 0.34));
      ctx.lineTo(ox + px * Math.max(1, baseHalfW * 0.34), oy + py * Math.max(1, baseHalfW * 0.34));
      ctx.lineTo(ex + px * (tipHalfW * 0.28), ey + py * (tipHalfW * 0.28));
      ctx.lineTo(ex - px * (tipHalfW * 0.28), ey - py * (tipHalfW * 0.28));
      ctx.closePath();
      ctx.fill();

      const coreG = ctx.createLinearGradient(ox, oy, ex, ey);
      coreG.addColorStop(0, rgbaFromHex('#FFFFFF', alpha * 0.85));
      coreG.addColorStop(0.35, rgbaFromHex(hexCol, alpha * 0.45));
      coreG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.strokeStyle = coreG;
      ctx.lineWidth = Math.max(0.9, baseHalfW * 0.32);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      const flareR = Math.max(8, baseHalfW * 3.8);
      const fg = ctx.createRadialGradient(ox, oy, 1, ox, oy, flareR);
      fg.addColorStop(0, rgbaFromHex('#FFFDF5', alpha * 0.82));
      fg.addColorStop(0.35, rgbaFromHex(hexCol, alpha * 0.34));
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(ox, oy, flareR, 0, Math.PI * 2);
      ctx.fill();
    };

    const drawSeaGlowCol = (sx: number, sy: number, hexCol: string, alpha: number, spread: number) => {
      const startY = Math.max(horizonY + 4, sy);
      const rows = 8;
      for (let r = 0; r < rows; r++) {
        const rt = r / (rows - 1);
        const ry = startY + rt * Math.max(24, (h - startY) * 0.65);
        const rw = spread * (0.45 + rt * 1.15);
        const ra = alpha * (1 - rt * 0.82);
        if (ra <= 0.01) continue;
        ctx.fillStyle = rgbaFromHex(hexCol, ra);
        ctx.beginPath();
        ctx.ellipse(sx + Math.sin(elapsedSec * 2.1 + r * 0.9 + sx * 0.01) * (4 + rt * 10), ry, rw, 2 + rt * 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const palette = isAct1
      ? ['#E63946', '#F4D35E', '#FF7B3A']
      : isAct2
        ? ['#FFF6E6', '#FFC4D6', '#9EECE6']
        : isAct3
          ? ['#FF3B30', '#F4D35E', '#7AE3DB']
          : ['#F4D35E', '#FFE6B0', '#D8B4A0'];
    const baseAlpha = (isAct3 ? 0.34 : isAct2 ? 0.25 : isAct1 ? 0.28 : 0.16) * beatBoost;
    const beamLen = Math.max(h * 0.95, w * 0.56);

    const deckXs = isAct3
      ? [-220, -176, -135, -98, -48, 0, 48, 98, 135, 176, 220]
      : isCurtain
        ? [-176, -98, 0, 98, 176]
        : [-176, -120, -60, 0, 60, 120, 176];
    for (let i = 0; i < deckXs.length; i++) {
      const wx = deckXs[i];
      const ep = project3D({ x: wx, y: brDeckY, z: brZ }, cam);
      if (!ep) continue;
      const col = palette[i % palette.length];
      const normX = wx / brAnchorX;
      const fanAng = normX * (isAct3 ? 0.42 : 0.34);
      const sway = Math.sin(elapsedSec * (isAct3 ? 0.65 : 0.42) + i * 0.92) * (isCurtain ? 0.12 : 0.24);
      const ang = -Math.PI * 0.5 + fanAng + sway;
      const sc = Math.max(0.65, Math.min(1.5, ep.s * 0.38));
      drawVolumetricCone(ep.x, ep.y, ang, beamLen * (0.9 + (i % 2) * 0.16), 3.2 * sc, 54 * sc, col, baseAlpha);
      if (i % 2 === 0) {
        drawSeaGlowCol(ep.x, ep.y + 18 * sc, col, baseAlpha * 0.42, 22 * sc);
      }
    }

    const crossCount = isAct3 ? 4 : 3;
    const towerOrigins = [
      { wx: -brTowerX, side: -1 },
      { wx: brTowerX, side: 1 },
    ];
    for (const tw of towerOrigins) {
      const tp = project3D({ x: tw.wx, y: brTowerTopY, z: brZ }, cam);
      if (!tp) continue;
      const sc = Math.max(0.65, Math.min(1.5, tp.s * 0.38));
      for (let k = 0; k < crossCount; k++) {
        const col = palette[(k + (tw.side > 0 ? 1 : 0)) % palette.length];
        const inwardBase = tw.side * (-0.36 - k * 0.18);
        const sweep = Math.sin(elapsedSec * (0.38 + k * 0.11) + tw.side * 1.1) * (isCurtain ? 0.10 : 0.22);
        const ang = -Math.PI * 0.5 + inwardBase + sweep;
        drawVolumetricCone(tp.x, tp.y, ang, beamLen * 1.08, 4.2 * sc, 72 * sc, col, baseAlpha * (isCurtain ? 0.85 : 1.08));
      }
      if (isAct3 || isAct2) {
        const midAng = -Math.PI * 0.5 - tw.side * 0.08 + Math.cos(elapsedSec * 0.5 + tw.side) * 0.18;
        drawVolumetricCone(tp.x, tp.y, midAng, beamLen * 0.92, 2.8 * sc, 40 * sc, '#FFFDF4', baseAlpha * 0.72);
      }
    }
    if (isAct1 || isAct3) {
      [-brAnchorX, brAnchorX].forEach((ax, idx) => {
        const ap = project3D({ x: ax, y: brDeckY + 2, z: brZ }, cam);
        if (!ap) return;
        const sc = Math.max(0.65, Math.min(1.4, ap.s * 0.38));
        const sign = idx === 0 ? 1 : -1;
        const ang = -Math.PI * 0.5 + sign * (0.58 + Math.sin(elapsedSec * 0.55 + idx * 1.7) * 0.16);
        drawVolumetricCone(ap.x, ap.y, ang, beamLen * 1.15, 3.6 * sc, 62 * sc, palette[(idx + 1) % palette.length], baseAlpha * 0.82);
      });
    }
    if (towerL && towerR && isAct3) {
      const spanA = Math.sin(elapsedSec * 1.2) * 0.5 + 0.5;
      const bG = ctx.createLinearGradient(towerL.x, towerL.y, towerR.x, towerR.y);
      bG.addColorStop(0, rgbaFromHex('#E63946', 0.24 * beatBoost));
      bG.addColorStop(0.5, rgbaFromHex('#F4D35E', (0.14 + spanA * 0.16) * beatBoost));
      bG.addColorStop(1, rgbaFromHex('#7AE3DB', 0.24 * beatBoost));
      ctx.strokeStyle = bG;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(towerL.x, towerL.y);
      ctx.lineTo(towerR.x, towerR.y);
      ctx.stroke();
    }
  }
  ctx.restore();

  const effectiveBudget = w >= 900 ? Math.max(droneBudget, 880) : Math.max(droneBudget, 420);
  const curPts = getDroneFormation(chapter, effectiveBudget);
  const nxtPts = getDroneFormation(next, effectiveBudget);
  const len = Math.max(curPts.length, nxtPts.length);

  if (len > 0) {

    const skyAnchor = project3D({ x: 0, y: sceneId === 'busan_bridge' ? -92 : -84, z: droneCenterZ }, cam);
    const aspectMul = skyAnchor ? Math.max(0.76, Math.min(1.22, skyAnchor.s * 0.62)) : 1;
    const aspect = getDroneFormationAspect(chapter);
    const maxBoxW = Math.min(w * 0.58, 680) * aspectMul;
    const maxBoxH = Math.min(h * 0.36, 266) * aspectMul;
    const fitW = Math.min(maxBoxW, maxBoxH * Math.max(0.85, aspect));
    const fitH = Math.min(maxBoxH, fitW / Math.max(0.85, aspect));
    const formScaleW = fitW;
    const formScaleH = Math.max(152, fitH);
    const skyCx = skyAnchor ? Math.max(w * 0.25, Math.min(w * 0.75, skyAnchor.x)) : w * 0.5;
    const rawSkyCy = skyAnchor ? Math.min(skyAnchor.y, horizonY * 0.44) : horizonY * 0.42;
    const safeTop = formScaleH * 0.54 + 18;
    const safeBot = Math.max(safeTop + 8, horizonY * 0.56);
    const skyCy = Math.max(safeTop, Math.min(safeBot, rawSkyCy));

    const sunBlend = 0;
    const uniformSunScale = Math.min(maxBoxW * 0.78, maxBoxH * 0.98);
    const scaleX = formScaleW;
    const scaleY = formScaleH;

    if (!dim2sBlackout && chapter !== 'fireworks_only') {
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      const ambR = Math.max(scaleX, scaleY) * 0.72;
      const ambG = ctx.createRadialGradient(skyCx, skyCy, ambR * 0.08, skyCx, skyCy, ambR);
      ambG.addColorStop(0, rgbaFromHex('#E63946', 0.12));
      ambG.addColorStop(0.6, rgbaFromHex('#E63946', 0.05));
      ambG.addColorStop(1, 'rgba(5,8,20,0)');
      ctx.fillStyle = ambG;
      ctx.beginPath(); ctx.arc(skyCx, skyCy, ambR, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    const rotY = cam.yaw * 1.15 + Math.sin(elapsedSec * 0.22) * 0.08;
    const rotX = (cam.pitch - 0.04) * 0.65;
    const cyRot = Math.cos(rotY);
    const syRot = Math.sin(rotY);
    const cxRot = Math.cos(rotX);
    const sxRot = Math.sin(rotX);
    const swarmAlpha = dim2sBlackout ? 0.14 : isCurtain ? 0.72 : 0.96;

    const projected: Array<{ px: number; py: number; depth: number; r: number; col: string; intensity: number; layer: DronePoint['layer']; idx: number }> = [];
    const safeLen = Math.min(curPts.length || nxtPts.length, nxtPts.length || curPts.length);
    for (let i = 0; i < safeLen; i++) {
      const a = curPts[i] ?? nxtPts[i];
      const b = nxtPts[i] ?? curPts[i];
      let nx = lerp(a.nx, b.nx, smoothMorph);
      let ny = lerp(a.ny, b.ny, smoothMorph);
      let nz = lerp(a.nz, b.nz, smoothMorph);

      const phaseOff = i * 0.618;
      if (isCurtain || zeroGravity) {
        nx += Math.sin(elapsedSec * 0.35 + phaseOff) * 0.04;
        ny = ((ny - elapsedSec * 0.012 + Math.cos(elapsedSec * 0.28 + phaseOff) * 0.03) % 1 + 1) % 1;
      } else {
        nx += Math.sin(elapsedSec * 1.3 + phaseOff) * 0.0025;
        ny += Math.cos(elapsedSec * 1.1 + phaseOff) * 0.0025;
      }

      const ly = ny - 0.5;
      const rx1 = nx * cyRot + nz * syRot;
      const rz1 = -nx * syRot + nz * cyRot;
      const ry2 = ly * cxRot - rz1 * sxRot;
      const rz2 = ly * sxRot + rz1 * cxRot;
      const persp = 3.2 / Math.max(1.2, 3.2 - rz2 * 0.55);

      const px = skyCx + rx1 * scaleX * persp;
      const py = skyCy + ry2 * scaleY * persp;
      const col = smoothMorph > 0.01 ? lerpHex(a.color, b.color, smoothMorph) : a.color;
      const twinkle = 0.80 + 0.20 * Math.sin(elapsedSec * 4.2 + i * 1.7);
      const intensity = lerp(a.intensity, b.intensity, smoothMorph) * twinkle * (0.94 + beatEnergy * 0.14);
      const r = lerp(a.size, b.size, smoothMorph) * persp * (a.layer === 'eye' ? 1.18 : 0.96);

      projected.push({ px, py, depth: rz2, r, col, intensity, layer: a.layer, idx: i });
    }
    projected.sort((u, v) => v.depth - u.depth);

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < projected.length; i++) {
      const p = projected[i];
      const depthFade = clamp01(0.70 + (0.45 - p.depth) * 0.42);
      const a = Math.min(1, swarmAlpha * depthFade * 0.68 * (0.72 + p.intensity * 0.24));
      const auraMul = (p.layer === 'rim' || p.layer === 'horn' || p.layer === 'wing' || p.layer === 'eye') ? 2.95 : 2.25;
      drawNyGlowDot(ctx, p.px, p.py, p.r * auraMul, p.col, a);
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < projected.length; i++) {
      const p = projected[i];
      const depthFade = clamp01(0.68 + (0.45 - p.depth) * 0.44);
      const a = Math.min(1, swarmAlpha * depthFade * 0.30 * (0.65 + p.intensity * 0.35));
      const coreMul = (p.layer === 'eye' || p.layer === 'horn' || p.intensity > 1.25) ? 1.48 : 1.12;
      drawNyGlowDot(ctx, p.px, p.py, p.r * coreMul, p.col, a);
    }

    if (!dim2sBlackout) {
      let flareCount = 0;
      for (let i = 0; i < projected.length; i++) {
        const p = projected[i];
        if ((p.layer === 'horn' || p.layer === 'wing' || p.layer === 'hoof') && p.idx % 31 === 0) {
          drawNyEmberThread(ctx, p.px, p.py, 16 + (p.idx % 12), p.col, swarmAlpha * 0.55, p.idx);
        }
        if (flareCount < 6 && (p.layer === 'eye' || (p.intensity > 1.38 && p.idx % 47 === 0))) {
          drawNyCrossFlare(ctx, p.px, p.py, p.layer === 'eye' ? 11 : 8.5, p.col, swarmAlpha * 0.72);
          flareCount++;
        }
      }
    }
    ctx.restore();

    if (sunBlend > 0.50 && !dim2sBlackout) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const word = '2027';
      const charW = 0.064 * uniformSunScale;
      const charH = 0.118 * uniformSunScale;
      const gap = 0.018 * uniformSunScale;
      const totalW = word.length * charW + (word.length - 1) * gap;
      const startX = skyCx - totalW * 0.5;
      const topY = skyCy - charH * 0.5;
      const dotR = Math.max(2.8, Math.min(5.2, uniformSunScale * 0.019));
      const textAlpha = Math.min(1, (sunBlend - 0.42) / 0.45);
      for (let ci = 0; ci < word.length; ci++) {
        const glyph = GLYPH_2027[word[ci]];
        for (let row = 0; row < glyph.length; row++) {
          for (let col = 0; col < glyph[row].length; col++) {
            if (glyph[row][col] !== '1') continue;
            const tx = startX + ci * (charW + gap) + (col / 4) * charW;
            const ty = topY + (row / 6) * charH;
            drawNyGlowDot(ctx, tx, ty, dotR * 1.45, '#F4D35E', textAlpha * 0.55);
            drawNyGlowDot(ctx, tx, ty, dotR * 0.9, '#FFFDF4', textAlpha * 0.95);
          }
        }
      }
      ctx.restore();
    }

    if (wishBadges.length > 0 && isDroneAct && phase.droneSubIndex >= 3 && phase.droneSubIndex <= 6) {
      ctx.save();
      const showCount = Math.min(wishBadges.length, 4);
      for (let i = 0; i < showCount; i++) {
        const wb = wishBadges[i];
        const u = ((elapsedSec * 0.09 + i * 0.25) % 1);
        const sx = lerp(w * 0.16, skyCx + w * 0.22, u);
        const sy = lerp(horizonY + 18, skyCy - formScaleH * 0.24, Math.pow(u, 0.85)) + Math.sin(u * Math.PI * 2 + i) * 14;
        const ageSinceJoin = Math.max(0, elapsedSec - wb.joinedAt);
        const aura = ageSinceJoin < 2.2 ? (1 - ageSinceJoin / 2.2) : 0.22;

        ctx.fillStyle = rgbaFromHex('#F4D35E', 0.35 + aura * 0.55);
        ctx.beginPath(); ctx.arc(sx, sy, 10 + aura * 16, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.arc(sx, sy, 3.6, 0, Math.PI * 2); ctx.fill();

        const label = wb.text.length > 14 ? `${wb.text.slice(0, 14)}…` : wb.text;
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = rgbaFromHex('#FAF3E0', 0.88);
        ctx.fillText(label, sx, sy - 14);
      }
      ctx.restore();
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const emberCount = isCurtain ? 20 : isPrologue ? 14 : 16;
  for (let i = 0; i < emberCount; i++) {
    const xn = 0.08 + (i / Math.max(1, emberCount - 1)) * 0.84;
    const x = xn * w + Math.sin(elapsedSec * 0.7 + i * 1.9) * 10;
    const y = horizonY + 16 + ((i * 37) % 9) * (h - horizonY) * 0.058;
    const fl = 0.55 + 0.45 * Math.sin(elapsedSec * 2.6 + i * 2.3);
    ctx.fillStyle = rgbaFromHex(i % 3 === 0 ? '#F4D35E' : '#E63946', fl * 0.58);
    ctx.beginPath(); ctx.arc(x, y, 5.2 + fl * 2.1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = rgbaFromHex('#FAF3E0', fl * 0.86);
    ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  drawBeachSpectators(ctx, w, h, isAct2 ? '#F4D35E' : '#E63946', isPrologue ? 0.25 : 0.65);
}
