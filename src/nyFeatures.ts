

import {
  NY_PALETTE,
  clamp01,
  computeWaveHeightAt,
  getNyDDayInfo,
  getNyDriveWindowState,
  getNySunriseCountdown,
  lerp,
  lerpHex,
  rgbaFromHex,
  type NyDriveViewId,
  type NyFinalePhaseInfo,
  type NySkyPhase,
  type NyWishItem,
} from './newYear2027State.ts';
import {
  BUSAN_BRIDGE_CONSTANTS,
  project3D,
  projectClippedSegment3D,
  sampleCoastalHighway,
  type Camera3D,
} from './ny3dGeometry.ts';
import {
  createNiagaraCurtainState,
  stepNiagaraCurtainPhysics,
  type NiagaraCurtainState,
} from './pyrotechnics.ts';

interface NyNiagaraCache {
  mode: string;
  isMob: boolean;
  lastElapsed: number;
  state: NiagaraCurtainState;
}

let _nyNiagaraCache: NyNiagaraCache | null = null;

export interface ActiveLantern {
  wishId?: string;
  text: string;
  author: string;
  xNorm: number;
  yNorm: number;
  speed: number;
  phase: number;
  scale: number;
  hue: string;
}

export interface ActiveBottle {
  wishId?: string;
  text: string;
  author: string;
  xNorm: number;
  depthT: number;
  speedX: number;
  phase: number;
}

export type NyNightFxMode = 'default' | 'cruise' | 'meteors' | 'boost';

export interface DriveInteractiveState {
  headlights: 'low' | 'high' | 'off';
  hazard: boolean;
  wiper: boolean;
  radio: boolean;
}

export interface DriveExteriorContext {
  driveView?: NyDriveViewId;
  nightFxMode?: NyNightFxMode;
  wishes?: NyWishItem[];
  finaleGlow?: { color: string; alpha: number } | null;
  renderExteriorFx?: (ctx: CanvasRenderingContext2D, horizonY: number) => void;
  renderAmbientLayer?: (ctx: CanvasRenderingContext2D, horizonY: number) => void;
  roadProgressSec?: number;
}

export interface GlobeFlake {
  angle: number;
  dist: number;
  speed: number;
  size: number;
  gold: boolean;
  twinkle: number;
}

export interface DriveRainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function createGlobeFlakes(count: number): GlobeFlake[] {
  const out: GlobeFlake[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      angle: Math.random() * Math.PI * 2,
      dist: 0.1 + Math.sqrt(Math.random()) * 0.86,
      speed: 0.18 + Math.random() * 0.42,
      size: 1.0 + Math.random() * 2.4,
      gold: i % 3 === 0,
      twinkle: Math.random() * Math.PI * 2,
    });
  }
  return out;
}

export function createDriveRainDrops(count: number): DriveRainDrop[] {
  const out: DriveRainDrop[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      x: Math.random(),
      y: Math.random(),
      len: 10 + Math.random() * 24,
      speed: 0.28 + Math.random() * 0.45,
      alpha: 0.14 + Math.random() * 0.28,
    });
  }
  return out;
}

export function renderTidalWaves(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  skyPhase: NySkyPhase,
  dayLight: number,
  warmGlow: number,
  waveLevel: number,
  timeSec: number,
  sunColX: number,
  warmTint: string
): void {

  const sea = ctx.createLinearGradient(0, horizonY, 0, h);
  if (skyPhase === 'day') {
    sea.addColorStop(0, '#5AA8DA');
    sea.addColorStop(0.38, '#236EA8');
    sea.addColorStop(0.75, '#134A78');
    sea.addColorStop(1, '#0C2F52');
  } else if (skyPhase === 'dawn') {
    sea.addColorStop(0, '#B8A2BC');
    sea.addColorStop(0.24, '#6A81AB');
    sea.addColorStop(0.62, '#2F507B');
    sea.addColorStop(1, '#14294A');
  } else if (skyPhase === 'sunset') {
    sea.addColorStop(0, '#CA8986');
    sea.addColorStop(0.30, '#6B5884');
    sea.addColorStop(0.68, '#2B3660');
    sea.addColorStop(1, '#131B38');
  } else {
    sea.addColorStop(0, '#18345D');
    sea.addColorStop(0.36, '#0C2042');
    sea.addColorStop(0.74, '#07142D');
    sea.addColorStop(1, '#030917');
  }
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  const layers = waveLevel === 0 ? 7 : waveLevel === 1 ? 10 : 13;
  const ampBase = waveLevel === 0 ? 2.8 : waveLevel === 1 ? 9.5 : 19.0;
  const foamAlpha = waveLevel === 0 ? 0.14 : waveLevel === 1 ? 0.42 : 0.78;
  const speedMul = waveLevel === 0 ? 0.65 : waveLevel === 1 ? 1.35 : 2.35;
  const tideCycle = Math.sin(timeSec * (0.34 + waveLevel * 0.18)) * (waveLevel === 0 ? 3 : waveLevel === 1 ? 9 : 16);

  const crestLight = skyPhase === 'night'
    ? '#7AE3DB'
    : skyPhase === 'dawn'
      ? '#FFE5BF'
      : skyPhase === 'sunset'
        ? '#FFC196'
        : '#E6F7FF';
  const troughDark = skyPhase === 'day'
    ? '#0A2F54'
    : skyPhase === 'dawn'
      ? '#152A4A'
      : skyPhase === 'sunset'
        ? '#141B38'
        : '#020714';

  const segs = w < 640 ? 24 : 38;
  for (let l = 0; l < layers; l++) {
    const t = l / Math.max(1, layers - 1);
    const depth = Math.pow(t, 1.35);
    const baseY = horizonY + 8 + depth * (h - horizonY - 10) + tideCycle * (0.25 + depth * 0.75);
    const amp = ampBase * (0.32 + depth * 1.15);
    const freq = 2.6 + (layers - l) * 0.25;
    const phase = timeSec * speedMul * (0.8 + (l % 3) * 0.22) + l * 1.3;

    const pts: Array<{ x: number; y: number }> = [];
    for (let s = 0; s <= segs; s++) {
      const xn = s / segs;
      const x = xn * w;
      const primary = Math.sin(xn * Math.PI * freq + phase);
      const secondary = Math.sin(xn * Math.PI * (freq * 2.1) - phase * 1.4) * 0.34;

      const shaped = waveLevel === 2
        ? Math.sign(primary) * Math.pow(Math.abs(primary), 0.72) + secondary * 0.85
        : primary + secondary * 0.55;
      pts.push({ x, y: baseY + shaped * amp });
    }

    const wg = ctx.createLinearGradient(0, baseY - amp, 0, baseY + amp * 2.6 + 24);
    const bodyTop = skyPhase === 'night'
      ? lerpHex('#12305A', '#1E4C7A', depth * 0.5)
      : skyPhase === 'day'
        ? lerpHex('#3B8BC2', '#1C5E91', depth * 0.5)
        : lerpHex(warmTint, '#2D4870', 0.58 + depth * 0.22);
    wg.addColorStop(0, rgbaFromHex(bodyTop, 0.52 + depth * 0.38));
    wg.addColorStop(0.36, rgbaFromHex(troughDark, 0.45 + depth * 0.35));
    wg.addColorStop(1, rgbaFromHex(troughDark, 0.08));

    ctx.fillStyle = wg;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (const pt of pts) ctx.lineTo(pt.x, pt.y);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = rgbaFromHex(crestLight, foamAlpha * (0.45 + depth * 0.55));
    ctx.lineWidth = (waveLevel === 0 ? 1.1 : waveLevel === 1 ? 1.8 : 2.8) * (0.6 + depth * 0.7);
    ctx.beginPath();
    for (let s = 0; s < pts.length; s++) {
      if (s === 0) ctx.moveTo(pts[s].x, pts[s].y);
      else ctx.lineTo(pts[s].x, pts[s].y);
    }
    ctx.stroke();

    if (waveLevel >= 1 && l >= 1) {
      ctx.fillStyle = rgbaFromHex('#FFFFFF', foamAlpha * (waveLevel === 2 ? 0.88 : 0.48) * (0.55 + depth * 0.45));
      for (let s = 1; s < pts.length - 1; s += waveLevel === 2 ? 2 : 4) {
        if (pts[s].y <= pts[s - 1].y && pts[s].y <= pts[s + 1].y) {
          const fw = (16 + depth * (waveLevel === 2 ? 62 : 26)) * (0.72 + 0.28 * Math.sin(timeSec * 3.1 + s + l));
          const fh = (waveLevel === 2 ? 6.4 : 2.6) * (0.65 + depth * 0.85);
          ctx.beginPath();
          ctx.ellipse(pts[s].x, pts[s].y + 1.5, fw * 0.5, fh * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
          if (waveLevel === 2) {
            ctx.fillStyle = rgbaFromHex('#E0F7FF', 0.46 * (0.5 + depth * 0.5));
            ctx.beginPath();
            ctx.ellipse(pts[s].x + 12 * depth, pts[s].y + fh * 0.9, fw * 0.34, fh * 0.38, 0.14, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = rgbaFromHex('#FFFFFF', foamAlpha * 0.88 * (0.55 + depth * 0.45));
          }
        }
      }
    }
  }

  const scatter = waveLevel === 0 ? 0.72 : waveLevel === 1 ? 1.1 : 1.7;
  const gCol = skyPhase === 'night' ? '#8CEEFF' : warmTint;
  const glCount = waveLevel === 0 ? 22 : waveLevel === 1 ? 26 : 30;
  for (let i = 0; i < glCount; i++) {
    const t = i / glCount;
    const d = Math.pow(t, 1.32);
    const y = horizonY + 5 + d * (h - horizonY - 12);
    const waveOff = computeWaveHeightAt(0.5 + d * 0.15, timeSec, waveLevel) * 6;
    const rw = (w * 0.04 + d * w * 0.18) * scatter * (0.55 + 0.45 * Math.sin(timeSec * (1.8 + waveLevel * 0.9) + i * 1.9));
    ctx.fillStyle = rgbaFromHex(gCol, (0.24 + warmGlow * 0.32 + dayLight * 0.14) * (1 - t * 0.45));
    ctx.beginPath();
    ctx.ellipse(sunColX + waveOff, y, rw * 0.5, 1.2 + d * 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function renderWishLanterns(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lanterns: ActiveLantern[],
  timeSec: number
): void {
  for (let i = 0; i < lanterns.length; i++) {
    const ln = lanterns[i];
    const sway = Math.sin(timeSec * 0.95 + ln.phase) * 18 * ln.scale;
    const cx = ln.xNorm * w + sway;
    const cy = ln.yNorm * h;
    const s = ln.scale * (0.72 + clamp01(ln.yNorm) * 0.36);
    const lw = 26 * s;
    const lh = 34 * s;
    const flicker = 0.86 + 0.14 * Math.sin(timeSec * 9.5 + ln.phase * 3);

    const halo = ctx.createRadialGradient(cx, cy, lw * 0.2, cx, cy, lw * 2.6);
    halo.addColorStop(0, rgbaFromHex('#FFD98A', 0.55 * flicker));
    halo.addColorStop(0.45, rgbaFromHex('#FF9E57', 0.20 * flicker));
    halo.addColorStop(1, 'rgba(255,158,87,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, lw * 2.6, 0, Math.PI * 2);
    ctx.fill();

    const bg = ctx.createLinearGradient(cx, cy - lh * 0.5, cx, cy + lh * 0.5);
    bg.addColorStop(0, '#FFB86C');
    bg.addColorStop(0.55, ln.hue || '#FFE2A8');
    bg.addColorStop(1, '#FFF9E0');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(cx - lw * 0.38, cy - lh * 0.5);
    ctx.quadraticCurveTo(cx, cy - lh * 0.62, cx + lw * 0.38, cy - lh * 0.5);
    ctx.quadraticCurveTo(cx + lw * 0.62, cy, cx + lw * 0.32, cy + lh * 0.5);
    ctx.lineTo(cx - lw * 0.32, cy + lh * 0.5);
    ctx.quadraticCurveTo(cx - lw * 0.62, cy, cx - lw * 0.38, cy - lh * 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(180, 95, 32, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy - lh * 0.54); ctx.lineTo(cx, cy + lh * 0.48);
    ctx.moveTo(cx - lw * 0.22, cy - lh * 0.48); ctx.quadraticCurveTo(cx - lw * 0.28, cy, cx - lw * 0.18, cy + lh * 0.48);
    ctx.moveTo(cx + lw * 0.22, cy - lh * 0.48); ctx.quadraticCurveTo(cx + lw * 0.28, cy, cx + lw * 0.18, cy + lh * 0.48);
    ctx.stroke();

    ctx.fillStyle = '#7C2D12';
    ctx.fillRect(cx - lw * 0.32, cy + lh * 0.46, lw * 0.64, 3 * s);
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.arc(cx, cy + lh * 0.34, 4.2 * s * flicker, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = rgbaFromHex('#E63946', 0.85);
    ctx.lineWidth = 1.6 * s;
    ctx.beginPath();
    ctx.moveTo(cx, cy + lh * 0.5);
    ctx.quadraticCurveTo(cx + Math.sin(timeSec * 3.5 + ln.phase) * 6, cy + lh * 0.72, cx + Math.sin(timeSec * 2.5 + ln.phase) * 9, cy + lh * 0.92);
    ctx.stroke();

    if (ln.text && ln.scale > 0.75) {
      const label = ln.text.length > 14 ? `${ln.text.slice(0, 14)}…` : ln.text;
      ctx.font = `600 ${Math.round(10.5 * s)}px -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = 'rgba(6, 14, 36, 0.58)';
      drawRoundedRect(ctx, cx - tw * 0.5, cy + lh * 0.66, tw, 18 * s, 9 * s);
      ctx.fill();
      ctx.fillStyle = '#FFF8E7';
      ctx.textAlign = 'center';
      ctx.fillText(label, cx, cy + lh * 0.66 + 12.5 * s);
    }
  }
}

export function renderWishBottles(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  bottles: ActiveBottle[],
  waveLevel: number,
  timeSec: number
): void {
  for (let i = 0; i < bottles.length; i++) {
    const bt = bottles[i];
    const x = bt.xNorm * w;
    const waveH = computeWaveHeightAt(bt.xNorm, timeSec, waveLevel);
    const waveSlope = computeWaveHeightAt(bt.xNorm + 0.02, timeSec, waveLevel) - waveH;
    const baseY = horizonY + 18 + bt.depthT * (h - horizonY - 125);
    const y = baseY + waveH * (10 + bt.depthT * 10);
    const s = 0.72 + bt.depthT * 0.56;
    const tilt = clamp01(Math.abs(waveSlope) * 1.4) * Math.sign(waveSlope) * 0.55 + Math.sin(timeSec * 1.7 + bt.phase) * 0.14;

    const rip = (timeSec * 0.9 + bt.phase) % 1;
    ctx.strokeStyle = rgbaFromHex('#D9F9FF', (1 - rip) * 0.62);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y + 6 * s, (16 + rip * 26) * s, (5 + rip * 7) * s, 0, 0, Math.PI * 2);
    ctx.stroke();

    const bg = ctx.createRadialGradient(x, y, 2, x, y, 28 * s);
    bg.addColorStop(0, 'rgba(255, 226, 150, 0.55)');
    bg.addColorStop(1, 'rgba(122, 227, 219, 0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(x, y, 28 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);

    ctx.fillStyle = '#B47B4E';
    ctx.fillRect(-3.5 * s, -22 * s, 7 * s, 6 * s);

    ctx.fillStyle = 'rgba(165, 243, 252, 0.45)';
    ctx.strokeStyle = 'rgba(236, 254, 255, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-4 * s, -16 * s);
    ctx.lineTo(4 * s, -16 * s);
    ctx.lineTo(4 * s, -9 * s);
    ctx.quadraticCurveTo(10.5 * s, -6 * s, 10 * s, 10 * s);
    ctx.quadraticCurveTo(0, 14 * s, -10 * s, 10 * s);
    ctx.quadraticCurveTo(-10.5 * s, -6 * s, -4 * s, -9 * s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.rotate(-0.22);
    ctx.fillStyle = '#FEF3C7';
    ctx.fillRect(-3.4 * s, -4 * s, 6.8 * s, 12.5 * s);
    ctx.fillStyle = '#E63946';
    ctx.fillRect(-3.8 * s, 1 * s, 7.6 * s, 2.0 * s);
    ctx.restore();

    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-6 * s, -4 * s);
    ctx.lineTo(-6 * s, 7 * s);
    ctx.stroke();

    ctx.restore();

    if (bt.text) {
      const label = bt.text.length > 13 ? `${bt.text.slice(0, 13)}…` : bt.text;
      ctx.font = `600 ${Math.round(10 * s)}px -apple-system, sans-serif`;
      const tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = 'rgba(6, 14, 36, 0.62)';
      drawRoundedRect(ctx, x - tw * 0.5, y - 42 * s, tw, 17 * s, 8 * s);
      ctx.fill();
      ctx.fillStyle = '#7AE3DB';
      ctx.textAlign = 'center';
      ctx.fillText(label, x, y - 42 * s + 12 * s);
    }
  }
}

export function renderFinaleChoreography(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  phase: NyFinalePhaseInfo,
  elapsedSec: number,
  cam?: Camera3D,
  sceneId?: string
): void {
  const cx = w * 0.5;
  const skyCy = h * 0.28;

  if (phase.countdownNum !== null) {
    const frac = 1 - Math.max(0, (elapsedSec - 170) % 1);
    const scale = 0.92 + (1 - frac) * 0.28;
    const alpha = clamp01(Math.min(1, frac * 2.2));
    ctx.save();
    ctx.translate(cx, skyCy);
    ctx.scale(scale, scale);

    ctx.strokeStyle = rgbaFromHex(NY_PALETTE.sunriseGold, alpha * 0.62);
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, (1.15 - frac) * 145 + 48, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(Math.min(w * 0.24, 178))}px Georgia, serif`;
    ctx.shadowColor = NY_PALETTE.crimsonRed;
    ctx.shadowBlur = 34;
    ctx.fillStyle = rgbaFromHex('#FFFDF4', alpha);
    ctx.fillText(String(phase.countdownNum), 0, 0);
    ctx.restore();
  }

  if (phase.bellPulse > 0.02) {
    const r = (1 - phase.bellPulse) * Math.min(w, h) * 0.56 + 32;
    ctx.save();
    ctx.strokeStyle = rgbaFromHex(NY_PALETTE.sunriseGold, phase.bellPulse * 0.68);
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.arc(cx, horizonY - 40, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = rgbaFromHex(NY_PALETTE.crimsonRed, phase.bellPulse * 0.44);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, horizonY - 40, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (phase.showWaterfall) {
    const mode = phase.waterfallMode || 'full';
    const isMob = w < 640;
    const isPortrait = h > w;
    const alphaMul = mode === 'soft' ? 0.42 : 1.0;

    // Anchor waterfall directly to the real 3D Busan Bridge deck girder when cam is provided.
    const useBridgeAnchor = !!cam && (!sceneId || sceneId === 'busan_bridge');
    const zPlane = 232;
    const worldTopY = BUSAN_BRIDGE_CONSTANTS.deckY + 12;
    const worldDropY = mode === 'soft' ? 20 : mode === 'full' ? 38 : 32;
    const worldBotY = worldTopY + worldDropY;
    const worldL = mode === 'center' ? -BUSAN_BRIDGE_CONSTANTS.towerX : -BUSAN_BRIDGE_CONSTANTS.anchorX;
    const worldR = mode === 'center' ? BUSAN_BRIDGE_CONSTANTS.towerX : BUSAN_BRIDGE_CONSTANTS.anchorX;

    let railSeg: [{ x: number; y: number; s: number; z: number }, { x: number; y: number; s: number; z: number }] | null = null;
    let botSeg: [{ x: number; y: number; s: number; z: number }, { x: number; y: number; s: number; z: number }] | null = null;
    if (useBridgeAnchor && cam) {
      railSeg = projectClippedSegment3D({ x: worldL, y: worldTopY, z: zPlane }, { x: worldR, y: worldTopY, z: zPlane }, cam);
      botSeg = projectClippedSegment3D({ x: worldL, y: worldBotY, z: zPlane }, { x: worldR, y: worldBotY, z: zPlane }, cam);
      if (!railSeg || !botSeg) return;
    }

    const fallbackSpanL = mode === 'center' ? w * 0.34 : w * 0.135;
    const fallbackSpanR = mode === 'center' ? w * 0.66 : w * 0.865;
    const fallbackDeckY = horizonY - 2;
    const fallbackMaxLen = mode === 'soft' ? 58 : mode === 'full' ? 116 : 98;

    const projectCurtainEdge = (u: number): { tx: number; ty: number; bx: number; by: number; scale: number } => {
      const uc = clamp01(u);
      if (useBridgeAnchor && cam && railSeg && botSeg) {
        const wx = lerp(worldL, worldR, uc);
        const pt = project3D({ x: wx, y: worldTopY, z: zPlane }, cam);
        const pb = project3D({ x: wx, y: worldBotY, z: zPlane }, cam);
        if (pt && pb) {
          return {
            tx: pt.x,
            ty: pt.y,
            bx: pb.x,
            by: Math.max(pt.y + 8, pb.y),
            scale: pt.s,
          };
        }
        const tx = lerp(railSeg[0].x, railSeg[1].x, uc);
        const ty = lerp(railSeg[0].y, railSeg[1].y, uc);
        const bx = lerp(botSeg[0].x, botSeg[1].x, uc);
        const by = Math.max(ty + 8, lerp(botSeg[0].y, botSeg[1].y, uc));
        return { tx, ty, bx, by, scale: lerp(railSeg[0].s, railSeg[1].s, uc) };
      }
      const x = lerp(fallbackSpanL, fallbackSpanR, uc);
      return { tx: x, ty: fallbackDeckY, bx: x, by: fallbackDeckY + fallbackMaxLen, scale: 1 };
    };

    const edgeL = railSeg && botSeg
      ? { tx: railSeg[0].x, ty: railSeg[0].y, bx: botSeg[0].x, by: Math.max(railSeg[0].y + 8, botSeg[0].y), scale: railSeg[0].s }
      : projectCurtainEdge(0);
    const edgeR = railSeg && botSeg
      ? { tx: railSeg[1].x, ty: railSeg[1].y, bx: botSeg[1].x, by: Math.max(railSeg[1].y + 8, botSeg[1].y), scale: railSeg[1].s }
      : projectCurtainEdge(1);
    const approxSpanW = Math.max(40, Math.hypot(edgeR.tx - edgeL.tx, edgeR.ty - edgeL.ty));
    const approxMaxLen = Math.max(16, (Math.abs(edgeL.by - edgeL.ty) + Math.abs(edgeR.by - edgeR.ty)) * 0.5);
    const scaleFactor = clamp01(approxMaxLen / 110) * 0.65 + 0.55;

    // Run Niagara physics in canonical local coordinates so orbiting/zooming never pops sparks.
    const simW = 640;
    const simH = 120;
    const simPad = 0;
    const dtRaw = _nyNiagaraCache ? elapsedSec - _nyNiagaraCache.lastElapsed : 99;
    const needsRebuild =
      !_nyNiagaraCache ||
      _nyNiagaraCache.mode !== mode ||
      _nyNiagaraCache.isMob !== isMob ||
      dtRaw < -0.05 ||
      dtRaw > 1.5;

    if (needsRebuild) {
      const st = createNiagaraCurtainState(simW, simH, isPortrait, isMob, 9999);
      const colCount = st.columns.length;
      st.layout.leftX = simPad;
      st.layout.rightX = simW - simPad;
      st.layout.widthPx = simW - simPad * 2;
      st.layout.topY = 0;
      st.layout.bottomY = simH;
      st.layout.heightPx = simH;
      for (let i = 0; i < colCount; i++) {
        const col = st.columns[i];
        col.x = col.normX * simW + (Math.sin(i * 5.71 + 19.3) * 1.1);
      }
      st.holdEnd = 9999;
      for (let step = 0; step < 24; step++) {
        stepNiagaraCurtainPhysics(st, 0.04, isMob);
      }
      _nyNiagaraCache = { mode, isMob, lastElapsed: elapsedSec, state: st };
    } else {
      const stepDt = Math.min(0.05, Math.max(0.008, dtRaw));
      stepNiagaraCurtainPhysics(_nyNiagaraCache!.state, stepDt, isMob);
      _nyNiagaraCache!.lastElapsed = elapsedSec;
    }

    const ns = _nyNiagaraCache!.state;
    const { sparks, columns } = ns;

    // Precompute perspective sample bins so each spark maps smoothly onto the 3D bridge quad.
    const binCount = 24;
    const bins = new Array<{ tx: number; ty: number; bx: number; by: number; scale: number }>(binCount + 1);
    for (let i = 0; i <= binCount; i++) {
      bins[i] = projectCurtainEdge(i / binCount);
    }
    const mapSimPt = (sx: number, sy: number): { x: number; y: number; ty: number; len: number; scale: number } => {
      const u = clamp01(sx / simW);
      const v = clamp01(sy / simH);
      const bf = u * binCount;
      const bi = Math.min(binCount - 1, Math.floor(bf));
      const bt = bf - bi;
      const b0 = bins[bi];
      const b1 = bins[bi + 1];
      const tx = lerp(b0.tx, b1.tx, bt);
      const ty = lerp(b0.ty, b1.ty, bt);
      const bx = lerp(b0.bx, b1.bx, bt);
      const by = lerp(b0.by, b1.by, bt);
      return {
        x: lerp(tx, bx, v),
        y: lerp(ty, by, v),
        ty,
        len: Math.max(8, by - ty),
        scale: lerp(b0.scale, b1.scale, bt),
      };
    };

    ctx.save();

    ctx.globalCompositeOperation = 'source-over';
    const smokePuffs = isMob ? 5 : 9;
    for (let i = 0; i < smokePuffs; i++) {
      const u = smokePuffs > 1 ? i / (smokePuffs - 1) : 0.5;
      const mp = mapSimPt(u * simW, simH * (0.42 + (i % 2) * 0.16));
      const sx = mp.x + Math.sin(elapsedSec * 0.4 + i * 1.7) * 8 * scaleFactor;
      const sy = mp.y;
      const sr = Math.max(24, (approxSpanW / smokePuffs) * 1.15);
      const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
      if (mode === 'full') {
        sg.addColorStop(0, `rgba(255, 224, 206, ${(0.15 * alphaMul).toFixed(3)})`);
        sg.addColorStop(1, 'rgba(255, 200, 180, 0)');
      } else {
        sg.addColorStop(0, `rgba(244, 198, 120, ${(0.16 * alphaMul).toFixed(3)})`);
        sg.addColorStop(1, 'rgba(180, 90, 50, 0)');
      }
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(sx, sy, sr, Math.max(12, mp.len * 0.62), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalCompositeOperation = 'lighter';
    const midTop = bins[Math.floor(binCount * 0.5)];
    const poolTopY = lerp(midTop.ty, midTop.by, 0.48);
    const poolBotY = Math.min(h, midTop.by + approxMaxLen * 0.32);
    const poolGrad = ctx.createLinearGradient(0, poolTopY, 0, Math.max(poolTopY + 10, poolBotY));
    poolGrad.addColorStop(0, 'rgba(255, 232, 188, 0)');
    poolGrad.addColorStop(
      0.42,
      mode === 'full'
        ? `rgba(255, 232, 204, ${(0.22 * alphaMul).toFixed(3)})`
        : `rgba(244, 198, 92, ${(0.20 * alphaMul).toFixed(3)})`
    );
    poolGrad.addColorStop(1, 'rgba(230, 140, 90, 0)');
    ctx.fillStyle = poolGrad;
    ctx.beginPath();
    ctx.moveTo(lerp(edgeL.tx, edgeL.bx, 0.48) - 20 * scaleFactor, lerp(edgeL.ty, edgeL.by, 0.48));
    ctx.lineTo(lerp(edgeR.tx, edgeR.bx, 0.48) + 20 * scaleFactor, lerp(edgeR.ty, edgeR.by, 0.48));
    ctx.lineTo(edgeR.bx + 26 * scaleFactor, Math.min(h, edgeR.by + Math.abs(edgeR.by - edgeR.ty) * 0.32));
    ctx.lineTo(edgeL.bx - 26 * scaleFactor, Math.min(h, edgeL.by + Math.abs(edgeL.by - edgeL.ty) * 0.32));
    ctx.closePath();
    ctx.fill();

    const buckets: Array<typeof sparks> = [[], [], []];
    for (let i = 0; i < sparks.length; i++) {
      const sp = sparks[i];
      if (sp.heat > 0.66) buckets[0].push(sp);
      else if (sp.heat > 0.33) buckets[1].push(sp);
      else buckets[2].push(sp);
    }

    const bucketStyles = mode === 'full'
      ? [
          { col: `rgba(255, 252, 240, ${(0.72 * alphaMul).toFixed(3)})`, lw: 1.28 * scaleFactor, streak: 0.125 },
          { col: `rgba(255, 224, 178, ${(0.56 * alphaMul).toFixed(3)})`, lw: 1.18 * scaleFactor, streak: 0.105 },
          { col: `rgba(255, 194, 196, ${(0.34 * alphaMul).toFixed(3)})`, lw: 1.08 * scaleFactor, streak: 0.088 },
        ]
      : [
          { col: `rgba(255, 248, 212, ${(0.76 * alphaMul).toFixed(3)})`, lw: 1.28 * scaleFactor, streak: 0.125 },
          { col: `rgba(244, 198, 86, ${(0.58 * alphaMul).toFixed(3)})`, lw: 1.18 * scaleFactor, streak: 0.105 },
          { col: `rgba(230, 112, 62, ${(0.36 * alphaMul).toFixed(3)})`, lw: 1.08 * scaleFactor, streak: 0.088 },
        ];

    ctx.lineCap = 'round';
    for (let b = 0; b < 3; b++) {
      const list = buckets[b];
      if (!list.length) continue;
      const st = bucketStyles[b];
      ctx.strokeStyle = st.col;
      ctx.lineWidth = Math.max(0.75, st.lw);
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const sp = list[i];
        const head = mapSimPt(sp.x, sp.y);
        const tailSimX = sp.x - sp.vx * st.streak;
        const tailSimY = Math.max(0, sp.y - Math.max(9, sp.vy * st.streak));
        const tail = mapSimPt(tailSimX, tailSimY);
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(head.x, head.y);
      }
      ctx.stroke();

      ctx.fillStyle = st.col;
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 2) {
        const sp = list[i];
        const pt = mapSimPt(sp.x, sp.y);
        const r = Math.max(0.55, (b === 0 ? 1.15 : b === 1 ? 0.95 : 0.78) * scaleFactor);
        ctx.moveTo(pt.x + r, pt.y);
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // Glowing rail band aligned along the tilted/foreshortened 3D bridge girder.
    const railLw = Math.max(2.5, 6.5 * scaleFactor);
    ctx.strokeStyle = `rgba(255, 248, 220, ${(0.56 * alphaMul).toFixed(3)})`;
    ctx.lineWidth = railLw;
    ctx.beginPath();
    ctx.moveTo(bins[0].tx, bins[0].ty + 1);
    for (let i = 1; i <= binCount; i++) ctx.lineTo(bins[i].tx, bins[i].ty + 1);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 210, 130, ${(0.28 * alphaMul).toFixed(3)})`;
    ctx.lineWidth = railLw * 2.1;
    ctx.beginPath();
    ctx.moveTo(bins[0].tx, bins[0].ty + 2);
    for (let i = 1; i <= binCount; i++) ctx.lineTo(bins[i].tx, bins[i].ty + 2);
    ctx.stroke();

    const nozStep = isMob ? 6 : 4;
    for (let i = 0; i < columns.length; i += nozStep) {
      const col = columns[i];
      const np = mapSimPt(col.x, 0);
      const twinkle = 0.58 + 0.42 * Math.sin(elapsedSec * 9.5 + col.phase);
      const nr = Math.max(1.0, (2.1 + twinkle * 1.4) * alphaMul * scaleFactor);
      ctx.fillStyle = mode === 'full'
        ? `rgba(255, 252, 240, ${(0.66 * alphaMul * twinkle).toFixed(3)})`
        : `rgba(255, 242, 178, ${(0.72 * alphaMul * twinkle).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(np.x, np.ty + 1, nr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export function getSnowglobeMetrics(w: number, h: number): { cx: number; cy: number; r: number } {
  const r = Math.min(w * 0.41, h * 0.355);
  return { cx: w * 0.5, cy: h * 0.445, r };
}

export function renderSnowglobeBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  bg.addColorStop(0, '#1B2D52');
  bg.addColorStop(0.55, '#0B162C');
  bg.addColorStop(1, '#040812');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const tableY = h * 0.76;
  const tg = ctx.createLinearGradient(0, tableY, 0, h);
  tg.addColorStop(0, '#1E1A22');
  tg.addColorStop(1, '#09070B');
  ctx.fillStyle = tg;
  ctx.fillRect(0, tableY, w, h - tableY);
}

export function renderSnowglobeOpticsAndBase(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  flakes: GlobeFlake[],
  timeSec: number,
  shakeYaw: number
): void {
  const { cx, cy, r } = getSnowglobeMetrics(w, h);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  for (let i = 0; i < flakes.length; i++) {
    const f = flakes[i];
    const ang = f.angle + timeSec * f.speed + shakeYaw * 2.2;
    const wob = Math.sin(timeSec * 1.6 + f.twinkle) * 0.04;
    const fx = cx + Math.cos(ang) * r * (f.dist + wob);
    const fy = cy + Math.sin(ang * 0.85) * r * (f.dist * 0.92);
    const alpha = 0.42 + 0.5 * Math.abs(Math.sin(timeSec * 2.8 + f.twinkle));
    ctx.fillStyle = f.gold
      ? rgbaFromHex(NY_PALETTE.sunriseGold, alpha * 0.85)
      : `rgba(255, 255, 255, ${(alpha * 0.82).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(fx, fy, f.size, 0, Math.PI * 2);
    ctx.fill();
  }

  const rim = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(0.84, 'rgba(122, 227, 219, 0.14)');
  rim.addColorStop(0.96, 'rgba(255, 248, 231, 0.42)');
  rim.addColorStop(1, 'rgba(255, 255, 255, 0.65)');
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(cx - r * 0.42, cy - r * 0.40);
  ctx.rotate(-0.62);
  const spec = ctx.createLinearGradient(-r * 0.25, -r * 0.14, r * 0.25, r * 0.14);
  spec.addColorStop(0, 'rgba(255,255,255,0.46)');
  spec.addColorStop(1, 'rgba(255,255,255,0.03)');
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.28, r * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 209, 102, 0.36)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.94, 0.25, 1.35);
  ctx.stroke();

  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 248, 231, 0.62)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  const baseTopY = cy + r * 0.80;
  const baseTopW = r * 1.18;
  const baseBotW = r * 1.46;
  const baseH = r * 0.34;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
  ctx.beginPath();
  ctx.ellipse(cx, baseTopY + baseH + 8, baseBotW * 0.58, 14, 0, 0, Math.PI * 2);
  ctx.fill();

  const wood = ctx.createLinearGradient(cx - baseBotW * 0.5, baseTopY, cx + baseBotW * 0.5, baseTopY);
  wood.addColorStop(0, '#1D120D');
  wood.addColorStop(0.28, '#4F301F');
  wood.addColorStop(0.55, '#6B422B');
  wood.addColorStop(0.82, '#3D2418');
  wood.addColorStop(1, '#1A0F0A');
  ctx.fillStyle = wood;
  ctx.beginPath();
  ctx.moveTo(cx - baseTopW * 0.5, baseTopY);
  ctx.lineTo(cx + baseTopW * 0.5, baseTopY);
  ctx.lineTo(cx + baseBotW * 0.5, baseTopY + baseH);
  ctx.quadraticCurveTo(cx, baseTopY + baseH + 16, cx - baseBotW * 0.5, baseTopY + baseH);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#FFD166';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.ellipse(cx, baseTopY + 3, baseTopW * 0.5, 11, 0, 0, Math.PI * 2);
  ctx.stroke();

  const pw = Math.min(276, baseTopW * 0.90);
  const ph = Math.max(26, baseH * 0.36);
  const px = cx - pw * 0.5;
  const py = baseTopY + baseH * 0.34;
  const brass = ctx.createLinearGradient(px, py, px + pw, py + ph);
  brass.addColorStop(0, '#B88928');
  brass.addColorStop(0.5, '#FFE8A3');
  brass.addColorStop(1, '#9A6F1F');
  ctx.fillStyle = brass;
  drawRoundedRect(ctx, px, py, pw, ph, 5);
  ctx.fill();
  ctx.strokeStyle = '#4E330B';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#2B1B06';
  ctx.font = `700 ${Math.round(Math.max(10, Math.min(13.5, ph * 0.41)))}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('2027 HAPPY NEW YEAR', cx, py + ph * 0.52);
  ctx.textBaseline = 'alphabetic';
}

export function renderBayAtmosphereEffects(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  horizonY: number,
  mode: NyNightFxMode,
  timeSec: number,
  nightLights: number,
  layer: 'all' | 'sky' | 'sea' = 'all'
): void {
  if (mode === 'default') return;

  if ((layer === 'all' || layer === 'sky') && (mode === 'meteors' || mode === 'boost')) {
    const count = mode === 'meteors' ? 6 : 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const cycle = 3.2 + (i % 3) * 1.1;
      const t = ((timeSec * (0.42 + (i % 2) * 0.14) + i * 1.73) % cycle) / 1.15;
      if (t > 1) continue;
      const sx = w * (0.14 + ((i * 0.19) % 0.76)) + t * (w * 0.24);
      const sy = h * (0.05 + (i % 3) * 0.08) + t * (horizonY * 0.38);
      const len = (mode === 'meteors' ? 128 : 88) * (1 - t * 0.35);
      const alpha = Math.sin(t * Math.PI) * (mode === 'meteors' ? 0.96 : 0.65);

      const tg = ctx.createLinearGradient(sx, sy, sx - len, sy - len * 0.42);
      tg.addColorStop(0, `rgba(255, 253, 240, ${alpha.toFixed(2)})`);
      tg.addColorStop(0.28, `rgba(122, 227, 219, ${(alpha * 0.72).toFixed(2)})`);
      tg.addColorStop(0.68, `rgba(255, 209, 102, ${(alpha * 0.24).toFixed(2)})`);
      tg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.strokeStyle = tg;
      ctx.lineWidth = mode === 'meteors' ? 2.6 : 1.8;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - len, sy - len * 0.42);
      ctx.stroke();

      const hg = ctx.createRadialGradient(sx, sy, 0.5, sx, sy, mode === 'meteors' ? 11 : 7);
      hg.addColorStop(0, `rgba(255, 255, 250, ${alpha.toFixed(2)})`);
      hg.addColorStop(0.45, `rgba(255, 216, 130, ${(alpha * 0.55).toFixed(2)})`);
      hg.addColorStop(1, 'rgba(255, 216, 130, 0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(sx, sy, mode === 'meteors' ? 11 : 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if ((layer === 'all' || layer === 'sea') && (mode === 'cruise' || mode === 'boost')) {
    const ships = mode === 'cruise'
      ? [
          { yOff: 26, scale: 1.0, speed: 16, dir: 1, seed: 0 },
          { yOff: 56, scale: 1.42, speed: 24, dir: -1, seed: 2.3 },
          { yOff: 16, scale: 0.68, speed: 11, dir: 1, seed: 4.1 },
        ]
      : [
          { yOff: 38, scale: 1.15, speed: 18, dir: 1, seed: 1.2 },
        ];

    const glowK = Math.max(0.52, nightLights);
    for (const sh of ships) {
      const span = w + 260;
      const rawX = ((timeSec * sh.speed + sh.seed * 240) % span) - 130;
      const sx = sh.dir > 0 ? rawX : w - rawX;
      const sy = horizonY + sh.yOff + Math.sin(timeSec * 1.4 + sh.seed) * 1.6;
      const s = sh.scale;

      ctx.save();
      ctx.translate(sx, sy);
      if (sh.dir < 0) ctx.scale(-1, 1);

      const wake = ctx.createLinearGradient(-12 * s, 2 * s, -98 * s, 2 * s);
      wake.addColorStop(0, `rgba(224, 242, 254, ${(0.42 * glowK).toFixed(2)})`);
      wake.addColorStop(1, 'rgba(122, 227, 219, 0)');
      ctx.fillStyle = wake;
      ctx.beginPath();
      ctx.moveTo(-26 * s, 1 * s);
      ctx.lineTo(-98 * s, -5 * s);
      ctx.lineTo(-98 * s, 9 * s);
      ctx.lineTo(-26 * s, 5 * s);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#0F1A2E';
      ctx.beginPath();
      ctx.moveTo(-32 * s, 0);
      ctx.lineTo(36 * s, 0);
      ctx.lineTo(28 * s, 8 * s);
      ctx.lineTo(-30 * s, 8 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(-24 * s, -7 * s, 44 * s, 7 * s);
      ctx.fillStyle = '#334155';
      ctx.fillRect(-16 * s, -13 * s, 28 * s, 6 * s);

      ctx.fillStyle = '#7AE3DB';
      ctx.fillRect(10 * s, -18 * s, 2 * s, 5 * s);
      ctx.fillStyle = '#FFD166';
      ctx.beginPath(); ctx.arc(11 * s, -19 * s, 2.2 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FF5C8A';
      ctx.beginPath(); ctx.arc(-28 * s, -2 * s, 1.8 * s, 0, Math.PI * 2); ctx.fill();

      for (let d = 0; d < 2; d++) {
        const wy = d === 0 ? -4.5 * s : -10.5 * s;
        const nWin = d === 0 ? 7 : 4;
        const startX = d === 0 ? -20 * s : -13 * s;
        ctx.fillStyle = rgbaFromHex(d === 0 ? '#FFE9A3' : '#FFF8DC', glowK);
        for (let wi = 0; wi < nWin; wi++) {
          ctx.fillRect(startX + wi * 5.6 * s, wy, 3.4 * s, 2.4 * s);
        }
      }

      const wlShadow = ctx.createRadialGradient(0, 8 * s, 1, 0, 8.5 * s, 38 * s);
      wlShadow.addColorStop(0, `rgba(6, 14, 28, ${(0.42 * glowK).toFixed(2)})`);
      wlShadow.addColorStop(0.55, `rgba(8, 18, 36, ${(0.18 * glowK).toFixed(2)})`);
      wlShadow.addColorStop(1, 'rgba(8, 18, 36, 0)');
      ctx.fillStyle = wlShadow;
      ctx.beginPath();
      ctx.ellipse(2 * s, 8.5 * s, 36 * s, 4.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(220, 240, 255, ${(0.28 * glowK).toFixed(2)})`;
      ctx.lineWidth = Math.max(0.8, 1.1 * s);
      ctx.beginPath();
      ctx.moveTo(-29 * s, 7.8 * s);
      ctx.quadraticCurveTo(2 * s, 9.2 * s + Math.sin(timeSec * 2.1 + sh.seed) * 0.7 * s, 30 * s, 7.6 * s);
      ctx.stroke();

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.save();
      ctx.translate(0, 12 * s);
      ctx.scale(1.85, 0.78);
      const baseBloom = ctx.createRadialGradient(0, 0, 2 * s, 0, 0, 26 * s);
      baseBloom.addColorStop(0, `rgba(255, 224, 148, ${(0.19 * glowK).toFixed(3)})`);
      baseBloom.addColorStop(0.42, `rgba(122, 227, 219, ${(0.09 * glowK).toFixed(3)})`);
      baseBloom.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = baseBloom;
      ctx.beginPath();
      ctx.arc(0, 0, 26 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const streakSources = [
        { x: -18 * s, col: '#FFD993', w: 9.5 * s, strength: 0.75 },
        { x: -6 * s, col: '#FFE9B5', w: 13 * s, strength: 0.95 },
        { x: 6 * s, col: '#FFE9B5', w: 13 * s, strength: 1.0 },
        { x: 16 * s, col: '#9EECE6', w: 8.5 * s, strength: 0.70 },
        { x: -27 * s, col: '#FF7BA0', w: 5.5 * s, strength: 0.48 },
      ];
      const rows = 11;
      for (let r = 0; r < rows; r++) {
        const rt = r / (rows - 1);
        const depth = Math.pow(rt, 1.32);
        const ry = 9.5 * s + depth * 30 * s;
        const fade = Math.pow(1 - rt, 1.6) * glowK;
        const rowSway = Math.sin(timeSec * (1.7 + rt * 0.6) + sh.seed + r * 0.92) * (1.2 + depth * 5.8) * s;
        const rowH = (0.85 + depth * 1.45) * s;
        for (let si = 0; si < streakSources.length; si++) {
          const src = streakSources[si];
          const shimmer = 0.58 + 0.42 * Math.sin(timeSec * 2.5 + r * 1.7 + si * 2.1 + sh.seed);
          const halfW = src.w * (0.62 + depth * 1.05) * (0.72 + 0.36 * shimmer);
          const cx = src.x + rowSway + Math.sin(r * 2.9 + si + timeSec * 1.4) * 2.2 * s;
          const aCore = 0.115 * fade * src.strength * shimmer;

          ctx.fillStyle = rgbaFromHex(src.col, aCore * 0.42);
          ctx.beginPath();
          ctx.ellipse(cx, ry, halfW, rowH * 1.45, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = rgbaFromHex(src.col, aCore);
          ctx.beginPath();
          ctx.ellipse(cx, ry, halfW * 0.52, rowH * 0.78, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      ctx.restore();
    }
  }
}

function drawSculptedAPillar(
  ctx: CanvasRenderingContext2D,
  side: 'left' | 'right',
  topInnerX: number,
  topOuterX: number,
  topY: number,
  botInnerX: number,
  botOuterX: number,
  botY: number,
  sweepAlpha: number,
  fGlowCol: string,
  fGlowAlpha: number
): void {
  const isRight = side === 'right';
  const dir = isRight ? 1 : -1;
  const ctrlInnerX = lerp(topInnerX, botInnerX, 0.48) - dir * 10;
  const ctrlInnerY = lerp(topY, botY, 0.46);
  const ctrlOuterX = lerp(topOuterX, botOuterX, 0.50) - dir * 6;
  const ctrlOuterY = lerp(topY, botY, 0.46);

  ctx.fillStyle = '#090D15';
  ctx.beginPath();
  ctx.moveTo(topInnerX - dir * 5.5, topY);
  ctx.quadraticCurveTo(ctrlInnerX - dir * 5.5, ctrlInnerY, botInnerX - dir * 6.5, botY);
  ctx.lineTo(botInnerX + dir * 2, botY);
  ctx.quadraticCurveTo(ctrlInnerX + dir * 2, ctrlInnerY, topInnerX + dir * 2, topY);
  ctx.closePath();
  ctx.fill();

  const minX = Math.min(topInnerX, botInnerX, topOuterX, botOuterX);
  const maxX = Math.max(topInnerX, botInnerX, topOuterX, botOuterX);
  const grad = ctx.createLinearGradient(
    isRight ? minX : maxX,
    lerp(topY, botY, 0.45),
    isRight ? maxX : minX,
    lerp(topY, botY, 0.55)
  );
  const rimCol = fGlowAlpha > 0.14
    ? lerpHex('#566378', fGlowCol, fGlowAlpha * 0.42)
    : lerpHex('#4B5669', '#D6A876', sweepAlpha * 0.58);
  grad.addColorStop(0, rimCol);
  grad.addColorStop(0.14, '#2A313F');
  grad.addColorStop(0.56, '#1B202B');
  grad.addColorStop(1, '#0F131C');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(topInnerX, topY);
  ctx.quadraticCurveTo(ctrlInnerX, ctrlInnerY, botInnerX, botY);
  ctx.lineTo(botOuterX, botY);
  ctx.quadraticCurveTo(ctrlOuterX, ctrlOuterY, topOuterX, topY);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.strokeStyle = rgbaFromHex(
    fGlowAlpha > 0.16 ? fGlowCol : '#DCE7F5',
    0.16 + sweepAlpha * 0.16
  );
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(lerp(topInnerX, topOuterX, 0.18), topY + 2);
  ctx.quadraticCurveTo(
    lerp(ctrlInnerX, ctrlOuterX, 0.18),
    ctrlInnerY,
    lerp(botInnerX, botOuterX, 0.18),
    botY - 2
  );
  ctx.stroke();

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(lerp(topInnerX, topOuterX, 0.72), topY + 8);
  ctx.quadraticCurveTo(
    lerp(ctrlInnerX, ctrlOuterX, 0.72),
    ctrlInnerY,
    lerp(botInnerX, botOuterX, 0.72),
    botY - 12
  );
  ctx.stroke();

  const twT = 0.80;
  const twX = lerp(lerp(topInnerX, topOuterX, 0.46), lerp(botInnerX, botOuterX, 0.46), twT) - dir * 3;
  const twY = lerp(topY, botY, twT);
  const twRx = 9;
  const twRy = 14;
  ctx.fillStyle = '#0D121B';
  ctx.beginPath();
  ctx.ellipse(twX, twY, twRx, twRy, dir * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(180, 196, 218, 0.38)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
  for (let row = -2; row <= 2; row++) {
    for (let col = -1; col <= 1; col++) {
      if (Math.abs(row) === 2 && col !== 0) continue;
      ctx.beginPath();
      ctx.arc(twX + col * 3.4 - row * dir * 1.1, twY + row * 3.6, 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawSculptedDoorHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  hw: number,
  hh: number,
  sweepAlpha: number,
  hazardBlink: boolean
): void {

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + hh * 0.45, y);
  ctx.lineTo(x + hw - hh * 0.36, y - hh * 0.08);
  ctx.quadraticCurveTo(x + hw + hh * 0.14, y + hh * 0.08, x + hw - hh * 0.04, y + hh * 0.68);
  ctx.quadraticCurveTo(x + hw - hh * 0.18, y + hh, x + hw - hh * 0.52, y + hh);
  ctx.lineTo(x + hh * 0.34, y + hh * 0.94);
  ctx.quadraticCurveTo(x - hh * 0.10, y + hh * 0.78, x + hh * 0.04, y + hh * 0.32);
  ctx.quadraticCurveTo(x + hh * 0.12, y + hh * 0.04, x + hh * 0.45, y);
  ctx.closePath();

  const recessGrad = ctx.createLinearGradient(x, y, x, y + hh);
  recessGrad.addColorStop(0, '#070A10');
  recessGrad.addColorStop(0.55, '#0D121B');
  recessGrad.addColorStop(1, '#1A2130');
  ctx.fillStyle = recessGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const cavGrad = ctx.createRadialGradient(x + hw * 0.46, y + hh * 0.46, 2, x + hw * 0.46, y + hh * 0.46, hw * 0.52);
  cavGrad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  cavGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = cavGrad;
  ctx.fill();

  ctx.fillStyle = hazardBlink ? 'rgba(255, 138, 91, 0.9)' : 'rgba(226, 232, 240, 0.38)';
  ctx.fillRect(x + hw * 0.16, y + hh * 0.24, hw * 0.09, hh * 0.11);

  const glow = ctx.createLinearGradient(x + hw * 0.2, y + hh * 0.16, x + hw * 0.85, y + hh * 0.12);
  glow.addColorStop(0, 'rgba(255, 184, 108, 0)');
  glow.addColorStop(0.5, rgbaFromHex('#FFB86C', 0.26 + sweepAlpha * 0.22));
  glow.addColorStop(1, 'rgba(255, 184, 108, 0)');
  ctx.strokeStyle = glow;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x + hw * 0.22, y + hh * 0.14);
  ctx.lineTo(x + hw * 0.82, y + hh * 0.08);
  ctx.stroke();

  const lvTopY = y + hh * 0.36;
  const lvBotY = y + hh * 0.66;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  const metal = ctx.createLinearGradient(x, lvTopY, x, lvBotY);
  metal.addColorStop(0, lerpHex('#DCE4EE', '#FFE1B5', sweepAlpha * 0.42));
  metal.addColorStop(0.28, '#B1BCCB');
  metal.addColorStop(0.68, '#5E6B7E');
  metal.addColorStop(1, '#36404F');
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.moveTo(x + hw * 0.11, lvTopY + 3);
  ctx.quadraticCurveTo(x + hw * 0.48, lvTopY - 4, x + hw * 0.88, lvTopY + 1);
  ctx.quadraticCurveTo(x + hw * 0.94, (lvTopY + lvBotY) * 0.5, x + hw * 0.87, lvBotY - 1);
  ctx.quadraticCurveTo(x + hw * 0.46, lvBotY + 3, x + hw * 0.12, lvBotY - 2);
  ctx.quadraticCurveTo(x + hw * 0.07, (lvTopY + lvBotY) * 0.5, x + hw * 0.11, lvTopY + 3);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.moveTo(x + hw * 0.16, lvTopY + 2.2);
  ctx.quadraticCurveTo(x + hw * 0.48, lvTopY - 3, x + hw * 0.84, lvTopY + 1.5);
  ctx.stroke();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.fillRect(x + hw * 0.21, lvTopY + 2, 1.4, lvBotY - lvTopY - 4);
  ctx.restore();
}

function drawDashDisplayPanel(
  ctx: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  speedKmh: number,
  timeSec: number,
  wishes: NyWishItem[] | undefined,
  radioOn: boolean,
  compactDash: boolean
): void {
  drawRoundedRect(ctx, dx, dy, dw, dh, 14);
  ctx.fillStyle = '#060A12';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.50)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(dx + 14, dy + 2);
  ctx.lineTo(dx + dw - 14, dy + 2);
  ctx.stroke();

  const sunriseInfo = getNySunriseCountdown(Date.now());
  const spdVal = Math.round(speedKmh);

  const gx = dx + (compactDash ? 44 : 54);
  const gy = dy + dh * 0.54;
  const gR = compactDash ? 23 : 29;
  ctx.strokeStyle = 'rgba(122, 227, 219, 0.20)';
  ctx.lineWidth = compactDash ? 4.0 : 4.8;
  ctx.beginPath();
  ctx.arc(gx, gy, gR, Math.PI * 0.75, Math.PI * 2.25);
  ctx.stroke();
  ctx.strokeStyle = '#7AE3DB';
  ctx.beginPath();
  ctx.arc(gx, gy, gR, Math.PI * 0.75, Math.PI * (0.75 + Math.min(1, spdVal / 100) * 1.5));
  ctx.stroke();
  ctx.fillStyle = '#FFFDF4';
  ctx.font = `700 ${compactDash ? 17 : 21}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(String(spdVal), gx, gy + 4);
  ctx.font = `600 ${compactDash ? 8 : 9}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
  ctx.fillStyle = 'rgba(255,248,231,0.62)';
  ctx.fillText('km/h', gx, gy + (compactDash ? 13 : 16));

  const panelX = gx + gR + (compactDash ? 14 : 20);
  const panelW = dx + dw - 16 - panelX;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(panelX - 9, dy + 15);
  ctx.lineTo(panelX - 9, dy + dh - 15);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#FFD166';
  ctx.font = `700 ${compactDash ? 11 : 12.5}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
  ctx.fillText(sunriseInfo.text, panelX, dy + dh * 0.30);
  if (!compactDash && panelW > 180) {
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255, 248, 231, 0.56)';
    ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
    ctx.fillText(`해돋이 ${sunriseInfo.sunriseLabel}`, dx + dw - 16, dy + dh * 0.30);
  }

  const fallbackWishes = [
    { text: '2027년 새해에는 따뜻한 하루들이 가득하길', author: '광안리 바다' },
    { text: '소중한 사람들과 건강하게 오래 함께해요', author: '새벽 드라이브' },
    { text: '작성한 소원등 메시지가 이곳에 자동으로 흘러가요', author: '소원 안내' },
  ];
  const rawWishes = (wishes ?? []).filter(w => w.text && w.text.trim().length > 0);
  const wishFeed = rawWishes.length > 0
    ? rawWishes.map(w => ({ text: w.text.trim(), author: w.author?.trim() || '익명' }))
    : fallbackWishes;
  const cycleSec = 4.6;
  const idx = Math.floor(timeSec / cycleSec) % wishFeed.length;
  const localPhase = (timeSec % cycleSec) / cycleSec;
  const fadeAlpha = localPhase < 0.12
    ? localPhase / 0.12
    : localPhase > 0.88
      ? (1 - localPhase) / 0.12
      : 1;
  const slideY = localPhase < 0.12 ? (1 - localPhase / 0.12) * 5 : localPhase > 0.88 ? -((localPhase - 0.88) / 0.12) * 4 : 0;
  const activeWish = wishFeed[idx];
  const maxChars = compactDash ? 16 : 22;
  const shownText = activeWish.text.length > maxChars ? `${activeWish.text.slice(0, maxChars - 1)}…` : activeWish.text;

  ctx.save();
  ctx.beginPath();
  ctx.rect(panelX, dy + dh * 0.36, Math.max(20, panelW), dh * 0.42);
  ctx.clip();
  ctx.globalAlpha = clamp01(fadeAlpha);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `600 ${compactDash ? 10.5 : 12}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
  ctx.fillText(`“${shownText}”`, panelX, dy + dh * 0.56 + slideY);
  ctx.fillStyle = 'rgba(122, 227, 219, 0.84)';
  ctx.font = `500 ${compactDash ? 8.5 : 9.5}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
  ctx.fillText(`— ${activeWish.author}`, panelX, dy + dh * 0.72 + slideY);
  ctx.restore();

  const dots = Math.min(6, wishFeed.length);
  const activeDot = idx % dots;
  for (let di = 0; di < dots; di++) {
    ctx.fillStyle = di === activeDot ? '#FFD166' : 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(panelX + 3 + di * 8.5, dy + dh * 0.86, di === activeDot ? 2.4 : 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  const pbW = compactDash ? 64 : 100;
  const pbX = dx + dw - 16 - pbW;
  const pbY = dy + dh * 0.84;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  drawRoundedRect(ctx, pbX, pbY, pbW, 3.2, 2);
  ctx.fill();
  ctx.fillStyle = radioOn ? '#7AE3DB' : 'rgba(148, 163, 184, 0.45)';
  drawRoundedRect(ctx, pbX, pbY, pbW * localPhase, 3.2, 2);
  ctx.fill();
  if (radioOn) {
    for (let e = 0; e < 3; e++) {
      const eh = 2.2 + Math.abs(Math.sin(timeSec * 4.2 + e * 1.1)) * 5.2;
      ctx.fillStyle = '#FFD166';
      ctx.fillRect(pbX - 17 + e * 5, pbY + 3.2 - eh, 2.6, eh);
    }
  }
}

export function computeDriveSpeedKmh(timeSec: number): number {
  const raw = 55 + Math.sin(timeSec * 0.22) * 11.2 + Math.sin(timeSec * 0.51 + 1.2) * 3.8;
  return Math.max(40, Math.min(70, raw));
}

function smoothDistFade(z: number, farZero: number, nearFull: number): number {
  const t = clamp01((farZero - z) / Math.max(1, farZero - nearFull));
  return t * t * (3 - 2 * t);
}

function renderCoastalDriveRoad(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  roadCam: Camera3D,
  travelSec: number,
  phase: number,
  dayLight: number,
  nightLights: number,
  lampWave: number,
  driveState: DriveInteractiveState,
  roadHalfWidth = 48,
  beamStartSeg = 1,
  doubleYellow = false
): void {
  const hlBoost = driveState.headlights === 'high' ? 1.0 : driveState.headlights === 'low' ? 0.62 : 0.0;
  const worldSpeed = 92; // Reference pace at 65 km/h (travelSec scales linearly with speedKmh / 65)
  const segLen = 11.5;
  const roadSegs = 40;
  const zStart = 12;
  const scrollDist = travelSec * worldSpeed;
  const segShift = scrollDist % segLen;
  const segBaseIdx = Math.floor(scrollDist / segLen);
  const lampGlowVis = Math.max(0.18, nightLights) * (dayLight < 0.78 ? 1 : 0.28);
  const mistHex = lerpHex('#1F3557', '#89A8C7', dayLight * 0.55);

  // 1) Continuous Lofi roadside silhouettes with smooth atmospheric mist fade-in (zero pop-in)
  const propSpan = 430;
  const propCount = 14;
  const propStep = propSpan / propCount;
  const props: Array<{ z: number; idx: number }> = [];
  for (let p = 0; p < propCount; p++) {
    const rawZ = propSpan - ((scrollDist + p * propStep) % propSpan) + 22;
    props.push({ z: rawZ, idx: p });
  }
  props.sort((a, b) => b.z - a.z);

  for (const prop of props) {
    const visAlpha = smoothDistFade(prop.z, 446, 260);
    if (visAlpha <= 0.01) continue;
    const st = sampleCoastalHighway(prop.z, phase);
    const depthFade = clamp01(1 - (prop.z - 40) / 390);
    const sideX = st.curveX - roadHalfWidth - (prop.idx % 3 === 1 ? 26 : 19);
    const tp = project3D({ x: sideX, y: 19 + st.elevY, z: prop.z }, roadCam);
    if (!tp) continue;

    ctx.save();
    ctx.globalAlpha = visAlpha;
    if (prop.idx % 5 === 2) {
      // Cozy Lofi seaside cafe / 24h convenience / bus shelter silhouette with warm glowing windows
      const bw = 34 * tp.s;
      const bh = 24 * tp.s;
      const bx = tp.x - bw * 0.75;
      const by = tp.y - bh;
      ctx.fillStyle = lerpHex(mistHex, '#162238', 0.35 + depthFade * 0.65);
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = lerpHex(mistHex, '#1E293B', 0.4 + depthFade * 0.6);
      ctx.fillRect(bx - bw * 0.06, by + bh * 0.24, bw * 1.12, Math.max(1.5, bh * 0.12));
      if (nightLights > 0.08 || dayLight < 0.75) {
        const winA = (0.52 + 0.28 * lampGlowVis) * depthFade;
        ctx.fillStyle = rgbaFromHex('#FFD494', winA);
        ctx.fillRect(bx + bw * 0.14, by + bh * 0.42, bw * 0.44, bh * 0.36);
        ctx.fillStyle = rgbaFromHex('#FFAE66', winA * 0.85);
        ctx.fillRect(bx + bw * 0.66, by + bh * 0.46, bw * 0.20, bh * 0.32);
        const sg = ctx.createRadialGradient(bx + bw * 0.45, tp.y, 1, bx + bw * 0.45, tp.y, bw * 1.15);
        sg.addColorStop(0, rgbaFromHex('#FFBE76', 0.20 * winA));
        sg.addColorStop(1, 'rgba(255,190,118,0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.ellipse(bx + bw * 0.45, tp.y, bw * 1.15, Math.max(2, bh * 0.26), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Multi-tiered Lofi coastal pine silhouette blending smoothly out of horizon mist
      const th = (38 + (prop.idx % 3) * 9) * tp.s;
      const tw = (22 + (prop.idx % 2) * 6) * tp.s;
      ctx.fillStyle = lerpHex(mistHex, '#0A1324', 0.35 + depthFade * 0.65);
      ctx.fillRect(tp.x - tw * 0.08, tp.y - th * 0.28, Math.max(1.2, tw * 0.16), th * 0.28);
      for (let tier = 0; tier < 3; tier++) {
        const tFrac = tier / 3;
        const tierTop = tp.y - th * (1 - tFrac * 0.24);
        const tierBot = tp.y - th * (0.46 - tFrac * 0.16);
        const tierW = tw * (0.58 + tFrac * 0.26);
        ctx.beginPath();
        ctx.moveTo(tp.x, tierTop);
        ctx.lineTo(tp.x - tierW * 0.5, tierBot);
        ctx.lineTo(tp.x + tierW * 0.5, tierBot);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 2) Continuous road surface segments with smooth far-horizon mist fade
  for (let i = roadSegs; i >= 1; i--) {
    const z0 = zStart + i * segLen - segShift;
    const z1 = z0 + segLen;
    if (z0 < 8) continue;
    const segAlpha = smoothDistFade(z0, 476, 300);
    if (segAlpha <= 0.01) continue;
    const worldIdx = i + segBaseIdx;
    const s0 = sampleCoastalHighway(z0, phase);
    const s1 = sampleCoastalHighway(z1, phase);
    const l0 = project3D({ x: s0.curveX - roadHalfWidth, y: 20 + s0.elevY, z: z0 }, roadCam);
    const r0 = project3D({ x: s0.curveX + roadHalfWidth, y: 20 + s0.elevY, z: z0 }, roadCam);
    const l1 = project3D({ x: s1.curveX - roadHalfWidth, y: 20 + s1.elevY, z: z1 }, roadCam);
    const r1 = project3D({ x: s1.curveX + roadHalfWidth, y: 20 + s1.elevY, z: z1 }, roadCam);
    if (!l0 || !r0 || !l1 || !r1) continue;

    ctx.save();
    if (segAlpha < 0.999) ctx.globalAlpha = segAlpha;

    const nearWarm = Math.max(0, 1 - i / roadSegs);
    const altStrip = worldIdx % 2 === 0 ? 0.045 : 0;
    const litRoad = hlBoost > 0
      ? lerpHex('#121826', lerpHex('#33394A', '#6A5648', lampWave * 0.42), Math.min(1, nearWarm * (0.44 + hlBoost * 0.46) + altStrip))
      : lerpHex('#0D1422', '#1C263B', Math.min(1, nearWarm * 0.44 + altStrip));
    ctx.fillStyle = litRoad;
    ctx.beginPath();
    ctx.moveTo(l0.x, l0.y); ctx.lineTo(r0.x, r0.y); ctx.lineTo(r1.x, r1.y); ctx.lineTo(l1.x, l1.y);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(226, 232, 240, ${(0.38 + hlBoost * 0.30).toFixed(2)})`;
    ctx.lineWidth = Math.max(1, 2.2 * l0.s);
    ctx.beginPath(); ctx.moveTo(l0.x + 5 * l0.s, l0.y); ctx.lineTo(l1.x + 5 * l1.s, l1.y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(r0.x - 5 * r0.s, r0.y); ctx.lineTo(r1.x - 5 * r1.s, r1.y); ctx.stroke();

    if (doubleYellow) {
      [-2.35, 2.35].forEach((off) => {
        const hw = 1.05;
        const yl0 = project3D({ x: s0.curveX + off - hw, y: 20 + s0.elevY, z: z0 }, roadCam);
        const yr0 = project3D({ x: s0.curveX + off + hw, y: 20 + s0.elevY, z: z0 }, roadCam);
        const yl1 = project3D({ x: s1.curveX + off - hw, y: 20 + s1.elevY, z: z1 }, roadCam);
        const yr1 = project3D({ x: s1.curveX + off + hw, y: 20 + s1.elevY, z: z1 }, roadCam);
        if (yl0 && yr0 && yl1 && yr1) {
          ctx.fillStyle = `rgba(244, 196, 78, ${(0.80 + hlBoost * 0.18).toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(yl0.x, yl0.y);
          ctx.lineTo(yr0.x, yr0.y);
          ctx.lineTo(yr1.x, yr1.y);
          ctx.lineTo(yl1.x, yl1.y);
          ctx.closePath();
          ctx.fill();
        }
      });
    } else if (worldIdx % 3 !== 0) {
      const c0 = project3D({ x: s0.curveX, y: 20 + s0.elevY, z: z0 }, roadCam);
      const c1 = project3D({ x: s1.curveX, y: 20 + s1.elevY, z: z1 }, roadCam);
      if (c0 && c1) {
        ctx.strokeStyle = `rgba(255, 232, 178, ${(0.64 + hlBoost * 0.32).toFixed(2)})`;
        ctx.lineWidth = Math.max(1.5, 3.8 * c0.s);
        ctx.beginPath(); ctx.moveTo(c0.x, c0.y); ctx.lineTo(c1.x, c1.y); ctx.stroke();
      }
    }

    if (worldIdx % 2 === 0) {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(1, 1.8 * r0.s);
      ctx.beginPath(); ctx.moveTo(r0.x, r0.y); ctx.lineTo(r0.x, r0.y - 7.0 * r0.s); ctx.stroke();
    }
    ctx.fillStyle = lerpHex('#64748B', '#AFC0D6', hlBoost * 0.58);
    ctx.beginPath();
    ctx.moveTo(r0.x, r0.y - 6.2 * r0.s);
    ctx.lineTo(r1.x, r1.y - 6.2 * r1.s);
    ctx.lineTo(r1.x, r1.y - 3.6 * r1.s);
    ctx.lineTo(r0.x, r0.y - 3.6 * r0.s);
    ctx.closePath();
    ctx.fill();
    if (worldIdx % 2 === 0 && (nightLights > 0.15 || hlBoost > 0.1)) {
      ctx.fillStyle = hlBoost > 0.8 ? '#FFF3C4' : '#FFB86C';
      ctx.fillRect(r0.x - 1.5, r0.y - 5.4 * r0.s, Math.max(2, 2.8 * r0.s * 0.55), Math.max(1.6, 1.9 * r0.s * 0.55));
    }

    // Lofi curve chevron sign with smooth distance fade-in
    if (worldIdx % 14 === 5 && i >= 3) {
      const signAlpha = smoothDistFade(z0, 365, 225);
      if (signAlpha > 0.01) {
        const signBase = project3D({ x: s0.curveX - roadHalfWidth - 7, y: 19 + s0.elevY, z: z0 }, roadCam);
        const signTop = project3D({ x: s0.curveX - roadHalfWidth - 7, y: 4 + s0.elevY, z: z0 }, roadCam);
        if (signBase && signTop) {
          ctx.save();
          ctx.globalAlpha = segAlpha * signAlpha;
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = Math.max(1, 1.6 * signBase.s);
          ctx.beginPath(); ctx.moveTo(signBase.x, signBase.y); ctx.lineTo(signTop.x, signTop.y); ctx.stroke();
          const sw = Math.max(4, 7.5 * signTop.s);
          const sh = Math.max(4, 7.5 * signTop.s);
          ctx.fillStyle = '#1E293B';
          ctx.fillRect(signTop.x - sw * 0.5, signTop.y - sh * 0.5, sw, sh);
          ctx.strokeStyle = hlBoost > 0 ? '#FFD166' : 'rgba(255, 209, 102, 0.72)';
          ctx.lineWidth = Math.max(1, 1.6 * signTop.s);
          ctx.beginPath();
          ctx.moveTo(signTop.x - sw * 0.22, signTop.y - sh * 0.26);
          ctx.lineTo(signTop.x + sw * 0.20, signTop.y);
          ctx.lineTo(signTop.x - sw * 0.22, signTop.y + sh * 0.26);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }

  // 3) Smoothly gliding Lofi arched streetlights with smooth atmospheric fade-in
  const lampSpan = 440;
  const lampCount = 5;
  const lampStep = lampSpan / lampCount;
  const lamps: number[] = [];
  for (let li = 0; li < lampCount; li++) {
    const zLamp = lampSpan - ((scrollDist + li * lampStep) % lampSpan) + 18;
    lamps.push(zLamp);
  }
  lamps.sort((a, b) => b - a);

  for (const zLamp of lamps) {
    const lampAlpha = smoothDistFade(zLamp, 452, 270);
    if (lampAlpha <= 0.01) continue;
    const sl = sampleCoastalHighway(zLamp, phase);
    const poleX = sl.curveX - roadHalfWidth - 9;
    const base = project3D({ x: poleX, y: 20 + sl.elevY, z: zLamp }, roadCam);
    const mid = project3D({ x: poleX, y: -24 + sl.elevY, z: zLamp }, roadCam);
    const head = project3D({ x: poleX + 14, y: -31 + sl.elevY, z: zLamp }, roadCam);
    const roadPool = project3D({ x: sl.curveX - roadHalfWidth * 0.28, y: 20 + sl.elevY, z: zLamp }, roadCam);
    if (!base || !mid || !head) continue;

    ctx.save();
    ctx.globalAlpha = lampAlpha;

    if (roadPool && (nightLights > 0.08 || dayLight < 0.74)) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const poolRx = Math.min(130, 46 * roadPool.s);
      const poolRy = Math.min(28, 9.5 * roadPool.s);
      const pg = ctx.createRadialGradient(roadPool.x, roadPool.y, 1, roadPool.x, roadPool.y, Math.max(4, poolRx));
      pg.addColorStop(0, rgbaFromHex('#FFC982', 0.26 * lampGlowVis));
      pg.addColorStop(0.55, rgbaFromHex('#FF9E57', 0.09 * lampGlowVis));
      pg.addColorStop(1, 'rgba(255,158,87,0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.ellipse(roadPool.x, roadPool.y, Math.max(4, poolRx), Math.max(2, poolRy), 0, 0, Math.PI * 2);
      ctx.fill();

      const coneW = Math.min(82, 28 * base.s);
      const cg = ctx.createLinearGradient(head.x, head.y, roadPool.x, roadPool.y);
      cg.addColorStop(0, rgbaFromHex('#FFE6B3', 0.20 * lampGlowVis));
      cg.addColorStop(0.55, rgbaFromHex('#FFB067', 0.07 * lampGlowVis));
      cg.addColorStop(1, 'rgba(255,176,103,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(head.x - 2 * head.s, head.y);
      ctx.lineTo(head.x + 2 * head.s, head.y);
      ctx.lineTo(roadPool.x + coneW, roadPool.y);
      ctx.lineTo(roadPool.x - coneW * 0.72, roadPool.y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.strokeStyle = lerpHex(mistHex, '#1E293B', 0.35 + lampAlpha * 0.65);
    ctx.lineWidth = Math.max(1.4, 2.8 * base.s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(mid.x, mid.y);
    ctx.quadraticCurveTo(mid.x, head.y - 3 * head.s, head.x, head.y);
    ctx.stroke();

    ctx.fillStyle = lerpHex(mistHex, '#334155', 0.4 + lampAlpha * 0.6);
    ctx.beginPath();
    ctx.ellipse(head.x, head.y - 1.2 * head.s, Math.max(2.2, 4.4 * head.s), Math.max(1.1, 1.8 * head.s), 0, Math.PI, Math.PI * 2);
    ctx.fill();

    if (nightLights > 0.08 || dayLight < 0.74) {
      const rad = Math.min(34, 26 * head.s);
      const g = ctx.createRadialGradient(head.x, head.y, 0.8, head.x, head.y, rad);
      g.addColorStop(0, rgbaFromHex('#FFF3CE', 0.90));
      g.addColorStop(0.32, rgbaFromHex('#FFBA70', 0.34 * lampGlowVis));
      g.addColorStop(1, 'rgba(255,170,80,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(head.x, head.y, rad, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // 4) Headlight beams projected onto road ahead
  if (hlBoost > 0) {
    const beamMaxSeg = driveState.headlights === 'high' ? 30 : 19;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let bi = beamMaxSeg; bi >= beamStartSeg; bi--) {
      const bt0 = (bi - beamStartSeg) / Math.max(1, beamMaxSeg - beamStartSeg);
      const zA = zStart + (bi - 1) * segLen;
      const zB = zStart + bi * segLen;
      const sA = sampleCoastalHighway(zA, phase);
      const sB = sampleCoastalHighway(zB, phase);
      const spreadPad = driveState.headlights === 'high' ? 24 : 12;
      const lA = project3D({ x: sA.curveX - roadHalfWidth * 0.45 - spreadPad, y: 20 + sA.elevY, z: zA }, roadCam);
      const rA = project3D({ x: sA.curveX + roadHalfWidth + 4, y: 20 + sA.elevY, z: zA }, roadCam);
      const lB = project3D({ x: sB.curveX - roadHalfWidth * 0.45 - spreadPad, y: 20 + sB.elevY, z: zB }, roadCam);
      const rB = project3D({ x: sB.curveX + roadHalfWidth + 4, y: 20 + sB.elevY, z: zB }, roadCam);
      if (!lA || !rA || !lB || !rB) continue;
      const fade = Math.pow(1 - clamp01(bt0), 1.35) * (driveState.headlights === 'high' ? 0.23 : 0.16);
      ctx.fillStyle = driveState.headlights === 'high'
        ? `rgba(240, 249, 255, ${fade.toFixed(3)})`
        : `rgba(255, 234, 182, ${fade.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(lA.x, lA.y); ctx.lineTo(rA.x, rA.y); ctx.lineTo(rB.x, rB.y); ctx.lineTo(lB.x, lB.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  void w;
  void h;
}

function renderDriveRearChaseCar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  rollRad: number,
  timeSec: number,
  driveState: DriveInteractiveState,
  sweepAlpha: number,
  fGlowCol: string,
  fGlowAlpha: number
): void {
  const hazardBlink = driveState.hazard && Math.sin(timeSec * 7.2) > 0;
  const lampPulse = Math.min(1, sweepAlpha * 1.6);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rollRad);
  ctx.scale(scale, scale);

  // Ground contact shadow
  const shadow = ctx.createRadialGradient(0, 48, 12, 0, 56, 158);
  shadow.addColorStop(0, 'rgba(2, 5, 14, 0.90)');
  shadow.addColorStop(0.58, 'rgba(4, 8, 18, 0.52)');
  shadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(0, 52, 152, 22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Rich wet-asphalt crimson + amber specular reflection streaks beneath the car
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const tailPool = ctx.createRadialGradient(0, 62, 10, 0, 66, 168);
  tailPool.addColorStop(0, `rgba(255, 72, 102, ${hazardBlink ? 0.36 : 0.25})`);
  tailPool.addColorStop(0.45, 'rgba(235, 58, 92, 0.10)');
  tailPool.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = tailPool;
  ctx.beginPath();
  ctx.ellipse(0, 64, 164, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  [-82, 82].forEach((rx) => {
    const streak = ctx.createLinearGradient(rx, 46, rx, 94);
    streak.addColorStop(0, hazardBlink ? 'rgba(255, 174, 92, 0.36)' : 'rgba(255, 74, 104, 0.30)');
    streak.addColorStop(1, 'rgba(255, 74, 104, 0)');
    ctx.fillStyle = streak;
    ctx.beginPath();
    ctx.ellipse(rx, 70, 22, 18, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // Rear tires with sculpted tread & subtle metallic rim edge
  [-92, 92].forEach((tx) => {
    drawRoundedRect(ctx, tx - 22, 18, 44, 38, 10);
    ctx.fillStyle = '#070A12';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    // Subtle rolling tread bands
    const treadShift = (timeSec * 16) % 7;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.10)';
    for (let ty = 23 + treadShift; ty < 52; ty += 7) {
      ctx.fillRect(tx - 16, ty, 32, 2.2);
    }
  });

  // Lower rear diffuser & twin exhaust tips with night vapor
  ctx.fillStyle = '#0B101B';
  ctx.beginPath();
  ctx.moveTo(-102, 22);
  ctx.lineTo(102, 22);
  ctx.lineTo(92, 42);
  ctx.lineTo(-92, 42);
  ctx.closePath();
  ctx.fill();
  // Diffuser fins
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
  ctx.lineWidth = 1.3;
  [-32, -16, 0, 16, 32].forEach((fx) => {
    ctx.beginPath(); ctx.moveTo(fx, 27); ctx.lineTo(fx * 0.94, 41); ctx.stroke();
  });
  [-66, 66].forEach((ex) => {
    ctx.fillStyle = '#64748B';
    ctx.beginPath(); ctx.ellipse(ex, 35, 11.5, 5.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#080C15';
    ctx.beginPath(); ctx.ellipse(ex, 35, 8.2, 3.6, 0, 0, Math.PI * 2); ctx.fill();

    const pDrift = (timeSec * 1.15 + (ex > 0 ? 0.5 : 0)) % 1;
    const vx = ex + Math.sin(timeSec * 2.4 + ex) * 5;
    const vy = 39 + pDrift * 24;
    const vg = ctx.createRadialGradient(vx, vy, 1, vx, vy, 13 + pDrift * 15);
    vg.addColorStop(0, `rgba(220, 232, 250, ${(0.15 * (1 - pDrift)).toFixed(3)})`);
    vg.addColorStop(1, 'rgba(220, 232, 250, 0)');
    ctx.fillStyle = vg;
    ctx.beginPath(); ctx.arc(vx, vy, 13 + pDrift * 15, 0, Math.PI * 2); ctx.fill();
  });

  // Retro-modern Lofi hatchback/coupe body shell (warm twilight plum-navy metallic)
  const bodyGrad = ctx.createLinearGradient(-120, -36, 120, 34);
  const rimTint = fGlowAlpha > 0.14
    ? lerpHex('#7C8AA8', fGlowCol, fGlowAlpha * 0.48)
    : lerpHex('#6B7A99', '#FFC98B', lampPulse * 0.65);
  bodyGrad.addColorStop(0, '#14192B');
  bodyGrad.addColorStop(0.20, '#232B44');
  bodyGrad.addColorStop(0.50, lerpHex('#2E3856', '#463C54', lampPulse * 0.35));
  bodyGrad.addColorStop(0.80, '#202840');
  bodyGrad.addColorStop(1, '#121726');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-118, 16);
  ctx.quadraticCurveTo(-121, -13, -95, -26);
  ctx.quadraticCurveTo(0, -34, 95, -26);
  ctx.quadraticCurveTo(121, -13, 118, 16);
  ctx.lineTo(108, 30);
  ctx.lineTo(-108, 30);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgbaFromHex(rimTint, 0.45);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Rear bumper crease & reflective strip
  ctx.strokeStyle = 'rgba(255, 224, 186, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-106, 13);
  ctx.quadraticCurveTo(0, 17, 106, 13);
  ctx.stroke();

  // Cabin greenhouse & C-pillars
  const roofGrad = ctx.createLinearGradient(0, -76, 0, -24);
  roofGrad.addColorStop(0, lerpHex('#2B3552', '#524560', lampPulse * 0.42));
  roofGrad.addColorStop(1, '#1A2238');
  ctx.fillStyle = roofGrad;
  ctx.beginPath();
  ctx.moveTo(-90, -24);
  ctx.quadraticCurveTo(-72, -68, -46, -74);
  ctx.lineTo(46, -74);
  ctx.quadraticCurveTo(72, -68, 90, -24);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgbaFromHex(rimTint, 0.36);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Roof-edge spoiler & integrated high-mount 3rd brake light
  ctx.fillStyle = '#121829';
  ctx.beginPath();
  ctx.moveTo(-52, -73);
  ctx.quadraticCurveTo(0, -79, 52, -73);
  ctx.lineTo(48, -68);
  ctx.quadraticCurveTo(0, -72, -48, -68);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#FF4D6D';
  ctx.fillRect(-16, -73.5, 32, 2.6);

  // Rear glass with cozy glowing Lofi amber interior & headrest silhouettes
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-70, -29);
  ctx.quadraticCurveTo(-58, -61, -38, -65);
  ctx.lineTo(38, -65);
  ctx.quadraticCurveTo(58, -61, 70, -29);
  ctx.closePath();
  ctx.clip();

  const glassGrad = ctx.createLinearGradient(0, -66, 0, -26);
  glassGrad.addColorStop(0, fGlowAlpha > 0.14 ? lerpHex('#2A3E68', fGlowCol, fGlowAlpha * 0.38) : '#213459');
  glassGrad.addColorStop(0.55, '#131C30');
  glassGrad.addColorStop(1, '#0C1222');
  ctx.fillStyle = glassGrad;
  ctx.fillRect(-74, -68, 148, 44);

  // Warm Lofi amber cabin dash glow peeking through rear window
  const cabinGlow = ctx.createRadialGradient(0, -34, 4, 0, -36, 56);
  cabinGlow.addColorStop(0, 'rgba(255, 198, 130, 0.36)');
  cabinGlow.addColorStop(0.55, 'rgba(255, 152, 96, 0.14)');
  cabinGlow.addColorStop(1, 'rgba(255, 152, 96, 0)');
  ctx.fillStyle = cabinGlow;
  ctx.fillRect(-74, -68, 148, 44);

  // Driver & passenger headrest silhouettes
  ctx.fillStyle = 'rgba(12, 17, 30, 0.78)';
  drawRoundedRect(ctx, -38, -46, 20, 18, 6); ctx.fill();
  drawRoundedRect(ctx, 18, -46, 20, 18, 6); ctx.fill();

  // Subtle horizontal defroster wires
  ctx.strokeStyle = 'rgba(255, 226, 188, 0.08)';
  ctx.lineWidth = 0.7;
  for (let dy = -56; dy <= -35; dy += 5) {
    ctx.beginPath(); ctx.moveTo(-64, dy); ctx.lineTo(64, dy); ctx.stroke();
  }

  // Diagonal Lofi streetlight sky sheen across rear glass
  const sheenX = -40 + ((timeSec * 32) % 140) - 30;
  const sheen = ctx.createLinearGradient(sheenX, -66, sheenX + 26, -28);
  sheen.addColorStop(0, 'rgba(255, 232, 190, 0)');
  sheen.addColorStop(0.5, `rgba(255, 232, 190, ${(0.08 + lampPulse * 0.12).toFixed(3)})`);
  sheen.addColorStop(1, 'rgba(255, 232, 190, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-74, -68, 148, 44);
  ctx.restore();

  // Rear glass wiper (actually sweeps when wiper button is active!)
  const wiperAngle = driveState.wiper ? -0.15 - Math.abs(Math.sin(timeSec * 3.6)) * 1.15 : -0.18;
  ctx.save();
  ctx.translate(0, -29);
  ctx.rotate(wiperAngle);
  ctx.strokeStyle = '#0B101D';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(24, -4);
  ctx.stroke();
  ctx.restore();

  // Side mirrors with amber turn indicators
  [-1, 1].forEach((s) => {
    ctx.fillStyle = '#1E273E';
    ctx.beginPath();
    ctx.ellipse(s * 97, -34, 14, 6.5, s * -0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgbaFromHex(rimTint, 0.30);
    ctx.lineWidth = 0.9;
    ctx.stroke();
    if (hazardBlink) {
      ctx.fillStyle = '#FFB067';
      ctx.beginPath(); ctx.arc(s * 107, -34, 2.6, 0, Math.PI * 2); ctx.fill();
    }
  });

  // Glowing license plate recess & warm plate lamp ("2027 · BUSAN")
  drawRoundedRect(ctx, -32, 3, 64, 18, 3.5);
  ctx.fillStyle = '#101726';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 224, 178, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Warm top plate lamp glow
  const plateGlow = ctx.createRadialGradient(0, 4, 2, 0, 9, 28);
  plateGlow.addColorStop(0, 'rgba(255, 232, 185, 0.28)');
  plateGlow.addColorStop(1, 'rgba(255, 232, 185, 0)');
  ctx.fillStyle = plateGlow;
  ctx.fillRect(-30, 3, 60, 17);
  ctx.fillStyle = 'rgba(255, 248, 234, 0.86)';
  ctx.font = '700 7.5px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('2027 · BUSAN', 0, 14.5);

  // Signature Lofi retro-modern full-width LED tail light bar + segmented outer lamps
  ctx.save();
  ctx.fillStyle = '#1B0B14';
  drawRoundedRect(ctx, -108, -14, 216, 13, 5);
  ctx.fill();

  ctx.globalCompositeOperation = 'lighter';
  const tlGlow = ctx.createLinearGradient(-104, -8, 104, -8);
  tlGlow.addColorStop(0, '#FF4D6D');
  tlGlow.addColorStop(0.5, '#FF2A55');
  tlGlow.addColorStop(1, '#FF4D6D');
  ctx.strokeStyle = tlGlow;
  ctx.shadowColor = '#FF3358';
  ctx.shadowBlur = 18;
  ctx.lineWidth = 4.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-103, -7.5);
  ctx.quadraticCurveTo(0, -11, 103, -7.5);
  ctx.stroke();

  // Outer retro pixel-style dual tail lamp blocks
  [-1, 1].forEach((s) => {
    ctx.fillStyle = '#FF758F';
    drawRoundedRect(ctx, s > 0 ? 74 : -102, -11.5, 28, 7.5, 2.5);
    ctx.fill();
  });

  if (hazardBlink) {
    ctx.shadowColor = '#FF9E57';
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#FFC278';
    ctx.beginPath(); ctx.ellipse(-98, -7.5, 14, 4.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(98, -7.5, 14, 4.8, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // Trunk decklip highlight
  ctx.strokeStyle = rgbaFromHex(rimTint, 0.42);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-90, -24);
  ctx.quadraticCurveTo(0, -29, 90, -24);
  ctx.stroke();

  ctx.restore();
}

export function renderChillDriveCabin(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dayLight: number,
  warmGlow: number,
  nightLights: number,
  timeSec: number,
  yaw: number,
  pitch: number,
  stars: Array<{ x: number; y: number; r: number }>,
  rainDrops: DriveRainDrop[],
  moonCanvas: HTMLCanvasElement | null,
  driveState: DriveInteractiveState = { headlights: 'low', hazard: false, wiper: false, radio: true },
  exterior: DriveExteriorContext = {}
): void {
  const driveView: NyDriveViewId = exterior.driveView ?? 'panorama';
  const fxMode: NyNightFxMode = exterior.nightFxMode ?? 'default';
  const boostK = fxMode === 'boost' ? 1.32 : 1.0;
  const effNightLights = Math.min(1.28, nightLights * boostK);
  const horizonY = driveView === 'chase' ? h * 0.44 : h * 0.455;

  const speedKmh = computeDriveSpeedKmh(timeSec);
  const speedRatio = speedKmh / 65;
  const travelSec = typeof exterior.roadProgressSec === 'number' ? exterior.roadProgressSec : timeSec;
  const phase = travelSec * 0.62;
  const finaleGlow = exterior.finaleGlow ?? null;
  const fGlowAlpha = finaleGlow ? clamp01(finaleGlow.alpha) : 0;
  const fGlowCol = finaleGlow ? finaleGlow.color : '#E63946';

  const vibScale = (driveView === 'chase' ? 0.36 : 0.72) * speedRatio;
  const vibX = (Math.sin(timeSec * 2.9) * 0.95 + Math.sin(timeSec * 7.2) * 0.34) * vibScale;
  const vibY = (Math.cos(timeSec * 2.3) * 1.05 + Math.sin(timeSec * 8.4) * 0.38) * vibScale;
  const nearRoad = sampleCoastalHighway(36, phase);
  const midRoad = sampleCoastalHighway(138, phase);
  const curveSlope = (midRoad.curveX - nearRoad.curveX) / 102;
  const steerAngle = Math.max(-0.38, Math.min(0.38, curveSlope * 0.78));

  const lampWave = Math.pow(Math.max(0, Math.sin(travelSec * 0.92)), 2.8);
  const sweepAlpha = Math.max(lampWave * (0.12 + effNightLights * 0.12), fGlowAlpha * 0.24);
  const hazardBlink = driveState.hazard && Math.sin(timeSec * 7.2) > 0;

  const skyTopBase = lerpHex('#050E22', '#285C9A', dayLight);
  const skyMidBase = lerpHex('#122449', '#6CB1DF', dayLight);
  const skyHorBase = lerpHex('#29416B', '#FFE1A8', Math.max(warmGlow, dayLight * 0.4));
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + 12);
  sky.addColorStop(0, fGlowAlpha > 0 ? lerpHex(skyTopBase, fGlowCol, fGlowAlpha * 0.12) : skyTopBase);
  sky.addColorStop(0.58, fGlowAlpha > 0 ? lerpHex(skyMidBase, fGlowCol, fGlowAlpha * 0.20) : skyMidBase);
  sky.addColorStop(1, fGlowAlpha > 0 ? lerpHex(skyHorBase, fGlowCol, fGlowAlpha * 0.26) : skyHorBase);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + 26);

  if (dayLight < 0.72) {
    const mVis = 1 - dayLight * 1.1;
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const twinkle = 0.7 + 0.3 * Math.sin(timeSec * 1.8 + i * 1.9);
      const starA = Math.min(1, mVis * (fxMode === 'boost' ? 0.88 : 0.64) * twinkle);
      ctx.fillStyle = `rgba(255,248,231,${starA.toFixed(2)})`;
      ctx.fillRect(((s.x - travelSec * 0.0008) % 1 + 1) % 1 * w, s.y * h * 0.62, s.r, s.r);
    }
    const drawSoftCloud = (cx: number, cy: number, rx: number, ry: number, a: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / Math.max(1, rx));
      const cg = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
      cg.addColorStop(0, rgbaFromHex(fGlowAlpha > 0.1 ? lerpHex('#6A84B4', fGlowCol, fGlowAlpha * 0.35) : '#5C76A6', a * mVis));
      cg.addColorStop(0.55, rgbaFromHex('#3E5682', a * 0.45 * mVis));
      cg.addColorStop(1, 'rgba(62,86,130,0)');
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    const cd = (travelSec * 2.2) % (w * 0.5);
    drawSoftCloud(w * 0.64 - cd * 0.12, h * 0.22, 180, 26, 0.24);
    drawSoftCloud(w * 0.46 + cd * 0.08, h * 0.28, 145, 22, 0.18);
    drawSoftCloud(w * 0.78 - cd * 0.09, h * 0.31, 165, 20, 0.16);

    const mx = (driveView === 'panorama' ? w * 0.655 : driveView === 'chase' ? w * 0.74 : w * 0.68) + yaw * 72;
    const my = h * 0.21 + vibY * 0.3;
    const mg = ctx.createRadialGradient(mx, my, 8, mx, my, fxMode === 'boost' ? 96 : 76);
    mg.addColorStop(0, rgbaFromHex('#FFF9DC', Math.min(1, 0.44 * mVis * boostK)));
    mg.addColorStop(0.55, rgbaFromHex('#CBE0FF', 0.10 * mVis * boostK));
    mg.addColorStop(1, 'rgba(255,249,220,0)');
    ctx.fillStyle = mg;
    ctx.beginPath(); ctx.arc(mx, my, fxMode === 'boost' ? 96 : 76, 0, Math.PI * 2); ctx.fill();
    if (moonCanvas) {
      ctx.save();
      ctx.globalAlpha = mVis;
      ctx.drawImage(moonCanvas, mx - 36, my - 36);
      ctx.restore();
    }
  }

  const seaTopBase = lerpHex('#1E3860', '#2B79B0', dayLight);
  const seaBotBase = lerpHex('#061227', '#14426D', dayLight);
  const sea = ctx.createLinearGradient(0, horizonY - 2, 0, h * (driveView === 'chase' ? 0.92 : 0.72));
  sea.addColorStop(0, fGlowAlpha > 0 ? lerpHex(seaTopBase, fGlowCol, fGlowAlpha * 0.22) : seaTopBase);
  sea.addColorStop(0.28, lerpHex('#112647', '#1F5D8E', dayLight));
  sea.addColorStop(1, seaBotBase);
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizonY - 2, w, h - horizonY + 8);

  ctx.save();
  for (let b = 0; b < 6; b++) {
    const bt = b / 5;
    const sy = horizonY + 8 + Math.pow(bt, 1.45) * (h * 0.24);
    const waveDrift = Math.sin(timeSec * 0.9 + b * 1.4) * 18;
    const sg = ctx.createLinearGradient(0, sy - 4, 0, sy + 6);
    sg.addColorStop(0, 'rgba(180,215,255,0)');
    sg.addColorStop(0.5, rgbaFromHex('#8CB7E8', (0.045 + bt * 0.025) * boostK));
    sg.addColorStop(1, 'rgba(10,20,40,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(waveDrift - 24, sy - 4, w + 48, 10);
  }
  ctx.restore();

  const moonColX = (driveView === 'panorama' ? w * 0.65 : driveView === 'chase' ? w * 0.735 : w * 0.675) + yaw * 64;
  const moonVis = Math.max(0.24, 1 - dayLight * 0.55) * boostK;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glintCount = 46;
  for (let i = 0; i < glintCount; i++) {
    const t = i / (glintCount - 1);
    const d = Math.pow(t, 1.55);
    const ry = horizonY + 2 + d * (h * 0.25);
    const sway = Math.sin(timeSec * 1.15 + i * 0.85) * (3 + d * 15);
    const jitter = Math.sin(i * 4.7 + timeSec * 1.9) * (4 + d * 24);
    const rw = (8 + d * 68) * (0.45 + 0.55 * Math.abs(Math.sin(timeSec * 1.8 + i * 2.13)));
    const rh = 0.8 + d * 1.9;
    const alpha = (0.04 + Math.sin(t * Math.PI) * 0.14) * moonVis * (0.55 + 0.45 * Math.sin(i * 2.9 + timeSec * 2.1));
    ctx.fillStyle = rgbaFromHex(fGlowAlpha > 0.15 ? lerpHex('#D8EEFF', fGlowCol, fGlowAlpha * 0.45) : '#DCEEFF', Math.min(0.45, alpha));
    ctx.beginPath();
    ctx.ellipse(moonColX + sway + jitter * 0.35, ry, rw * 0.5, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const ridgeShift = (travelSec * 2.6) % 120;
  ctx.fillStyle = lerpHex('#1A2E4F', '#4A6A8C', dayLight * 0.72);
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 4);
  ctx.lineTo(0, h * 0.315);
  ctx.bezierCurveTo(w * 0.12, h * 0.285, w * 0.24, h * 0.33, w * 0.36, h * 0.365);
  ctx.bezierCurveTo(w * 0.48, h * 0.395, w * 0.58, h * 0.435, w * 0.71 - ridgeShift * 0.05, horizonY + 2);
  ctx.lineTo(0, horizonY + 4);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = lerpHex('#0F1D34', '#2F4663', dayLight * 0.65);
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 5);
  ctx.lineTo(0, h * 0.27);
  ctx.bezierCurveTo(w * 0.09, h * 0.24, w * 0.19, h * 0.295, w * 0.28, h * 0.355);
  ctx.bezierCurveTo(w * 0.38, h * 0.41, w * 0.46, h * 0.438, w * 0.55, horizonY + 3);
  ctx.lineTo(0, horizonY + 5);
  ctx.closePath();
  ctx.fill();

  const mistTop = horizonY - 34;
  const mistBot = horizonY + 28;
  const mistBase = fGlowAlpha > 0
    ? lerpHex(lerpHex('#28416C', '#DCE8F5', dayLight * 0.65), fGlowCol, fGlowAlpha * 0.24)
    : lerpHex('#28416C', '#DCE8F5', Math.max(warmGlow * 0.45, dayLight * 0.65));
  const mistGrad = ctx.createLinearGradient(0, mistTop, 0, mistBot);
  mistGrad.addColorStop(0, rgbaFromHex(mistBase, 0));
  mistGrad.addColorStop(0.46, rgbaFromHex(mistBase, 0.36 + warmGlow * 0.14));
  mistGrad.addColorStop(0.56, rgbaFromHex(mistBase, 0.44 + warmGlow * 0.14));
  mistGrad.addColorStop(1, rgbaFromHex(mistBase, 0));
  ctx.fillStyle = mistGrad;
  ctx.fillRect(0, mistTop, w, mistBot - mistTop);

  const cityAnchorX = driveView === 'chase' ? w * 0.18 : w * 0.27;
  const cityShift = (travelSec * 2.1) % 240;
  for (let i = 0; i < 18; i++) {
    const cx = cityAnchorX + (((i * 21 - cityShift) % 360) + 360) % 360;
    const bw = 6 + (i % 4) * 3.8;
    const bh = 7 + ((i * 7) % 15);
    ctx.fillStyle = rgbaFromHex('#0D182C', 0.46);
    ctx.fillRect(cx, horizonY - bh + 2, bw, bh);
    if (effNightLights > 0.1 || dayLight < 0.72) {
      const tw = 0.78 + 0.22 * Math.sin(timeSec * 1.4 + i * 2.1);
      const a = Math.min(0.92, (0.28 + (i % 3) * 0.12) * Math.max(0.28, effNightLights) * tw);
      const glowCol = fxMode === 'boost' && i % 3 === 0 ? '#7AE3DB' : i % 5 === 0 ? '#9FE7F5' : i % 2 === 0 ? '#FFE5A3' : '#FFB97A';
      const lx = cx + bw * 0.5;
      const ly = horizonY - bh * 0.32;
      const rGlow = (7 + (i % 3) * 3.6) * (fxMode === 'boost' ? 1.32 : 1.0);
      const lg = ctx.createRadialGradient(lx, ly, 0.5, lx, ly, rGlow);
      lg.addColorStop(0, rgbaFromHex(glowCol, a));
      lg.addColorStop(1, 'rgba(255,190,120,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(lx, ly, rGlow, 0, Math.PI * 2); ctx.fill();
      for (let rs = 0; rs < 3; rs++) {
        const sy = horizonY + 3 + rs * 4.2 + Math.sin(timeSec * 1.8 + i + rs) * 0.8;
        const sw = (bw * (0.95 - rs * 0.22)) * (0.75 + 0.25 * Math.sin(timeSec * 2.2 + i * 1.3 + rs));
        const sg = ctx.createRadialGradient(lx, sy, 0.4, lx, sy, Math.max(3, sw));
        sg.addColorStop(0, rgbaFromHex(glowCol, a * (0.28 - rs * 0.08)));
        sg.addColorStop(1, 'rgba(255,190,120,0)');
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.ellipse(lx, sy, Math.max(3, sw), 1.4 + rs * 0.3, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  const shoreMist = ctx.createLinearGradient(0, horizonY - 10, 0, horizonY + 14);
  shoreMist.addColorStop(0, rgbaFromHex(mistBase, 0));
  shoreMist.addColorStop(0.5, rgbaFromHex(mistBase, 0.26));
  shoreMist.addColorStop(1, rgbaFromHex(mistBase, 0));
  ctx.fillStyle = shoreMist;
  ctx.fillRect(0, horizonY - 10, w, 24);

  if (fxMode !== 'default') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, driveView === 'chase' ? h * 0.92 : h * 0.68);
    ctx.clip();
    renderBayAtmosphereEffects(ctx, w, h, horizonY, fxMode, timeSec, effNightLights, 'sky');
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(driveView === 'chase' ? w * 0.44 : w * 0.34, horizonY - 24, w, driveView === 'chase' ? h * 0.56 : h * 0.38);
    ctx.clip();
    renderBayAtmosphereEffects(ctx, w, h, horizonY, fxMode, timeSec, effNightLights, 'sea');
    ctx.restore();
  }

  if (exterior.renderAmbientLayer) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, driveView === 'chase' ? h : h * 0.68);
    ctx.clip();
    exterior.renderAmbientLayer(ctx, horizonY);
    ctx.restore();
  }

  if (exterior.renderExteriorFx) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, driveView === 'chase' ? h * 0.88 : h * 0.68);
    ctx.clip();
    exterior.renderExteriorFx(ctx, horizonY);
    ctx.restore();
  }

  if (driveView === 'chase') {
    const roadHalfWidth = 58;
    const zCar = 66;
    const laneCenterOffset = roadHalfWidth * 0.45;
    const roadCarPos = sampleCoastalHighway(zCar, phase);
    const roadAheadPos = sampleCoastalHighway(zCar + 36, phase);
    const carWorldX = roadCarPos.curveX + laneCenterOffset;
    const localCurveSlope = (roadAheadPos.curveX - roadCarPos.curveX) / 36;

    const chaseCam: Camera3D = {
      cx: w * 0.47 + vibX,
      cy: horizonY - 2 + vibY,
      camX: roadCarPos.curveX + laneCenterOffset * 0.78,
      camY: -10,
      camZ: -14,
      yaw: yaw * 0.24,
      pitch: pitch * 0.14,
      fov: h * 0.92,
      zoom: 1.0,
    };
    renderCoastalDriveRoad(ctx, w, h, chaseCam, travelSec, phase, dayLight, effNightLights, lampWave, driveState, roadHalfWidth, 6);

    const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(4,8,18,0.44)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    const carPt = project3D({ x: carWorldX, y: 20 + roadCarPos.elevY, z: zCar }, chaseCam);
    const maxWidthScale = Math.max(0.54, (w * 0.52) / 236);
    const laneFitScale = carPt ? (roadHalfWidth * 0.29 * carPt.s) / 118 : 0.92;
    const carScale = Math.max(0.54, Math.min(1.16, maxWidthScale, laneFitScale));
    const carX = carPt ? carPt.x : w * 0.47;
    const carY = carPt ? (carPt.y - 46 * carScale + vibY * 0.9) : (h * 0.715 + vibY * 0.9);
    const chaseRoll = Math.max(-0.075, Math.min(0.075, localCurveSlope * 0.22));
    renderDriveRearChaseCar(
      ctx,
      carX,
      carY,
      carScale,
      chaseRoll,
      timeSec,
      driveState,
      sweepAlpha,
      fGlowCol,
      fGlowAlpha
    );

    const compact = w < 640;
    const cardW = compact ? Math.min(w - 32, 310) : 368;
    const cardH = compact ? 74 : 84;
    const cardX = compact ? (w - cardW) * 0.5 : 22;
    const cardY = compact ? h * 0.13 : h - cardH - 88;
    drawDashDisplayPanel(ctx, cardX, cardY, cardW, cardH, speedKmh, timeSec, exterior.wishes, driveState.radio, compact);
    return;
  }

  if (driveView === 'driver') {
    const compact = w < 640;
    const curveSway = Math.sin(travelSec * 0.42) * 5.2;

    const drvCam: Camera3D = {
      cx: w * 0.45 + vibX,
      cy: horizonY - 2 + vibY,
      camX: curveSway * 0.34 - 6,
      camY: 6,
      camZ: -10,
      yaw: yaw * 0.20,
      pitch: pitch * 0.12,
      fov: h * 0.96,
      zoom: 1.0,
    };
    renderCoastalDriveRoad(ctx, w, h, drvCam, travelSec, phase, dayLight, effNightLights, lampWave, driveState, 72, 1, true);

    const hoodY = h * 0.592;
    const hoodGrad = ctx.createLinearGradient(w * 0.22, hoodY - 18, w * 0.72, hoodY + 34);
    hoodGrad.addColorStop(0, lerpHex('#151C29', '#4A5B73', dayLight * 0.65));
    hoodGrad.addColorStop(0.45, lerpHex('#243044', '#6E85A1', dayLight * 0.55));
    hoodGrad.addColorStop(1, '#101520');
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(w * 0.16, hoodY + 26);
    ctx.quadraticCurveTo(w * 0.34, hoodY - 14, w * 0.62, hoodY - 10);
    ctx.lineTo(w * 0.88, hoodY + 22);
    ctx.lineTo(w * 0.16, hoodY + 34);
    ctx.closePath();
    ctx.fillStyle = hoodGrad;
    ctx.fill();

    ctx.strokeStyle = rgbaFromHex(fGlowAlpha > 0.12 ? fGlowCol : lerpHex('#9BB8DA', '#FFE7B5', dayLight * 0.35), 0.28 + sweepAlpha * 0.22);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(w * 0.28, hoodY + 12);
    ctx.quadraticCurveTo(w * 0.42, hoodY - 8, w * 0.58, hoodY - 4);
    ctx.stroke();

    if (!driveState.wiper) {
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(w * 0.20, hoodY + 14);
      ctx.quadraticCurveTo(w * 0.38, hoodY + 5, w * 0.56, hoodY + 10);
      ctx.moveTo(w * 0.54, hoodY + 14);
      ctx.quadraticCurveTo(w * 0.72, hoodY + 7, w * 0.88, hoodY + 18);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-8, -8);
    ctx.lineTo(w + 8, -8);
    ctx.lineTo(w + 8, h * 0.64);
    ctx.quadraticCurveTo(w * 0.45, h * 0.535, -8, h * 0.64);
    ctx.closePath();
    ctx.clip();
    const wiperAngle = driveState.wiper ? Math.sin(timeSec * 4.2) * 0.92 : -1.1;
    ctx.save();
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.20)';
    ctx.lineWidth = 1.1;
    for (let i = 0; i < rainDrops.length; i++) {
      const rd = rainDrops[i];
      const ry = ((rd.y + timeSec * rd.speed) % 0.62) * h;
      const rx = ((rd.x + timeSec * 0.08 * (rd.x < 0.5 ? -1 : 1)) % 1 + 1) % 1 * w;
      ctx.globalAlpha = driveState.wiper ? rd.alpha * 0.22 : rd.alpha * 0.58;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + (rd.x - 0.5) * 14, ry + rd.len);
      ctx.stroke();
    }
    ctx.restore();
    if (driveState.wiper) {
      ctx.save();
      ctx.strokeStyle = '#0B1018';
      ctx.lineCap = 'round';
      [w * 0.26, w * 0.58].forEach((pivX, idx) => {
        const pivY = h * 0.60;
        const len = Math.min(h * 0.42, w * 0.25);
        const ang = -Math.PI * 0.5 + wiperAngle * (idx === 0 ? 0.85 : 0.72) + 0.14;
        ctx.lineWidth = 4.6;
        ctx.beginPath(); ctx.moveTo(pivX, pivY); ctx.lineTo(pivX + Math.cos(ang) * len, pivY + Math.sin(ang) * len); ctx.stroke();
      });
      ctx.restore();
    }
    ctx.restore();

    const glassSheen = ctx.createLinearGradient(0, h * 0.1, w * 0.72, h * 0.58);
    glassSheen.addColorStop(0, 'rgba(255,255,255,0.045)');
    glassSheen.addColorStop(0.55, 'rgba(255,255,255,0.01)');
    glassSheen.addColorStop(1, `rgba(255,180,115,${(0.03 + sweepAlpha * 0.08).toFixed(3)})`);
    ctx.fillStyle = glassSheen;
    ctx.fillRect(0, 0, w, h * 0.62);

    ctx.save();
    ctx.translate(vibX * 0.28, vibY * 0.28);

    if (!compact) {
      const lmx = 10;
      const lmy = h * 0.505;
      const lmw = Math.min(84, w * 0.068);
      const lmh = Math.min(58, h * 0.082);
      ctx.save();

      ctx.fillStyle = '#0A0E17';
      ctx.beginPath();
      ctx.moveTo(lmx + lmw * 0.65, lmy + lmh * 0.55);
      ctx.lineTo(w * 0.115, lmy + lmh * 0.72);
      ctx.lineTo(w * 0.11, lmy + lmh * 1.08);
      ctx.lineTo(lmx + lmw * 0.55, lmy + lmh * 0.92);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0D121D';
      ctx.beginPath();
      ctx.roundRect(lmx - 16, lmy, lmw + 16, lmh, [6, 18, 16, 6]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.34)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(lmx - 12, lmy + 5, lmw + 8, lmh - 10, [4, 14, 12, 4]);
      ctx.clip();
      const lmg = ctx.createLinearGradient(0, lmy, 0, lmy + lmh);
      lmg.addColorStop(0, lerpHex('#1C2D4D', '#5F84AE', dayLight * 0.6));
      lmg.addColorStop(0.52, '#2B3E5A');
      lmg.addColorStop(1, '#0F1522');
      ctx.fillStyle = lmg;
      ctx.fillRect(lmx - 12, lmy + 5, lmw + 8, lmh - 10);

      for (let ml = 0; ml < 3; ml++) {
        const mt = ((travelSec * (speedKmh / 65) * 0.55 + ml / 3) % 1);
        const px = lmx + lmw * (0.15 + mt * 0.65);
        const py = lmy + lmh * (0.28 + mt * 0.24);
        const mr = 2.2 + mt * 3.8;
        const mg = ctx.createRadialGradient(px, py, 0.3, px, py, mr * 2);
        mg.addColorStop(0, rgbaFromHex('#FFE9B8', (1 - mt * 0.65) * 0.72));
        mg.addColorStop(1, 'rgba(255,190,110,0)');
        ctx.fillStyle = mg;
        ctx.beginPath(); ctx.arc(px, py, mr * 2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    const roofGrad = ctx.createLinearGradient(0, 0, 0, h * 0.13);
    roofGrad.addColorStop(0, '#070A10');
    roofGrad.addColorStop(0.7, '#111622');
    roofGrad.addColorStop(1, '#1A202D');
    ctx.fillStyle = roofGrad;
    ctx.beginPath();
    ctx.moveTo(-10, -8); ctx.lineTo(w + 10, -8); ctx.lineTo(w + 10, h * 0.115);
    ctx.quadraticCurveTo(w * 0.52, h * 0.055, -10, h * 0.12);
    ctx.closePath();
    ctx.fill();

    drawSculptedAPillar(ctx, 'left', w * 0.155, w * 0.056, h * 0.032, w * 0.098, w * 0.008, h * 0.655, sweepAlpha, fGlowCol, fGlowAlpha);
    drawSculptedAPillar(ctx, 'right', w * 0.905, w * 0.992, h * 0.032, w * 0.955, w + 20, h * 0.675, sweepAlpha, fGlowCol, fGlowAlpha);

    const mirCx = compact ? w * 0.56 : w * 0.72;
    const fritY = h * 0.072;
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 22, 0.72)';
    const adasW = Math.min(200, w * 0.18);
    ctx.beginPath();
    ctx.moveTo(mirCx - adasW * 0.68, fritY);
    ctx.lineTo(mirCx + adasW * 0.68, fritY);
    ctx.lineTo(mirCx + adasW * 0.48, fritY + 42);
    ctx.lineTo(mirCx - adasW * 0.48, fritY + 42);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(15, 22, 34, 0.48)';
    for (let fx = -adasW * 0.62; fx <= adasW * 0.62; fx += 7) {
      for (let fy = 4; fy <= 32; fy += 7) {
        if (Math.abs(fx) < adasW * 0.42 && fy < 26) continue;
        const r = Math.max(0.8, 1.8 - fy * 0.035);
        ctx.beginPath(); ctx.arc(mirCx + fx, fritY + fy, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();

    const rmw = Math.min(218, w * 0.185);
    const rmh = Math.min(56, h * 0.08);
    const rmx = mirCx - rmw * 0.5;
    const rmy = Math.max(h * 0.145, 102);
    ctx.fillStyle = '#0E131D';
    ctx.fillRect(mirCx - 8, fritY + 36, 16, Math.max(8, rmy - fritY - 34));
    drawRoundedRect(ctx, rmx, rmy, rmw, rmh, 15);
    ctx.fillStyle = '#0B0F17'; ctx.fill();
    ctx.strokeStyle = hazardBlink ? '#FF9E57' : '#3F4A5C'; ctx.lineWidth = 3.0; ctx.stroke();
    ctx.save();
    drawRoundedRect(ctx, rmx + 4.5, rmy + 4.5, rmw - 9, rmh - 9, 11);
    ctx.clip();
    const rmg = ctx.createLinearGradient(rmx, rmy, rmx, rmy + rmh);
    rmg.addColorStop(0, lerpHex('#10213D', '#628BB4', dayLight * 0.72));
    rmg.addColorStop(0.54, lerpHex('#1B3252', '#82A6C7', dayLight * 0.6));
    rmg.addColorStop(1, '#090D16');
    ctx.fillStyle = rmg; ctx.fillRect(rmx, rmy, rmw, rmh);

    ctx.fillStyle = '#5D2F1E';
    ctx.beginPath(); ctx.ellipse(rmx + rmw * 0.30, rmy + rmh - 2, 18, 13, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(rmx + rmw * 0.72, rmy + rmh - 2, 19, 13, 0, Math.PI, Math.PI * 2); ctx.fill();
    if (fGlowAlpha > 0.06) {
      const rf = ctx.createLinearGradient(rmx, rmy, rmx, rmy + rmh * 0.6);
      rf.addColorStop(0, rgbaFromHex(fGlowCol, fGlowAlpha * 0.34));
      rf.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rf; ctx.fillRect(rmx, rmy, rmw, rmh * 0.6);
    }
    ctx.restore();

    ctx.fillStyle = '#181E28';
    ctx.beginPath();
    ctx.moveTo(-8, h * 0.60);
    ctx.lineTo(w * 0.145, h * 0.62);
    ctx.lineTo(w * 0.12, h + 6);
    ctx.lineTo(-8, h + 6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#6B3420';
    ctx.beginPath();
    ctx.moveTo(-6, h * 0.80);
    ctx.lineTo(w * 0.132, h * 0.83);
    ctx.lineTo(w * 0.118, h + 6);
    ctx.lineTo(-6, h + 6);
    ctx.closePath();
    ctx.fill();

    const dashGrad = ctx.createLinearGradient(0, h * 0.585, 0, h);
    dashGrad.addColorStop(0, lerpHex('#2E3645', '#4D5564', dayLight * 0.38 + sweepAlpha * 0.3));
    dashGrad.addColorStop(0.20, '#1B212D');
    dashGrad.addColorStop(0.55, '#10141E');
    dashGrad.addColorStop(1, '#080B11');
    ctx.fillStyle = dashGrad;
    ctx.beginPath();
    ctx.moveTo(-8, h * 0.632);
    ctx.quadraticCurveTo(w * 0.16, h * 0.588, w * 0.36, h * 0.578);
    ctx.quadraticCurveTo(w * 0.50, h * 0.575, w * 0.58, h * 0.606);
    ctx.quadraticCurveTo(w * 0.80, h * 0.625, w + 8, h * 0.655);
    ctx.lineTo(w + 8, h + 8);
    ctx.lineTo(-8, h + 8);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.18)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(w * 0.08, h * 0.648);
    ctx.quadraticCurveTo(w * 0.34, h * 0.596, w * 0.56, h * 0.625);
    ctx.quadraticCurveTo(w * 0.78, h * 0.644, w * 0.96, h * 0.672);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#0A0E16';
    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.30, h * 0.592);
    ctx.lineTo(w * 0.45, h * 0.592);
    ctx.lineTo(w * 0.465, h * 0.614);
    ctx.lineTo(w * 0.285, h * 0.614);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (!compact) {
      const spCx = w * 0.61;
      const spY = h * 0.588;
      ctx.save();
      ctx.fillStyle = '#121722';
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(spCx - 52, spY);
      ctx.lineTo(spCx + 52, spY);
      ctx.lineTo(spCx + 74, spY + 34);
      ctx.lineTo(spCx - 74, spY + 34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.clip();
      ctx.fillStyle = 'rgba(148,163,184,0.22)';
      for (let sy = spY + 5; sy < spY + 32; sy += 5) {
        for (let sx = spCx - 70; sx < spCx + 70; sx += 6) {
          ctx.fillRect(sx, sy, 2, 1.5);
        }
      }
      ctx.restore();
    }

    if (!compact) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(w * 0.54, h * 0.775);
      ctx.lineTo(w * 0.96, h * 0.745);
      ctx.lineTo(w + 4, h * 0.805);
      ctx.lineTo(w * 0.54, h * 0.845);
      ctx.closePath();
      ctx.fillStyle = '#1E2430';
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 2;
      for (let cx = w * 0.52; cx < w * 1.02; cx += 9) {
        ctx.beginPath(); ctx.moveTo(cx, h * 0.86); ctx.lineTo(cx + 26, h * 0.73); ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = '#9BA7B9';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(w * 0.54, h * 0.845);
      ctx.lineTo(w * 0.98, h * 0.805);
      ctx.stroke();
    }

    ctx.save();
    ctx.shadowColor = hazardBlink ? '#FF7A38' : '#FF9E57';
    ctx.shadowBlur = hazardBlink ? 18 : 10;
    ctx.strokeStyle = hazardBlink ? '#FF8C42' : 'rgba(255, 184, 108, 0.72)';
    ctx.lineWidth = hazardBlink ? 3.2 : 2.0;
    ctx.beginPath();
    ctx.moveTo(w * 0.55, h * 0.855);
    ctx.lineTo(w * 0.96, h * 0.818);
    ctx.stroke();
    ctx.restore();

    if (!compact) {
      const lvX = w * 0.145;
      const lvY = h * 0.735;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(lvX + 12, lvY);
      ctx.lineTo(lvX + 82, lvY - 4);
      ctx.lineTo(lvX + 94, lvY + 26);
      ctx.lineTo(lvX + 76, lvY + 52);
      ctx.lineTo(lvX + 2, lvY + 50);
      ctx.closePath();
      ctx.fillStyle = '#0D121B';
      ctx.fill();
      ctx.strokeStyle = '#8C9AB0';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(148,163,184,0.34)';
      ctx.lineWidth = 1.4;
      for (let vy = 10; vy <= 42; vy += 9) {
        ctx.beginPath(); ctx.moveTo(lvX + 10, lvY + vy); ctx.lineTo(lvX + 82, lvY + vy - 2); ctx.stroke();
      }
      ctx.restore();
    }

    if (!compact) {
      const vcX = w * 0.725;
      const vcY = h * 0.798;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(vcX - 108, vcY);
      ctx.lineTo(vcX + 108, vcY - 4);
      ctx.lineTo(vcX + 122, vcY + 24);
      ctx.lineTo(vcX + 102, vcY + 48);
      ctx.lineTo(vcX - 100, vcY + 48);
      ctx.lineTo(vcX - 118, vcY + 24);
      ctx.closePath();
      ctx.fillStyle = '#0B1019';
      ctx.fill();
      ctx.strokeStyle = '#9BA7B9';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148,163,184,0.32)';
      ctx.lineWidth = 1.2;
      for (let vy = 10; vy <= 38; vy += 9) {
        ctx.beginPath();
        ctx.moveTo(vcX - 102, vcY + vy); ctx.lineTo(vcX - 14, vcY + vy);
        ctx.moveTo(vcX + 14, vcY + vy); ctx.lineTo(vcX + 102, vcY + vy);
        ctx.stroke();
      }

      ctx.strokeStyle = hazardBlink ? '#FF6B4A' : 'rgba(248,113,113,0.75)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(vcX, vcY + 12);
      ctx.lineTo(vcX - 7, vcY + 24);
      ctx.lineTo(vcX + 7, vcY + 24);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    const dw = compact ? Math.min(w - 36, 320) : Math.min(358, w * 0.285);
    const dh = compact ? 84 : Math.min(104, h * 0.145);
    const dx = compact ? (w - dw) * 0.5 : w * 0.575;
    const dy = compact ? h * 0.665 : h * 0.635;
    drawDashDisplayPanel(ctx, dx, dy, dw, dh, speedKmh, timeSec, exterior.wishes, driveState.radio, compact);

    const swCx = compact ? w * 0.5 : w * 0.375;
    const swCy = h * 0.905;
    const swR = Math.min(158, Math.max(114, h * 0.212));
    const speedInt = Math.round(speedKmh);
    if (!compact) {
      const clW = Math.min(316, w * 0.255);
      const clH = Math.min(108, h * 0.152);
      const clX = swCx - clW * 0.5;
      const clY = h * 0.638;
      ctx.save();

      drawRoundedRect(ctx, clX - 6, clY - 6, clW + 12, clH + 12, 22);
      ctx.fillStyle = '#070A10'; ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.20)'; ctx.lineWidth = 1.6; ctx.stroke();
      drawRoundedRect(ctx, clX, clY, clW, clH, 16);
      ctx.fillStyle = '#0A1020'; ctx.fill();
      ctx.clip();

      ctx.strokeStyle = 'rgba(122, 227, 219, 0.72)';
      ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(clX + clW * 0.22, clY + clH * 0.52, clH * 0.34, Math.PI * 0.72, Math.PI * 1.48); ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 174, 102, 0.72)';
      ctx.beginPath(); ctx.arc(clX + clW * 0.78, clY + clH * 0.52, clH * 0.34, -Math.PI * 0.48, Math.PI * 0.28); ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 22px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(speedInt), clX + clW * 0.22, clY + clH * 0.46);
      ctx.fillStyle = 'rgba(148,163,184,0.85)';
      ctx.font = '600 9.5px "Apple SD Gothic Neo", sans-serif';
      ctx.fillText('km/h', clX + clW * 0.22, clY + clH * 0.62);

      ctx.strokeStyle = 'rgba(122, 227, 219, 0.42)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(clX + clW * 0.44, clY + clH * 0.84);
      ctx.quadraticCurveTo(clX + clW * 0.48, clY + clH * 0.52, clX + clW * 0.52, clY + clH * 0.24);
      ctx.moveTo(clX + clW * 0.58, clY + clH * 0.84);
      ctx.quadraticCurveTo(clX + clW * 0.56, clY + clH * 0.52, clX + clW * 0.54, clY + clH * 0.24);
      ctx.stroke();

      ctx.fillStyle = '#7AE3DB';
      ctx.beginPath();
      ctx.moveTo(clX + clW * 0.51, clY + clH * 0.62);
      ctx.lineTo(clX + clW * 0.495, clY + clH * 0.70);
      ctx.lineTo(clX + clW * 0.525, clY + clH * 0.70);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#FFD166';
      ctx.font = '700 18px "Apple SD Gothic Neo", sans-serif';
      ctx.fillText('D', clX + clW * 0.78, clY + clH * 0.46);
      ctx.fillStyle = 'rgba(203,213,225,0.75)';
      ctx.font = '600 9.5px "Apple SD Gothic Neo", sans-serif';
      ctx.fillText('DRIVE', clX + clW * 0.78, clY + clH * 0.62);
      ctx.restore();
    }

    ctx.save();
    ctx.translate(swCx, swCy);
    ctx.rotate(steerAngle);

    ctx.fillStyle = '#252E3D';
    ctx.strokeStyle = 'rgba(203,213,225,0.28)';
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, -swR * 0.54, -swR * 0.24, 24, 48, 8); ctx.fill(); ctx.stroke();
    drawRoundedRect(ctx, swR * 0.54 - 24, -swR * 0.24, 24, 48, 8); ctx.fill(); ctx.stroke();

    ctx.strokeStyle = '#0F131B';
    ctx.lineWidth = 28;
    ctx.beginPath(); ctx.arc(0, 0, swR, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#1E2533';
    ctx.lineWidth = 21;
    ctx.beginPath(); ctx.arc(0, 0, swR - 1, 0, Math.PI * 2); ctx.stroke();

    ctx.strokeStyle = rgbaFromHex(lerpHex('#CBD5E1', '#FFE6B0', sweepAlpha * 0.5), 0.34 + sweepAlpha * 0.24);
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(0, 0, swR + 10.5, -Math.PI * 0.86, -Math.PI * 0.14); ctx.stroke();

    ctx.strokeStyle = '#7AE3DB';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-4, -swR); ctx.lineTo(4, -swR); ctx.stroke();

    const silGrad = ctx.createLinearGradient(-swR * 0.8, -18, swR * 0.8, 36);
    silGrad.addColorStop(0, '#5A6577');
    silGrad.addColorStop(0.5, '#C4CDD9');
    silGrad.addColorStop(1, '#586375');
    ctx.fillStyle = silGrad;

    ctx.beginPath();
    ctx.moveTo(-swR * 0.90, -14); ctx.lineTo(-swR * 0.32, -8);
    ctx.lineTo(-swR * 0.28, 34); ctx.lineTo(-swR * 0.86, 22);
    ctx.closePath(); ctx.fill();

    ctx.beginPath();
    ctx.moveTo(swR * 0.90, -14); ctx.lineTo(swR * 0.32, -8);
    ctx.lineTo(swR * 0.28, 34); ctx.lineTo(swR * 0.86, 22);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = '#121620';
    drawRoundedRect(ctx, -swR * 0.78, -6, swR * 0.38, 28, 6); ctx.fill();
    drawRoundedRect(ctx, swR * 0.40, -6, swR * 0.38, 28, 6); ctx.fill();

    ctx.fillStyle = 'rgba(226,232,240,0.65)';
    [-swR * 0.68, -swR * 0.57, -swR * 0.48, swR * 0.48, swR * 0.58, swR * 0.68].forEach((bx) => {
      ctx.beginPath(); ctx.arc(bx, 8, 2.1, 0, Math.PI * 2); ctx.fill();
    });

    ctx.fillStyle = '#141923';
    ctx.beginPath(); ctx.arc(0, 14, swR * 0.44, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#9BA7B9';
    ctx.lineWidth = 4.2;
    ctx.beginPath(); ctx.arc(0, 14, swR * 0.44, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
    ctx.strokeStyle = 'rgba(148,163,184,0.34)';
    ctx.lineWidth = 2.0;
    ctx.beginPath(); ctx.arc(0, 14, swR * 0.34, 0, Math.PI * 2); ctx.stroke();

    ctx.fillStyle = '#141B29';
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.78)';
    ctx.lineWidth = 2.0;
    ctx.beginPath(); ctx.arc(0, 12, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#FFE4A3';
    ctx.beginPath();
    ctx.moveTo(0, -1); ctx.lineTo(3.6, 8.4); ctx.lineTo(13, 12); ctx.lineTo(3.6, 15.6);
    ctx.lineTo(0, 25); ctx.lineTo(-3.6, 15.6); ctx.lineTo(-13, 12); ctx.lineTo(-3.6, 8.4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
    return;
  }

  const curveSway = Math.sin(travelSec * 0.42) * 5.2;
  const roadCam: Camera3D = {
    cx: w * 0.31 + vibX,
    cy: horizonY - 2 + vibY,
    camX: curveSway * 0.40,
    camY: -12,
    camZ: 0,
    yaw: yaw * 0.22,
    pitch: pitch * 0.12,
    fov: h * 0.92,
    zoom: 1.0,
  };
  renderCoastalDriveRoad(ctx, w, h, roadCam, travelSec, phase, dayLight, effNightLights, lampWave, driveState, 48, 1);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-8, -8);
  ctx.lineTo(w + 8, -8);
  ctx.lineTo(w + 8, h * 0.68);
  ctx.lineTo(w * 0.72, h * 0.68);
  ctx.quadraticCurveTo(w * 0.40, h * 0.595, -8, h * 0.65);
  ctx.closePath();
  ctx.clip();

  const wiperAngle = driveState.wiper ? Math.sin(timeSec * 4.2) * 0.92 : -1.1;
  ctx.save();
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.20)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < rainDrops.length; i++) {
    const rd = rainDrops[i];
    const ry = ((rd.y + timeSec * rd.speed) % 0.68) * h;
    const rx = ((rd.x + timeSec * 0.08 * (rd.x < 0.5 ? -1 : 1)) % 1 + 1) % 1 * w;
    ctx.globalAlpha = driveState.wiper ? rd.alpha * 0.26 : rd.alpha * 0.62;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx + (rd.x - 0.5) * 14, ry + rd.len);
    ctx.stroke();
  }
  ctx.restore();

  if (driveState.wiper) {
    ctx.save();
    ctx.strokeStyle = '#0F172A';
    ctx.lineCap = 'round';
    [w * 0.16, w * 0.44].forEach((pivX, idx) => {
      const pivY = h * 0.655;
      const len = Math.min(h * 0.44, w * 0.27);
      const ang = -Math.PI * 0.5 + wiperAngle * (idx === 0 ? 0.85 : 0.72) + 0.18;
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(pivX, pivY); ctx.lineTo(pivX + Math.cos(ang) * len, pivY + Math.sin(ang) * len); ctx.stroke();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.18)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pivX, pivY); ctx.lineTo(pivX + Math.cos(ang - 0.03) * len, pivY + Math.sin(ang - 0.03) * len); ctx.stroke();
      ctx.strokeStyle = '#0F172A';
    });
    ctx.restore();
  }
  ctx.restore();

  const glassSheen = ctx.createLinearGradient(0, h * 0.1, w * 0.65, h * 0.62);
  glassSheen.addColorStop(0, 'rgba(255, 255, 255, 0.06)');
  glassSheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.01)');
  glassSheen.addColorStop(1, `rgba(255, 174, 102, ${(0.05 + sweepAlpha * 0.09).toFixed(3)})`);
  ctx.fillStyle = glassSheen;
  ctx.fillRect(0, 0, w, h * 0.68);

  ctx.save();
  ctx.translate(vibX * 0.35, vibY * 0.35);

  const roofGrad = ctx.createLinearGradient(0, 0, 0, h * 0.16);
  roofGrad.addColorStop(0, '#070A11');
  roofGrad.addColorStop(1, '#1A202D');
  ctx.fillStyle = roofGrad;
  ctx.beginPath();
  ctx.moveTo(-8, -8); ctx.lineTo(w + 8, -8); ctx.lineTo(w + 8, h * 0.135);
  ctx.quadraticCurveTo(w * 0.56, h * 0.056, -8, h * 0.056);
  ctx.closePath(); ctx.fill();

  drawRoundedRect(ctx, w * 0.17, -6, w * 0.22, h * 0.092, 16);
  ctx.fillStyle = '#1E2430'; ctx.fill();
  ctx.fillStyle = '#10141D';
  ctx.fillRect(w * 0.245, h * 0.078, 18, h * 0.072);

  const rmw = Math.min(244, w * 0.20);
  const rmh = Math.min(60, h * 0.082);
  const rmx = w * 0.132;
  const rmy = h * 0.138;
  drawRoundedRect(ctx, rmx, rmy, rmw, rmh, 15);
  ctx.fillStyle = '#0D121D'; ctx.fill();
  ctx.strokeStyle = hazardBlink ? '#FF9E57' : '#4B5563'; ctx.lineWidth = 3.6; ctx.stroke();
  ctx.save();
  drawRoundedRect(ctx, rmx + 6, rmy + 6, rmw - 12, rmh - 12, 10);
  ctx.clip();
  const rmg = ctx.createLinearGradient(rmx, rmy, rmx, rmy + rmh);
  rmg.addColorStop(0, '#0F1E38'); rmg.addColorStop(0.46, '#1B3154'); rmg.addColorStop(0.50, '#141B29'); rmg.addColorStop(1, '#090D16');
  ctx.fillStyle = rmg; ctx.fillRect(rmx, rmy, rmw, rmh);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.28)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(rmx + rmw * 0.22, rmy + rmh - 6); ctx.lineTo(rmx + rmw * 0.44, rmy + rmh * 0.48);
  ctx.moveTo(rmx + rmw * 0.78, rmy + rmh - 6); ctx.lineTo(rmx + rmw * 0.56, rmy + rmh * 0.48);
  ctx.stroke();
  const mrStep = (travelSec * 0.58) % 1;
  for (let b = 0; b < 5; b++) {
    const bt = (mrStep + b * 0.2) % 1;
    const bx = lerp(rmx + rmw * 0.16, rmx + rmw * 0.46, bt);
    const by = lerp(rmy + rmh * 0.34, rmy + rmh * 0.47, bt);
    const bg = ctx.createRadialGradient(bx, by, 0.5, bx, by, (1 - bt) * 4.5 + 1.5);
    bg.addColorStop(0, rgbaFromHex('#FFE8B2', (1 - bt * 0.55) * 0.62));
    bg.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.arc(bx, by, (1 - bt) * 4.5 + 1.5, 0, Math.PI * 2); ctx.fill();
  }
  if (fGlowAlpha > 0.05) {
    const rf = ctx.createLinearGradient(rmx, rmy, rmx, rmy + rmh * 0.55);
    rf.addColorStop(0, rgbaFromHex(fGlowCol, fGlowAlpha * 0.34));
    rf.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rf;
    ctx.fillRect(rmx, rmy, rmw, rmh * 0.55);
  }
  ctx.fillStyle = 'rgba(30, 80, 96, 0.14)';
  ctx.fillRect(rmx, rmy, rmw, rmh);
  ctx.fillStyle = 'rgba(10, 15, 28, 0.86)';
  ctx.beginPath(); ctx.arc(rmx + rmw * 0.28, rmy + rmh * 0.90, 19, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(rmx + rmw * 0.74, rmy + rmh * 0.90, 19, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#0D121D';
  ctx.beginPath();
  ctx.moveTo(w * 0.742, h * 0.652);
  ctx.lineTo(w * 0.810, h * 0.630);
  ctx.lineTo(w * 0.810, h * 0.674);
  ctx.lineTo(w * 0.735, h * 0.692);
  ctx.closePath();
  ctx.fill();

  const smx = w * 0.796, smy = h * 0.530;
  const smw = w * 0.162, smh = h * 0.184;
  const drawMirrorPath = (pad: number) => {
    ctx.beginPath();
    ctx.moveTo(smx + pad, smy + smh * 0.58);
    ctx.quadraticCurveTo(smx + pad, smy + pad, smx + smw * 0.42, smy + pad);
    ctx.lineTo(smx + smw * 0.82 - pad, smy + smh * 0.05 + pad);
    ctx.quadraticCurveTo(smx + smw - pad, smy + smh * 0.24, smx + smw - pad, smy + smh * 0.62);
    ctx.quadraticCurveTo(smx + smw - pad, smy + smh - pad, smx + smw * 0.64, smy + smh - pad);
    ctx.lineTo(smx + smw * 0.22 + pad, smy + smh * 0.94 - pad);
    ctx.quadraticCurveTo(smx + pad, smy + smh * 0.86, smx + pad, smy + smh * 0.58);
    ctx.closePath();
  };
  drawMirrorPath(0);
  ctx.fillStyle = '#0C111B'; ctx.fill();
  ctx.strokeStyle = lerpHex('#4E5B6E', fGlowAlpha > 0.15 ? fGlowCol : '#FFB86C', Math.max(sweepAlpha * 0.5, fGlowAlpha * 0.42));
  ctx.lineWidth = 3.8;
  ctx.stroke();
  ctx.save();
  drawMirrorPath(7);
  ctx.clip();
  const mHorY = smy + smh * 0.47;
  const smg = ctx.createLinearGradient(smx, smy, smx, smy + smh);
  smg.addColorStop(0, fGlowAlpha > 0.1 ? lerpHex('#112142', fGlowCol, fGlowAlpha * 0.25) : '#112142');
  smg.addColorStop(0.42, '#2B446C');
  smg.addColorStop(0.49, '#1A2D49');
  smg.addColorStop(0.56, '#141D2D');
  smg.addColorStop(1, '#0E131D');
  ctx.fillStyle = smg; ctx.fillRect(smx, smy, smw, smh);
  const mMist = ctx.createLinearGradient(smx, mHorY - 12, smx, mHorY + 12);
  mMist.addColorStop(0, 'rgba(60,90,130,0)');
  mMist.addColorStop(0.5, fGlowAlpha > 0.1 ? rgbaFromHex(fGlowCol, 0.22 * fGlowAlpha) : 'rgba(120,155,205,0.22)');
  mMist.addColorStop(1, 'rgba(20,35,60,0)');
  ctx.fillStyle = mMist; ctx.fillRect(smx, mHorY - 12, smw, 24);

  const vpX = smx + smw * 0.84;
  const vpY = mHorY;
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(smx + smw * 0.34, smy + smh); ctx.lineTo(vpX, vpY); ctx.stroke();

  const mrOff = (travelSec * 1.45) % 1;
  for (let d = 0; d < 5; d++) {
    const t0 = ((mrOff + d * 0.2) % 1);
    const p0 = Math.pow(t0, 1.8);
    const p1 = Math.pow(Math.min(1, t0 + 0.08 * speedRatio), 1.8);
    const x0 = lerp(smx + smw * 0.56, vpX, p0);
    const y0 = lerp(smy + smh, vpY, p0);
    const x1 = lerp(smx + smw * 0.56, vpX, p1);
    const y1 = lerp(smy + smh, vpY, p1);
    ctx.strokeStyle = `rgba(255, 244, 214, ${(0.55 * (1 - t0)).toFixed(2)})`;
    ctx.lineWidth = Math.max(0.8, (1 - t0) * 2.6);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  for (let g = 0; g < 6; g++) {
    const gt = ((mrOff * 1.2 + g / 6) % 1);
    const gp = Math.pow(gt, 1.6);
    const gx = lerp(smx + smw * 0.38, vpX, gp);
    const gy = lerp(smy + smh * 0.94, vpY, gp);
    const sz = Math.max(1.0, (1 - gt) * 2.8);
    ctx.fillStyle = `rgba(255, 215, 118, ${(0.72 * (1 - gt * 0.7)).toFixed(2)})`;
    ctx.fillRect(gx, gy - sz, sz * 1.1, sz * 0.7);
  }
  const streakLen = 6 + speedRatio * 10;
  for (let m = 0; m < 4; m++) {
    const mt = (mrOff * 0.72 + m * 0.25) % 1;
    const mp = Math.pow(mt, 1.45);
    const lx = lerp(smx + smw * 0.32, vpX - 4, mp);
    const ly = lerp(smy + smh * 0.14, mHorY - 4, mp);
    const lr = (1 - mp) * 11 + 2.4;
    const sg = ctx.createLinearGradient(lx - streakLen * (1 - mp), ly - streakLen * 0.22 * (1 - mp), lx + lr * 0.8, ly);
    sg.addColorStop(0, 'rgba(255,190,100,0)');
    sg.addColorStop(0.7, rgbaFromHex('#FFCF86', (1 - mp * 0.6) * 0.42));
    sg.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.strokeStyle = sg;
    ctx.lineWidth = Math.max(1.2, lr * 0.45);
    ctx.beginPath(); ctx.moveTo(lx - streakLen * (1 - mp), ly - streakLen * 0.18 * (1 - mp)); ctx.lineTo(lx + lr * 0.5, ly); ctx.stroke();
    const lg = ctx.createRadialGradient(lx, ly, 0.6, lx, ly, lr);
    lg.addColorStop(0, rgbaFromHex('#FFF0C2', (1 - mp * 0.55) * 0.85));
    lg.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.arc(lx, ly, lr, 0, Math.PI * 2); ctx.fill();
  }
  const fGrad = ctx.createLinearGradient(smx, smy + smh * 0.4, smx + smw * 0.34, smy + smh);
  fGrad.addColorStop(0, lerpHex('#4B5568', '#9D8C7D', sweepAlpha * 0.55));
  fGrad.addColorStop(0.45, '#1E2534');
  fGrad.addColorStop(1, '#0F141F');
  ctx.fillStyle = fGrad;
  ctx.beginPath();
  ctx.moveTo(smx + 4, smy + smh * 0.46);
  ctx.quadraticCurveTo(smx + smw * 0.30, smy + smh * 0.52, smx + smw * 0.33, smy + smh);
  ctx.lineTo(smx, smy + smh);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)'; ctx.lineWidth = 1.2; ctx.stroke();
  const mSheen = ctx.createLinearGradient(smx, smy, smx + smw, smy + smh);
  mSheen.addColorStop(0, 'rgba(255,255,255,0.09)');
  mSheen.addColorStop(0.4, 'rgba(255,255,255,0)');
  ctx.fillStyle = mSheen; ctx.fillRect(smx, smy, smw, smh);
  ctx.restore();

  drawSculptedAPillar(
    ctx,
    'right',
    w * 0.805,
    w * 0.885,
    h * 0.032,
    w * 0.655,
    w * 0.728,
    h * 0.695,
    sweepAlpha,
    fGlowCol,
    fGlowAlpha
  );

  ctx.strokeStyle = '#090D16';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(w * 0.875, h * 0.095);
  ctx.lineTo(w + 6, h * 0.132);
  ctx.stroke();

  const dashGrad = ctx.createLinearGradient(0, h * 0.62, 0, h);
  dashGrad.addColorStop(0, lerpHex('#2E3442', '#4D453F', sweepAlpha * 0.52));
  dashGrad.addColorStop(0.24, '#181C26');
  dashGrad.addColorStop(1, '#0C0F16');
  ctx.fillStyle = dashGrad;
  ctx.beginPath();
  ctx.moveTo(-8, h * 0.65);
  ctx.quadraticCurveTo(w * 0.40, h * 0.595, w * 0.72, h * 0.68);
  ctx.lineTo(w * 0.75, h + 8);
  ctx.lineTo(-8, h + 8);
  ctx.closePath(); ctx.fill();

  ctx.save();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.20)';
  ctx.setLineDash([4, 5]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(w * 0.04, h * 0.66);
  ctx.quadraticCurveTo(w * 0.40, h * 0.612, w * 0.69, h * 0.685);
  ctx.stroke();
  ctx.restore();

  const doorGrad = ctx.createLinearGradient(w * 0.71, h * 0.68, w, h);
  doorGrad.addColorStop(0, lerpHex('#2A3140', '#4A433D', sweepAlpha * 0.34));
  doorGrad.addColorStop(0.22, '#1E2431');
  doorGrad.addColorStop(0.65, '#141923');
  doorGrad.addColorStop(1, '#0B0E15');
  ctx.fillStyle = doorGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.715, h * 0.68);
  ctx.quadraticCurveTo(w * 0.86, h * 0.70, w + 8, h * 0.735);
  ctx.lineTo(w + 8, h + 8);
  ctx.lineTo(w * 0.70, h + 8);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#0A0E16';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(w * 0.715, h * 0.682);
  ctx.quadraticCurveTo(w * 0.86, h * 0.70, w + 8, h * 0.735);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(w * 0.72, h * 0.692);
  ctx.quadraticCurveTo(w * 0.86, h * 0.71, w + 6, h * 0.745);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.62)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(w * 0.716, h * 0.682);
  ctx.quadraticCurveTo(w * 0.724, h * 0.82, w * 0.704, h + 4);
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = hazardBlink ? '#FF7A38' : '#FF9E57';
  ctx.shadowBlur = hazardBlink ? 18 : 11;
  ctx.strokeStyle = hazardBlink ? '#FF8C42' : '#FFB86C';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(w * 0.742, h * 0.768);
  ctx.quadraticCurveTo(w * 0.86, h * 0.778, w * 0.985, h * 0.808);
  ctx.stroke();
  ctx.restore();

  const spCx = w * 0.758, spCy = h * 0.858, spR = Math.min(28, w * 0.025);
  ctx.fillStyle = '#0B0F17';
  ctx.beginPath(); ctx.arc(spCx, spCy, spR, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(180, 196, 218, 0.36)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  for (let sy = -spR + 5; sy <= spR - 5; sy += 5) {
    for (let sx = -spR + 5; sx <= spR - 5; sx += 5) {
      if (sx * sx + sy * sy < (spR - 4.5) * (spR - 4.5)) {
        ctx.beginPath(); ctx.arc(spCx + sx, spCy + sy, 0.85, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  drawSculptedDoorHandle(ctx, w * 0.818, h * 0.805, Math.min(106, Math.max(76, w * 0.082)), Math.min(44, Math.max(34, h * 0.056)), sweepAlpha, hazardBlink);

  const armGrad = ctx.createLinearGradient(w * 0.78, h * 0.895, w, h * 0.98);
  armGrad.addColorStop(0, '#232A38');
  armGrad.addColorStop(0.38, '#161B26');
  armGrad.addColorStop(1, '#0C1018');
  ctx.fillStyle = armGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.768, h * 0.915);
  ctx.quadraticCurveTo(w * 0.84, h * 0.885, w + 8, h * 0.91);
  ctx.lineTo(w + 8, h + 8);
  ctx.lineTo(w * 0.75, h + 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(w * 0.77, h * 0.915);
  ctx.quadraticCurveTo(w * 0.84, h * 0.886, w + 6, h * 0.912);
  ctx.stroke();

  drawRoundedRect(ctx, w * 0.845, h * 0.912, 22, 10, 3);
  ctx.fillStyle = '#0B0F17'; ctx.fill();
  ctx.strokeStyle = 'rgba(122, 227, 219, 0.45)'; ctx.lineWidth = 1.1; ctx.stroke();

  const vx = w * 0.678, vy = h * 0.742, vw = 52, vh = 90;
  drawRoundedRect(ctx, vx - 3, vy - 3, vw + 6, vh + 6, 15);
  ctx.fillStyle = '#0A0D14'; ctx.fill();
  drawRoundedRect(ctx, vx, vy, vw, vh, 12);
  const ventGrad = ctx.createLinearGradient(vx, vy, vx + vw, vy);
  ventGrad.addColorStop(0, '#090C12');
  ventGrad.addColorStop(0.5, '#131926');
  ventGrad.addColorStop(1, '#080B10');
  ctx.fillStyle = ventGrad; ctx.fill();
  const bezelGrad = ctx.createLinearGradient(vx, vy, vx + vw, vy + vh);
  bezelGrad.addColorStop(0, '#9FB0C4');
  bezelGrad.addColorStop(0.5, '#475569');
  bezelGrad.addColorStop(1, '#8294AA');
  ctx.strokeStyle = bezelGrad; ctx.lineWidth = 2.4; ctx.stroke();
  for (let v = 0; v < 4; v++) {
    const lx = vx + 11.5 + v * 9.6;
    ctx.strokeStyle = '#2F394A'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(lx, vy + 10); ctx.lineTo(lx, vy + vh - 10); ctx.stroke();
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.22)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(lx - 0.8, vy + 10); ctx.lineTo(lx - 0.8, vy + vh - 10); ctx.stroke();
  }
  drawRoundedRect(ctx, vx + vw * 0.5 - 8, vy + vh * 0.44, 16, 10, 3);
  ctx.fillStyle = '#94A3B8'; ctx.fill();

  ctx.strokeStyle = 'rgba(203, 213, 225, 0.34)';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(w * 0.08, h * 0.836); ctx.lineTo(w * 0.672, h * 0.822); ctx.stroke();
  const hzX = w * 0.31, hzY = h * 0.838;
  ctx.fillStyle = hazardBlink ? '#FF6B6B' : '#DC2626';
  ctx.beginPath();
  ctx.moveTo(hzX, hzY - 7); ctx.lineTo(hzX + 8, hzY + 6); ctx.lineTo(hzX - 8, hzY + 6);
  ctx.closePath(); ctx.fill();

  const ledPulse = 0.82 + 0.18 * Math.sin(timeSec * 1.4);
  const ledGlow = ctx.createLinearGradient(w * 0.14, h * 0.90, w * 0.66, h * 0.90);
  if (hazardBlink) {
    ledGlow.addColorStop(0, '#FF6B35');
    ledGlow.addColorStop(0.5, '#FFD166');
    ledGlow.addColorStop(1, '#FF6B35');
  } else {
    ledGlow.addColorStop(0, '#FF8C42');
    ledGlow.addColorStop(0.5, '#FFB86C');
    ledGlow.addColorStop(1, '#FF7A38');
  }
  ctx.save();
  ctx.shadowColor = hazardBlink ? '#FF7A38' : '#FF9E57';
  ctx.shadowBlur = (hazardBlink ? 24 : 14) * ledPulse;
  ctx.strokeStyle = ledGlow;
  ctx.lineWidth = hazardBlink ? 4.0 : 3.0;
  ctx.beginPath(); ctx.moveTo(w * 0.15, h * 0.885); ctx.lineTo(w * 0.668, h * 0.875); ctx.stroke();
  ctx.restore();

  const compactDash = w < 640;
  const dw = compactDash ? Math.min(w - 36, 332) : Math.min(480, w * 0.38);
  const dh = compactDash ? 88 : Math.min(104, h * 0.142);
  const dx = compactDash ? (w - dw) * 0.5 : Math.max(122, w * 0.105);
  const dy = compactDash ? h * 0.705 : h * 0.688;
  drawDashDisplayPanel(ctx, dx, dy, dw, dh, speedKmh, timeSec, exterior.wishes, driveState.radio, compactDash);

  const swCx = w * 0.010;
  const swCy = h * 0.865;
  const swR = Math.min(138, h * 0.17);
  ctx.save();
  ctx.translate(swCx, swCy);
  ctx.rotate(steerAngle);
  ctx.strokeStyle = '#1B202C';
  ctx.lineWidth = 24;
  ctx.beginPath(); ctx.arc(0, 0, swR, -Math.PI * 0.46, Math.PI * 0.26); ctx.stroke();
  ctx.strokeStyle = rgbaFromHex(lerpHex('#94A3B8', '#FFD166', sweepAlpha * 0.55), 0.38 + sweepAlpha * 0.34);
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.arc(0, 0, swR + 10, -Math.PI * 0.43, Math.PI * 0.22); ctx.stroke();
  ctx.strokeStyle = '#3B4558';
  ctx.lineWidth = 14;
  ctx.beginPath(); ctx.moveTo(swR * 0.88, -swR * 0.06); ctx.lineTo(swR * 0.30, 12); ctx.stroke();
  const hx = Math.cos(-0.08) * swR;
  const hy = Math.sin(-0.08) * swR + 14;
  const handCol = lerpHex('#CFA286', '#E4BC9E', sweepAlpha * 0.36);
  ctx.fillStyle = handCol;
  ctx.beginPath();
  ctx.moveTo(hx - 14, hy - 14);
  ctx.quadraticCurveTo(hx + 18, hy - 18, hx + 24, hy + 4);
  ctx.quadraticCurveTo(hx + 22, hy + 28, hx - 8, hy + 28);
  ctx.quadraticCurveTo(hx - 22, hy + 18, hx - 18, hy - 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(110, 68, 48, 0.35)';
  ctx.lineWidth = 1.4;
  for (let f = -1; f <= 1; f++) {
    ctx.beginPath(); ctx.moveTo(hx - 2, hy + f * 7); ctx.lineTo(hx + 14, hy + f * 7 + 2); ctx.stroke();
  }
  ctx.restore();

  ctx.restore();
}
