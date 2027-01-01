

import {
  FestivalPyrotechnics,
  UNIFIED_ACT_PALETTES,
  shouldCenterFestivalBatch,
  interleaveSymmetricParticles,
  computePriorityEvictCount,
  computeWaterfallLayout,
  computePhotoFinaleLayout,
  createNiagaraCurtainState,
  stepNiagaraCurtainPhysics,
  buildGiantKamuroParticles,
  buildMultiColorChrysParticles,
  buildBargeVFanParticles
} from './pyrotechnics.ts';

import {
  sanitizeWishContent,
  sanitizeWishNickname,
  isTransientSafariNetworkError,
  isAuthSessionError,
  isMissingNicknameColumnError,
  resolveWishDisplayAuthor,
  normalizeSealColor,
  isValidClientId,
  computeWishDiff,
  explainSupabaseError,
  filterOutDeletedWishRows,
  mergePlazaAndLocalWishes,
  getFinaleDurationSeconds
} from './wishUtils.ts';

import {
  PARTICLE_STRIDE,
  computeAdaptiveDpr,
  decideAutoQuality,
  parseCssColor,
  isSoftwareWebGlRenderer,
  ParticleBatchBuffer,
  createGpuParticleRenderer
} from './gpuParticles.ts';

import {
  CHOSEONG_LIST,
  extractChoseong,
  isChoseongQuery,
  formatShortUuid,
  mergeParticipantDirectory,
  filterParticipants,
  resolveTargetUuid
} from './adminUtils.ts';

export const CONSTELLATION_ORDER = [
  'dawn', 'dew', 'mist', 'lake', 'wave', 'wind',
  'tree', 'hill', 'cloud', 'sky', 'sunset', 'comet'
];

export const CONSTELLATION_NAMES_KO = {
  dawn: '새벽',
  dew: '이슬',
  mist: '안개',
  lake: '호수',
  wave: '파도',
  wind: '바람',
  tree: '나무',
  hill: '언덕',
  cloud: '구름',
  sky: '하늘',
  sunset: '노을',
  comet: '혜성'
};

export const CONSTELLATION_AMBIENT = {
  dawn:   [92, 68, 28],
  dew:    [14, 72, 54],
  mist:   [46, 48, 72],
  lake:   [18, 56, 86],
  wave:   [20, 48, 108],
  wind:   [16, 68, 52],
  tree:   [20, 62, 34],
  hill:   [68, 66, 22],
  cloud:  [38, 68, 96],
  sky:    [20, 64, 104],
  sunset: [94, 34, 36],
  comet:  [76, 32, 86]
};

export const CONSTELLATION_PALETTES = {
  dawn:   [0xf59e0b, 0xfffbeb],
  dew:    [0x10b981, 0x22d3ee],
  mist:   [0xf8fafc, 0xc4b5fd],
  lake:   [0x38bdf8, 0xfde68a],
  wave:   [0x2563eb, 0xa5f3fc],
  wind:   [0x34d399, 0xfde68a],
  tree:   [0x2a623d, 0xeeba35],
  hill:   [0xa3e635, 0xfbbf24],
  cloud:  [0xffffff, 0x7dd3fc],
  sky:    [0x38bdf8, 0xfffbeb],
  sunset: [0xf43f5e, 0xfb923c],
  comet:  [0xfffbeb, 0xa855f7]
};

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};

export const lerpRgb = (a, b, t) => {
  const k = clamp(t, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k)
  ];
};

export const seededRand = (seed) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

export function getConstellationPoints(dataset, key) {
  const entry = dataset?.[key];
  if (!entry) return [];
  if (Array.isArray(entry)) return entry;
  if (Array.isArray(entry.points)) return entry.points;
  return [];
}

export function resolveConstellationPointColor(key, nx, ny, _nz, nb) {
  switch (key) {
    case 'dawn':
      if (nx > 0.3 && ny > 0.25) return lerpRgb([253, 230, 138], [255, 252, 235], clamp(nb, 0, 1));
      return lerpRgb([251, 207, 118], [255, 251, 235], clamp((ny + 0.72) / 1.15, 0, 1) * 0.65 + nb * 0.35);
    case 'dew':
      if (nx > 0.36 && ny < -0.34) return lerpRgb([34, 211, 238], [207, 250, 254], clamp(nb * 0.85, 0, 1));
      if (nx > 0.22 && ny < -0.18) return lerpRgb([16, 185, 129], [56, 224, 222], clamp((nx - 0.22) * 3.0, 0, 1));
      return lerpRgb([16, 185, 129], [110, 231, 183], clamp(nb * 0.8 + (ny + 0.4) * 0.2, 0, 1));
    case 'mist':
      return lerpRgb([205, 198, 252], [248, 250, 252], clamp(nb * 0.65 + (Math.sin(ny * 8.5) * 0.5 + 0.5) * 0.35, 0, 1));
    case 'lake':
      if (ny > 0.08 && Math.abs(nx) > 0.16) return lerpRgb([224, 242, 254], [253, 230, 138], clamp((ny - 0.08) * 3.2, 0, 1));
      return lerpRgb([56, 189, 248], [224, 249, 255], clamp(Math.exp(-(nx * nx * 2.4 + (ny + 0.18) ** 2 * 10)) * 0.75 + nb * 0.28, 0, 1));
    case 'wave': {
      const foam = clamp(clamp((ny + 0.22) / 0.92, 0, 1) * 0.72 + (nb > 0.78 ? 0.32 : 0) + (nx > 0.15 && ny > 0.05 ? 0.55 : 0), 0, 1);
      return foam < 0.5 ? lerpRgb([37, 99, 235], [56, 189, 248], foam * 2) : lerpRgb([56, 189, 248], [240, 252, 255], (foam - 0.5) * 2);
    }
    case 'wind':
      if (Math.abs(ny - nx * 0.38 + 0.12) < 0.22 && nx > -0.75 && nx < 0.55) {
        return lerpRgb([251, 191, 36], [254, 243, 199], clamp(nb * 0.7, 0, 1));
      }
      return lerpRgb([16, 185, 129], [110, 231, 183], clamp(nb * 0.8, 0, 1));
    case 'tree': {
      if (ny > 0.72 && Math.abs(nx) < 0.22) return lerpRgb([251, 191, 36], [255, 251, 235], clamp(nb, 0, 1));
      if (ny < -0.64 && Math.abs(nx) < 0.18) return lerpRgb([217, 159, 44], [253, 230, 138], clamp(nb, 0, 1));
      const tipDist = Math.abs(Math.abs(nx) - (0.72 - (ny + 0.56) * 0.42));
      if (tipDist < 0.06 && nb > 0.88 && ny > -0.5 && ny < 0.45) return [251, 90, 110];
      return lerpRgb([34, 150, 88], [74, 222, 128], clamp(nb * 0.78 + (ny + 0.6) * 0.22, 0, 1));
    }
    case 'hill':
      return lerpRgb([163, 230, 53], [251, 191, 36], clamp((nx + 0.42) * 0.85 + (0.12 - ny) * 0.75, 0, 1));
    case 'cloud':
      return lerpRgb([110, 198, 252], [255, 255, 255], clamp((ny + 0.46) / 0.86, 0, 1) * 0.82 + nb * 0.18);
    case 'sky':
      if (ny > -0.26 && ny < 0.36 && Math.abs(nx) < 0.54) return lerpRgb([224, 242, 254], [255, 251, 235], clamp(nb * 0.8 + 0.2, 0, 1));
      return lerpRgb([56, 189, 248], [165, 224, 255], clamp((ny + 0.4) * 0.7 + nb * 0.3, 0, 1));
    case 'sunset':
      if (ny < -0.14) return lerpRgb([234, 88, 12], [253, 224, 132], clamp(nb * 0.85, 0, 1));
      if (Math.abs(nx) > 0.34 && ny < 0.26) return lerpRgb([196, 118, 128], [251, 146, 60], clamp(nb * 0.65, 0, 1));
      return lerpRgb([251, 146, 60], [244, 63, 94], clamp((ny + 0.1) / 0.65, 0, 1));
    case 'comet': {
      if (nx < -0.05 && ny < 0.18) return lerpRgb([253, 224, 71], [255, 253, 240], clamp(nb * 0.7 + 0.3, 0, 1));
      const d = ny - nx * 0.78;
      if (d > 0.24) return lerpRgb([244, 63, 94], [251, 113, 133], nb);
      if (d > 0.04) return lerpRgb([251, 146, 60], [253, 224, 71], nb);
      return lerpRgb([168, 85, 247], [216, 180, 254], nb);
    }
    default:
      return [253, 230, 138];
  }
}

const _spriteCache = new Map();
export function getGlowSprite(r, g, b) {
  if (typeof document === 'undefined') return null;
  const qr = Math.min(255, Math.round(r / 12) * 12);
  const qg = Math.min(255, Math.round(g / 12) * 12);
  const qb = Math.min(255, Math.round(b / 12) * 12);
  const k = `${qr},${qg},${qb}`;
  if (_spriteCache.has(k)) return _spriteCache.get(k);

  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const gctx = cv.getContext('2d');
  const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  const cr = Math.round(qr + (255 - qr) * 0.68);
  const cg = Math.round(qg + (255 - qg) * 0.68);
  const cb = Math.round(qb + (255 - qb) * 0.68);
  grad.addColorStop(0.0, `rgba(${cr},${cg},${cb},1.0)`);
  grad.addColorStop(0.16, `rgba(${qr},${qg},${qb},0.92)`);
  grad.addColorStop(0.42, `rgba(${qr},${qg},${qb},0.34)`);
  grad.addColorStop(0.75, `rgba(${qr},${qg},${qb},0.08)`);
  grad.addColorStop(1.0, `rgba(${qr},${qg},${qb},0.0)`);
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 64, 64);

  if (_spriteCache.size > 160) _spriteCache.delete(_spriteCache.keys().next().value);
  _spriteCache.set(k, cv);
  return cv;
}

export function drawGlowDot(ctx, sx, sy, radius, rgb, alpha) {
  if (alpha <= 0.01 || radius <= 0.2) return;
  const sp = getGlowSprite(rgb[0], rgb[1], rgb[2]);
  ctx.globalAlpha = clamp(alpha, 0, 1);
  if (sp) {
    ctx.drawImage(sp, sx - radius, sy - radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(alpha, 0, 1).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, radius * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawCrossFlare(ctx, sx, sy, size, rgb, alpha) {
  if (alpha <= 0.02 || size <= 1) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.translate(sx, sy);
  const sp = getGlowSprite(rgb[0], rgb[1], rgb[2]);
  if (sp) ctx.drawImage(sp, -size * 0.9, -size * 0.9, size * 1.8, size * 1.8);
  const beam = (rot, len, thick) => {
    ctx.save();
    ctx.rotate(rot);
    const g = ctx.createLinearGradient(-len, 0, len, 0);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    g.addColorStop(0.5, 'rgba(255,255,255,1.0)');
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, len, thick, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  beam(0, size * 1.45, Math.max(0.7, size * 0.08));
  beam(Math.PI / 2, size * 1.45, Math.max(0.7, size * 0.08));
  beam(Math.PI / 4, size * 0.68, Math.max(0.5, size * 0.055));
  beam(-Math.PI / 4, size * 0.68, Math.max(0.5, size * 0.055));
  ctx.restore();
}

export function drawEmberThread(ctx, sx, sy, len, rgb, alpha, seed) {
  if (alpha <= 0.02 || len < 3) return;
  const g = ctx.createLinearGradient(sx, sy, sx, sy + len);
  g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(alpha * 0.42).toFixed(3)})`);
  g.addColorStop(0.7, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(alpha * 0.14).toFixed(3)})`);
  g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = g;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx, sy + len);
  ctx.stroke();
  drawGlowDot(ctx, sx, sy + len * (0.45 + seededRand(seed) * 0.5), 2.6, rgb, alpha * 0.65);
  ctx.restore();
}

export function drawDense1260Constellation(targetCtx, dataset, key, cx, cy, halfSize, localElapsed, t, opts = {}) {
  const pts = getConstellationPoints(dataset, key);
  if (!pts.length) return;
  const staticPreview = Boolean(opts.staticPreview);
  const showBackdrop = opts.showBackdrop !== false;
  const showEmbers = opts.showEmberThreads !== false;
  const showFlares = opts.showFlares !== false;

  let masterAlpha = 1.0;
  if (!staticPreview) {
    if (localElapsed < 0.4) masterAlpha = clamp(localElapsed / 0.4, 0, 1);
    else if (localElapsed > 3.6) masterAlpha = clamp(1 - (localElapsed - 3.6) / 0.9, 0, 1);
  }
  if (masterAlpha <= 0.01) return;

  if (showBackdrop) {
    const amb = CONSTELLATION_AMBIENT[key] || [30, 42, 72];
    const bgR = halfSize * 1.24;
    const bg = targetCtx.createRadialGradient(cx, cy, bgR * 0.08, cx, cy, bgR);
    bg.addColorStop(0, `rgba(${amb[0]},${amb[1]},${amb[2]},${(masterAlpha * 0.42).toFixed(3)})`);
    bg.addColorStop(0.65, `rgba(${Math.round(amb[0] * 0.45)},${Math.round(amb[1] * 0.45)},${Math.round(amb[2] * 0.45)},${(masterAlpha * 0.22).toFixed(3)})`);
    bg.addColorStop(1, 'rgba(5,8,20,0)');
    targetCtx.save();
    targetCtx.globalAlpha = 1;
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.fillStyle = bg;
    targetCtx.beginPath();
    targetCtx.arc(cx, cy, bgR, 0, Math.PI * 2);
    targetCtx.fill();
    targetCtx.restore();
  }

  const rotY = staticPreview ? 0 : Math.sin(localElapsed * 1.4) * 0.14;
  const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
  const scaleFactor = halfSize / 85;
  const isDense = pts.length >= 800;
  const auraBase = (isDense ? 3.9 : 5.2) * scaleFactor;
  const coreBase = (isDense ? 1.8 : 2.5) * scaleFactor;

  const projected = [];
  for (let i = 0; i < pts.length; i++) {
    const [nx, ny, nz, nb] = pts[i];
    let px = nx, py = ny, pz = nz * 0.55;
    let alpha = masterAlpha;
    if (!staticPreview) {
      const delay = clamp((nx + 1.0) * 0.5, 0, 1) * 0.8;
      const lt = localElapsed - delay;
      if (lt <= 0.01) continue;
      const exp = smoothstep(0, 0.72, lt);
      px *= exp; py *= exp; pz *= exp;
      if (localElapsed > 1.8) py -= Math.pow(localElapsed - 1.8, 1.5) * 0.02 * (1.1 - nb * 0.5);
      if (localElapsed > 3.6) {
        const sc = localElapsed - 3.6;
        px += sc * 0.085 * Math.sin(i * 12.9898);
        py += sc * 0.04 * Math.cos(i * 7.21);
      }
      alpha *= clamp(lt / 0.28, 0, 1);
    }
    const rx = px * cosY - pz * sinY;
    const rz = px * sinY + pz * cosY;
    const persp = 3.2 / Math.max(1.5, 3.2 - rz * 0.55);
    const twinkle = staticPreview ? 1 : 0.84 + 0.16 * Math.sin(t * 4.2 + i * 1.7);
    projected.push({
      sx: cx + rx * halfSize * persp,
      sy: cy - py * halfSize * persp,
      nb,
      persp,
      alpha: alpha * twinkle,
      rgb: resolveConstellationPointColor(key, nx, ny, nz, nb),
      i
    });
  }

  targetCtx.save();
  targetCtx.globalCompositeOperation = 'source-over';
  for (let p = 0; p < projected.length; p++) {
    const q = projected[p];
    const r = Math.max(1.8, auraBase * (0.65 + q.nb * 0.95) * q.persp);
    drawGlowDot(targetCtx, q.sx, q.sy, r, q.rgb, q.alpha * (isDense ? 0.34 : 0.62) * (0.45 + q.nb * 0.55));
  }

  targetCtx.globalCompositeOperation = 'lighter';
  for (let p = 0; p < projected.length; p++) {
    const q = projected[p];
    if (q.nb < 0.32) continue;
    const r = Math.max(1.0, coreBase * (0.55 + q.nb * 0.9) * q.persp);
    drawGlowDot(targetCtx, q.sx, q.sy, r, q.rgb, q.alpha * (isDense ? 0.28 : 0.45) * q.nb);
  }

  if (showEmbers) {
    const emberStep = isDense ? 48 : 14;
    for (let p = 0; p < projected.length; p += emberStep) {
      const q = projected[p];
      if (q.nb > 0.72) {
        drawEmberThread(targetCtx, q.sx, q.sy, halfSize * (0.11 + seededRand(q.i) * 0.13), q.rgb, q.alpha * 0.52, q.i * 13);
      }
    }
  }
  if (showFlares) {
    const flareStep = isDense ? 42 : 9;
    let flareCount = 0;
    for (let p = 0; p < projected.length && flareCount < 8; p += flareStep) {
      const q = projected[p];
      if (q.nb > 0.94) {
        drawCrossFlare(targetCtx, q.sx, q.sy, halfSize * 0.095, q.rgb, q.alpha * 0.85);
        flareCount++;
      }
    }
  }
  targetCtx.restore();
}

export function drawHiddenPanoramaPostcard(ctx, constellationsData, year = new Date().getFullYear(), pW = 1600, pH = 1000) {
  if (!ctx) return;
  const sxScale = pW / 1600;
  const syScale = pH / 1000;
  ctx.save();
  ctx.scale(sxScale, syScale);

  const W = 1600;
  const H = 1000;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#040714');
  bg.addColorStop(0.55, '#091024');
  bg.addColorStop(1, '#121b36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  for (let s = 0; s < 180; s++) {
    const sx = seededRand(s * 7.3) * (W - 40) + 20;
    const sy = seededRand(s * 13.7) * (H - 60) + 20;
    const sr = s % 7 === 0 ? 1.9 : s % 3 === 0 ? 1.2 : 0.8;
    ctx.fillStyle = `rgba(255, 251, 235, ${(0.22 + seededRand(s * 3.1) * 0.58).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  const cols = 4, rows = 3;
  const padX = 110, padY = 82;
  const slotW = (W - padX * 2) / cols;
  const slotH = (H - padY * 2 - 84) / rows;
  const rowJitter = [-6, 8, -4, 6];

  CONSTELLATION_ORDER.forEach((key, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = padX + col * slotW + slotW * 0.5;
    const cy = padY + row * slotH + slotH * 0.46 + rowJitter[(idx + row) % 4];
    const half = Math.min(slotW - 60, slotH - 52) * 0.47;
    drawDense1260Constellation(ctx, constellationsData, key, cx, cy, half, 2.2, 2.2, {
      staticPreview: true,
      showBackdrop: true,
      showEmberThreads: true,
      showFlares: true
    });
    ctx.save();
    ctx.fillStyle = 'rgba(254, 243, 199, 0.78)';
    ctx.font = '500 15px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${idx + 1}. ${CONSTELLATION_NAMES_KO[key] || key}`, cx, padY + (row + 1) * slotH - 8);
    ctx.restore();
  });

  ctx.strokeStyle = 'rgba(238, 186, 53, 0.48)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.strokeStyle = 'rgba(238, 186, 53, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(34, 34, W - 68, H - 68);

  ctx.fillStyle = '#fef3c7';
  ctx.font = 'italic 30px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('All was well.', W * 0.5, H - 68);

  ctx.save();
  const sealX = W - 96, sealY = H - 80;
  const sg = ctx.createRadialGradient(sealX - 8, sealY - 8, 4, sealX, sealY, 38);
  sg.addColorStop(0, '#fef08a');
  sg.addColorStop(0.55, '#eeba35');
  sg.addColorStop(1, '#a16207');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(sealX, sealY, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fffbeb';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(sealX, sealY, 28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#1e1b18';
  ctx.font = 'bold 16px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(year), sealX, sealY + 1);
  ctx.restore();

  ctx.restore();
}

export function renderHiddenPanoramaPostcard(constellationsData, year = new Date().getFullYear()) {
  const pW = 1600;
  const pH = 1000;
  const canvas = document.createElement('canvas');
  canvas.width = pW;
  canvas.height = pH;
  const ctx = canvas.getContext('2d');
  drawHiddenPanoramaPostcard(ctx, constellationsData, year, pW, pH);
  return canvas.toDataURL('image/png');
}

if (typeof window !== 'undefined') {
  window.__XMAS_WISH_HELPERS__ = Object.freeze({
    sanitizeWishContent,
    sanitizeWishNickname,
    isTransientSafariNetworkError,
    isAuthSessionError,
    isMissingNicknameColumnError,
    resolveWishDisplayAuthor,
    normalizeSealColor,
    isValidClientId,
    computeWishDiff,
    explainSupabaseError,
    filterOutDeletedWishRows,
    mergePlazaAndLocalWishes,
    getFinaleDurationSeconds
  });
  window.__XMAS_GPU_FX__ = Object.freeze({
    PARTICLE_STRIDE,
    computeAdaptiveDpr,
    decideAutoQuality,
    parseCssColor,
    isSoftwareWebGlRenderer,
    ParticleBatchBuffer,
    createGpuParticleRenderer
  });
  window.__XMAS_FINALE_CHOREO__ = Object.freeze({
    shouldCenterFestivalBatch,
    interleaveSymmetricParticles,
    computePriorityEvictCount,
    computeWaterfallLayout,
    computePhotoFinaleLayout,
    createNiagaraCurtainState,
    stepNiagaraCurtainPhysics,
    buildGiantKamuroParticles,
    buildMultiColorChrysParticles,
    buildBargeVFanParticles
  });
  window.__XMAS_ADMIN_DIR__ = Object.freeze({
    CHOSEONG_LIST,
    extractChoseong,
    isChoseongQuery,
    formatShortUuid,
    mergeParticipantDirectory,
    filterParticipants,
    resolveTargetUuid
  });
}

export {
  FestivalPyrotechnics,
  UNIFIED_ACT_PALETTES,
  sanitizeWishContent,
  normalizeSealColor,
  isValidClientId,
  computeWishDiff,
  explainSupabaseError,
  mergePlazaAndLocalWishes,
  getFinaleDurationSeconds,
  PARTICLE_STRIDE,
  computeAdaptiveDpr,
  decideAutoQuality,
  parseCssColor,
  isSoftwareWebGlRenderer,
  ParticleBatchBuffer,
  createGpuParticleRenderer,
  shouldCenterFestivalBatch,
  computeWaterfallLayout,
  computePhotoFinaleLayout,
  createNiagaraCurtainState,
  stepNiagaraCurtainPhysics,
  buildGiantKamuroParticles,
  buildMultiColorChrysParticles,
  buildBargeVFanParticles,
  extractChoseong,
  mergeParticipantDirectory,
  filterParticipants,
  resolveTargetUuid
};

const BASE = (
  typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL
    ? String(import.meta.env.BASE_URL)
    : './'
).replace(/\/?$/, '/');

let FINALE_TIMELINE = null;
let CONSTELLATIONS_DATA = null;

function projectPt(pc, nx, ny, nz, nb, idx) {
  let px = nx, py = ny, pz = nz * 0.55;
  let alpha = pc.masterAlpha;
  if (!pc.staticPreview) {
    const delay = clamp((nx + 1.0) * 0.5, 0, 1) * 0.85;
    const lt = pc.localElapsed - delay;
    if (lt <= 0.01) return null;
    const exp = smoothstep(0, 0.72, lt);
    px *= exp; py *= exp; pz *= exp;
    if (pc.localElapsed > 1.8) py -= Math.pow(pc.localElapsed - 1.8, 1.55) * 0.02 * (1.1 - nb * 0.5);
    if (pc.localElapsed > 3.6) {
      px += (pc.localElapsed - 3.6) * 0.085 * Math.sin(idx * 12.9898);
      py += (pc.localElapsed - 3.6) * 0.04 * Math.cos(idx * 7.21);
    }
    alpha *= clamp(lt / 0.28, 0, 1);
  }
  const rx = px * pc.cosY - pz * pc.sinY;
  const rz = px * pc.sinY + pz * pc.cosY;
  const persp = 3.2 / Math.max(1.5, 3.2 - rz * 0.55);
  return { sx: pc.cx + rx * pc.halfSize * persp, sy: pc.cy - py * pc.halfSize * persp, persp, alpha };
}

function quadBezierPts(p0, p1, p2, segs = 18) {
  const out = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}

function cubicBezierPts(p0, p1, p2, p3, segs = 22) {
  const out = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
    ]);
  }
  return out;
}

function drawStardustCurve(ctx, pc, pts, rgbA, rgbB, width, density, seedOff, fillAlpha = 0, dustSpread = 0.025, glowMult = 1, dropEmbers = false) {
  const projPts = [];
  for (let i = 0; i < pts.length; i++) {
    const pr = projectPt(pc, pts[i][0], pts[i][1], 0.14 * Math.sin(i * 0.6 + seedOff), 0.78, seedOff + i);
    if (pr) projPts.push(pr);
  }
  if (projPts.length < 2) return;
  if (fillAlpha > 0.005) {
    ctx.save();
    const avgA = projPts.reduce((a, q) => a + q.alpha, 0) / projPts.length;
    const g = ctx.createLinearGradient(projPts[0].sx, projPts[0].sy, projPts[projPts.length - 1].sx, projPts[projPts.length - 1].sy);
    g.addColorStop(0, `rgba(${rgbA[0]},${rgbA[1]},${rgbA[2]},${(fillAlpha * avgA).toFixed(3)})`);
    g.addColorStop(1, `rgba(${rgbB[0]},${rgbB[1]},${rgbB[2]},${(fillAlpha * avgA).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(projPts[0].sx, projPts[0].sy);
    for (let i = 1; i < projPts.length; i++) ctx.lineTo(projPts[i].sx, projPts[i].sy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  for (let i = 0; i < projPts.length - 1; i++) {
    const a = projPts[i], b = projPts[i + 1];
    const col = lerpRgb(rgbA, rgbB, i / Math.max(1, projPts.length - 1));
    const sa = Math.min(a.alpha, b.alpha);
    if (sa <= 0.02) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},${(sa * 0.24 * glowMult).toFixed(3)})`;
    ctx.lineWidth = width * 3.8;
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    ctx.strokeStyle = `rgba(${Math.min(255, col[0] + 45)},${Math.min(255, col[1] + 45)},${Math.min(255, col[2] + 45)},${(sa * 0.78).toFixed(3)})`;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
    ctx.restore();

    const steps = Math.max(1, Math.round(density / Math.max(1, projPts.length - 1)));
    for (let s = 0; s < steps; s++) {
      const f = (s + seededRand(seedOff + i * 17 + s * 3)) / steps;
      const sx = a.sx + (b.sx - a.sx) * f + (seededRand(seedOff + i * 29 + s * 7) - 0.5) * pc.halfSize * dustSpread;
      const sy = a.sy + (b.sy - a.sy) * f + (seededRand(seedOff + i * 31 + s * 11) - 0.5) * pc.halfSize * dustSpread;
      const r = (1.6 + seededRand(seedOff + i * 43 + s * 13) * 3.2) * (pc.halfSize / 85);
      drawGlowDot(ctx, sx, sy, r, col, sa * 0.72);
    }
    if (dropEmbers && i % 4 === 1 && seededRand(seedOff + i * 53) > 0.38) {
      drawEmberThread(ctx, a.sx, a.sy, pc.halfSize * (0.14 + seededRand(seedOff + i * 61) * 0.16), col, sa * 0.7, seedOff + i * 7);
    }
  }
}

function drawTinyPine(ctx, pc, ox, oy, w, h, rgbTop, rgbBot, seed, reflect = false) {
  const s = reflect ? -1 : 1;
  [{ y0: 0, y1: 0.42, bw: w * 0.95 }, { y0: 0.28, y1: 0.72, bw: w * 0.72 }, { y0: 0.56, y1: 1, bw: w * 0.46 }].forEach((tr, ti) => {
    drawStardustCurve(ctx, pc, [[ox - tr.bw, oy + s * tr.y0 * h], [ox, oy + s * tr.y1 * h], [ox + tr.bw, oy + s * tr.y0 * h]], rgbBot, rgbTop, reflect ? 0.9 : 1.2, 14, seed + ti * 13, reflect ? 0.04 : 0.14, 0.015, reflect ? 0.55 : 0.95);
  });
}

function drawMasterOverlay(ctx, key, pc) {
  const s = pc.halfSize / 85;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  switch (key) {
    case 'dawn': {
      const ivory = [255, 251, 235], gold = [253, 214, 118], amber = [245, 190, 92];
      drawStardustCurve(ctx, pc, quadBezierPts([-0.92, -0.45], [0, -0.22], [0.92, -0.45], 28), amber, amber, 2 * s, 56, 101, 0, 0.025, 1.15, true);
      const dome = [];
      for (let i = 0; i <= 22; i++) { const a = Math.PI - (i / 22) * Math.PI; dome.push([Math.cos(a) * 0.34, -0.32 + Math.sin(a) * 0.34]); }
      drawStardustCurve(ctx, pc, dome, gold, ivory, 1.8 * s, 40, 140, 0.16, 0.02, 1.1);
      [165, 138, 114, 90, 66, 42, 15].forEach((deg, ri) => {
        const rad = (deg * Math.PI) / 180;
        const rOut = ri === 3 ? 0.96 : ri === 2 || ri === 4 ? 0.84 : 0.78;
        drawStardustCurve(ctx, pc, [[Math.cos(rad + 0.062) * 0.42, -0.3 + Math.sin(rad + 0.062) * 0.42], [Math.cos(rad) * rOut, -0.3 + Math.sin(rad) * rOut], [Math.cos(rad - 0.062) * 0.42, -0.3 + Math.sin(rad - 0.062) * 0.42]], amber, ivory, 1.35 * s, 26, 200 + ri * 19, 0.12, 0.022, 1, ri % 2 === 0);
      });
      const st = projectPt(pc, 0.56, 0.56, 0.25, 1, 299);
      if (st) drawCrossFlare(ctx, st.sx, st.sy, 13 * s, ivory, st.alpha);
      break;
    }
    case 'dew': {
      const em = [16, 185, 129], mn = [110, 231, 183], cy = [34, 211, 238], aq = [207, 250, 254];
      const leaf = [...cubicBezierPts([-0.54, -0.4], [-0.42, 0.34], [0.16, 0.68], [0.64, 0.78], 26), ...cubicBezierPts([0.64, 0.78], [0.56, 0.12], [0.22, -0.18], [-0.3, -0.26], 26), [-0.54, -0.4]];
      drawStardustCurve(ctx, pc, leaf, em, mn, 1.9 * s, 70, 301, 0.18, 0.032, 1.15);
      drawStardustCurve(ctx, pc, quadBezierPts([-0.62, -0.58], [-0.58, -0.46], [-0.46, -0.34], 10), em, mn, 2.2 * s, 14, 340, 0, 0.015);
      drawStardustCurve(ctx, pc, quadBezierPts([-0.46, -0.34], [0.02, 0.16], [0.58, 0.72], 20), mn, aq, 1.3 * s, 26, 360, 0, 0.015);
      drawStardustCurve(ctx, pc, [[0.44, -0.34], [0.34, -0.56], [0.36, -0.74], [0.46, -0.8], [0.56, -0.72], [0.56, -0.54], [0.44, -0.34]], cy, aq, 1.75 * s, 32, 460, 0.28, 0.018, 1.25, true);
      const dp = projectPt(pc, 0.41, -0.62, 0.3, 1, 495);
      if (dp) drawCrossFlare(ctx, dp.sx, dp.sy, 7.5 * s, aq, dp.alpha);
      break;
    }
    case 'mist': {
      const sv = [248, 250, 252], lv = [212, 204, 254];
      [{ y: 0.3, amp: 0.09, w: 0.72, ph: 0.4 }, { y: 0.02, amp: 0.11, w: 0.88, ph: 1.7 }, { y: -0.28, amp: 0.08, w: 0.76, ph: 3 }].forEach((b, bi) => {
        const pts = []; for (let i = 0; i <= 28; i++) { const u = (i / 28) * 2 - 1; pts.push([u * b.w, b.y + Math.sin(u * 4.2 + b.ph) * b.amp]); }
        drawStardustCurve(ctx, pc, pts, lv, sv, 4.2 * s, 68, 520 + bi * 29, 0, 0.1, 0.82, bi === 1);
      });
      break;
    }
    case 'lake': {
      const sb = [56, 189, 248], ic = [186, 236, 255], gd = [253, 230, 138], iv = [255, 251, 235];
      const oval = []; for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2; oval.push([Math.cos(a) * 0.88, -0.14 + Math.sin(a) * 0.21]); }
      drawStardustCurve(ctx, pc, oval, sb, ic, 1.9 * s, 82, 701, 0.22, 0.024, 1.2, true);
      for (let r = 0; r < 4; r++) { const ry = -0.06 - r * 0.06, rw = 0.56 - r * 0.1; drawStardustCurve(ctx, pc, [[-rw, ry], [rw, ry]], sb, ic, 1.3 * s, 26, 740 + r * 13, 0, 0.02, 0.9); }
      drawTinyPine(ctx, pc, -0.6, 0.08, 0.16, 0.44, iv, ic, 820, false);
      drawTinyPine(ctx, pc, 0.6, 0.08, 0.16, 0.44, iv, gd, 845, false);
      drawTinyPine(ctx, pc, -0.6, -0.34, 0.15, 0.36, sb, sb, 870, true);
      drawTinyPine(ctx, pc, 0.6, -0.34, 0.15, 0.36, sb, sb, 895, true);
      break;
    }
    case 'wave': {
      const rb = [37, 99, 235], ce = [56, 189, 248], iw = [232, 249, 255];
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.92, -0.22], [-0.46, 0.72], [0.22, 0.88], [0.48, 0.46], 30), rb, iw, 2.8 * s, 90, 920, 0.12, 0.045, 1.25);
      drawStardustCurve(ctx, pc, cubicBezierPts([0.48, 0.46], [0.16, 0.5], [-0.08, 0.12], [0.18, -0.24], 24), iw, ce, 2.2 * s, 60, 955, 0, 0.03, 1.15);
      drawStardustCurve(ctx, pc, cubicBezierPts([0.18, -0.24], [0.44, -0.44], [0.76, -0.38], [0.94, -0.22], 18), ce, rb, 2 * s, 44, 980, 0, 0.032, 1.1, true);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.74, -0.34], [-0.3, 0.44], [0.1, 0.62], [0.36, 0.34], 24), rb, ce, 1.8 * s, 56, 1005, 0, 0.03);
      drawStardustCurve(ctx, pc, [[0.02, 0.64], [0.18, 0.72], [0.36, 0.66], [0.5, 0.5], [0.58, 0.32]], iw, ce, 3.2 * s, 48, 1080, 0, 0.06, 1.3);
      break;
    }
    case 'wind': {
      const mn = [52, 211, 153], em = [16, 185, 129], gd = [253, 230, 138];
      drawStardustCurve(ctx, pc, [...cubicBezierPts([-0.72, 0.02], [-0.14, 0.14], [0.22, 0.58], [0.58, 0.74], 24), ...cubicBezierPts([0.58, 0.74], [0.8, 0.8], [0.92, 0.54], [0.66, 0.44], 18)], em, mn, 2 * s, 68, 1140, 0, 0.032, 1.2);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.58, 0.14], [-0.46, 0.56], [-0.1, 0.52], [-0.18, 0.28], 18), mn, em, 1.8 * s, 36, 1180, 0, 0.028, 1.1);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.82, -0.46], [-0.24, -0.02], [0.34, 0.1], [0.88, 0.52], 28), gd, [255, 248, 215], 2.5 * s, 72, 1210, 0, 0.05, 1.25, true);
      drawStardustCurve(ctx, pc, [...quadBezierPts([0.46, -0.18], [0.68, -0.04], [0.84, -0.22], 12), ...quadBezierPts([0.84, -0.22], [0.66, -0.34], [0.46, -0.18], 12)], em, mn, 1.4 * s, 24, 1280, 0.18, 0.02, 1.15);
      break;
    }
    case 'tree': {
      const gr = [34, 197, 94], dg = [22, 163, 74], gd = [238, 186, 53], iv = [255, 251, 235], rb = [244, 63, 94];
      [{ top: 0.72, bot: 0.24, w: 0.26 }, { top: 0.36, bot: -0.14, w: 0.44 }, { top: 0, bot: -0.52, w: 0.62 }].forEach((tr, ti) => {
        drawStardustCurve(ctx, pc, [[0, tr.top], [-tr.w, tr.bot], [0, tr.bot + 0.05], [tr.w, tr.bot], [0, tr.top]], dg, gr, 1.9 * s, 54, 1310 + ti * 23, 0.16, 0.028, 1.15);
      });
      drawStardustCurve(ctx, pc, [[-0.08, -0.52], [-0.1, -0.78], [0.1, -0.78], [0.08, -0.52]], gd, iv, 2 * s, 24, 1390, 0.18, 0.015, 1.1);
      const top = projectPt(pc, 0, 0.76, 0.32, 1, 1450);
      if (top) drawCrossFlare(ctx, top.sx, top.sy, 14 * s, [255, 210, 125], top.alpha);
      [[-0.26, 0.24, rb, 7.5], [0.26, 0.24, gd, 7], [-0.44, -0.14, gd, 8], [0.44, -0.14, rb, 7.5], [-0.62, -0.52, rb, 8.5], [0.62, -0.52, rb, 8.5]].forEach(([ox, oy, c, sz], oi) => {
        const op = projectPt(pc, ox, oy, 0.3, 1, 1460 + oi);
        if (op) drawCrossFlare(ctx, op.sx, op.sy, sz * s, c, op.alpha);
      });
      break;
    }
    case 'hill': {
      const lm = [163, 230, 53], gd = [251, 191, 36], wa = [217, 159, 44];
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.86, -0.02], [-0.48, 0.42], [-0.04, 0.22], [0.22, -0.08], 26), lm, gd, 2.2 * s, 56, 1500, 0.1, 0.032, 1.15);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.14, -0.16], [0.22, 0.28], [0.56, 0.34], [0.92, -0.08], 26), wa, gd, 2.2 * s, 58, 1530, 0.1, 0.035, 1.2);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.92, -0.26], [-0.36, 0.12], [0.16, -0.22], [0.76, -0.34], 28), gd, lm, 2.4 * s, 64, 1560, 0.14, 0.048, 1.25, true);
      break;
    }
    case 'cloud': {
      const wh = [255, 255, 255], sb = [125, 211, 252], ds = [90, 175, 240];
      const out = [
        ...cubicBezierPts([-0.74, -0.26], [-0.82, 0.06], [-0.52, 0.24], [-0.36, 0.18], 14),
        ...cubicBezierPts([-0.36, 0.18], [-0.22, 0.56], [0.22, 0.62], [0.34, 0.26], 16),
        ...cubicBezierPts([0.34, 0.26], [0.64, 0.26], [0.8, -0.02], [0.68, -0.28], 14),
        ...quadBezierPts([0.68, -0.28], [0, -0.36], [-0.74, -0.26], 20)
      ];
      drawStardustCurve(ctx, pc, out, wh, sb, 1.9 * s, 96, 1630, 0.16, 0.032, 1.15, true);
      drawStardustCurve(ctx, pc, quadBezierPts([-0.68, -0.26], [0, -0.38], [0.64, -0.26], 18), ds, sb, 2.8 * s, 46, 1680, 0, 0.055, 0.95);
      break;
    }
    case 'sky': {
      const ce = [56, 189, 248], ib = [186, 236, 255], iv = [255, 251, 235];
      const arch = []; for (let i = 0; i <= 34; i++) { const a = Math.PI - (i / 34) * Math.PI; arch.push([Math.cos(a) * 0.86, -0.32 + Math.sin(a) * 0.92]); }
      drawStardustCurve(ctx, pc, arch, ce, ib, 2 * s, 72, 1710, 0, 0.024, 1.2, true);
      const sw = (ox, oy, sc, tilt, seed) => {
        const rot = (x, y) => [ox + (x * Math.cos(tilt) - y * Math.sin(tilt)) * sc, oy + (x * Math.sin(tilt) + y * Math.cos(tilt)) * sc];
        drawStardustCurve(ctx, pc, cubicBezierPts(rot(-0.02, 0), rot(-0.28, 0.24), rot(-0.42, 0.52), rot(-0.18, 0.62), 14), iv, ib, 1.5 * s, 18, seed, 0.22, 0.015, 1.15);
        drawStardustCurve(ctx, pc, cubicBezierPts(rot(0.04, 0.04), rot(0.16, 0.34), rot(0.32, 0.54), rot(0.46, 0.38), 14), iv, ib, 1.4 * s, 18, seed + 11, 0.2, 0.015, 1.15);
        drawStardustCurve(ctx, pc, quadBezierPts(rot(-0.26, -0.24), rot(0, -0.02), rot(0.32, 0.06), 14), iv, iv, 2 * s, 16, seed + 22, 0, 0.014, 1.25);
      };
      sw(-0.34, -0.3, 0.52, 0.26, 1800);
      sw(0.14, 0.08, 0.44, -0.18, 1860);
      break;
    }
    case 'sunset': {
      const cr = [244, 63, 94], or = [251, 146, 60], gd = [253, 224, 132], dk = [196, 118, 128];
      const sc = projectPt(pc, 0, -0.14, 0.16, 1, 1900);
      if (sc) {
        ctx.save(); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(sc.sx, sc.sy, pc.halfSize * 0.46, Math.PI, 0, false); ctx.closePath();
        const sg = ctx.createLinearGradient(sc.sx, sc.sy - pc.halfSize * 0.46, sc.sx, sc.sy);
        sg.addColorStop(0, `rgba(${cr[0]},${cr[1]},${cr[2]},${(sc.alpha * 0.72).toFixed(3)})`);
        sg.addColorStop(1, `rgba(${or[0]},${or[1]},${or[2]},${(sc.alpha * 0.85).toFixed(3)})`);
        ctx.fillStyle = sg; ctx.fill(); ctx.restore();
      }
      const rim = []; for (let i = 0; i <= 26; i++) { const a = Math.PI - (i / 26) * Math.PI; rim.push([Math.cos(a) * 0.46, -0.14 + Math.sin(a) * 0.46]); }
      drawStardustCurve(ctx, pc, rim, or, cr, 1.9 * s, 50, 1915, 0, 0.025, 1.25);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.86, -0.1], [-0.66, 0.14], [-0.36, 0.02], [-0.14, -0.1], 18), dk, or, 1.6 * s, 30, 1950, 0.14, 0.028, 0.9);
      drawStardustCurve(ctx, pc, cubicBezierPts([0.16, -0.06], [0.46, 0.18], [0.7, 0.04], [0.88, -0.1], 18), or, dk, 1.6 * s, 30, 1975, 0.14, 0.028, 0.9);
      drawStardustCurve(ctx, pc, [[-0.92, -0.14], [0.92, -0.14]], or, gd, 1.8 * s, 46, 2000, 0, 0.015, 1.2);
      for (let r = 0; r < 6; r++) { const ry = -0.22 - r * 0.085, rw = 0.5 - r * 0.06; drawStardustCurve(ctx, pc, [[-rw, ry], [rw, ry]], or, gd, (2.2 - r * 0.22) * s, 26, 2020 + r * 11, 0, 0.02, 1.15 - r * 0.1); }
      break;
    }
    case 'comet': {
      const iv = [255, 253, 240], gd = [253, 224, 71], rs = [251, 113, 133], vl = [168, 85, 247];
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.34, -0.18], [-0.08, 0.24], [0.34, 0.58], [0.88, 0.78], 26), gd, rs, 2.4 * s, 58, 2100, 0, 0.036, 1.25);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.32, -0.26], [0.02, 0.08], [0.4, 0.4], [0.82, 0.62], 26), iv, [251, 146, 60], 2.2 * s, 58, 2135, 0, 0.038, 1.25);
      drawStardustCurve(ctx, pc, cubicBezierPts([-0.26, -0.34], [0.08, -0.02], [0.44, 0.26], [0.78, 0.46], 26), gd, vl, 2.4 * s, 60, 2170, 0, 0.042, 1.3, true);
      const st = []; for (let i = 0; i <= 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5 - 0.14; const r = i % 2 === 0 ? 0.34 : 0.14; st.push([-0.44 + Math.cos(a) * r, -0.42 + Math.sin(a) * r]); }
      drawStardustCurve(ctx, pc, st, gd, iv, 2.1 * s, 44, 2220, 0.32, 0.02, 1.3);
      const hp = projectPt(pc, -0.44, -0.42, 0.35, 1, 2250);
      if (hp) drawCrossFlare(ctx, hp.sx, hp.sy, 15 * s, iv, hp.alpha);
      break;
    }
  }
  ctx.restore();
}

export function drawConstellation3DCanvas(targetCtx, dataset, key, cx, cy, halfSize, localElapsed, t, opts = {}) {
  const mode = opts.mode || 'master';
  if (mode === 'dense1260') {
    drawDense1260Constellation(targetCtx, dataset, key, cx, cy, halfSize, localElapsed, t, opts);
    return;
  }

  drawDense1260Constellation(targetCtx, dataset, key, cx, cy, halfSize, localElapsed, t, {
    ...opts,
    showEmberThreads: false,
    showFlares: false
  });

  const staticPreview = Boolean(opts.staticPreview);
  let masterAlpha = 1.0;
  if (!staticPreview) {
    if (localElapsed < 0.4) masterAlpha = clamp(localElapsed / 0.4, 0, 1);
    else if (localElapsed > 3.6) masterAlpha = clamp(1 - (localElapsed - 3.6) / 0.9, 0, 1);
  }
  if (masterAlpha <= 0.01) return;

  const rotY = staticPreview ? 0 : Math.sin(localElapsed * 1.4) * 0.14;
  const pc = { cx, cy, halfSize, cosY: Math.cos(rotY), sinY: Math.sin(rotY), staticPreview, localElapsed, masterAlpha, timeSec: t };
  drawMasterOverlay(targetCtx, key, pc);
}

export async function loadFinaleAssets() {
  const constellationsRes = await fetch(`${BASE}data/constellations-3d.json`);
  if (!constellationsRes.ok) {
    throw new Error(`[Refactor-v2] 별자리 JSON 로드 실패 (constellations=${constellationsRes.status})`);
  }
  const constellations = await constellationsRes.json();
  CONSTELLATIONS_DATA = constellations;

  if (window.__XMAS_V68_ENGINE__) {
    window.__XMAS_V68_ENGINE__.constellations = constellations;
  }
  window.dispatchEvent(new CustomEvent('christmas:v68-ready', { detail: { version: 'Refactor-v2', base: BASE } }));
  return { timeline: FINALE_TIMELINE, constellations };
}

const v68State = {
  lastTrigger: {},
  duckingResetDone: false,
  postcardGenerated: false
};

export function resetFinaleV68State() {
  v68State.lastTrigger = {};
  v68State.duckingResetDone = false;
  v68State.postcardGenerated = false;
}

function canTrigger(key, elapsed, interval) {
  const prev = v68State.lastTrigger[key] ?? -999;
  if (elapsed - prev >= interval) {
    v68State.lastTrigger[key] = elapsed;
    return true;
  }
  return false;
}

export function updateFinaleV68(elapsed, _delta, _time, ctx = {}) {
  if (!FINALE_TIMELINE || Array.isArray(FINALE_TIMELINE.acts)) return;
  const acts = FINALE_TIMELINE.acts;
  const emit = (arr) => ctx.emitParticles?.(arr);

  if (elapsed >= 5.0 && elapsed < 30.0) {
    const a1 = acts.act1_ignition;
    if (canTrigger('a1_niagara', elapsed, a1.layer4_niagara.interval)) emit(FestivalPyrotechnics.spawnSeoulNiagaraCurtain(a1.layer4_niagara.width, a1.layer4_niagara.topY, a1.layer4_niagara.z));
    if (canTrigger('a1_decal', elapsed, a1.layer2_decalcomania.interval)) emit(FestivalPyrotechnics.spawnSeoulDecalcomania(a1.layer2_decalcomania.offsetX, a1.layer2_decalcomania.heightY, a1.layer2_decalcomania.z));
    if (canTrigger('a1_vfan', elapsed, a1.layer3_doubleVFan.interval)) emit(FestivalPyrotechnics.spawnDoubleVFanSweep(a1.layer3_doubleVFan.sideOffsetX, a1.layer3_doubleVFan.baseY, a1.layer3_doubleVFan.z));
  } else if (elapsed >= 30.0 && elapsed < 118.0) {
    const a2 = acts.act2_fireworks;
    if (canTrigger('a2_canopy', elapsed, a2.layer1_canopy.interval)) {
      const y = a2.layer1_canopy.yRange[0] + Math.random() * (a2.layer1_canopy.yRange[1] - a2.layer1_canopy.yRange[0]);
      emit(FestivalPyrotechnics.spawnOmagariTripleShell({ x: (Math.random() - 0.5) * 10, y, z: a2.layer1_canopy.z }, 4.6));
    }
    if (canTrigger('a2_decal', elapsed, a2.layer2_decalcomania.interval)) emit(FestivalPyrotechnics.spawnSeoulDecalcomania(a2.layer2_decalcomania.offsetX, a2.layer2_decalcomania.heightY, a2.layer2_decalcomania.z));
    if (canTrigger('a2_vfan', elapsed, a2.layer3_doubleVFan.interval)) emit(FestivalPyrotechnics.spawnDoubleVFanSweep(a2.layer3_doubleVFan.sideOffsetX, a2.layer3_doubleVFan.baseY, a2.layer3_doubleVFan.z));
    if (canTrigger('a2_niagara', elapsed, a2.layer4_niagara.interval)) emit(FestivalPyrotechnics.spawnSeoulNiagaraCurtain(a2.layer4_niagara.width, a2.layer4_niagara.topY, a2.layer4_niagara.z));
  }

  if (ctx.rtpUnlocked && elapsed >= 214.0 && !v68State.duckingResetDone) {
    v68State.duckingResetDone = true;
    ctx.setAudioDucking?.(false);
  }

  const act4Start = ctx.rtpUnlocked ? (acts.act4_cheers.hiddenStart || 214.0) : acts.act4_cheers.start;
  if (elapsed >= act4Start && elapsed < 255.0) {
    const a4 = acts.act4_cheers;
    if (canTrigger('a4_decal', elapsed, a4.layer2_decalcomania.interval)) emit(FestivalPyrotechnics.spawnSeoulDecalcomania(a4.layer2_decalcomania.offsetX, a4.layer2_decalcomania.heightY, a4.layer2_decalcomania.z));
    if (canTrigger('a4_vfan', elapsed, a4.layer3_doubleVFan.interval)) emit(FestivalPyrotechnics.spawnDoubleVFanSweep(a4.layer3_doubleVFan.sideOffsetX, a4.layer3_doubleVFan.baseY, a4.layer3_doubleVFan.z));
    if (canTrigger('a4_niagara', elapsed, a4.layer4_niagara.interval)) emit(FestivalPyrotechnics.spawnSeoulNiagaraCurtain(a4.layer4_niagara.width, a4.layer4_niagara.topY, a4.layer4_niagara.z));
  } else if (elapsed >= 255.0 && elapsed < 290.0) {
    const a5 = acts.act5_climax;
    if (elapsed < 282.0) {
      if (canTrigger('a5_phoenix', elapsed, 4.5)) emit(FestivalPyrotechnics.spawnNagaokaPhoenixPanorama(19.0, 14.5, -6.0));
      if (canTrigger('a5_vfan', elapsed, 3.2)) emit(FestivalPyrotechnics.spawnDoubleVFanSweep(9.2, 0.6, -2.5));
    } else if (canTrigger('a5_4tier', elapsed, 3.8)) {
      const c = a5.fourTierPhotoClimax;
      c.layer1_kamuroArch.forEach(arch => emit(FestivalPyrotechnics.spawnNishikiKamuro({ x: arch.x, y: arch.y, z: arch.z }, arch.radius)));
      emit(FestivalPyrotechnics.spawnSeoulDecalcomania(c.layer2_decalcomania.offsetX, c.layer2_decalcomania.heightY, c.layer2_decalcomania.z));
      emit(FestivalPyrotechnics.spawnDoubleVFanSweep(c.layer3_doubleVFan.sideOffsetX, c.layer3_doubleVFan.baseY, c.layer3_doubleVFan.z));
      emit(FestivalPyrotechnics.spawnSeoulNiagaraCurtain(c.layer4_niagara.width, c.layer4_niagara.topY, c.layer4_niagara.z));
    }
  } else if (elapsed >= 299.5 && ctx.rtpUnlocked && CONSTELLATIONS_DATA && !v68State.postcardGenerated) {
    v68State.postcardGenerated = true;
    ctx.onPostcardReady?.(renderHiddenPanoramaPostcard(CONSTELLATIONS_DATA));
  }
}

if (typeof window !== 'undefined') {

  window.__XMAS_V68_ENGINE__ = {
    version: 'Refactor-v2',
    constellations: CONSTELLATIONS_DATA,
    timeline: FINALE_TIMELINE,
    drawConstellation3DCanvas,
    drawDense1260Constellation,
    resolveConstellationPointColor,
    getConstellationPoints,
    drawHiddenPanoramaPostcard,
    renderHiddenPanoramaPostcard,
    spawnDoubleVFanSweep: (...args) => FestivalPyrotechnics.spawnDoubleVFanSweep(...args),
    FestivalPyrotechnics
  };

  window.V68FinaleBridge = {
    version: 'Refactor-v2',
    loadFinaleAssets,
    updateFinaleV68,
    resetFinaleV68State,
    drawConstellation3DCanvas,
    drawHiddenPanoramaPostcard,
    renderHiddenPanoramaPostcard
  };

  loadFinaleAssets().catch(err => console.warn('[Refactor-v2] 외부 별자리 JSON 로드 실패 (오프라인 인라인 폴백 사용):', err));
}
