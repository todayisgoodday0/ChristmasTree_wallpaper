export interface R9State {
  px: number;
  py: number;
  lampBright: boolean;
  catPurrT: number;
  mugBurstL: number;
  mugBurstR: number;
  bookPulse: number;
  bgMode?: number;
}

export interface R9Hit {
  id: 'book' | 'cat' | 'lamp' | 'mugL' | 'mugR';
  x: number;
  y: number;
  r: number;
}

export interface R9NoteRow {
  id: string;
  cid: string;
  day: string;
  text: string;
  author: string;
  createdAt: string;
  isMine: boolean;
  pending?: boolean;
}

const d0 = (arr: number[], k: number): string => String.fromCharCode(...arr.map((c) => c ^ k));
const R9_ID = 13;
const TARGET_H = 2109129409;
const T_BYTES = [48653, 48201, 50961, 105, 50445, 51593, 54001];
const P_BYTES = [89, 0, 92, 26];
const K_BYTES = [81, 68, 72, 90, 118, 91, 16, 118, 92, 118, 95, 24];
const D_BYTES = [81, 68, 72, 90, 118, 91, 16, 118, 77, 118, 95, 24];
const E_BYTES = [101, 39, 110, 36];
const L_BYTES = [51011, 51011, 31, 45383, 53895];
const M_BYTES: readonly number[][] = [
  [46461, 46966, 54545, 109, 48233],
  [44785, 51593, 109, 51277, 45324],
  [44261, 50933, 109, 50441, 52773],
];
const S_BYTES: readonly number[][] = [
  [48145, 51269, 47792],
  [49593, 46276],
  [50545, 52829],
];

let seqBuf: number[] = [];
let seqAt = 0;

export function getR9Id(): number { return R9_ID; }
export function getR9Title(): string { return d0(T_BYTES, 73); }
export function getR9Tag(): string { return d0(P_BYTES, 55); }
export function getR9Evt(): string { return d0(E_BYTES, 29); }
export function getR9Lbl(): string { return d0(L_BYTES, 63); }
export function getR9ModeShort(m: number): string {
  const i = ((Math.floor(m) % 3) + 3) % 3;
  return d0(S_BYTES[i], 53);
}
export function getR9ModeFull(m: number): string {
  const i = ((Math.floor(m) % 3) + 3) % 3;
  return d0(M_BYTES[i], 77);
}

export function isR9Row(w: { client_id?: string; id?: string } | null | undefined): boolean {
  const s = String(w?.client_id || w?.id || '');
  return s.startsWith(getR9Tag());
}

export function isR9Open(): boolean {
  try { return localStorage.getItem(d0(K_BYTES, 41)) === '1'; } catch { return false; }
}

export function setR9Open(): void {
  try { localStorage.setItem(d0(K_BYTES, 41), '1'); } catch {}
}

export function feedR9(slot: number): boolean {
  const now = Date.now();
  if (now - seqAt > 9000) seqBuf = [];
  seqAt = now;
  if (slot < 1 || slot > 5) { seqBuf = []; return false; }
  seqBuf.push(slot);
  if (seqBuf.length > 5) seqBuf.shift();
  if (seqBuf.length < 5) return false;
  let h = 2166136261;
  for (let i = 0; i < seqBuf.length; i++) {
    h ^= (seqBuf[i] + 17);
    h = Math.imul(h, 16777619);
  }
  if ((h >>> 0) === TARGET_H) {
    seqBuf = [];
    setR9Open();
    return true;
  }
  return false;
}

const r9Snow = Array.from({ length: 68 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 19341.231;
  const s3 = Math.sin(i * 45.164) * 91823.11;
  const f = (v: number) => v - Math.floor(v);
  return {
    x: f(s1),
    y: f(s2),
    r: 1.4 + f(s3) * 3.1,
    spd: 0.022 + f(s1 + s3) * 0.038,
    drift: 0.012 + f(s2 + s3) * 0.018,
    ph: f(s1 * 2) * Math.PI * 2,
    al: 0.35 + f(s3 * 3) * 0.55,
  };
});

const r9Motes = Array.from({ length: 22 }, (_, i) => {
  const f = (n: number) => {
    const v = Math.sin(n * 91.73) * 14923.12;
    return v - Math.floor(v);
  };
  return {
    x: 560 + f(i + 1) * 470,
    y: 370 + f(i + 31) * 320,
    r: 1.1 + f(i + 7) * 1.9,
    spd: 0.35 + f(i + 17) * 0.55,
    ph: f(i + 23) * Math.PI * 2,
  };
});

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rad: number): void {
  const r = Math.min(rad, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWoodPlanks(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cnt: number, c1: string, c2: string, ink: string): void {
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  const step = w / cnt;
  for (let i = 1; i < cnt; i++) {
    const lx = x + i * step;
    ctx.beginPath();
    ctx.moveTo(lx, y);
    ctx.lineTo(lx, y + h);
    ctx.stroke();
  }
}

function drawFairyStrand(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  n: number,
  t: number,
  warmMul: number
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(42, 28, 19, 0.78)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.stroke();
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const inv = 1 - u;
    const bx = inv * inv * x1 + 2 * inv * u * cx + u * u * x2;
    const by = inv * inv * y1 + 2 * inv * u * cy + u * u * y2 + 4;
    const pulse = (0.78 + Math.sin(t * 2.1 + i * 1.37) * 0.16) * warmMul;
    const g = ctx.createRadialGradient(bx, by, 1, bx, by, 26);
    g.addColorStop(0, `rgba(255, 240, 186, ${(0.88 * pulse).toFixed(3)})`);
    g.addColorStop(0.32, `rgba(252, 198, 102, ${(0.38 * pulse).toFixed(3)})`);
    g.addColorStop(1, 'rgba(245, 165, 65, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFF5D1';
    ctx.beginPath();
    ctx.arc(bx, by, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSteam(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, boost: number, seed: number): void {
  ctx.save();
  const lines = boost > 0.1 ? 4 : 3;
  for (let k = 0; k < lines; k++) {
    const ph = t * 1.45 + k * 2.1 + seed;
    const alpha = (0.24 + boost * 0.28) * (1 - k * 0.18);
    ctx.strokeStyle = `rgba(255, 248, 236, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 4.2 - k * 0.7 + boost * 2.2;
    ctx.lineCap = 'round';
    const ox = (k - 1) * 11;
    const hh = 64 + k * 14 + boost * 28;
    ctx.beginPath();
    ctx.moveTo(x + ox, y);
    ctx.bezierCurveTo(
      x + ox + Math.sin(ph) * 14,
      y - hh * 0.35,
      x + ox - Math.cos(ph * 0.85) * 16,
      y - hh * 0.72,
      x + ox + Math.sin(ph * 1.15 + 1) * 12,
      y - hh
    );
    ctx.stroke();
  }
  ctx.restore();
}

function drawCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rot: number, kind: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = 'rgba(18, 12, 8, 0.32)';
  ctx.fillRect(-w * 0.5 + 3, -h * 0.5 + 5, w, h);
  ctx.fillStyle = kind === 2 || kind === 3 ? '#EFE2C5' : '#F4EEE2';
  ctx.strokeStyle = '#5B4333';
  ctx.lineWidth = 1.6;
  ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
  ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
  if (kind === 2 || kind === 3) {
    ctx.fillStyle = '#C96E5A';
    ctx.fillRect(w * 0.2, -h * 0.38, 15, 19);
    ctx.strokeStyle = 'rgba(92, 69, 52, 0.55)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(-w * 0.36, -h * 0.1 + i * 9);
      ctx.lineTo(w * (i % 2 === 0 ? 0.22 : 0.08), -h * 0.1 + i * 9);
      ctx.stroke();
    }
  } else {
    const px = -w * 0.42, py = -h * 0.42, pw = w * 0.84, ph = h * 0.62;
    const pg = ctx.createLinearGradient(px, py, px, py + ph);
    pg.addColorStop(0, kind === 4 ? '#354B6E' : '#8BA1BC');
    pg.addColorStop(1, kind === 1 ? '#D8E3EC' : '#B9C8D9');
    ctx.fillStyle = pg;
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#F2F5F8';
    ctx.beginPath();
    ctx.moveTo(px, py + ph * 0.72);
    ctx.quadraticCurveTo(px + pw * 0.5, py + ph * 0.56, px + pw, py + ph * 0.74);
    ctx.lineTo(px + pw, py + ph);
    ctx.lineTo(px, py + ph);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4B5B69';
    ctx.beginPath();
    ctx.moveTo(px + pw * 0.25, py + ph * 0.68);
    ctx.lineTo(px + pw * 0.44, py + ph * 0.36);
    ctx.lineTo(px + pw * 0.62, py + ph * 0.68);
    ctx.closePath();
    ctx.fill();
    if (kind === 4) {
      ctx.fillStyle = '#F7C978';
      ctx.fillRect(px + pw * 0.41, py + ph * 0.52, 6, 7);
    }
  }
  ctx.fillStyle = '#A67A4B';
  ctx.strokeStyle = '#4F3727';
  ctx.lineWidth = 1.2;
  ctx.fillRect(-5, -h * 0.5 - 18, 10, 25);
  ctx.strokeRect(-5, -h * 0.5 - 18, 10, 25);
  ctx.restore();
}

export function drawR9Room(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  st: R9State
): R9Hit[] {
  const VW = 1600, VH = 900;
  const sc = Math.max(w / VW, h / VH);
  const portrait = w < h * 0.9;
  const focusX = portrait ? 850 : 800;
  const ox = w * 0.5 - focusX * sc - st.px * 10;
  const oy = h * 0.5 - VH * 0.5 * sc - st.py * 6;
  const hits: R9Hit[] = [];
  const toScreen = (vx: number, vy: number, vr: number, id: R9Hit['id']) => {
    hits.push({ id, x: ox + vx * sc, y: oy + vy * sc, r: vr * sc });
  };
  const m9 = ((Math.floor(st.bgMode || 0) % 3) + 3) % 3;
  const isD9 = m9 === 1;
  const isM9 = m9 === 2;
  const lampMul = isD9 ? (st.lampBright ? 0.56 : 0.04) : isM9 ? (st.lampBright ? 0.45 : 0.14) : (st.lampBright ? 1.0 : 0.42);
  const f9 = isD9 ? (st.lampBright ? 0.48 : 0.07) : isM9 ? 0.16 : lampMul;

  ctx.save();
  ctx.fillStyle = isM9 ? '#51463E' : isD9 ? '#0E1019' : '#241812';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(ox, oy);
  ctx.scale(sc, sc);

  drawWoodPlanks(ctx, -40, 0, 1680, 920, 26, '#563C2B', '#3B271C', 'rgba(34, 21, 14, 0.45)');

  const wallCool = ctx.createLinearGradient(820, 120, 1520, 560);
  wallCool.addColorStop(0, 'rgba(90, 124, 168, 0)');
  wallCool.addColorStop(1, 'rgba(90, 124, 168, 0.14)');
  ctx.fillStyle = wallCool;
  ctx.fillRect(780, 0, 860, 620);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-40, 0);
  ctx.lineTo(790, 0);
  ctx.lineTo(130, 415);
  ctx.lineTo(-40, 415);
  ctx.closePath();
  ctx.clip();
  const roofG = ctx.createLinearGradient(0, 0, 740, 415);
  roofG.addColorStop(0, '#442D20');
  roofG.addColorStop(0.55, '#6C4C36');
  roofG.addColorStop(1, '#3D271C');
  ctx.fillStyle = roofG;
  ctx.fillRect(-40, 0, 860, 430);
  ctx.strokeStyle = 'rgba(31, 18, 12, 0.52)';
  ctx.lineWidth = 2.0;
  for (let i = 0; i < 12; i++) {
    const ry = i * 36;
    ctx.beginPath();
    ctx.moveTo(-40, ry);
    ctx.lineTo(800, ry * 0.46);
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = '#533827';
  ctx.strokeStyle = '#2B1B12';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-30, 355);
  ctx.lineTo(545, -10);
  ctx.lineTo(635, -10);
  ctx.lineTo(42, 425);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#4B3222';
  ctx.beginPath();
  ctx.moveTo(195, 425);
  ctx.lineTo(735, -10);
  ctx.lineTo(810, -10);
  ctx.lineTo(275, 425);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const swX = Math.sin(t * 1.15) * 0.04;
  const lnX = 398, lnY = 178;
  ctx.save();
  ctx.translate(lnX, lnY);
  ctx.rotate(swX);
  ctx.strokeStyle = '#2D2018';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(0, -108);
  ctx.lineTo(0, 12);
  ctx.stroke();
  const lg = ctx.createRadialGradient(0, 88, 6, 0, 88, 210);
  lg.addColorStop(0, `rgba(255, 224, 148, ${(0.52 * lampMul).toFixed(3)})`);
  lg.addColorStop(0.35, `rgba(246, 175, 80, ${(0.22 * lampMul).toFixed(3)})`);
  lg.addColorStop(1, 'rgba(246, 175, 80, 0)');
  ctx.fillStyle = lg;
  ctx.beginPath();
  ctx.arc(0, 88, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3B2B1F';
  ctx.strokeStyle = '#1D140E';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-18, 42);
  ctx.lineTo(18, 42);
  ctx.lineTo(30, 56);
  ctx.lineTo(-30, 56);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  const glassG = ctx.createRadialGradient(0, 86, 4, 0, 86, 30);
  if (isD9 && !st.lampBright) {
    glassG.addColorStop(0, '#5A6274');
    glassG.addColorStop(0.5, '#343A4A');
    glassG.addColorStop(1, 'rgba(28, 30, 40, 0.72)');
  } else {
    glassG.addColorStop(0, '#FFF8D6');
    glassG.addColorStop(0.5, st.lampBright ? '#F5BD60' : '#B57B3A');
    glassG.addColorStop(1, 'rgba(130, 74, 28, 0.72)');
  }
  ctx.fillStyle = glassG;
  rr(ctx, -20, 56, 40, 62, 10);
  ctx.fill();
  ctx.stroke();
  if (!isD9 || st.lampBright) {
    ctx.fillStyle = isM9 ? 'rgba(255, 248, 224, 0.55)' : '#FFFCE8';
    const flk = 1 + Math.sin(t * 9.5) * 0.14;
    ctx.beginPath();
    ctx.ellipse(0, 88, 5.2 * flk, 11 * flk, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#3B2B1F';
  rr(ctx, -24, 116, 48, 16, 5);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  toScreen(lnX, lnY + 88, 48, 'lamp');

  ctx.save();
  ctx.fillStyle = '#4A372B';
  ctx.fillRect(255, 650, 260, 120);
  ctx.fillStyle = '#9D836B';
  ctx.beginPath();
  ctx.moveTo(235, 660);
  ctx.lineTo(485, 660);
  ctx.lineTo(455, 750);
  ctx.lineTo(205, 750);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(244, 232, 214, 0.45)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(235 + i * 38, 675);
    ctx.lineTo(222 + i * 38, 742);
    ctx.stroke();
  }
  ctx.fillStyle = '#CDB89F';
  ctx.strokeStyle = '#3F2E23';
  ctx.lineWidth = 2.2;
  rr(ctx, 298, 535, 138, 112, 20);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(130, 96, 68, 0.4)';
  ctx.lineWidth = 3;
  for (let gx = 322; gx < 430; gx += 26) {
    ctx.beginPath(); ctx.moveTo(gx, 540); ctx.lineTo(gx, 642); ctx.stroke();
  }
  for (let gy = 562; gy < 642; gy += 24) {
    ctx.beginPath(); ctx.moveTo(304, gy); ctx.lineTo(430, gy); ctx.stroke();
  }
  ctx.fillStyle = '#C4A688';
  ctx.strokeStyle = '#3F2E23';
  ctx.lineWidth = 2.2;
  rr(ctx, 430, 515, 152, 118, 22);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#DDD0BB';
  rr(ctx, 250, 616, 128, 50, 12);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#5F412F';
  ctx.strokeStyle = '#2B1B12';
  ctx.lineWidth = 2.4;
  ctx.fillRect(-10, 412, 240, 510);
  ctx.strokeRect(-10, 412, 240, 510);
  ctx.fillStyle = '#73513B';
  ctx.fillRect(-10, 405, 252, 20);
  ctx.strokeRect(-10, 405, 252, 20);
  const shelves = [
    { y: 455, h: 170, cols: ['#6E4A42', '#526877', '#896649', '#B39B7A', '#4A5F52', '#7B4E4B', '#C9B596'] },
    { y: 655, h: 195, cols: ['#546873', '#825B47', '#4B5B4A', '#9A7C58', '#6B4846', '#46566D', '#B69D7E'] },
  ];
  shelves.forEach((sh) => {
    ctx.fillStyle = '#2D1D14';
    ctx.fillRect(0, sh.y, 212, sh.h);
    let bx = 8;
    sh.cols.forEach((col, bi) => {
      const bw = 22 + (bi % 3) * 5;
      const bh = sh.h - 18 - (bi % 2) * 18;
      ctx.fillStyle = col;
      ctx.strokeStyle = '#271A12';
      ctx.lineWidth = 1.6;
      ctx.fillRect(bx, sh.y + sh.h - bh, bw, bh);
      ctx.strokeRect(bx, sh.y + sh.h - bh, bw, bh);
      ctx.fillStyle = 'rgba(245, 232, 206, 0.28)';
      ctx.fillRect(bx + 3, sh.y + sh.h - bh + 18, bw - 6, 4);
      bx += bw + 3;
    });
  });
  ctx.fillStyle = '#6C4A3A';
  rr(ctx, 84, 382, 118, 24, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#F2E7D3';
  ctx.fillRect(92, 387, 102, 13);
  ctx.fillStyle = '#4B3527';
  ctx.fillRect(10, 310, 58, 95);
  ctx.strokeRect(10, 310, 58, 95);
  ctx.fillStyle = '#8FA1B3';
  ctx.fillRect(18, 320, 42, 74);
  ctx.restore();

  const wx = 895, wy = -10, ww = 610, wh = 562;
  ctx.save();
  ctx.fillStyle = '#493123';
  ctx.strokeStyle = '#261810';
  ctx.lineWidth = 2.6;
  ctx.fillRect(wx - 24, wy, ww + 48, wh + 30);
  ctx.strokeRect(wx - 24, wy, ww + 48, wh + 30);

  const panes = [
    { x: wx + 18, y: wy + 18, w: 266, h: wh - 32 },
    { x: wx + 324, y: wy + 18, w: 266, h: wh - 32 },
  ];
  panes.forEach((p, pi) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w, p.h);
    ctx.clip();
    const sky = ctx.createLinearGradient(p.x, p.y, p.x, p.y + p.h);
    if (isM9) {
      sky.addColorStop(0, '#72B0E4');
      sky.addColorStop(0.48, '#B8DAF2');
      sky.addColorStop(0.78, '#F6DEC8');
      sky.addColorStop(1, '#FFF3DF');
    } else if (isD9) {
      sky.addColorStop(0, '#0C1428');
      sky.addColorStop(0.55, '#192948');
      sky.addColorStop(1, '#31476B');
    } else {
      sky.addColorStop(0, '#1B2844');
      sky.addColorStop(0.55, '#344B6E');
      sky.addColorStop(1, '#587191');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(p.x, p.y, p.w, p.h);

    if (isM9 && pi === 1) {
      const sg9 = ctx.createRadialGradient(p.x + p.w * 0.34, p.y + p.h * 0.32, 6, p.x + p.w * 0.34, p.y + p.h * 0.32, 128);
      sg9.addColorStop(0, 'rgba(255, 250, 224, 0.96)');
      sg9.addColorStop(0.28, 'rgba(255, 222, 168, 0.48)');
      sg9.addColorStop(1, 'rgba(255, 222, 168, 0)');
      ctx.fillStyle = sg9;
      ctx.fillRect(p.x, p.y, p.w, p.h);
    } else if (isD9) {
      for (let st9 = 0; st9 < 14; st9++) {
        const rx9 = ((st9 * 73 + pi * 41) % 94) / 100;
        const ry9 = ((st9 * 47 + pi * 29) % 42) / 100;
        const tw9 = 0.45 + 0.55 * Math.sin(t * 2.1 + st9 * 1.9);
        ctx.fillStyle = `rgba(232, 242, 255, ${tw9.toFixed(2)})`;
        ctx.fillRect(p.x + rx9 * p.w, p.y + ry9 * p.h, 2.2, 2.2);
      }
      if (pi === 0) {
        ctx.fillStyle = 'rgba(242, 246, 255, 0.92)';
        ctx.beginPath();
        ctx.arc(p.x + 68, p.y + 76, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#101A33';
        ctx.beginPath();
        ctx.arc(p.x + 76, p.y + 71, 16, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = isM9 ? '#8BA6BE' : isD9 ? '#132037' : '#22334C';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + p.h * 0.72);
    ctx.quadraticCurveTo(p.x + p.w * 0.5, p.y + p.h * 0.54, p.x + p.w, p.y + p.h * 0.68);
    ctx.lineTo(p.x + p.w, p.y + p.h);
    ctx.lineTo(p.x, p.y + p.h);
    ctx.closePath();
    ctx.fill();

    for (let tr = 0; tr < 7; tr++) {
      const tx = p.x + tr * 44 + (pi === 0 ? 12 : 8);
      const baseY = p.y + p.h * 0.80;
      const th = 96 + (tr % 3) * 30;
      const col = isM9
        ? (tr % 2 === 0 ? '#4D6D6E' : '#63837F')
        : isD9
          ? (tr % 2 === 0 ? '#111E30' : '#182A42')
          : (tr % 2 === 0 ? '#1C2E45' : '#253952');
      for (let tier = 0; tier < 3; tier++) {
        const ty0 = baseY - th * (0.42 + tier * 0.24);
        const ty1 = ty0 + th * (0.42 - tier * 0.05);
        const tw = 34 - tier * 7;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(tx, ty0);
        ctx.lineTo(tx - tw, ty1);
        ctx.lineTo(tx + tw, ty1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = isM9 ? 'rgba(255, 252, 248, 0.84)' : 'rgba(222, 234, 245, 0.56)';
        ctx.beginPath();
        ctx.moveTo(tx, ty0);
        ctx.lineTo(tx - tw * 0.48, ty0 + (ty1 - ty0) * 0.42);
        ctx.quadraticCurveTo(tx, ty0 + (ty1 - ty0) * 0.54, tx + tw * 0.48, ty0 + (ty1 - ty0) * 0.42);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.fillStyle = isM9 ? '#F3F7FB' : isD9 ? '#8BA1BC' : '#C8D6E4';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + p.h * 0.80);
    ctx.quadraticCurveTo(p.x + p.w * 0.48, p.y + p.h * 0.70, p.x + p.w, p.y + p.h * 0.84);
    ctx.lineTo(p.x + p.w, p.y + p.h);
    ctx.lineTo(p.x, p.y + p.h);
    ctx.closePath();
    ctx.fill();

    const hx = pi === 0 ? p.x + 86 : p.x + 118;
    const hy = pi === 0 ? p.y + p.h * 0.73 : p.y + p.h * 0.78;
    ctx.fillStyle = isM9 ? '#6F584A' : '#332C30';
    ctx.fillRect(hx, hy, 88, 62);
    ctx.fillStyle = isM9 ? '#FFFFFF' : '#E0EAF3';
    ctx.beginPath();
    ctx.moveTo(hx - 14, hy + 4);
    ctx.lineTo(hx + 44, hy - 34);
    ctx.lineTo(hx + 102, hy + 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = isM9 ? '#9CC4DC' : '#F6C26B';
    ctx.fillRect(hx + 18, hy + 18, 22, 24);
    ctx.fillRect(hx + 52, hy + 18, 20, 24);
    if (!isM9) {
      const hg = ctx.createRadialGradient(hx + 38, hy + 30, 4, hx + 38, hy + 30, 56);
      hg.addColorStop(0, isD9 ? 'rgba(246, 194, 107, 0.56)' : 'rgba(246, 194, 107, 0.42)');
      hg.addColorStop(1, 'rgba(246, 194, 107, 0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(hx + 38, hy + 30, 56, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let s = 0; s < r9Snow.length; s++) {
      const f = r9Snow[s];
      const sx = p.x + ((f.x + Math.sin(t * 0.7 + f.ph) * f.drift + 1) % 1) * p.w;
      const sy = p.y + ((f.y + t * f.spd) % 1) * p.h;
      ctx.fillStyle = `rgba(239, 246, 255, ${f.al.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    const sheen = ctx.createLinearGradient(p.x, p.y, p.x + p.w, p.y + p.h);
    sheen.addColorStop(0, 'rgba(224, 238, 255, 0.08)');
    sheen.addColorStop(0.45, 'rgba(224, 238, 255, 0.02)');
    sheen.addColorStop(0.55, 'rgba(224, 238, 255, 0.07)');
    sheen.addColorStop(1, 'rgba(224, 238, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.restore();
    ctx.strokeStyle = '#73533C';
    ctx.lineWidth = 4;
    ctx.strokeRect(p.x, p.y, p.w, p.h);
  });

  ctx.fillStyle = '#9D958B';
  ctx.strokeStyle = '#3B322C';
  ctx.lineWidth = 1.6;
  rr(ctx, wx + 290, 250, 10, 52, 4); ctx.fill(); ctx.stroke();
  rr(ctx, wx + 308, 250, 10, 52, 4); ctx.fill(); ctx.stroke();

  ctx.fillStyle = '#6B4C37';
  ctx.fillRect(wx - 44, wy + wh + 6, ww + 88, 26);
  ctx.strokeStyle = '#2B1B12';
  ctx.strokeRect(wx - 44, wy + wh + 6, ww + 88, 26);
  ctx.restore();

  drawFairyStrand(ctx, 18, 92, 340, 185, 760, 42, 11, t, f9);
  drawFairyStrand(ctx, 145, 290, 460, 112, 765, 24, 12, t, f9);
  drawFairyStrand(ctx, 760, 20, 1160, 145, 1525, 10, 12, t, f9);
  drawFairyStrand(ctx, 1528, 12, 1556, 290, 1522, 610, 10, t, f9);

  ctx.save();
  ctx.strokeStyle = '#8F7153';
  ctx.lineWidth = 2.6;
  const rx0 = 758, ry0 = 34, rcx = 1145, rcy = 175, rx1 = 1515, ry1 = 24;
  ctx.beginPath();
  ctx.moveTo(rx0, ry0);
  ctx.quadraticCurveTo(rcx, rcy, rx1, ry1);
  ctx.stroke();
  const cards = [
    { u: 0.12, rot: -0.13, k: 0 },
    { u: 0.27, rot: 0.08, k: 1 },
    { u: 0.43, rot: -0.08, k: 2 },
    { u: 0.59, rot: 0.09, k: 3 },
    { u: 0.75, rot: -0.07, k: 4 },
    { u: 0.89, rot: 0.12, k: 5 },
  ];
  cards.forEach((c, idx) => {
    const inv = 1 - c.u;
    const ax = inv * inv * rx0 + 2 * inv * c.u * rcx + c.u * c.u * rx1;
    const ay = inv * inv * ry0 + 2 * inv * c.u * rcy + c.u * c.u * ry1;
    const ch = idx === 2 || idx === 3 ? 96 : 82;
    const cw = idx === 2 || idx === 3 ? 72 : 66;
    const sw = Math.sin(t * 0.85 + idx * 1.1) * 0.025;
    drawCard(ctx, ax, ay + ch * 0.5 + 4, cw, ch, c.rot + sw, c.k);
  });
  ctx.restore();

  ctx.save();
  const deskG = ctx.createLinearGradient(420, 560, 1540, 820);
  deskG.addColorStop(0, '#A57549');
  deskG.addColorStop(0.55, '#8A5E39');
  deskG.addColorStop(1, '#684428');
  ctx.fillStyle = deskG;
  ctx.strokeStyle = '#2B1B12';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(352, 650);
  ctx.lineTo(758, 548);
  ctx.lineTo(1570, 628);
  ctx.lineTo(1570, 742);
  ctx.lineTo(1062, 868);
  ctx.lineTo(352, 690);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.strokeStyle = 'rgba(64, 38, 22, 0.24)';
  ctx.lineWidth = 1.6;
  for (let gi = 0; gi < 6; gi++) {
    const gy = 592 + gi * 26;
    ctx.beginPath();
    ctx.moveTo(410 + gi * 18, gy + 40);
    ctx.quadraticCurveTo(880, gy + 12, 1520, gy + 72);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(34, 18, 10, 0.24)';
  ctx.beginPath(); ctx.ellipse(518, 636, 36, 11, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(1051, 638, 42, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(624, 652, 68, 18, -0.22, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(810, 728, 198, 52, -0.14, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(1278, 720, 186, 36, 0.02, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#5A3A24';
  ctx.beginPath();
  ctx.moveTo(352, 690);
  ctx.lineTo(1062, 868);
  ctx.lineTo(1062, 912);
  ctx.lineTo(352, 742);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#4B2F1D';
  ctx.beginPath();
  ctx.moveTo(1062, 868);
  ctx.lineTo(1570, 742);
  ctx.lineTo(1570, 912);
  ctx.lineTo(1062, 912);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#8F623B';
  ctx.beginPath();
  ctx.arc(620, 782, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.arc(908, 845, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  const pool = ctx.createRadialGradient(785, 590, 20, 785, 650, 390);
  pool.addColorStop(0, `rgba(255, 224, 152, ${(0.38 * lampMul).toFixed(3)})`);
  pool.addColorStop(0.55, `rgba(244, 180, 88, ${(0.14 * lampMul).toFixed(3)})`);
  pool.addColorStop(1, 'rgba(244, 180, 88, 0)');
  ctx.fillStyle = pool;
  ctx.beginPath();
  ctx.ellipse(785, 645, 390, 175, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#A66444';
  ctx.strokeStyle = '#3B2318';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(816, 518); ctx.lineTo(892, 518); ctx.lineTo(882, 588); ctx.lineTo(826, 588); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#B8724F';
  rr(ctx, 810, 504, 88, 16, 5); ctx.fill(); ctx.stroke();
  const leaves = [
    [-22, -26, -0.6], [-4, -44, -0.15], [16, -34, 0.35], [30, -18, 0.72], [-34, -8, -1.0],
    [-10, -18, -0.4], [12, -16, 0.45],
  ];
  leaves.forEach(([lx, ly, lr], li) => {
    ctx.save();
    ctx.translate(854 + lx, 502 + ly);
    ctx.rotate(lr + Math.sin(t * 1.1 + li) * 0.04);
    ctx.fillStyle = li % 2 === 0 ? '#5D8A56' : '#74A366';
    ctx.strokeStyle = '#2A4027';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, 18, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  });
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#73442F';
  ctx.strokeStyle = '#2A1912';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(548, 608); ctx.lineTo(652, 582); ctx.lineTo(705, 616); ctx.lineTo(596, 646); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#EFE6D2';
  ctx.beginPath();
  ctx.moveTo(596, 646); ctx.lineTo(705, 616); ctx.lineTo(705, 630); ctx.lineTo(596, 662); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();

  const bGlow = 0.08 + Math.sin(t * 2.4) * 0.04 + st.bookPulse * 0.14;
  ctx.save();
  ctx.fillStyle = `rgba(255, 226, 150, ${bGlow.toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(812, 706, 200, 92, -0.14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#4B372A';
  ctx.strokeStyle = '#241913';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(616, 690); ctx.lineTo(806, 628); ctx.lineTo(1002, 682); ctx.lineTo(802, 764); ctx.closePath();
  ctx.fill(); ctx.stroke();

  const pgL = ctx.createLinearGradient(626, 686, 804, 704);
  pgL.addColorStop(0, '#F7F0E0');
  pgL.addColorStop(1, '#DED0B6');
  ctx.fillStyle = pgL;
  ctx.beginPath();
  ctx.moveTo(626, 684); ctx.quadraticCurveTo(718, 650, 804, 636); ctx.lineTo(802, 750); ctx.quadraticCurveTo(708, 720, 624, 688); ctx.closePath();
  ctx.fill(); ctx.stroke();

  const pgR = ctx.createLinearGradient(802, 636, 988, 686);
  pgR.addColorStop(0, '#DCCEB3');
  pgR.addColorStop(0.18, '#F8F2E4');
  pgR.addColorStop(1, '#EDE2CE');
  ctx.fillStyle = pgR;
  ctx.beginPath();
  ctx.moveTo(804, 636); ctx.quadraticCurveTo(896, 646, 988, 678); ctx.lineTo(804, 752); ctx.closePath();
  ctx.fill(); ctx.stroke();

  ctx.strokeStyle = 'rgba(116, 92, 70, 0.36)';
  ctx.lineWidth = 1.4;
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath();
    ctx.moveTo(662 + i * 16, 678 + i * 9);
    ctx.lineTo(758 + i * 10, 652 + i * 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(824, 648 + i * 13);
    ctx.lineTo(942 - i * 14, 668 + i * 7);
    ctx.stroke();
  }
  ctx.strokeStyle = '#9C4B3B';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(796, 742); ctx.lineTo(768, 768); ctx.stroke();

  ctx.strokeStyle = '#2B3646';
  ctx.lineWidth = 5.2;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(885, 682); ctx.lineTo(940, 748); ctx.stroke();
  ctx.strokeStyle = '#D9B66C';
  ctx.lineWidth = 2.0;
  ctx.beginPath(); ctx.moveTo(880, 676); ctx.lineTo(888, 686); ctx.stroke();
  ctx.restore();
  toScreen(808, 696, 155, 'book');

  ctx.save();
  ctx.fillStyle = '#EAE0CC';
  ctx.strokeStyle = '#3B2B21';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(975, 762); ctx.lineTo(1140, 725); ctx.lineTo(1196, 772); ctx.lineTo(1018, 816); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#D49E48';
  ctx.lineWidth = 5.2;
  ctx.beginPath(); ctx.moveTo(948, 748); ctx.lineTo(1012, 700); ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#EAE0CE';
  ctx.strokeStyle = '#3A281E';
  ctx.lineWidth = 2.2;
  rr(ctx, 492, 578, 52, 54, 12); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#4B3224';
  ctx.beginPath(); ctx.ellipse(518, 586, 22, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#EAE0CE'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(492, 606, 12, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
  drawSteam(ctx, 518, 576, t, st.mugBurstL, 0.3);
  toScreen(518, 604, 42, 'mugL');

  ctx.fillStyle = '#EDE4D4';
  ctx.strokeStyle = '#3A281E';
  ctx.lineWidth = 2.4;
  rr(ctx, 1020, 566, 62, 68, 13); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#4D3222';
  ctx.beginPath(); ctx.ellipse(1051, 576, 26, 8.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#EDE4D4'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.arc(1082, 600, 14, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
  drawSteam(ctx, 1051, 562, t, st.mugBurstR, 2.2);
  toScreen(1051, 598, 48, 'mugR');
  ctx.restore();

  const br = Math.sin(t * 1.65) * 3.2 + Math.sin(st.catPurrT * Math.PI * 6) * 2.5 * st.catPurrT;
  ctx.save();
  ctx.fillStyle = '#C9B393';
  ctx.strokeStyle = '#3D2B1F';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(1110, 668); ctx.quadraticCurveTo(1285, 620, 1470, 668);
  ctx.lineTo(1440, 738); ctx.quadraticCurveTo(1260, 760, 1090, 720); ctx.closePath();
  ctx.fill(); ctx.stroke();

  ctx.translate(1285, 656);
  const kFur = ctx.createRadialGradient(-22, -10, 14, 14, 14, 122);
  kFur.addColorStop(0, '#323544');
  kFur.addColorStop(0.55, '#1D1E28');
  kFur.addColorStop(1, '#111218');
  ctx.fillStyle = kFur;
  ctx.strokeStyle = '#09090D';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(14, 12 - br * 0.25, 96, 44 + br * 0.45, -0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = isM9 ? 'rgba(255, 240, 206, 0.34)' : isD9 ? 'rgba(176, 202, 242, 0.36)' : 'rgba(244, 214, 168, 0.24)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.ellipse(16, 4 - br * 0.3, 82, 30 + br * 0.35, -0.05, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.fillStyle = '#171822';
  ctx.strokeStyle = '#0A0B10';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.ellipse(18, 44, 82, 14, 0.02, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.strokeStyle = '#1B1D27';
  ctx.lineWidth = 17;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(82, 32);
  ctx.quadraticCurveTo(116, 42, 86, 52);
  ctx.quadraticCurveTo(48, 60, 12, 50);
  ctx.stroke();
  ctx.strokeStyle = isM9 ? 'rgba(255, 236, 198, 0.25)' : 'rgba(164, 188, 224, 0.26)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(84, 27);
  ctx.quadraticCurveTo(116, 38, 86, 46);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(-66, 8);
  const earT = st.catPurrT > 0 ? Math.sin(st.catPurrT * 26) * 0.16 : 0;
  ctx.save();
  ctx.rotate(-0.22 + earT);
  ctx.fillStyle = '#1C1D27';
  ctx.strokeStyle = '#0A0A0F';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-34, -22);
  ctx.lineTo(-40, -54);
  ctx.lineTo(-8, -32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#E09CA3';
  ctx.beginPath();
  ctx.moveTo(-29, -25);
  ctx.lineTo(-34, -44);
  ctx.lineTo(-14, -32);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.rotate(0.24 - earT);
  ctx.fillStyle = '#1A1B24';
  ctx.strokeStyle = '#0A0A0F';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(8, -30);
  ctx.lineTo(28, -54);
  ctx.lineTo(35, -18);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#E09CA3';
  ctx.beginPath();
  ctx.moveTo(14, -28);
  ctx.lineTo(25, -43);
  ctx.lineTo(29, -22);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const hFur = ctx.createRadialGradient(-10, -8, 6, 0, 4, 48);
  hFur.addColorStop(0, '#363A4B');
  hFur.addColorStop(0.62, '#1D1E28');
  hFur.addColorStop(1, '#121319');
  ctx.fillStyle = hFur;
  ctx.strokeStyle = '#09090D';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(0, 2, 46, 39, 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = isM9 ? 'rgba(255, 244, 214, 0.36)' : isD9 ? 'rgba(182, 208, 245, 0.38)' : 'rgba(246, 218, 174, 0.25)';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.arc(0, 1, 41, Math.PI * 1.16, Math.PI * 1.84);
  ctx.stroke();

  ctx.fillStyle = 'rgba(232, 152, 162, 0.24)';
  ctx.beginPath(); ctx.ellipse(-28, 14, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(18, 12, 9, 5, 0, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = '#F2ECE1';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(-17, 7, 7.6, 0.20, Math.PI - 0.20); ctx.stroke();
  ctx.beginPath(); ctx.arc(6, 5, 7.6, 0.20, Math.PI - 0.20); ctx.stroke();

  ctx.fillStyle = '#EAA8B0';
  ctx.beginPath();
  ctx.moveTo(-9, 13);
  ctx.lineTo(-2, 13);
  ctx.lineTo(-5.5, 17.5);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(235, 232, 226, 0.62)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-26, 12); ctx.lineTo(-50, 9);
  ctx.moveTo(-25, 17); ctx.lineTo(-48, 20);
  ctx.moveTo(14, 10); ctx.lineTo(36, 7);
  ctx.moveTo(14, 15); ctx.lineTo(35, 18);
  ctx.stroke();

  ctx.fillStyle = '#252734';
  ctx.strokeStyle = '#09090D';
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.ellipse(-24, 34, 12, 7.5, -0.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(-4, 36, 12, 7.5, 0.08, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();

  if (st.catPurrT > 0.05) {
    ctx.fillStyle = `rgba(255, 204, 212, ${Math.min(1, st.catPurrT).toFixed(2)})`;
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('♪', -88, -56 - (1 - st.catPurrT) * 26);
  }
  ctx.restore();
  toScreen(1285, 652, 128, 'cat');

  ctx.save();
  ctx.strokeStyle = '#382A1D';
  ctx.lineWidth = 2.4;
  ctx.fillStyle = '#9D8354';
  ctx.beginPath(); ctx.ellipse(715, 588, 56, 15, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.lineWidth = 10; ctx.strokeStyle = '#A88C57'; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(715, 582); ctx.lineTo(664, 466); ctx.lineTo(748, 344); ctx.lineTo(790, 356); ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = '#382A1D';
  ctx.beginPath(); ctx.arc(664, 466, 9, 0, Math.PI * 2); ctx.fillStyle = '#C9A86C'; ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(748, 344, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  const lm = ctx.createLinearGradient(760, 345, 860, 425);
  lm.addColorStop(0, '#B5965E'); lm.addColorStop(1, '#6C5430');
  ctx.fillStyle = lm;
  ctx.beginPath(); ctx.moveTo(772, 342); ctx.quadraticCurveTo(850, 330, 868, 412); ctx.lineTo(758, 418); ctx.closePath(); ctx.fill(); ctx.stroke();
  if (st.lampBright) {
    const cg = ctx.createRadialGradient(812, 416, 8, 812, 452, 195);
    cg.addColorStop(0, 'rgba(255, 246, 200, 0.92)');
    cg.addColorStop(0.28, 'rgba(252, 208, 118, 0.34)');
    cg.addColorStop(1, 'rgba(252, 208, 118, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.arc(812, 448, 195, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = st.lampBright ? '#FFFBE0' : '#A99C83';
  ctx.beginPath(); ctx.ellipse(814, 414, 18, 12, -0.06, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#6E4C35';
  ctx.strokeStyle = '#2B1B12';
  ctx.lineWidth = 2.6;
  rr(ctx, 370, 672, 260, 228, 18); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#DFD1B8';
  ctx.beginPath();
  ctx.moveTo(395, 678); ctx.quadraticCurveTo(492, 668, 560, 725);
  ctx.lineTo(548, 886); ctx.quadraticCurveTo(465, 865, 386, 826); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(154, 112, 82, 0.42)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.moveTo(405 + i * 32, 682); ctx.lineTo(392 + i * 32, 845); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(395, 708 + i * 34); ctx.lineTo(552, 742 + i * 28); ctx.stroke();
  }
  ctx.restore();

  if (isD9) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = st.lampBright ? 'rgba(10, 14, 30, 0.28)' : 'rgba(8, 12, 28, 0.56)';
    ctx.fillRect(-60, -20, 1720, 960);
    ctx.globalCompositeOperation = 'lighter';
    const mb = ctx.createLinearGradient(1180, 140, 740, 780);
    mb.addColorStop(0, 'rgba(168, 198, 245, 0.24)');
    mb.addColorStop(0.55, 'rgba(130, 166, 224, 0.09)');
    mb.addColorStop(1, 'rgba(110, 146, 210, 0)');
    ctx.fillStyle = mb;
    ctx.beginPath();
    ctx.moveTo(915, 10);
    ctx.lineTo(1490, 10);
    ctx.lineTo(1320, 880);
    ctx.lineTo(540, 880);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else if (isM9) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(255, 240, 214, 0.16)';
    ctx.fillRect(-60, -20, 1720, 960);
    ctx.globalCompositeOperation = 'lighter';
    const sb = ctx.createLinearGradient(1260, 80, 620, 780);
    sb.addColorStop(0, 'rgba(255, 242, 196, 0.28)');
    sb.addColorStop(0.5, 'rgba(255, 226, 168, 0.13)');
    sb.addColorStop(1, 'rgba(255, 216, 148, 0)');
    ctx.fillStyle = sb;
    ctx.beginPath();
    ctx.moveTo(905, 8);
    ctx.lineTo(1495, 8);
    ctx.lineTo(1390, 890);
    ctx.lineTo(440, 890);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  for (let i = 0; i < r9Motes.length; i++) {
    const m = r9Motes[i];
    const mx = m.x + Math.sin(t * m.spd + m.ph) * 20;
    const my = m.y + Math.cos(t * m.spd * 0.8 + m.ph) * 14;
    const al = (0.18 + Math.sin(t * 1.9 + m.ph) * 0.12) * (isM9 ? 0.95 : isD9 ? 0.55 : lampMul);
    ctx.fillStyle = isD9 ? `rgba(198, 220, 255, ${al.toFixed(3)})` : `rgba(255, 238, 192, ${al.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(mx, my, m.r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  const vig = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, isM9 ? 'rgba(62, 46, 32, 0.28)' : isD9 ? 'rgba(4, 7, 18, 0.68)' : 'rgba(15, 9, 6, 0.56)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  return hits;
}

function fmtDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtDayLabel(dayKey: string): string {
  const parts = dayKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dayKey;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const wk = ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()];
  return `${parts[0]}.${String(parts[1]).padStart(2, '0')}.${String(parts[2]).padStart(2, '0')} (${wk})`;
}

function extractDay(cid: string, createdAt?: string): string {
  const m = cid.match(/(\d{4})(\d{2})(\d{2})-/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (createdAt) {
    const dt = new Date(createdAt);
    if (!Number.isNaN(dt.getTime())) return fmtDay(dt);
  }
  return fmtDay(new Date());
}

function loadLocal(): R9NoteRow[] {
  try {
    const raw = localStorage.getItem(d0(D_BYTES, 41));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.cid === 'string' && typeof x.text === 'string') : [];
  } catch {
    return [];
  }
}

function saveLocal(rows: R9NoteRow[]): void {
  try { localStorage.setItem(d0(D_BYTES, 41), JSON.stringify(rows.slice(-120))); } catch {}
}

type AuxBridge = {
  getMyNickname?: () => string;
  getMyUserId?: () => string | null;
  getAuxRows?: (pfx: string) => Array<{ id?: string; client_id?: string; user_id?: string; content?: string; nickname?: string; author?: string; created_at?: string }>;
  fetchAuxRows?: (pfx: string) => Promise<Array<{ id?: string; client_id?: string; user_id?: string; content?: string; nickname?: string; author?: string; created_at?: string }>>;
  putAuxRow?: (cid: string, txt: string, col: string) => Promise<{ ok: boolean; row?: { id?: string; client_id?: string; created_at?: string; nickname?: string }; offline?: boolean; error?: string }>;
  delAuxRow?: (cid: string, rowId?: string) => Promise<boolean>;
};

export interface R9PanelCtrl {
  setVisible(on: boolean): void;
  toggleOpen(force?: boolean): void;
  isOpen(): boolean;
}

export function mountR9Panel(): R9PanelCtrl {
  let visible = false;
  let opened = false;
  let activeDay = fmtDay(new Date());
  let localRows: R9NoteRow[] = loadLocal();
  let remoteRows: R9NoteRow[] = [];
  let busy = false;
  let statusText = '';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'r9-trigger';
  trigger.hidden = true;
  trigger.textContent = getR9Lbl();
  document.body.appendChild(trigger);

  const panel = document.createElement('div');
  panel.className = 'r9-panel';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="r9-card" role="dialog" aria-modal="true">
      <div class="r9-head">
        <div class="r9-title"></div>
        <button type="button" class="r9-close" aria-label="닫기">×</button>
      </div>
      <div class="r9-daybar">
        <button type="button" class="r9-nav" data-dir="-1" aria-label="이전 날">◀</button>
        <div class="r9-day-label"></div>
        <button type="button" class="r9-nav" data-dir="1" aria-label="다음 날">▶</button>
        <button type="button" class="r9-today">오늘</button>
      </div>
      <div class="r9-chips"></div>
      <div class="r9-entries"></div>
      <form class="r9-form">
        <input type="text" class="r9-input" maxlength="45" placeholder="오늘의 조용한 기록을 남겨 보세요 (최대 45자)" />
        <button type="submit" class="r9-save">기록</button>
      </form>
      <div class="r9-status"></div>
    </div>
  `;
  document.body.appendChild(panel);

  const titleEl = panel.querySelector('.r9-title') as HTMLElement;
  const dayEl = panel.querySelector('.r9-day-label') as HTMLElement;
  const chipsEl = panel.querySelector('.r9-chips') as HTMLElement;
  const entriesEl = panel.querySelector('.r9-entries') as HTMLElement;
  const formEl = panel.querySelector('.r9-form') as HTMLFormElement;
  const inputEl = panel.querySelector('.r9-input') as HTMLInputElement;
  const saveBtn = panel.querySelector('.r9-save') as HTMLButtonElement;
  const statusEl = panel.querySelector('.r9-status') as HTMLElement;

  titleEl.textContent = `${getR9Title()} · ${getR9Lbl()}`;

  const getBridge = (): AuxBridge | undefined => (window as unknown as { __XMAS_ROOM_STATE__?: AuxBridge }).__XMAS_ROOM_STATE__;

  function mergeAll(): R9NoteRow[] {
    const map = new Map<string, R9NoteRow>();
    for (const r of remoteRows) map.set(r.cid, r);
    for (const l of localRows) {
      if (!map.has(l.cid)) map.set(l.cid, l);
    }
    return [...map.values()].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }

  function mapRemote(rows: Array<{ id?: string; client_id?: string; user_id?: string; content?: string; nickname?: string; author?: string; created_at?: string }>): R9NoteRow[] {
    const uid = getBridge()?.getMyUserId?.() || null;
    const pfx = getR9Tag();
    return rows
      .filter((r) => String(r?.client_id || '').startsWith(pfx))
      .map((r) => {
        const cid = String(r.client_id || r.id || '');
        return {
          id: String(r.id || cid),
          cid,
          day: extractDay(cid, r.created_at),
          text: String(r.content || ''),
          author: String(r.nickname || r.author || '').trim(),
          createdAt: String(r.created_at || ''),
          isMine: Boolean(uid && r.user_id && r.user_id === uid),
          pending: false,
        };
      });
  }

  function render(): void {
    dayEl.textContent = fmtDayLabel(activeDay);
    const today = fmtDay(new Date());
    inputEl.placeholder = activeDay === today
      ? '오늘의 조용한 기록을 남겨 보세요 (최대 45자)'
      : `${fmtDayLabel(activeDay)}의 기록을 남겨 보세요 (최대 45자)`;

    const all = mergeAll();
    const daysWithNotes = [...new Set(all.map((r) => r.day))].sort().reverse().slice(0, 7);
    chipsEl.innerHTML = '';
    daysWithNotes.forEach((dk) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'r9-chip' + (dk === activeDay ? ' active' : '');
      b.textContent = dk.slice(5).replace('-', '.');
      b.addEventListener('click', () => { activeDay = dk; render(); });
      chipsEl.appendChild(b);
    });

    const dayRows = all.filter((r) => r.day === activeDay);
    entriesEl.innerHTML = '';
    if (!dayRows.length) {
      const emp = document.createElement('div');
      emp.className = 'r9-empty';
      emp.textContent = '이 날에는 아직 적힌 문장이 없어요.\n창밖 눈이 내리는 동안 첫 줄을 남겨 보세요.';
      entriesEl.appendChild(emp);
    } else {
      dayRows.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'r9-row';
        const txt = document.createElement('div');
        txt.className = 'r9-txt';
        txt.textContent = r.text;
        const meta = document.createElement('div');
        meta.className = 'r9-meta';
        const dt = r.createdAt ? new Date(r.createdAt) : null;
        const tm = dt && !Number.isNaN(dt.getTime())
          ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
          : '';
        const who = r.author ? `${r.author}` : '';
        meta.textContent = [who, tm, r.pending ? '임시 저장' : ''].filter(Boolean).join(' · ');
        const left = document.createElement('div');
        left.className = 'r9-row-main';
        left.append(txt, meta);
        row.appendChild(left);
        if (r.isMine) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'r9-del';
          del.textContent = '지우기';
          del.addEventListener('click', async () => {
            localRows = localRows.filter((x) => x.cid !== r.cid);
            saveLocal(localRows);
            remoteRows = remoteRows.filter((x) => x.cid !== r.cid);
            render();
            await getBridge()?.delAuxRow?.(r.cid, r.id);
          });
          row.appendChild(del);
        }
        entriesEl.appendChild(row);
      });
    }
    statusEl.textContent = statusText;
  }

  async function pullRemote(): Promise<void> {
    const br = getBridge();
    if (!br) return;
    const cached = br.getAuxRows?.(getR9Tag()) || [];
    if (cached.length) {
      remoteRows = mapRemote(cached);
      render();
    }
    if (br.fetchAuxRows) {
      const fresh = await br.fetchAuxRows(getR9Tag());
      if (Array.isArray(fresh)) {
        remoteRows = mapRemote(fresh);
        const remoteCids = new Set(remoteRows.map((x) => x.cid));
        localRows = localRows.filter((x) => x.pending && !remoteCids.has(x.cid));
        saveLocal(localRows);
        render();
      }
    }
  }

  function stepDay(delta: number): void {
    const [y, m, d] = activeDay.split('-').map(Number);
    const next = new Date(y, m - 1, d + delta);
    activeDay = fmtDay(next);
    render();
  }

  function syncDom(): void {
    trigger.hidden = !visible || opened;
    panel.hidden = !visible || !opened;
    document.body.classList.toggle('r9-on', visible);
    document.body.classList.toggle('modal-open', visible && opened);
  }

  trigger.addEventListener('click', () => {
    opened = true;
    statusText = '';
    syncDom();
    render();
    pullRemote().catch(() => {});
  });

  panel.addEventListener('click', (e) => {
    if (e.target === panel) { opened = false; syncDom(); }
  });
  panel.querySelector('.r9-close')?.addEventListener('click', () => { opened = false; syncDom(); });
  panel.querySelectorAll('.r9-nav').forEach((b) => {
    b.addEventListener('click', () => stepDay(Number((b as HTMLElement).dataset.dir || '0')));
  });
  panel.querySelector('.r9-today')?.addEventListener('click', () => {
    activeDay = fmtDay(new Date());
    render();
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const raw = inputEl.value.trim().slice(0, 45);
    if (!raw) return;
    busy = true;
    saveBtn.disabled = true;
    const cid = `${getR9Tag()}${activeDay.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 10)}`;
    const author = String(getBridge()?.getMyNickname?.() || '').trim();
    const nowIso = new Date().toISOString();
    const localItem: R9NoteRow = { id: cid, cid, day: activeDay, text: raw, author, createdAt: nowIso, isMine: true, pending: true };
    localRows.push(localItem);
    saveLocal(localRows);
    inputEl.value = '';
    statusText = '노트에 적고 있어요…';
    render();

    const br = getBridge();
    if (br?.putAuxRow) {
      const res = await br.putAuxRow(cid, raw, '#EEBA35');
      if (res.ok && res.row) {
        localRows = localRows.filter((x) => x.cid !== cid);
        saveLocal(localRows);
        remoteRows.push({
          id: String(res.row.id || cid),
          cid,
          day: activeDay,
          text: raw,
          author: String(res.row.nickname || author || '').trim(),
          createdAt: String(res.row.created_at || nowIso),
          isMine: true,
          pending: false,
        });
        statusText = '조용히 저장되었어요.';
      } else {
        statusText = res.offline ? '이 기기에 임시 보관되었어요.' : (res.error || '잠시 이 기기에만 저장되었어요.');
      }
    } else {
      statusText = '이 기기에 임시 보관되었어요.';
    }
    busy = false;
    saveBtn.disabled = false;
    render();
  });

  window.addEventListener(getR9Evt(), (ev) => {
    const det = (ev as CustomEvent<{ rows?: Array<{ id?: string; client_id?: string; user_id?: string; content?: string; nickname?: string; author?: string; created_at?: string }>; refresh?: boolean }>).detail;
    if (det?.rows && det.rows.length) {
      remoteRows = mapRemote(det.rows);
      if (visible && opened) render();
    } else if (det?.refresh && visible && opened) {
      pullRemote().catch(() => {});
    }
  });

  return {
    setVisible(on: boolean) {
      visible = Boolean(on);
      if (!visible) opened = false;
      syncDom();
    },
    toggleOpen(force?: boolean) {
      if (!visible) return;
      opened = typeof force === 'boolean' ? force : !opened;
      statusText = '';
      syncDom();
      if (opened) {
        render();
        pullRemote().catch(() => {});
      }
    },
    isOpen() { return visible && opened; },
  };
}
