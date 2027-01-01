

import * as THREE from 'three';
import { relaxDroneFormationSdf, sampleMeshVolumeSdf } from './act4SdfSampler.ts';

export const ACT4_MAX_DRONES = 20000;
export const ACT4_FORMATION_COUNT = 11;

export const ACT4_SEA_Y = -3.6;
export const ACT4_DECK_Y = -2.15;

export interface DroneFormationBuffer {
  sceneIndex: number;
  count: number;
  pos: Float32Array;
  col: Float32Array;
  size: Float32Array;
  kind: Uint8Array;
  layer: Uint8Array;
  contour: Uint8Array;
}

export interface DroneLandmark {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  isFlare: boolean;
}

export interface SilhouetteCoreSpec {
  id: string;
  shape: 'ellipsoid' | 'cliff';
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotZ: number;
  colorHex: string;
  emissiveHex: string;
  opacity: number;
}

export type Act4CutKey =
  | 'cut_01'
  | 'cut_02'
  | 'cut_03'
  | 'cut_04'
  | 'cut_05'
  | 'cut_06'
  | 'cut_07'
  | 'cut_08'
  | 'cut_09'
  | 'cut_10'
  | 'cut_11';

export type Act4ExtractedAssetName =
  | Act4CutKey
  | 'goat_stand'
  | 'goat_leap'
  | 'sheep_flock'
  | 'whale_breach'
  | 'cliff_1'
  | 'cliff_2'
  | 'finale_2027';

export interface Act4ExtractedEntry {
  aspect: number;
  count?: number;
  points: Array<[number, number, number, number, number, number, number]>;
}

export interface Act4ExtractedDataset {
  version: number;
  cuts?: number;
  formations: Partial<Record<Act4ExtractedAssetName, Act4ExtractedEntry>>;
}

let _extractedDataset: Act4ExtractedDataset | null = null;

export function setAct4ExtractedData(data: Act4ExtractedDataset | null): void {
  _extractedDataset = data && data.formations ? data : null;
}

export function hasAct4ExtractedData(): boolean {
  return Boolean(_extractedDataset && _extractedDataset.formations && Object.keys(_extractedDataset.formations).length >= 6);
}

interface CloudPlaceOpts {
  cx: number;
  cy: number;
  cz: number;
  scale: number;
  flipX?: boolean;
  rotZ?: number;
  maxPoints: number;
  layer: 0 | 1 | 2;
  kind?: number;
  brightness?: number;
  sizeMul?: number;
  contourFirst?: boolean;
  jitter?: number;
}

function appendExtractedCloud(
  w: DroneWriter,
  name: Act4ExtractedAssetName,
  opts: CloudPlaceOpts,
  rng: () => number
): boolean {
  const entry = _extractedDataset?.formations?.[name];
  if (!entry || !entry.points || entry.points.length === 0) return false;
  const src = entry.points;
  const want = Math.max(1, Math.floor(opts.maxPoints));
  const flip = opts.flipX ? -1 : 1;
  const rot = opts.rotZ ?? 0;
  const cr = Math.cos(rot);
  const sr = Math.sin(rot);
  const bri = opts.brightness ?? 1.0;
  const szBase = opts.sizeMul ?? 1.0;
  const kd = opts.kind ?? 0;
  const jit = opts.jitter ?? 0.0;

  const emitIdx = (idx: number, extraJit = 0, zShell = 0) => {
    const p = src[idx];
    const ct = p[6] ? 1 : 0;
    const lx = p[0] * flip * opts.scale;
    const ly = p[1] * opts.scale;

    const depthMag = Math.max(0.06, Math.abs(p[2]));
    const shellSign = ct ? (p[2] >= 0 ? 0.55 : -0.55) : zShell !== 0 ? zShell : idx % 2 === 0 ? 1.0 : -1.0;
    const lz = shellSign * depthMag * opts.scale * 0.42;
    const rx = lx * cr - ly * sr;
    const ry = lx * sr + ly * cr;
    const jx = extraJit > 0 ? (rng() - 0.5) * extraJit : 0;
    const jy = extraJit > 0 ? (rng() - 0.5) * extraJit : 0;
    const jz = extraJit > 0 ? (rng() - 0.5) * extraJit * 0.6 : 0;

    const fillDim = ct ? 1.0 : 0.78;
    const r = Math.min(ct ? 1.04 : 0.88, (p[3] / 255) * bri * fillDim);
    const g = Math.min(ct ? 1.02 : 0.86, (p[4] / 255) * bri * fillDim);
    const b = Math.min(ct ? 1.06 : 0.90, (p[5] / 255) * bri * fillDim);
    w.add(
      opts.cx + rx + jx,
      opts.cy + ry + jy,
      opts.cz + lz + jz,
      [r, g, b],
      szBase * (ct ? 0.96 : 0.70) * (0.90 + rng() * 0.20),
      kd,
      opts.layer,
      ct
    );
  };

  if (want <= src.length) {
    if (opts.contourFirst !== false) {
      let emitted = 0;
      const contours: number[] = [];
      const fills: number[] = [];
      for (let i = 0; i < src.length; i++) {
        if (src[i][6]) contours.push(i);
        else fills.push(i);
      }

      const takeC = Math.min(contours.length, Math.floor(want * 0.52));
      for (let k = 0; k < takeC; k++) {
        emitIdx(contours[Math.floor((k / takeC) * contours.length)], jit, 0);
        emitted++;
      }
      const takeF = Math.min(fills.length, want - emitted);
      for (let k = 0; k < takeF; k++) {
        emitIdx(fills[Math.floor((k / takeF) * fills.length)], jit, k % 2 === 0 ? 0.95 : -0.95);
      }
    } else {
      for (let k = 0; k < want; k++) {
        emitIdx(Math.floor((k / want) * src.length), jit, k % 2 === 0 ? 0.95 : -0.95);
      }
    }
  } else {

    const repeats = Math.min(2, Math.floor(want / src.length));
    const rem = Math.max(0, want - repeats * src.length);
    for (let rep = 0; rep < repeats; rep++) {
      const zShell = rep === 0 ? 0.95 : -0.95;
      const eJit = rep === 0 ? jit : Math.max(jit, 0.016 * opts.scale * 0.14);
      for (let i = 0; i < src.length; i++) {
        emitIdx(i, eJit, zShell);
      }
    }
    const extraCap = Math.min(rem, Math.floor(src.length * 0.35));
    for (let k = 0; k < extraCap; k++) {
      const i = Math.floor((k / Math.max(1, extraCap)) * src.length);
      emitIdx(i, Math.max(jit, 0.02 * opts.scale * 0.14), k % 2 === 0 ? 0.65 : -0.65);
    }
  }
  return true;
}

export interface DroneFormationPalette {
  pureWhite: [number, number, number];
  silverIce: [number, number, number];
  champagneGold: [number, number, number];
  warmAmber: [number, number, number];
  crimson: [number, number, number];
  vermilion: [number, number, number];
  pastelPink: [number, number, number];
  deepCyan: [number, number, number];
  whaleBlue: [number, number, number];
  stormSlate: [number, number, number];
  softViolet: [number, number, number];
}

export const DRONE_PALETTE: DroneFormationPalette = Object.freeze<DroneFormationPalette>({
  pureWhite: [1.02, 0.98, 0.90],
  silverIce: [0.58, 0.78, 1.12],
  champagneGold: [1.08, 0.78, 0.28],
  warmAmber: [1.10, 0.50, 0.14],
  crimson: [0.98, 0.10, 0.16],
  vermilion: [1.14, 0.24, 0.12],
  pastelPink: [0.96, 0.46, 0.62],
  deepCyan: [0.16, 0.68, 1.06],
  whaleBlue: [0.18, 0.40, 0.92],
  stormSlate: [0.34, 0.44, 0.66],
  softViolet: [0.50, 0.26, 0.94],
});

type Vec3 = [number, number, number];
type RGB = [number, number, number];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const KEY_LX = 0.34;
const KEY_LY = 0.72;
const KEY_LZ = 0.60;

function shadeNormalRgb(
  nx: number,
  ny: number,
  nz: number,
  colTop: RGB,
  colBot: RGB,
  rimTint: RGB = DRONE_PALETTE.champagneGold
): { rgb: RGB; isContour: number } {
  const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  const unx = nx / nl;
  const uny = ny / nl;
  const unz = nz / nl;
  const ndotl = clamp(unx * KEY_LX + uny * KEY_LY + unz * KEY_LZ, 0, 1);

  const depthAtten = unz < -0.08 ? clamp(0.46 + (unz + 1) * 0.34, 0.34, 0.78) : 0.88 + unz * 0.18;

  const rim = Math.pow(clamp(1 - Math.abs(unz), 0, 1), 2.1);
  const baseMix = clamp(0.18 + ndotl * 0.82, 0, 1);
  const sr = colBot[0] * 0.42;
  const sg = colBot[1] * 0.44;
  const sb = colBot[2] * 0.56;
  const litR = (sr + (colTop[0] - sr) * baseMix) * depthAtten;
  const litG = (sg + (colTop[1] - sg) * baseMix) * depthAtten;
  const litB = (sb + (colTop[2] - sb) * baseMix) * depthAtten;
  const rimAmt = rim * (uny > -0.25 ? 0.46 : 0.18);
  const isContour = Math.abs(unz) < 0.34 || (ndotl > 0.86 && unz > 0.25) ? 1 : 0;
  return {
    rgb: [
      litR + (rimTint[0] - litR * 0.2) * rimAmt,
      litG + (rimTint[1] - litG * 0.2) * rimAmt,
      litB + (rimTint[2] - litB * 0.2) * rimAmt,
    ],
    isContour,
  };
}

class DroneWriter {
  private xs: number[] = [];
  private ys: number[] = [];
  private zs: number[] = [];
  private rs: number[] = [];
  private gs: number[] = [];
  private bs: number[] = [];
  private sz: number[] = [];
  private kd: number[] = [];
  private ly: number[] = [];
  private ct: number[] = [];

  add(x: number, y: number, z: number, rgb: RGB, size = 1.0, kind = 0, layer = 1, contour = 0): void {
    this.xs.push(x);
    this.ys.push(y);
    this.zs.push(z);
    this.rs.push(rgb[0]);
    this.gs.push(rgb[1]);
    this.bs.push(rgb[2]);
    this.sz.push(size);
    this.kd.push(kind);
    this.ly.push(layer);
    this.ct.push(contour);
  }

  get length(): number {
    return this.xs.length;
  }

  sampleCurve(
    pts: Vec3[],
    count: number,
    radius: number,
    colA: RGB,
    colB: RGB,
    rng: () => number,
    sizeBase = 1.0,
    kind = 0,
    taperEnd = false,
    layer = 1,
    contour = 0
  ): void {
    if (pts.length < 2 || count <= 0) return;

    const segLen: number[] = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      const dz = pts[i][2] - pts[i - 1][2];
      total += Math.sqrt(dx * dx + dy * dy + dz * dz);
      segLen.push(total);
    }
    if (total < 1e-5) return;

    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const target = Math.min(total, u * total);
      let s = 0;
      while (s < pts.length - 2 && segLen[s + 1] < target) s++;
      const span = Math.max(1e-5, segLen[s + 1] - segLen[s]);
      const lt = clamp((target - segLen[s]) / span, 0, 1);
      const p = lerp3(pts[s], pts[s + 1], lt);
      const rLocal = radius * (taperEnd ? 1.0 - u * 0.68 : 1.0);
      const ang = i * 2.3999632 + (rng() - 0.5) * 0.12;
      const rad = rLocal * (0.72 + 0.28 * ((i % 3) / 2));
      const x = p[0] + Math.cos(ang) * rad * 0.85;
      const y = p[1] + Math.sin(ang) * rad * 0.85;
      const z = p[2] + Math.sin(ang * 1.7 + u * 6.283) * rLocal * 0.72;
      const edgeFlag = contour || (kind === 2 && i % 2 === 0 ? 1 : 0);
      this.add(x, y, z, mixRgb(colA, colB, u), sizeBase * (0.94 + rng() * 0.12), kind, layer, edgeFlag);
    }
  }

  sampleTube(
    p0: Vec3,
    p1: Vec3,
    r0: number,
    r1: number,
    count: number,
    colA: RGB,
    colB: RGB,
    rng: () => number,
    sizeBase = 1.0,
    kind = 0,
    layer = 1,
    contour = 0
  ): void {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const tx = dx / len;
    const ty = dy / len;
    const tz = dz / len;

    let ax = 0, ay = 0, az = 1;
    if (Math.abs(tz) > 0.9) { ax = 1; ay = 0; az = 0; }
    let n1x = ty * az - tz * ay;
    let n1y = tz * ax - tx * az;
    let n1z = tx * ay - ty * ax;
    const n1l = Math.sqrt(n1x * n1x + n1y * n1y + n1z * n1z) || 1;
    n1x /= n1l; n1y /= n1l; n1z /= n1l;
    const n2x = ty * n1z - tz * n1y;
    const n2y = tz * n1x - tx * n1z;
    const n2z = tx * n1y - ty * n1x;

    // Structured helical rings around the cylinder for crisp 360-degree LED drone geometry
    const rings = Math.max(4, Math.round(Math.sqrt(count * 0.85)));
    const perRing = Math.max(4, Math.ceil(count / rings));
    let emitted = 0;
    for (let ring = 0; ring < rings && emitted < count; ring++) {
      const u = (ring + 0.5) / rings;
      const r = r0 + (r1 - r0) * u;
      const phase = (ring % 2) * (Math.PI / perRing);
      for (let k = 0; k < perRing && emitted < count; k++) {
        const ang = (k / perRing) * Math.PI * 2 + phase;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const nx = n1x * c + n2x * s;
        const ny = n1y * c + n2y * s;
        const nz = n1z * c + n2z * s;
        const x = p0[0] + dx * u + nx * r;
        const y = p0[1] + dy * u + ny * r;
        const z = p0[2] + dz * u + nz * r;
        const shaded = shadeNormalRgb(nx, ny, nz, mixRgb(colA, colB, u), colB, layer === 2 ? colB : DRONE_PALETTE.champagneGold);
        this.add(x, y, z, shaded.rgb, sizeBase * (0.94 + rng() * 0.12), kind, layer, contour || shaded.isContour);
        emitted++;
      }
    }
  }

  sampleEllipsoid(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    count: number,
    colTop: RGB,
    colBot: RGB,
    rng: () => number,
    sizeBase = 1.0,
    kind = 0,
    shellBias = 0.96,
    rotZ = 0,
    layer = 1,
    contour = 0
  ): void {
    const czr = Math.cos(rotZ);
    const szr = Math.sin(rotZ);
    const golden = Math.PI * (3 - Math.sqrt(5));
    const tightShell = Math.max(0.94, shellBias);
    for (let i = 0; i < count; i++) {
      const fy = 1 - ((i + 0.5) / Math.max(1, count)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - fy * fy));
      const theta = golden * i + (rng() - 0.5) * 0.035;
      const r = tightShell + (1 - tightShell) * rng();
      const ux = Math.cos(theta) * radiusAtY;
      const uy = fy;
      const uz = Math.sin(theta) * radiusAtY;
      const lx = ux * rx * r;
      const ly = uy * ry * r;
      const lz = uz * rz * r;
      const x = cx + lx * czr - ly * szr;
      const y = cy + lx * szr + ly * czr;
      const z = cz + lz;
      const wnx = ux * czr - uy * szr;
      const wny = ux * szr + uy * czr;
      const wnz = uz;
      const shaded = shadeNormalRgb(wnx, wny, wnz, colTop, colBot, layer === 2 ? DRONE_PALETTE.champagneGold : colTop);
      this.add(x, y, z, shaded.rgb, sizeBase * (0.94 + rng() * 0.12), kind, layer, contour || shaded.isContour);
    }
  }

  /**
   * Samples a watertight Three.js BufferGeometry using a real three-mesh-bvh
   * Signed Distance Field (shell + interior volume) with blue-noise exclusion.
   */
  sampleSdfGeometry(
    geometry: THREE.BufferGeometry,
    count: number,
    colTop: RGB,
    colBot: RGB,
    rng: () => number,
    opts?: {
      offset?: Vec3;
      scale?: number;
      sizeBase?: number;
      kind?: number;
      layer?: number;
      shellRatio?: number;
      minSpacing?: number;
    }
  ): void {
    const pts = sampleMeshVolumeSdf(geometry, {
      count,
      shellRatio: opts?.shellRatio ?? 0.64,
      minSpacing: opts?.minSpacing,
      offset: opts?.offset,
      scale: opts?.scale,
      rng,
    });
    const sz = opts?.sizeBase ?? 1.0;
    const kd = opts?.kind ?? 0;
    const ly = opts?.layer ?? 2;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const shaded = shadeNormalRgb(
        p.nx,
        p.ny,
        p.nz,
        colTop,
        colBot,
        ly === 2 ? DRONE_PALETTE.champagneGold : colTop
      );
      // Interior SDF points glow slightly softer so the outer contour silhouette stays razor crisp
      const depthDim = p.isShell ? 1.0 : 0.78 - p.depth * 0.16;
      const col: RGB = [shaded.rgb[0] * depthDim, shaded.rgb[1] * depthDim, shaded.rgb[2] * depthDim];
      this.add(
        p.x,
        p.y,
        p.z,
        col,
        sz * (p.isShell ? 1.02 : 0.84) * (0.94 + rng() * 0.12),
        kd,
        ly,
        p.isShell ? shaded.isContour : 0
      );
    }
  }

  finalize(sceneIndex: number, targetCount: number, rng: () => number): DroneFormationBuffer {
    const rawLen = this.xs.length;
    const pos = new Float32Array(targetCount * 3);
    const col = new Float32Array(targetCount * 3);
    const size = new Float32Array(targetCount);
    const kind = new Uint8Array(targetCount);
    const layer = new Uint8Array(targetCount);
    const contour = new Uint8Array(targetCount);

    if (rawLen === 0) {
      return { sceneIndex, count: targetCount, pos, col, size, kind, layer, contour };
    }

    // Blue-noise SDF spatial-hash relaxation eliminates joint/overlap clumping and fills gaps evenly
    relaxDroneFormationSdf(this.xs, this.ys, this.zs, this.ly, this.kd, {
      minDist: 0.145,
      iterations: 2,
      maxDrift: 0.085,
    });

    // Spatially sort raw drones (quantized X -> Y -> Z) so consecutive scenes share coherent
    // spatial slot ordering, then apply a deterministic golden-ratio low-discrepancy permutation
    // so prefix perf slices (e.g. 9000 drones) stay balanced left-to-right while morph trajectories
    // remain clean and local instead of chaotic cross-sky crossings.
    const sortedIdx = new Int32Array(rawLen);
    for (let i = 0; i < rawLen; i++) sortedIdx[i] = i;
    const xs = this.xs;
    const ys = this.ys;
    const zs = this.zs;
    sortedIdx.sort((a, b) => {
      const qxa = Math.round(xs[a] * 1.5);
      const qxb = Math.round(xs[b] * 1.5);
      if (qxa !== qxb) return qxa - qxb;
      const qya = Math.round(ys[a] * 1.5);
      const qyb = Math.round(ys[b] * 1.5);
      if (qya !== qyb) return qya - qyb;
      return zs[a] - zs[b];
    });

    const PHI_CONJ = 0.6180339887498949;
    for (let i = 0; i < targetCount; i++) {
      const frac = (i * PHI_CONJ) % 1;
      const rank = Math.min(rawLen - 1, Math.floor(frac * rawLen));
      const srcIdx = sortedIdx[rank];
      const dupLayer = i >= rawLen ? 1 : 0;
      const jitter = dupLayer ? 0.035 : 0;
      const i3 = i * 3;
      pos[i3] = xs[srcIdx] + (jitter ? (rng() - 0.5) * jitter : 0);
      pos[i3 + 1] = ys[srcIdx] + (jitter ? (rng() - 0.5) * jitter : 0);
      pos[i3 + 2] = zs[srcIdx] + (jitter ? (rng() - 0.5) * jitter : 0);
      col[i3] = this.rs[srcIdx];
      col[i3 + 1] = this.gs[srcIdx];
      col[i3 + 2] = this.bs[srcIdx];
      size[i] = this.sz[srcIdx];
      kind[i] = this.kd[srcIdx];
      layer[i] = this.ly[srcIdx];
      contour[i] = this.ct[srcIdx];
    }

    return { sceneIndex, count: targetCount, pos, col, size, kind, layer, contour };
  }
}

interface GoatOpts {
  cx: number;
  cy: number;
  cz: number;
  scale: number;
  facing?: 1 | -1;
  pose?: 'stand' | 'climb' | 'leap' | 'gaze' | 'lookup' | 'land' | 'nuzzle';
  wings?: number; // 0 = no wings, 1 = full spread Icarus wings, ~0.6 = soaring continuity
  totalPoints: number;
  coatTop?: RGB;
  coatBot?: RGB;
  rimCol?: RGB;
  hornCol?: RGB;
  kind?: number;
}

/**
 * Adds sweeping, layered Icarus-style feathered wings rooted at the goat's shoulders.
 * Inner coverts glow pure white/silver and sweep out into luminous champagne-gold
 * curved flight primaries so the silhouette reads heroically against the night sky.
 */
function addIcarusWings3D(
  w: DroneWriter,
  localP: (x: number, y: number, z: number) => Vec3,
  scale: number,
  wingSpanScale: number,
  totalPoints: number,
  rng: () => number
): void {
  const perWing = Math.floor(totalPoints / 2);
  const primaries = 11;
  const secondaries = 7;

  // For clean side/3-4 readability, angle both wings slightly back & upward in a majestic V
  for (const side of [-1, 1]) {
    const isNear = side === 1;
    const zBase = side * 0.34;
    const xRoot = 0.28;
    const yRoot = 0.78;
    const depthMul = isNear ? 1.0 : 0.92;
    const xSweepShift = isNear ? -0.08 : 0.22; // slight horizontal separation so both wings read cleanly from front 3/4 view

    // 1) Sculpted wing shoulder arch (leading edge spar)
    const sparPts: Vec3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const sx = xRoot + xSweepShift * t - Math.pow(t, 1.15) * 1.45 * wingSpanScale + Math.sin(t * Math.PI * 0.85) * 0.28 * wingSpanScale;
      const sy = yRoot + Math.sin(t * Math.PI * 0.62) * 1.85 * wingSpanScale + t * 0.62 * wingSpanScale;
      const sz = zBase + side * (Math.pow(t, 0.9) * 2.55 * wingSpanScale * depthMul);
      sparPts.push(localP(sx, sy, sz));
    }
    w.sampleCurve(
      sparPts,
      Math.max(40, Math.floor(perWing * 0.16)),
      0.065 * scale,
      DRONE_PALETTE.pureWhite,
      DRONE_PALETTE.champagneGold,
      rng,
      1.24,
      7, // kind=7: GPU aerodynamic wing flapping with spanwise phase lag
      false,
      2,
      1
    );

    // 2) Long outer primary flight feathers fanning cleanly back and down from the spar
    const primBudget = Math.floor(perWing * 0.56);
    const perPrim = Math.max(12, Math.floor(primBudget / primaries));
    for (let f = 0; f < primaries; f++) {
      const u = f / (primaries - 1); // 0 = wrist/mid, 1 = outer wingtip
      const sparT = 0.26 + u * 0.74;
      const ax = xRoot + xSweepShift * sparT - Math.pow(sparT, 1.15) * 1.45 * wingSpanScale + Math.sin(sparT * Math.PI * 0.85) * 0.28 * wingSpanScale;
      const ay = yRoot + Math.sin(sparT * Math.PI * 0.62) * 1.85 * wingSpanScale + sparT * 0.62 * wingSpanScale;
      const az = zBase + side * (Math.pow(sparT, 0.9) * 2.55 * wingSpanScale * depthMul);

      // Feather length peaks cleanly toward outer wingtip, fanning back dramatically
      const fLen = (0.95 + Math.sin(u * Math.PI * 0.78) * 1.15 + u * 0.42) * wingSpanScale;
      const tx = ax - fLen * (0.98 + u * 0.28);
      const ty = ay - fLen * (0.58 - u * 0.42) + (u > 0.75 ? (u - 0.75) * 0.55 * wingSpanScale : 0);
      const tz = az + side * (0.14 + u * 0.48) * wingSpanScale;

      const mx = (ax + tx) * 0.5 - 0.14 * wingSpanScale;
      const my = (ay + ty) * 0.5 + 0.16 * wingSpanScale;
      const mz = (az + tz) * 0.5 + side * 0.08 * wingSpanScale;

      const featherCurve: Vec3[] = [];
      for (let s = 0; s <= 10; s++) {
        const k = s / 10;
        const ik = 1 - k;
        featherCurve.push(
          localP(
            ik * ik * ax + 2 * ik * k * mx + k * k * tx,
            ik * ik * ay + 2 * ik * k * my + k * k * ty,
            ik * ik * az + 2 * ik * k * mz + k * k * tz
          )
        );
      }
      const rootCol = mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.silverIce, u * 0.35);
      const tipCol = mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.warmAmber, 0.25 + u * 0.45);
      w.sampleCurve(
        featherCurve,
        perPrim,
        0.032 * scale,
        rootCol,
        tipCol,
        rng,
        1.08 + u * 0.14,
        7, // kind=7: GPU aerodynamic wing flapping
        true,
        2,
        f % 2 === 0 || u > 0.65 ? 1 : 0
      );
    }

    // 3) Fuller inner covert/secondary feather tier bridging shoulder to primaries
    const secBudget = Math.max(40, perWing - Math.floor(perWing * 0.16) - primBudget);
    const perSec = Math.max(10, Math.floor(secBudget / secondaries));
    for (let f = 0; f < secondaries; f++) {
      const u = f / (secondaries - 1);
      const sparT = 0.06 + u * 0.46;
      const ax = xRoot + xSweepShift * sparT - Math.pow(sparT, 1.15) * 1.45 * wingSpanScale + Math.sin(sparT * Math.PI * 0.85) * 0.28 * wingSpanScale;
      const ay = yRoot + Math.sin(sparT * Math.PI * 0.62) * 1.85 * wingSpanScale + sparT * 0.62 * wingSpanScale;
      const az = zBase + side * (Math.pow(sparT, 0.9) * 2.55 * wingSpanScale * depthMul);

      const fLen = (0.72 + Math.sin(u * Math.PI * 0.8) * 0.48) * wingSpanScale;
      const tx = ax - fLen * 0.92;
      const ty = ay - fLen * 0.62;
      const tz = az + side * 0.12 * wingSpanScale;
      w.sampleTube(
        localP(ax, ay, az),
        localP(tx, ty, tz),
        0.075 * scale,
        0.028 * scale,
        perSec,
        DRONE_PALETTE.pureWhite,
        DRONE_PALETTE.champagneGold,
        rng,
        1.04,
        7, // kind=7: GPU aerodynamic wing flapping
        2,
        f % 2 === 0 ? 1 : 0
      );
    }
  }
}

function addMountainGoat3D(w: DroneWriter, opts: GoatOpts, rng: () => number): void {
  const {
    cx, cy, cz, scale,
    facing = 1,
    pose = 'stand',
    wings = 0,
    totalPoints,
    coatTop = DRONE_PALETTE.pureWhite,
    coatBot = DRONE_PALETTE.silverIce,
    rimCol = DRONE_PALETTE.champagneGold,
    hornCol = DRONE_PALETTE.champagneGold,
    kind = 0,
  } = opts;

  const bodyKind = wings > 0 ? 9 : kind;
  const detailKind = bodyKind !== 0 ? bodyKind : 2;
  const tailKind = pose === 'nuzzle' ? 10 : bodyKind;

  const fx = (x: number) => cx + x * scale * facing;
  const fy = (y: number) => cy + y * scale;
  const fz = (z: number) => cz + z * scale;
  const pitch =
    pose === 'climb'
      ? 0.24
      : pose === 'leap'
      ? 0.34
      : pose === 'lookup'
      ? 0.04 // Keep torso completely level like 'stand' — only neck/head tilt upward!
      : pose === 'gaze'
      ? 0.20
      : pose === 'land'
      ? -0.24 // realistic nose-down landing pitch: front hooves absorb touchdown FIRST
      : pose === 'nuzzle'
      ? -0.08
      : 0.04;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const localP = (x: number, y: number, z: number): Vec3 => {
    const rx = x * cp - y * sp;
    const ry = x * sp + y * cp;
    return [fx(rx), fy(ry), fz(z)];
  };

  // Reserve a portion of totalPoints for wings when enabled so anatomy + feathers stay crisp
  const wingBudget = wings > 0 ? Math.floor(totalPoints * 0.44) : 0;
  const bodyBudget = totalPoints - wingBudget;

  // Dynamic neck/head pitch for 'lookup' (level body, head tilted up at cliff), 'gaze' (whale), and 'nuzzle' ('7' tip)
  const neckLiftX =
    pose === 'lookup' ? -0.06 : pose === 'gaze' ? -0.14 : pose === 'nuzzle' ? 0.22 : pose === 'land' ? 0.10 : 0;
  const neckLiftY =
    pose === 'lookup' ? 0.20 : pose === 'gaze' ? 0.34 : pose === 'nuzzle' ? -1.56 : pose === 'land' ? -0.08 : 0;
  const headPitchUp =
    pose === 'lookup' ? 0.70 : pose === 'gaze' ? 0.32 : pose === 'nuzzle' ? -0.92 : pose === 'land' ? -0.12 : 0;
  const ch = Math.cos(headPitchUp);
  const sh = Math.sin(headPitchUp);
  const headPivot: [number, number] = [0.84 + neckLiftX, 1.26 + neckLiftY];
  const headP = (x: number, y: number, z: number): Vec3 => {
    const dx = x - headPivot[0];
    const dy = y - headPivot[1];
    return localP(headPivot[0] + dx * ch - dy * sh, headPivot[1] + dx * sh + dy * ch, z);
  };

  const torsoPts = Math.floor(bodyBudget * 0.38);
  const chestP = localP(0.32, 0.38, 0);
  const midP = localP(-0.18, 0.34, 0);
  const rumpP = localP(-0.78, 0.28, 0);
  // Real three-mesh-bvh SDF volumetric torso sampling (outer surface shell + even interior core)
  const addSdfEllipsoid = (center: Vec3, rx: number, ry: number, rz: number, n: number, sz: number) => {
    const g = new THREE.SphereGeometry(1, 14, 10);
    g.scale(rx, ry, rz);
    g.rotateZ(pitch * facing);
    w.sampleSdfGeometry(g, n, coatTop, coatBot, rng, {
      offset: center,
      sizeBase: sz,
      kind: bodyKind,
      layer: 2,
      shellRatio: 0.62,
      minSpacing: 0.14 * scale,
    });
    g.dispose();
  };
  addSdfEllipsoid(chestP, 0.62 * scale, 0.56 * scale, 0.44 * scale, Math.floor(torsoPts * 0.45), 1.05);
  addSdfEllipsoid(midP, 0.72 * scale, 0.50 * scale, 0.40 * scale, Math.floor(torsoPts * 0.33), 1.0);
  addSdfEllipsoid(rumpP, 0.52 * scale, 0.48 * scale, 0.40 * scale, Math.floor(torsoPts * 0.22), 0.98);

  const spineCurve: Vec3[] = [
    localP(-1.18, 0.56, 0),
    localP(-0.72, 0.74, 0),
    localP(-0.10, 0.82, 0),
    localP(0.45, 0.92, 0),
    localP(0.76 + neckLiftX * 0.6, 1.24 + neckLiftY * 0.6, 0),
  ];
  w.sampleCurve(spineCurve, Math.floor(bodyBudget * 0.08), 0.11 * scale, rimCol, coatTop, rng, 1.22, detailKind, false, 2, 1);

  w.sampleTube(
    localP(0.44, 0.56, 0),
    localP(headPivot[0], headPivot[1], 0),
    0.34 * scale,
    0.22 * scale,
    Math.floor(bodyBudget * 0.10),
    coatTop,
    coatBot,
    rng,
    1.04,
    bodyKind,
    2
  );

  const headCenter = headP(1.00 + neckLiftX, 1.38 + neckLiftY, 0);
  const snoutTip = headP(1.48 + neckLiftX, 1.18 + neckLiftY, 0);
  w.sampleTube(headCenter, snoutTip, 0.24 * scale, 0.11 * scale, Math.floor(bodyBudget * 0.07), coatTop, coatBot, rng, 1.06, bodyKind, 2);

  w.sampleCurve(
    [
      headP(1.18 + neckLiftX, 1.16 + neckLiftY, 0),
      headP(1.20 + neckLiftX, 0.92 + neckLiftY, 0),
      headP(1.12 + neckLiftX, 0.72 + neckLiftY, 0),
    ],
    Math.floor(bodyBudget * 0.025),
    0.07 * scale,
    coatBot,
    rimCol,
    rng,
    0.94,
    bodyKind,
    true,
    2,
    1
  );

  for (const side of [-1, 1]) {
    w.sampleTube(
      headP(0.88 + neckLiftX, 1.50 + neckLiftY, side * 0.16),
      headP(0.68 + neckLiftX, 1.70 + neckLiftY, side * 0.28),
      0.06 * scale,
      0.025 * scale,
      Math.floor(bodyBudget * 0.012),
      coatTop,
      rimCol,
      rng,
      0.95,
      bodyKind,
      2,
      1
    );
  }

  // Calm champagne-gold eyes (NO vermilion red bleed inside the white coat!)
  for (const side of [-1, 1]) {
    const ep = headP(1.10 + neckLiftX, 1.44 + neckLiftY, side * 0.18);
    for (let e = 0; e < 3; e++) {
      const col = e === 0 ? DRONE_PALETTE.pureWhite : DRONE_PALETTE.champagneGold;
      w.add(
        ep[0] + (rng() - 0.5) * 0.02,
        ep[1] + (rng() - 0.5) * 0.02,
        ep[2] + (rng() - 0.5) * 0.02,
        col,
        0.95,
        detailKind,
        2,
        1
      );
    }
  }

  for (const side of [-1, 1]) {
    const hornPts: Vec3[] = [
      headP(0.92 + neckLiftX, 1.56 + neckLiftY, side * 0.12),
      headP(0.80 + neckLiftX, 1.98 + neckLiftY, side * 0.22),
      headP(0.56 + neckLiftX, 2.34 + neckLiftY, side * 0.30),
      headP(0.22 + neckLiftX, 2.48 + neckLiftY, side * 0.36),
      headP(-0.14 + neckLiftX, 2.38 + neckLiftY, side * 0.38),
      headP(-0.34 + neckLiftX, 2.22 + neckLiftY, side * 0.34),
    ];
    w.sampleCurve(hornPts, Math.floor(bodyBudget * 0.055), 0.08 * scale, hornCol, DRONE_PALETTE.pureWhite, rng, 1.24, detailKind, true, 2, 1);
  }

  const legPts = Math.floor(bodyBudget * 0.044);
  const legSpecs: Array<[Vec3, Vec3, Vec3]> =
    pose === 'leap'
      ? [
          [localP(0.46, 0.26, 0.22), localP(0.98, -0.06, 0.24), localP(1.38, -0.44, 0.22)],
          [localP(0.42, 0.24, -0.22), localP(0.88, -0.18, -0.24), localP(1.16, -0.68, -0.22)],
          [localP(-0.82, 0.22, 0.22), localP(-1.26, -0.34, 0.24), localP(-1.62, -0.78, 0.22)],
          [localP(-0.80, 0.22, -0.22), localP(-1.14, -0.42, -0.24), localP(-1.46, -0.92, -0.22)],
        ]
      : pose === 'land'
      ? [
          // Physically accurate front-first touchdown: forelegs straight down bracing impact, hindlegs trailing higher
          [localP(0.48, 0.24, 0.22), localP(0.66, -0.42, 0.22), localP(0.82, -1.06, 0.20)],
          [localP(0.42, 0.22, -0.22), localP(0.56, -0.44, -0.22), localP(0.68, -1.06, -0.20)],
          [localP(-0.80, 0.28, 0.22), localP(-1.18, -0.10, 0.22), localP(-1.40, -0.52, 0.20)],
          [localP(-0.78, 0.26, -0.22), localP(-1.08, -0.16, -0.22), localP(-1.26, -0.62, -0.20)],
        ]
      : pose === 'nuzzle'
      ? [
          // All 4 hooves planted flush on the top bar of '7' (x≈4.04..5.92, y≈4.35) while bowing forward to rub the right tip
          [localP(0.48, 0.24, 0.22), localP(0.64, -0.40, 0.22), localP(0.74, -1.08, 0.20)],
          [localP(0.40, 0.22, -0.22), localP(0.46, -0.42, -0.22), localP(0.42, -1.10, -0.20)],
          [localP(-0.76, 0.24, 0.22), localP(-0.88, -0.46, 0.22), localP(-0.74, -1.20, 0.20)],
          [localP(-0.74, 0.24, -0.22), localP(-0.96, -0.50, -0.22), localP(-1.00, -1.22, -0.20)],
        ]
      : pose === 'lookup'
      ? [
          // All 4 legs planted level/horizontally on the ground while only the head gazes up at the cliff
          [localP(0.46, 0.26, 0.22), localP(0.56, -0.42, 0.22), localP(0.68, -1.12, 0.20)],
          [localP(0.40, 0.24, -0.22), localP(0.40, -0.46, -0.22), localP(0.32, -1.18, -0.20)],
          [localP(-0.82, 0.22, 0.22), localP(-0.96, -0.46, 0.22), localP(-0.78, -1.16, 0.20)],
          [localP(-0.78, 0.22, -0.22), localP(-1.02, -0.50, -0.22), localP(-1.06, -1.18, -0.20)],
        ]
      : pose === 'gaze'
      ? [
          // Alert, braced upward stance: front hooves stepping up/forward onto the cliff crest
          [localP(0.48, 0.28, 0.22), localP(0.84, -0.14, 0.22), localP(1.04, -0.68, 0.20)],
          [localP(0.42, 0.26, -0.22), localP(0.68, -0.28, -0.22), localP(0.76, -0.92, -0.20)],
          [localP(-0.82, 0.22, 0.22), localP(-1.08, -0.36, 0.22), localP(-0.98, -1.04, 0.20)],
          [localP(-0.80, 0.22, -0.22), localP(-1.14, -0.44, -0.22), localP(-1.28, -1.12, -0.20)],
        ]
      : pose === 'climb'
      ? [
          [localP(0.48, 0.28, 0.22), localP(0.76, -0.24, 0.22), localP(0.96, -0.82, 0.20)],
          [localP(0.44, 0.26, -0.22), localP(0.62, -0.38, -0.22), localP(0.56, -1.04, -0.20)],
          [localP(-0.82, 0.22, 0.22), localP(-1.02, -0.40, 0.22), localP(-0.88, -1.08, 0.20)],
          [localP(-0.80, 0.22, -0.22), localP(-1.06, -0.48, -0.22), localP(-1.22, -1.16, 0.20)],
        ]
      : [
          [localP(0.46, 0.26, 0.22), localP(0.56, -0.42, 0.22), localP(0.68, -1.12, 0.20)],
          [localP(0.40, 0.24, -0.22), localP(0.40, -0.46, -0.22), localP(0.32, -1.18, -0.20)],
          [localP(-0.82, 0.22, 0.22), localP(-0.96, -0.46, 0.22), localP(-0.78, -1.16, 0.20)],
          [localP(-0.78, 0.22, -0.22), localP(-1.02, -0.50, -0.22), localP(-1.06, -1.18, -0.20)],
        ];

  for (const [hip, knee, hoof] of legSpecs) {
    w.sampleTube(hip, knee, 0.16 * scale, 0.10 * scale, Math.floor(legPts * 0.52), coatTop, coatBot, rng, 0.98, bodyKind, 2);
    w.sampleTube(knee, hoof, 0.10 * scale, 0.065 * scale, Math.floor(legPts * 0.36), coatBot, rimCol, rng, 0.95, bodyKind, 2);
    w.sampleEllipsoid(hoof[0], hoof[1], hoof[2], 0.10 * scale, 0.07 * scale, 0.08 * scale, Math.max(6, Math.floor(legPts * 0.12)), hornCol, DRONE_PALETTE.warmAmber, rng, 1.32, detailKind, 0.88, 0, 2);
  }

  w.sampleCurve(
    [localP(-1.18, 0.42, 0), localP(-1.38, 0.62, 0), localP(-1.42, 0.80, 0)],
    Math.floor(bodyBudget * 0.02),
    0.09 * scale,
    coatTop,
    rimCol,
    rng,
    1.0,
    tailKind,
    true,
    2
  );

  if (wings > 0 && wingBudget > 0) {
    addIcarusWings3D(w, localP, scale, wings, wingBudget, rng);
  }
}

interface WhaleOpts {
  cx: number;
  cy: number;
  cz: number;
  scale: number;
  angleDeg: number;
  facing?: 1 | -1;
  totalPoints: number;
}

/**
 * Anatomical humpback whale spine sampler used by both procedural drone formations
 * and Act4HeroSculptureLayer for 1:1 silhouette/core alignment.
 * Length spans x = +3.4 (blunt rostrum) -> -3.6 (tail fluke base) with a graceful
 * sinuous arch and slender tapering peduncle so it never reads as a stubby fish.
 */
function sampleHumpbackCrossSection(u: number): {
  x: number;
  yC: number;
  halfW: number;
  topH: number;
  botH: number;
} {
  // u: 0 = rostrum tip, 1 = fluke base
  const x = 3.4 - u * 7.0;
  // Subtle S-curve arch typical of a breaching/gliding humpback
  const yC =
    Math.sin(u * Math.PI * 1.12) * 0.56 -
    Math.pow(Math.max(0, u - 0.52), 1.5) * 0.92 +
    0.08 * Math.sin(u * Math.PI * 2.1);

  // Broad rounded head -> robust chest -> smooth taper -> slender long peduncle
  let halfW: number;
  let topH: number;
  let botH: number;
  if (u < 0.28) {
    const t = Math.max(0, Math.min(1, u / 0.28));
    const s = Math.pow(Math.max(0, Math.sin(t * Math.PI * 0.5)), 0.72);
    halfW = 0.24 + s * 0.86;
    topH = 0.14 + s * 0.52;
    botH = 0.16 + s * 0.74; // deep pleated throat pouch
  } else if (u < 0.58) {
    const t = Math.max(0, Math.min(1, (u - 0.28) / 0.30));
    const e = t * t * (3 - 2 * t);
    halfW = 1.10 - e * 0.42;
    topH = 0.66 - e * 0.08;
    botH = 0.90 - e * 0.44;
  } else {
    const t = Math.max(0, Math.min(1, (u - 0.58) / 0.42));
    const taper = Math.pow(Math.max(0, 1 - t), 1.35);
    halfW = 0.10 + taper * 0.58;
    topH = 0.13 + taper * 0.45;
    botH = 0.12 + taper * 0.34;
    // Signature small humpback dorsal ridge bump near u = 0.68
    const bump = Math.exp(-Math.pow((u - 0.68) / 0.055, 2));
    topH += bump * 0.34;
  }
  return { x, yC, halfW, topH, botH };
}

function addGalaxyWhale3D(w: DroneWriter, opts: WhaleOpts, rng: () => number): void {
  const { cx, cy, cz, scale, angleDeg, facing = 1, totalPoints } = opts;
  const rad = (angleDeg * Math.PI) / 180;
  const cr = Math.cos(rad);
  const sr = Math.sin(rad);

  const wp = (x: number, y: number, z: number): Vec3 => {
    const rx = (x * cr - y * sr) * facing;
    const ry = x * sr + y * cr;
    return [cx + rx * scale, cy + ry * scale, cz + z * scale];
  };

  // 1) Cohesive aligned torso loft (smooth latitude rings + longitudinal ridges)
  const bodyPts = Math.floor(totalPoints * 0.52);
  const slices = 38;
  const perSlice = Math.max(18, Math.floor(bodyPts / slices));
  for (let s = 0; s < slices; s++) {
    const u = s / (slices - 1);
    const sec = sampleHumpbackCrossSection(u);
    for (let k = 0; k < perSlice; k++) {
      const a = (k / perSlice) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ry = sa >= 0 ? sec.topH : sec.botH;
      const yLocal = sec.yC + sa * ry;
      const zLocal = ca * sec.halfW;
      const p = wp(sec.x, yLocal, zLocal);

      const isSpine = sa > 0.80;
      const isBelly = sa < -0.18;
      const isLateralStripe = sa > -0.22 && sa < 0.08 && Math.abs(ca) > 0.90;
      const isJawEdge = u < 0.28 && sa > -0.10 && sa < 0.16 && Math.abs(ca) > 0.82;
      const isPleat = isBelly && u > 0.05 && u < 0.50 && Math.abs(Math.sin(ca * 9.0)) > 0.62;

      let colTop = DRONE_PALETTE.deepCyan;
      let colBot = DRONE_PALETTE.whaleBlue;
      let contourFlag = 0;
      if (isSpine || isLateralStripe || isJawEdge) {
        colTop = mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.deepCyan, 0.28);
        colBot = DRONE_PALETTE.silverIce;
        contourFlag = 1;
      } else if (isBelly) {
        colTop = isPleat
          ? mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.silverIce, 0.35)
          : mixRgb(DRONE_PALETTE.deepCyan, DRONE_PALETTE.silverIce, 0.40);
        colBot = DRONE_PALETTE.whaleBlue;
        contourFlag = isPleat ? 1 : 0;
      }
      const shaded = shadeNormalRgb(
        0.08 * facing,
        sa,
        ca,
        colTop,
        colBot,
        isSpine || isJawEdge ? DRONE_PALETTE.pureWhite : DRONE_PALETTE.silverIce
      );
      w.add(
        p[0],
        p[1],
        p[2],
        shaded.rgb,
        contourFlag ? 1.18 : 0.96,
        6,
        2,
        contourFlag || shaded.isContour
      );
    }
  }

  // 2) Continuous glowing dorsal crest, jaw, and ventral belly contour ribbons (unified kind=6 S-wave)
  const dorsalPts: Vec3[] = [];
  const ventralPts: Vec3[] = [];
  for (let i = 0; i <= 32; i++) {
    const u = i / 32;
    const sec = sampleHumpbackCrossSection(u);
    dorsalPts.push(wp(sec.x, sec.yC + sec.topH, 0));
    ventralPts.push(wp(sec.x, sec.yC - sec.botH, 0));
  }
  w.sampleCurve(dorsalPts, Math.floor(totalPoints * 0.045), 0.04 * scale, DRONE_PALETTE.pureWhite, DRONE_PALETTE.deepCyan, rng, 1.24, 6, false, 2, 1);
  w.sampleCurve(ventralPts, Math.floor(totalPoints * 0.035), 0.05 * scale, DRONE_PALETTE.silverIce, DRONE_PALETTE.deepCyan, rng, 1.16, 6, false, 2, 1);

  // 3) Characteristic LONG sweeping flat paddle-shaped humpback pectoral flippers (true lofted airfoil!)
  const flipPtsBudget = Math.floor(totalPoints * 0.14);
  for (const side of [-1, 1]) {
    const spans = 18;
    const chord = Math.max(6, Math.floor(flipPtsBudget / (2 * spans)));
    for (let s = 0; s < spans; s++) {
      const t = s / (spans - 1);
      // Humpback flippers sweep dramatically downward, outward & backward (~1/3 body length!)
      const fx = 1.45 - t * 2.55 - t * t * 0.42;
      const fy = -0.32 - Math.sin(t * Math.PI * 0.58) * 1.15 - t * 0.42;
      const fz = side * (0.76 + t * 2.75);
      const bladeW = 0.24 + Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.52 * (1 - t * 0.35);
      for (let c = 0; c < chord; c++) {
        const v = chord === 1 ? 0 : c / (chord - 1) - 0.5;
        const isEdge = c === 0 || c === chord - 1;
        // Scalloped tubercles along leading edge
        const scallop = c === 0 ? Math.sin(t * Math.PI * 7.0) * 0.09 : 0;
        const p = wp(fx - v * bladeW + scallop, fy - Math.abs(v) * 0.06, fz);
        const col = isEdge
          ? mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.deepCyan, t * 0.35)
          : mixRgb(DRONE_PALETTE.deepCyan, DRONE_PALETTE.whaleBlue, Math.abs(v) * 0.9);
        w.add(p[0], p[1], p[2], col, isEdge ? 1.2 : 0.98, 6, 2, isEdge ? 1 : 0);
      }
    }
  }

  // 4) Broad graceful crescent horizontal tail flukes (connected lofted wing + trailing notch)
  const flukePtsBudget = Math.floor(totalPoints * 0.14);
  for (const side of [-1, 1]) {
    const spans = 16;
    const chord = Math.max(6, Math.floor(flukePtsBudget / (2 * spans)));
    for (let s = 0; s < spans; s++) {
      const t = s / (spans - 1);
      const leadX = -3.45 - Math.pow(t, 1.05) * 1.35;
      const sweepY = -0.32 + Math.sin(t * Math.PI * 0.6) * 0.36 + t * 0.28;
      const fz = side * (0.04 + t * 2.25);
      const bladeW = (1.0 - Math.pow(t, 1.45)) * 0.88 + 0.14;
      for (let c = 0; c < chord; c++) {
        const v = chord === 1 ? 0 : c / (chord - 1);
        const isEdge = c === 0 || c === chord - 1 || s === spans - 1;
        const notch = t < 0.15 ? 0.16 * (1 - t / 0.15) : 0;
        const p = wp(leadX - v * bladeW + notch, sweepY - v * 0.05, fz);
        const col = isEdge
          ? mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.silverIce, 0.25)
          : mixRgb(DRONE_PALETTE.deepCyan, DRONE_PALETTE.whaleBlue, v * 0.72);
        w.add(p[0], p[1], p[2], col, isEdge ? 1.18 : 0.96, 6, 2, isEdge ? 1 : 0);
      }
    }
  }

  // 5) Crisp rostrum head tubercles + subtle bioluminescent eyes (ride kind=6 wave)
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const side = i % 2 === 0 ? 1 : -1;
    const p = wp(3.15 - t * 1.15, 0.12 + Math.sin(t * 2.4) * 0.08, side * (0.28 + t * 0.56));
    w.add(p[0], p[1], p[2], DRONE_PALETTE.pureWhite, 1.25, 6, 2, 1);
  }
  for (const side of [-1, 1]) {
    const ep = wp(2.15, 0.05, side * 0.82);
    for (let e = 0; e < 8; e++) {
      w.add(ep[0] + (rng() - 0.5) * 0.04, ep[1] + (rng() - 0.5) * 0.04, ep[2] + (rng() - 0.5) * 0.04, DRONE_PALETTE.pureWhite, 1.45, 6, 2, 1);
    }
  }

  // 6) Tight delicate stardust wake hugging the lower silhouette (never obscuring anatomy)
  const wakePts = Math.floor(totalPoints * 0.05);
  const wakeCurve: Vec3[] = [];
  for (let i = 0; i <= 18; i++) {
    const u = i / 18;
    const sec = sampleHumpbackCrossSection(u);
    wakeCurve.push(wp(sec.x - 0.25, sec.yC - sec.botH - 0.35 - Math.sin(u * Math.PI) * 0.22, Math.sin(u * 4.5) * 0.28));
  }
  w.sampleCurve(wakeCurve, wakePts, 0.28 * scale, DRONE_PALETTE.deepCyan, DRONE_PALETTE.pureWhite, rng, 0.86, 2, true, 1, 0);
}

/**
 * High-readability side-profile fluffy sheep with crisp pure-white scalloped wool cloud,
 * separated warm-gold/amber face & muzzle, droopy ears, bob tail, and four walking legs
 * designed to pop unmistakably against the golden arch rails underneath.
 */
function addFluffySheep3D(
  w: DroneWriter,
  cx: number,
  cy: number,
  cz: number,
  scale: number,
  facing: 1 | -1,
  points: number,
  tint: RGB,
  rng: () => number,
  kind = 1,
  layer = 2
): void {
  const fx = (lx: number) => cx + lx * scale * facing;
  const fy = (ly: number) => cy + ly * scale;
  const fz = (lz: number) => cz + lz * scale;

  // High figure-ground separation: crisp cool white/silver fleece vs muted warm-amber face & legs
  const fleeceTop: RGB = mixRgb(DRONE_PALETTE.pureWhite, DRONE_PALETTE.silverIce, 0.12);
  const fleeceBot: RGB = mixRgb(DRONE_PALETTE.silverIce, tint, 0.18);
  const faceCol: RGB = [0.68, 0.56, 0.36];
  const legCol: RGB = [0.74, 0.60, 0.38];

  // 1) Sculpted plump fluffy fleece cloud (scalloped puffs + crisp bright wool silhouette outline)
  const fleecePts = Math.floor(points * 0.48);
  w.sampleEllipsoid(fx(-0.04), fy(0.08), fz(0), 0.58 * scale, 0.42 * scale, 0.36 * scale, Math.floor(fleecePts * 0.36), fleeceTop, fleeceBot, rng, 1.0, kind, 0.90, 0.04 * facing, layer, 0);
  w.sampleEllipsoid(fx(0.32), fy(0.16), fz(0), 0.34 * scale, 0.33 * scale, 0.32 * scale, Math.floor(fleecePts * 0.22), fleeceTop, fleeceBot, rng, 1.02, kind, 0.92, 0, layer, 0);
  w.sampleEllipsoid(fx(-0.40), fy(0.10), fz(0), 0.36 * scale, 0.34 * scale, 0.32 * scale, Math.floor(fleecePts * 0.22), fleeceTop, fleeceBot, rng, 1.0, kind, 0.92, 0, layer, 0);
  w.sampleEllipsoid(fx(-0.02), fy(0.28), fz(0), 0.36 * scale, 0.26 * scale, 0.28 * scale, Math.floor(fleecePts * 0.20), fleeceTop, fleeceBot, rng, 1.02, kind, 0.92, 0, layer, 0);

  // Crisp scalloped cloud outline ring on front & back so the wool silhouette reads instantly
  const puffOutline: Vec3[] = [];
  const segs = 28;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const scallop = 1.0 + 0.08 * Math.abs(Math.sin(a * 4.5));
    const rx = Math.cos(a) * 0.68 * scallop - 0.04;
    const ry = Math.sin(a) * 0.44 * scallop + 0.10;
    puffOutline.push([fx(rx), fy(ry), fz(0.18)]);
  }
  w.sampleCurve(puffOutline, Math.max(24, Math.floor(points * 0.14)), 0.025 * scale, DRONE_PALETTE.pureWhite, fleeceTop, rng, 1.18, kind, false, layer, 1);

  // Cute fluffy wool crown tuft right on forehead (iconic sheep signature!)
  w.sampleEllipsoid(fx(0.68), fy(0.62), fz(0), 0.18 * scale, 0.14 * scale, 0.15 * scale, Math.max(12, Math.floor(points * 0.04)), DRONE_PALETTE.pureWhite, fleeceBot, rng, 1.10, kind, 0.92, 0, layer, 1);

  // 2) Distinctly separated arched neck + forward-tilted elongated sheep face/muzzle
  w.sampleTube(
    [fx(0.46), fy(0.20), fz(0)],
    [fx(0.68), fy(0.48), fz(0)],
    0.15 * scale,
    0.12 * scale,
    Math.max(12, Math.floor(points * 0.05)),
    fleeceTop,
    fleeceBot,
    rng,
    0.96,
    kind,
    layer,
    0
  );
  // Head & tapered muzzle angled slightly forward so profile reads unmistakably as a sheep
  w.sampleTube(
    [fx(0.68), fy(0.50), fz(0)],
    [fx(1.06), fy(0.32), fz(0)],
    0.17 * scale,
    0.09 * scale,
    Math.max(24, Math.floor(points * 0.09)),
    faceCol,
    DRONE_PALETTE.champagneGold,
    rng,
    1.04,
    kind,
    layer,
    1
  );
  // Classic droopy wide sheep ears
  for (const side of [-1, 1]) {
    w.sampleTube(
      [fx(0.68), fy(0.54), fz(side * 0.12)],
      [fx(0.50), fy(0.30), fz(side * 0.28)],
      0.06 * scale,
      0.025 * scale,
      Math.max(8, Math.floor(points * 0.025)),
      faceCol,
      DRONE_PALETTE.champagneGold,
      rng,
      0.96,
      kind,
      layer,
      1
    );
  }
  // Small fluffy dangling sheep tail
  w.sampleTube(
    [fx(-0.68), fy(0.06), fz(0)],
    [fx(-0.88), fy(-0.16), fz(0)],
    0.09 * scale,
    0.045 * scale,
    Math.max(8, Math.floor(points * 0.025)),
    DRONE_PALETTE.pureWhite,
    fleeceBot,
    rng,
    0.98,
    kind,
    layer,
    1
  );

  // 3) Four cleanly separated striding legs with clear gap under belly & hooves
  const legPts = Math.max(12, Math.floor(points * 0.038));
  const legSpecs: Array<[Vec3, Vec3]> = [
    [[fx(0.34), fy(-0.22), fz(0.15)], [fx(0.50), fy(-0.84), fz(0.15)]],
    [[fx(0.22), fy(-0.22), fz(-0.15)], [fx(0.12), fy(-0.84), fz(-0.15)]],
    [[fx(-0.34), fy(-0.22), fz(0.15)], [fx(-0.20), fy(-0.84), fz(0.15)]],
    [[fx(-0.46), fy(-0.22), fz(-0.15)], [fx(-0.64), fy(-0.84), fz(-0.15)]],
  ];
  for (const [top, bot] of legSpecs) {
    w.sampleTube(top, bot, 0.065 * scale, 0.045 * scale, legPts, legCol, DRONE_PALETTE.champagneGold, rng, 0.96, kind, layer, 1);
  }
}

const DIGIT_STROKES: Readonly<Record<string, Vec3[][]>> = {
  '2': [
    [
      [-0.42, 0.62, 0], [-0.26, 0.90, 0], [0.06, 0.96, 0], [0.34, 0.84, 0],
      [0.42, 0.52, 0], [0.28, 0.16, 0], [-0.08, -0.28, 0], [-0.46, -0.92, 0],
      [0.46, -0.92, 0],
    ],
  ],
  '0': [
    [
      [0, 0.96, 0], [0.30, 0.84, 0], [0.44, 0.44, 0], [0.46, 0, 0],
      [0.44, -0.44, 0], [0.30, -0.84, 0], [0, -0.96, 0], [-0.30, -0.84, 0],
      [-0.44, -0.44, 0], [-0.46, 0, 0], [-0.44, 0.44, 0], [-0.30, 0.84, 0],
      [0, 0.96, 0],
    ],
  ],
  '7': [
    [
      [-0.46, 0.92, 0], [0.46, 0.92, 0], [0.20, 0.40, 0], [-0.06, -0.22, 0], [-0.26, -0.94, 0],
    ],
  ],
};

function addDigits2027_3D(w: DroneWriter, cy: number, totalPoints: number, rng: () => number): void {
  const chars = ['2', '0', '2', '7'];
  const spacing = 3.55;
  const startX = -((chars.length - 1) * spacing) / 2;
  const scaleX = 2.85;
  const scaleY = 2.65;
  const depthHalf = 0.88; // Deep 3D sculptural extrusion (1.76 world units thick)
  const strokeHalfW = 0.30;
  const perChar = Math.floor(totalPoints / chars.length);

  for (let cIdx = 0; cIdx < chars.length; cIdx++) {
    const ch = chars[cIdx];
    const strokes = DIGIT_STROKES[ch];
    const ox = startX + cIdx * spacing;

    for (const stroke of strokes) {
      // Precompute cumulative arc length in world XY
      const pts2D: Array<[number, number]> = stroke.map(([x, y]) => [ox + x * scaleX, cy + y * scaleY]);
      const segLen: number[] = [0];
      let totalLen = 0;
      for (let i = 1; i < pts2D.length; i++) {
        const dx = pts2D[i][0] - pts2D[i - 1][0];
        const dy = pts2D[i][1] - pts2D[i - 1][1];
        totalLen += Math.sqrt(dx * dx + dy * dy);
        segLen.push(totalLen);
      }
      if (totalLen < 1e-4) continue;

      const sampleAt = (u: number): { x: number; y: number; nx: number; ny: number } => {
        const target = clamp(u, 0, 1) * totalLen;
        let s = 0;
        while (s < pts2D.length - 2 && segLen[s + 1] < target) s++;
        const span = Math.max(1e-5, segLen[s + 1] - segLen[s]);
        const lt = clamp((target - segLen[s]) / span, 0, 1);
        const x0 = pts2D[s][0];
        const y0 = pts2D[s][1];
        const x1 = pts2D[s + 1][0];
        const y1 = pts2D[s + 1][1];
        const dx = x1 - x0;
        const dy = y1 - y0;
        const dl = Math.sqrt(dx * dx + dy * dy) || 1;
        return {
          x: x0 + dx * lt,
          y: y0 + dy * lt,
          nx: -dy / dl,
          ny: dx / dl,
        };
      };

      // 1) Front & Back solid faces (structured 3-track lattice across stroke width)
      const faceSteps = Math.max(28, Math.floor(perChar * 0.14));
      for (let i = 0; i <= faceSteps; i++) {
        const u = i / faceSteps;
        const pt = sampleAt(u);
        for (const wFrac of [-1.0, -0.35, 0.35, 1.0]) {
          const isRim = Math.abs(wFrac) > 0.8;
          const px = pt.x + pt.nx * strokeHalfW * wFrac;
          const py = pt.y + pt.ny * strokeHalfW * wFrac;

          // Front face: vivid crimson/vermilion body + crisp gold-white bevel contour
          const frontCol = isRim
            ? mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.pureWhite, 0.35)
            : mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.crimson, 0.38 + (1 - u) * 0.25);
          w.add(px, py, depthHalf, frontCol, isRim ? 1.16 : 0.96, isRim ? 2 : 4, 2, isRim ? 1 : 0);

          // Back face: deeper crimson bevel for full 360-degree solidity
          const backCol = isRim
            ? mixRgb(DRONE_PALETTE.warmAmber, DRONE_PALETTE.vermilion, 0.45)
            : mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, 0.2);
          w.add(px, py, -depthHalf, backCol, isRim ? 1.02 : 0.88, 0, 1, isRim ? 1 : 0);
        }
      }

      // 2) Full 3D extruded side walls (+normal and -normal edges across Z depth)
      const wallSteps = Math.max(24, Math.floor(perChar * 0.08));
      const zLayers = 5;
      for (let i = 0; i <= wallSteps; i++) {
        const u = i / wallSteps;
        const pt = sampleAt(u);
        for (const side of [-1, 1]) {
          const wx = pt.x + pt.nx * strokeHalfW * side;
          const wy = pt.y + pt.ny * strokeHalfW * side;
          for (let zl = 1; zl < zLayers; zl++) {
            const zf = zl / zLayers; // 0..1 back->front
            const wz = -depthHalf + zf * (depthHalf * 2);
            const wallCol = mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.warmAmber, zf * 0.82);
            const shaded = shadeNormalRgb(pt.nx * side, pt.ny * side, (zf - 0.5) * 0.5, wallCol, DRONE_PALETTE.crimson, DRONE_PALETTE.champagneGold);
            w.add(wx, wy, wz, shaded.rgb, 0.92 + rng() * 0.08, 4, 2, zl === zLayers - 1 ? 1 : 0);
          }
        }
      }
    }
  }
}

function addFireworkBurst3D(
  w: DroneWriter,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  rays: number,
  ptsPerRay: number,
  colInner: RGB,
  colOuter: RGB,
  rng: () => number,
  kind = 4
): void {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let r = 0; r < rays; r++) {
    const fy = 1 - ((r + 0.5) / rays) * 2;
    const radAtY = Math.sqrt(Math.max(0, 1 - fy * fy));
    const th = golden * r;
    const dx = Math.cos(th) * radAtY;
    const dy = fy;
    const dz = Math.sin(th) * radAtY;
    for (let k = 1; k <= ptsPerRay; k++) {
      const u = k / ptsPerRay;
      const dist = radius * Math.pow(u, 0.85);

      const droop = -u * u * radius * 0.28;
      w.add(
        cx + dx * dist + (rng() - 0.5) * 0.04,
        cy + dy * dist + droop + (rng() - 0.5) * 0.04,
        cz + dz * dist + (rng() - 0.5) * 0.04,
        mixRgb(colInner, colOuter, u),
        k === ptsPerRay ? 1.28 : 0.84 + u * 0.3,
        kind,
        2,
        k === ptsPerRay ? 1 : 0
      );
    }
  }
}

function addWaveCliff3D(
  w: DroneWriter,
  totalPoints: number,
  intensity = 1.0,
  rng: () => number,
  layer = 0,
  shiftX = 0,
  spanWidth = 24.5
): void {
  // Dual-shell 3D volumetric cliff: front curling face (70%) + structural back slope (30%)
  // with crisp drone-matrix alignment so side and orbit angles show real sculptural depth.
  const frontBudget = Math.floor(totalPoints * 0.72);
  const backBudget = Math.max(0, totalPoints - frontBudget);

  const rows = 38;
  const cols = Math.max(12, Math.floor(frontBudget / rows));
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / Math.max(1, cols - 1);
      const x = (u - 0.5) * spanWidth + shiftX;

      const archEnv = Math.sin(u * Math.PI);
      const ridgeH =
        (2.4 + archEnv * 6.8 + Math.sin(u * 13.0) * 1.15 + Math.cos(u * 7.2 - 0.6) * 1.4) * intensity;
      const curlForward = Math.pow(v, 2.0) * 3.2 * archEnv;
      const y = ACT4_DECK_Y + 0.1 + v * ridgeH - Math.pow(Math.max(0, v - 0.78), 1.6) * 2.1;
      const z = -2.8 + curlForward + Math.sin(u * 11 + v * 5) * 0.45;
      let col = mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, v * 0.8 + Math.sin(u * 9) * 0.2);
      let ptLayer = layer;
      let isContour = 0;
      if (v > 0.86) {
        col = mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, (v - 0.86) / 0.14);
        ptLayer = Math.max(layer, 1);
        isContour = 1;
      } else if (v > 0.64 && (c + r) % 4 === 0) {
        col = DRONE_PALETTE.warmAmber;
      } else if (v < 0.18) {
        col = mixRgb(DRONE_PALETTE.whaleBlue, DRONE_PALETTE.crimson, v / 0.18);
      }
      w.add(
        x + (rng() - 0.5) * 0.05,
        y + (rng() - 0.5) * 0.04,
        z + (rng() - 0.5) * 0.06,
        col,
        v > 0.88 ? 1.08 : 0.88 + rng() * 0.12,
        v > 0.88 ? 2 : 1,
        ptLayer,
        isContour
      );
    }
  }

  // Back structural slope so side/orbit views see a real 3D cliff volume
  const bRows = 18;
  const bCols = Math.max(10, Math.floor(backBudget / bRows));
  for (let r = 0; r < bRows; r++) {
    const v = r / (bRows - 1);
    for (let c = 0; c < bCols; c++) {
      const u = c / Math.max(1, bCols - 1);
      const x = (u - 0.5) * spanWidth + shiftX;
      const archEnv = Math.sin(u * Math.PI);
      const ridgeH =
        (2.4 + archEnv * 6.8 + Math.sin(u * 13.0) * 1.15 + Math.cos(u * 7.2 - 0.6) * 1.4) * intensity;
      const y = ACT4_DECK_Y + 0.1 + v * ridgeH * 0.94;
      const z = -2.8 - (1.0 - v) * (2.6 * archEnv + 0.9) + Math.sin(u * 8) * 0.3;
      const col = mixRgb([0.52, 0.06, 0.10], DRONE_PALETTE.crimson, v * 0.85);
      w.add(
        x + (rng() - 0.5) * 0.06,
        y + (rng() - 0.5) * 0.05,
        z + (rng() - 0.5) * 0.06,
        col,
        0.82,
        0,
        0,
        0
      );
    }
  }
}

/**
 * Towering, sheer vertical crimson cliff wall plunging straight into the sea
 * (used for Cut 02, Cut 05, Cut 06, Cut 07 so the wall feels truly insurmountable).
 */
/**
 * Shared Seven Sisters coastal-cliff geological relief sampler.
 * Produces undulating dome headlands separated by recessed vertical gullies,
 * crisp horizontal sedimentary strata bands, and a concave sea-level talus slope
 * so cliffs read as monumental sculpted rock rather than a flat dotted sheet.
 */
function sampleSevenSistersGeology(u: number, v: number, sistersCount: number): {
  headlandLift: number;
  buttressZ: number;
  convexity: number;
  strataBand: number;
  fissure: number;
  talusFlare: number;
} {
  // Smooth asymmetric undulating crests like the iconic Seven Sisters chalk cliffs
  const phase = u * Math.PI * sistersCount;
  const primaryWave = Math.sin(phase - 0.35);
  const secondaryWave = Math.sin(phase * 2.0 + 0.85) * 0.24;
  const headlandLift = 0.78 + 0.19 * Math.abs(primaryWave) + 0.07 * secondaryWave;

  // Deep protruding vertical buttresses alternating with dark recessed gullies
  const buttressRaw = Math.sin(phase * 1.0 - 0.15) * 0.72 + Math.cos(phase * 2.3 + 0.4) * 0.28;
  const buttressSharp = Math.sign(buttressRaw) * Math.pow(Math.abs(buttressRaw), 0.72);
  const buttressZ = buttressSharp * 1.85;

  // Approximate horizontal convexity/lighting (highlights protrude forward toward camera)
  const convexity = Math.max(0, Math.min(1, 0.5 + buttressSharp * 0.48));

  // Crisp horizontal sedimentary strata bands running continuously along the cliff
  const strataWave = Math.cos(v * 32.0 + buttressSharp * 1.2) * 0.65 + Math.cos(v * 68.0) * 0.35;
  const strataBand = strataWave > 0.42 ? 1.0 : strataWave > 0.05 ? 0.45 : 0.0;

  // Subtle vertical fracture seams aligned with gullies
  const fissure = Math.abs(Math.sin(phase * 2.0 + v * 3.5)) < 0.09 ? 1.0 : 0.0;

  // Concave scree/talus flare near sea level (v < 0.18)
  const talusFlare = v < 0.18 ? Math.pow(1 - v / 0.18, 1.8) * 1.35 : 0;

  return { headlandLift, buttressZ, convexity, strataBand, fissure, talusFlare };
}

/**
 * Towering sheer vertical Seven Sisters cliff wall rising straight past the frame
 * (Cut 02, Cut 05, Cut 06, Cut 07 so the wall feels genuinely insurmountable).
 */
function addSheerCliffWall3D(
  w: DroneWriter,
  totalPoints: number,
  xLeft: number,
  xRight: number,
  topY: number,
  baseZ: number,
  rng: () => number,
  layer = 0
): void {
  const faceBudget = Math.floor(totalPoints * 0.62);
  const sideBudget = Math.floor(totalPoints * 0.20);
  const ridgeBudget = Math.max(120, totalPoints - faceBudget - sideBudget);
  const sistersCount = 3.2;

  // 1) Main sheer stratified vertical face with density-biased chiaroscuro
  const rows = 36;
  const cols = Math.max(18, Math.floor(faceBudget / rows));
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / Math.max(1, cols - 1);
      const geo = sampleSevenSistersGeology(u, v, sistersCount);

      // Slight vertical gully sparseness to carve deep architectural shadows without extra drones
      const isDeepGully = geo.convexity < 0.28 && geo.strataBand < 0.5 && v > 0.12 && v < 0.90;
      if (isDeepGully && (r + c) % 2 === 0) continue;

      const edgeLip = Math.pow(1 - u, 2.4) * (0.48 * Math.sin(v * 8.2 + 0.3) + v * 0.72);
      const topCrest =
        topY * (0.86 + 0.16 * geo.headlandLift) -
        (u < 0.06 ? (0.06 - u) * 5.2 : 0);
      const y = ACT4_SEA_Y + 0.05 + v * (topCrest - ACT4_SEA_Y);
      const x = xLeft + u * (xRight - xLeft) - edgeLip * 0.52;
      const z = baseZ + geo.buttressZ * 0.72 + geo.talusFlare + geo.strataBand * 0.16 + (1 - u) * 0.85;

      const isLeftEdge = u < 0.055;
      const isCrest = v > 0.935;
      const isStrataEdge = geo.strataBand > 0.85 && v > 0.14;
      const isButtressRib = geo.convexity > 0.80 && !geo.fissure;

      let col: RGB;
      let isContour = 0;
      let pLayer = layer;
      if (isCrest) {
        col = mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, 0.58 + (v - 0.935) * 4.5);
        isContour = 1;
        pLayer = Math.max(layer, 1);
      } else if (isLeftEdge || isButtressRib) {
        col = mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, 0.55 + geo.convexity * 0.45);
        isContour = isLeftEdge || r % 2 === 0 ? 1 : 0;
        pLayer = isLeftEdge ? Math.max(layer, 1) : layer;
      } else if (isStrataEdge) {
        col = mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.warmAmber, 0.24 * geo.convexity);
        isContour = c % 2 === 0 ? 1 : 0;
      } else {
        const shade = 0.18 + geo.convexity * 0.52 + v * 0.26;
        col = mixRgb([0.30, 0.02, 0.048], DRONE_PALETTE.crimson, Math.min(1, shade));
      }

      w.add(
        x + (rng() - 0.5) * 0.045,
        y + (rng() - 0.5) * 0.035,
        z + (rng() - 0.5) * 0.045,
        col,
        isContour ? 1.18 : 0.90,
        0,
        pLayer,
        isContour
      );
    }
  }

  // 2) Crisp undulating Seven Sisters plateau crest & overhang lip ribbon
  const crestPts: Vec3[] = [];
  for (let i = 0; i <= 30; i++) {
    const u = i / 30;
    const geo = sampleSevenSistersGeology(u, 1.0, sistersCount);
    const topCrest = topY * (0.86 + 0.16 * geo.headlandLift) - (u < 0.06 ? (0.06 - u) * 5.2 : 0);
    crestPts.push([xLeft + u * (xRight - xLeft), topCrest, baseZ + geo.buttressZ * 0.72 + (1 - u) * 0.85 + 0.18]);
  }
  w.sampleCurve(crestPts, Math.floor(ridgeBudget * 0.45), 0.05, DRONE_PALETTE.champagneGold, DRONE_PALETTE.vermilion, rng, 1.24, 0, false, Math.max(layer, 1), 1);

  // 3) Concave sea-level talus shoreline edge anchoring the wall firmly into the water
  const basePts: Vec3[] = [];
  for (let i = 0; i <= 26; i++) {
    const u = i / 26;
    const geo = sampleSevenSistersGeology(u, 0.0, sistersCount);
    basePts.push([xLeft + u * (xRight - xLeft), ACT4_SEA_Y + 0.16, baseZ + geo.buttressZ * 0.72 + 1.35 + (1 - u) * 0.85]);
  }
  w.sampleCurve(basePts, Math.floor(ridgeBudget * 0.30), 0.08, DRONE_PALETTE.vermilion, DRONE_PALETTE.crimson, rng, 1.08, 0, false, layer, 1);

  // 4) Pronounced vertical headland buttress rib contours for instant 3D depth reading
  const ribUs = [0.02, 0.24, 0.56, 0.86];
  const perRib = Math.max(20, Math.floor((ridgeBudget * 0.25) / ribUs.length));
  for (const ru of ribUs) {
    const rPts: Vec3[] = [];
    for (let k = 0; k <= 12; k++) {
      const v = k / 12;
      const geo = sampleSevenSistersGeology(ru, v, sistersCount);
      const topCrest = topY * (0.86 + 0.16 * geo.headlandLift);
      rPts.push([
        xLeft + ru * (xRight - xLeft) - (1 - ru) * 0.22 * v,
        ACT4_SEA_Y + 0.08 + v * (topCrest - ACT4_SEA_Y),
        baseZ + geo.buttressZ * 0.72 + geo.talusFlare + (1 - ru) * 0.85 + 0.22,
      ]);
    }
    w.sampleCurve(rPts, perRib, 0.04, DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, rng, 1.16, 0, false, Math.max(layer, 1), 1);
  }

  // 5) Deep vertical left side-wall turning back into Z for real 3D rock slab mass
  const sRows = 26;
  const sCols = Math.max(8, Math.floor(sideBudget / sRows));
  for (let r = 0; r < sRows; r++) {
    const v = r / (sRows - 1);
    const y = ACT4_SEA_Y + 0.05 + v * (topY - 0.35 - ACT4_SEA_Y);
    const strata = Math.cos(v * 30.0) > 0.45 ? 1 : 0;
    for (let c = 0; c < sCols; c++) {
      const wU = c / Math.max(1, sCols - 1);
      const z = baseZ + 0.85 - wU * 4.8;
      const x = xLeft - Math.sin(v * 6.5) * 0.22 + wU * 0.42;
      const col = strata
        ? mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.warmAmber, (1 - wU) * 0.45)
        : mixRgb(DRONE_PALETTE.vermilion, [0.32, 0.02, 0.05], wU * 0.82);
      w.add(x, y, z, col, wU < 0.16 || strata ? 1.1 : 0.86, 0, layer, wU < 0.14 ? 1 : 0);
    }
  }
}

/**
 * Irworobongdo (일월오봉도) five-peak silhouette sampler:
 * tall central sovereign peak flanked by two symmetrical stepped pairs with crisp V-valleys.
 */
function sampleIrworobongPeakY(u: number, maxPeakY: number): { y: number; ridgeMix: number; peakIdx: number } {
  const peaks: Array<[number, number, number]> = [
    [0.16, 0.72, 0.14], // outer left peak
    [0.33, 0.86, 0.135], // inner left peak
    [0.50, 1.00, 0.145], // central sovereign peak
    [0.67, 0.86, 0.135], // inner right peak
    [0.84, 0.72, 0.14], // outer right peak
  ];
  let best = 0;
  let bestIdx = 2;
  for (let i = 0; i < peaks.length; i++) {
    const [cu, h, w] = peaks[i];
    const d = Math.abs(u - cu) / w;
    // Rounded-crown traditional Joseon screen peak contour (sharp dramatic flanks, graceful summit)
    const lobe = Math.pow(Math.max(0, 1 - d * 0.92), 0.72);
    const crown = Math.exp(-d * d * 2.15);
    const val = h * Math.max(lobe * 0.94, crown);
    if (val > best) {
      best = val;
      bestIdx = i;
    }
  }
  const baseFloor = 0.22 + 0.12 * Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
  const env = Math.max(baseFloor, best);
  return {
    y: ACT4_SEA_Y + (maxPeakY - ACT4_SEA_Y) * env,
    ridgeMix: Math.min(1, best),
    peakIdx: bestIdx,
  };
}

/**
 * Colossal full-width crimson mountain range inspired by Irworobongdo (일월오봉도) +
 * Seven Sisters geological strata: 5 crisp layered crimson-gold peaks above rhythmic
 * undulating wave-scroll rock terrace bands at the foot of the range.
 */
function addColossalCliffRange3D(
  w: DroneWriter,
  totalPoints: number,
  maxPeakY: number,
  rng: () => number
): void {
  const faceBudget = Math.floor(totalPoints * 0.60);
  const waveBaseBudget = Math.floor(totalPoints * 0.22);
  const crestBudget = Math.max(240, totalPoints - faceBudget - waveBaseBudget);
  const rows = 36;
  const cols = Math.max(28, Math.floor(faceBudget / rows));
  const spanW = 35.0;
  const sistersCount = 5.0;

  // 1) Five-peak mineral-red mountain face with dramatic internal fold ribs & gold-vermilion strata
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / Math.max(1, cols - 1);
      const peak = sampleIrworobongPeakY(u, maxPeakY);
      const geo = sampleSevenSistersGeology(u, v, sistersCount);

      // Keep crisp sculptural V-shadow folds inside the lower flanks
      const inShadow = geo.convexity < 0.28 && geo.strataBand < 0.42 && v > 0.20 && v < 0.88;
      if (inShadow && (r + c) % 2 === 0) continue;

      const x = (u - 0.5) * spanW;
      const y = ACT4_SEA_Y + 0.12 + v * (peak.y - ACT4_SEA_Y);
      // Center peak sits slightly forward, outer peaks recede like a folding 5-panel screen
      const screenDepth = -0.85 * Math.abs(u - 0.5) * 2.0;
      const peakArch = Math.sin(v * Math.PI * 0.5) * (0.45 + 0.55 * peak.ridgeMix);
      const z = -5.65 + screenDepth + geo.buttressZ * 0.95 + geo.strataBand * 0.22 + peakArch * 0.95;

      // Concentric traditional contour shading curves hugging each peak silhouette
      const foldBand = 0.5 + 0.5 * Math.sin(v * 20.0 + peak.ridgeMix * 6.5 - Math.abs((u - 0.5) * 10.0));
      const isCrest = v > 0.91;
      const isPeakRib = foldBand > 0.88 && v > 0.24 && peak.ridgeMix > 0.35;
      const isButtress = geo.convexity > 0.78 && !geo.fissure;

      let col: RGB;
      let isContour = 0;
      let pLayer = 0;
      if (isCrest) {
        col = mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, 0.62);
        isContour = 1;
        pLayer = 2;
      } else if (isPeakRib) {
        col = mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, 0.36 + v * 0.22);
        isContour = r % 2 === 0 ? 1 : 0;
        pLayer = 1;
      } else if (isButtress) {
        col = mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.warmAmber, 0.30 + geo.convexity * 0.22);
        pLayer = 1;
      } else {
        const shade = 0.16 + geo.convexity * 0.44 + v * 0.32 + foldBand * 0.12;
        col = mixRgb([0.26, 0.018, 0.04], DRONE_PALETTE.crimson, Math.min(1, shade));
      }

      w.add(
        x + (rng() - 0.5) * 0.05,
        y + (rng() - 0.5) * 0.04,
        z + (rng() - 0.5) * 0.055,
        col,
        isCrest ? 1.22 : isPeakRib ? 1.08 : 0.90,
        0,
        pLayer,
        isContour
      );
    }
  }

  // 2) 일월오봉도 산맥 밑 질감: 5 overlapping tiers of rhythmic billowing wave-crest & rock-terrace scrolls!
  const tiers = 5;
  const archesPerTier = 9;
  const perTier = Math.max(120, Math.floor(waveBaseBudget / tiers));
  for (let t = 0; t < tiers; t++) {
    const tv = t / (tiers - 1); // 0 = water's edge, 1 = upper foothill terrace
    const baseY = ACT4_SEA_Y + 0.18 + tv * 2.55;
    const baseZ = -3.75 - tv * 1.15;
    const tierAmp = 0.58 + (1 - tv) * 0.36;
    const phaseShift = (t % 2) * 0.5;
    const ptsPerArch = Math.max(10, Math.floor(perTier / archesPerTier));

    for (let a = 0; a < archesPerTier; a++) {
      const aU0 = Math.max(0, (a - 0.18 + phaseShift * 0.5) / archesPerTier);
      const aU1 = Math.min(1, (a + 1.18 + phaseShift * 0.5) / archesPerTier);
      const archPts: Vec3[] = [];
      for (let k = 0; k <= 8; k++) {
        const s = k / 8;
        const u = aU0 + s * (aU1 - aU0);
        const x = (u - 0.5) * spanW;
        // Rolling crescent-wave crest with curled tips like traditional Irworobongdo sea-wave scrolls
        const waveArch = Math.pow(Math.sin(s * Math.PI), 0.78) * tierAmp;
        const swell = Math.sin(u * Math.PI * 5.0 + t * 0.9) * 0.22;
        const z = baseZ + Math.sin(s * Math.PI) * 0.38;
        archPts.push([x, baseY + waveArch + swell, z]);
      }
      const cEdge = t === 0
        ? DRONE_PALETTE.pureWhite
        : mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.vermilion, tv * 0.62);
      const cFill = mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, 0.35 + (1 - tv) * 0.35);
      w.sampleCurve(archPts, ptsPerArch, 0.045, cEdge, cFill, rng, t < 2 ? 1.14 : 1.04, 0, false, t < 2 ? 2 : 1, 1);
    }
  }

  // 3) Luminous continuous gold-vermilion 5-peak crestline ribbon
  const crestPts: Vec3[] = [];
  for (let i = 0; i <= 72; i++) {
    const u = i / 72;
    const peak = sampleIrworobongPeakY(u, maxPeakY);
    const geo = sampleSevenSistersGeology(u, 1.0, sistersCount);
    const screenDepth = -0.85 * Math.abs(u - 0.5) * 2.0;
    crestPts.push([(u - 0.5) * spanW, peak.y, -4.7 + screenDepth + geo.buttressZ * 0.95]);
  }
  w.sampleCurve(crestPts, crestBudget, 0.055, DRONE_PALETTE.champagneGold, DRONE_PALETTE.vermilion, rng, 1.24, 0, false, 2, 1);
}

/**
 * Left-side stepped Seven Sisters headland supporting the sheep & goat in Cut 06 & Cut 07,
 * matching the geological language of the colossal right-side sheer cliff.
 */
function addRockyCliff3D(
  w: DroneWriter,
  totalPoints: number,
  topX: number,
  topY: number,
  cz: number,
  rng: () => number
): void {
  const xMin = -13.8;
  const width = Math.max(4, topX - xMin);
  const faceBudget = Math.floor(totalPoints * 0.68);
  const ridgeBudget = Math.max(120, totalPoints - faceBudget);
  const rows = 20;
  const cols = Math.max(14, Math.floor(faceBudget / rows));
  const sistersCount = 2.6;

  // Stratified stepped headland rock face
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / Math.max(1, cols - 1);
      const geo = sampleSevenSistersGeology(u, v, sistersCount);
      const x = xMin + u * width;
      const slopeTop = ACT4_SEA_Y + 0.25 + Math.pow(u, 0.78) * (topY - ACT4_SEA_Y - 0.25);
      const y = ACT4_SEA_Y + 0.08 + v * (slopeTop - ACT4_SEA_Y);
      const z = cz - 0.35 + geo.buttressZ * 0.45 + geo.talusFlare * 0.45 + (u > 0.88 ? -(u - 0.88) * 3.5 : 0);

      const isTop = v > 0.90;
      const isRightRim = u > 0.92;
      const isStrata = geo.strataBand > 0.8;
      const col = isTop
        ? mixRgb(DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, 0.52)
        : isRightRim || isStrata
        ? mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, 0.65)
        : mixRgb([0.32, 0.025, 0.05], DRONE_PALETTE.crimson, 0.22 + geo.convexity * 0.55 + v * 0.22);
      const ct = isTop || isRightRim ? 1 : 0;
      w.add(x + (rng() - 0.5) * 0.04, y + (rng() - 0.5) * 0.03, z + (rng() - 0.5) * 0.04, col, ct ? 1.12 : 0.88, 0, ct ? 1 : 0, ct);
    }
  }

  // Crisp glowing headland crest edge matching right cliff silhouette style
  const ridgePts: Vec3[] = [];
  for (let i = 0; i <= 20; i++) {
    const u = i / 20;
    const geo = sampleSevenSistersGeology(u, 1.0, sistersCount);
    ridgePts.push([
      xMin + u * width,
      ACT4_SEA_Y + 0.25 + Math.pow(u, 0.78) * (topY - ACT4_SEA_Y - 0.25),
      cz - 0.2 + geo.buttressZ * 0.45,
    ]);
  }
  w.sampleCurve(ridgePts, Math.floor(ridgeBudget * 0.7), 0.06, DRONE_PALETTE.warmAmber, DRONE_PALETTE.champagneGold, rng, 1.18, 0, false, 1, 1);

  // Sheer vertical drop lip on right face framing the chasm toward the colossal cliff
  const dropPts: Vec3[] = [];
  for (let k = 0; k <= 10; k++) {
    const v = k / 10;
    dropPts.push([topX, ACT4_SEA_Y + 0.1 + v * (topY - ACT4_SEA_Y - 0.1), cz - 0.15]);
  }
  w.sampleCurve(dropPts, Math.max(24, Math.floor(ridgeBudget * 0.3)), 0.05, DRONE_PALETTE.vermilion, DRONE_PALETTE.champagneGold, rng, 1.14, 0, false, 1, 1);
}

function addGoldenArch3D(
  w: DroneWriter,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  peakY: number,
  z: number,
  points: number,
  rng: () => number
): void {
  const pts: Vec3[] = [];
  const segs = 22;
  const cx = (x0 + x1) * 0.5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const it = 1 - t;
    pts.push([
      it * it * x0 + 2 * it * t * cx + t * t * x1,
      it * it * y0 + 2 * it * t * peakY + t * t * y1,
      z + Math.sin(t * Math.PI) * 0.8,
    ]);
  }
  w.sampleCurve(pts, points, 0.12, DRONE_PALETTE.warmAmber, DRONE_PALETTE.pureWhite, rng, 1.08, 1, false, 1);
}

function addNiagaraCurtain3D(w: DroneWriter, totalPoints: number, spanHalfW: number, rng: () => number): void {
  const streams = 152;
  const perStream = Math.max(8, Math.floor(totalPoints / streams));
  for (let s = 0; s < streams; s++) {
    const u = s / (streams - 1);
    const x = -spanHalfW + u * spanHalfW * 2;
    const z = 0.25 + Math.sin(u * Math.PI * 3) * 0.16;
    for (let k = 0; k < perStream; k++) {
      const v = (k + rng() * 0.7) / perStream;
      const y = ACT4_DECK_Y + 0.08 - v * 2.15;
      const col = v < 0.16
        ? DRONE_PALETTE.pureWhite
        : mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.warmAmber, v * 0.9);
      w.add(
        x + (rng() - 0.5) * 0.08,
        y,
        z + (rng() - 0.5) * 0.12 + v * 0.26,
        col,
        v < 0.12 ? 1.25 : 0.88 + rng() * 0.35,
        3,
        1
      );
    }
  }
}

export function buildAct4DroneFormation(sceneIndex: number, maxCount = ACT4_MAX_DRONES): DroneFormationBuffer {
  const idx = Math.max(1, Math.min(ACT4_FORMATION_COUNT, Math.floor(sceneIndex)));
  const rng = mulberry32(202700 + idx * 7919);
  const w = new DroneWriter();

  // Reference extracted dataset (act4-drones-11cuts.json) is retained for palette/composition
  // validation via hasAct4ExtractedData(), while all 11 cuts render true 360-degree volumetric
  // 3D LED drone sculptures (no flat 2D billboard projection or jitter duplication).
  switch (idx) {
    case 1: {
      // Cut 01: 수면 정렬 (1.jpg) — 밤바다 수면 위의 낮은 붉은 파동과 절제된 정렬 나선 (Cut 02 준비)
      const helices = 4;
      const perHelix = 950;
      for (let h = 0; h < helices; h++) {
        const baseAng = (h / helices) * Math.PI * 2;
        const isGold = h % 2 === 0;
        for (let i = 0; i < perHelix; i++) {
          const u = i / perHelix;
          // Restrained height right above sea surface (-3.55 -> +3.75), slim vertical staging column
          const y = ACT4_SEA_Y + 0.05 + u * 7.2;
          const rad = 0.55 + Math.sin(u * Math.PI) * 1.15 + u * 1.25;
          const ang = baseAng + u * 6.8;
          const col = isGold
            ? mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.vermilion, u * 0.55)
            : mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.vermilion, u * 0.65);
          const isRim = i % 4 === 0 ? 1 : 0;
          w.add(Math.cos(ang) * rad, y, Math.sin(ang) * rad * 0.72, col, isRim ? 1.05 : 0.92, 5, isGold ? 2 : 1, isRim);
        }
      }

      // Low crimson lotus-like ripple rings hugging the sea surface (kind=5 keeps skyLift = 0.0!)
      const rings = 10;
      for (let ring = 0; ring < rings; ring++) {
        const rr = 1.4 + ring * 1.18;
        const n = 480;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const petal = Math.sin(a * 5 + ring * 0.7) * 0.35;
          const col = ring % 3 === 1
            ? mixRgb(DRONE_PALETTE.crimson, DRONE_PALETTE.champagneGold, 0.32)
            : DRONE_PALETTE.crimson;
          const isRim = i % 3 === 0 || ring < 3 ? 1 : 0;
          w.add(
            Math.cos(a) * (rr + petal),
            ACT4_SEA_Y + 0.14 + Math.cos(a * 6 + ring) * 0.08 + (1 - ring / rings) * 0.24,
            Math.sin(a) * (rr + petal) * 0.52,
            col,
            ring < 5 ? 1.06 : 0.94,
            5,
            ring < 4 ? 2 : 1,
            isRim
          );
        }
      }
      break;
    }

    case 2: {
      // Cut 02: 절벽 앞의 산양 (2.jpg) — 작아진 산양 vs 뛰어넘을 수 없는 거대한 수직 붉은 절벽
      addSheerCliffWall3D(w, 6400, 1.6, 16.5, 11.5, -1.0, rng, 0);

      addMountainGoat3D(
        w,
        { cx: -5.6, cy: 0.25, cz: 1.65, scale: 1.38, facing: 1, pose: 'stand', totalPoints: 4800, kind: 11 },
        rng
      );

      // Low golden staging ledge beneath the goat's hooves (hooves sit around y ≈ -1.35)
      w.sampleEllipsoid(-5.8, -1.62, 1.65, 3.8, 0.28, 1.9, 1300, DRONE_PALETTE.champagneGold, DRONE_PALETTE.warmAmber, rng, 1.05, 2, 0.95, 0, 1, 1);

      // Subtle concentric golden ripples on sea around the ledge
      for (let r = 0; r < 3; r++) {
        const rad = 4.2 + r * 1.45;
        const n = 220;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          w.add(
            -5.8 + Math.cos(a) * rad,
            ACT4_SEA_Y + 0.16,
            1.65 + Math.sin(a) * rad * 0.52,
            mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.warmAmber, 0.35),
            0.94,
            5,
            1,
            i % 4 === 0 ? 1 : 0
          );
        }
      }
      break;
    }

    case 3: {
      // Cut 03: 거대한 붉은 절벽 (3.jpg) — 화면 가득 웅장한 산맥형 절벽 + 폭포 5줄기
      addColossalCliffRange3D(w, 8200, 9.8, rng);

      // 5 bold plunging crimson-gold lava waterfall ribbons aligned right down the 5 Irworobongdo peaks
      const fallXs = [-11.5, -5.8, 0.0, 5.6, 11.2];
      for (let s = 0; s < fallXs.length; s++) {
        const sx = fallXs[s];
        const uCenter = (sx + 17.5) / 35.0;
        const topY = sampleIrworobongPeakY(uCenter, 9.8).y - 0.35;
        const strands = 3;
        for (let st = 0; st < strands; st++) {
          const ox = (st - 1) * 0.42;
          for (let k = 0; k < 120; k++) {
            const u = k / 119;
            const y = topY - u * (topY - (ACT4_DECK_Y + 0.18));
            const z = -2.2 + u * 2.1 + Math.sin(u * 5 + st) * 0.18;
            const col = u < 0.14
              ? DRONE_PALETTE.pureWhite
              : mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.vermilion, u * 0.78);
            w.add(
              sx + ox + Math.sin(u * 7 + s + st) * 0.16,
              y,
              z,
              col,
              u < 0.12 ? 1.24 : 1.02,
              3,
              k < 35 ? 2 : 1,
              k % 3 === 0 ? 1 : 0
            );
          }
        }
      }

      // Scale-reference goat gazing sharply UP at the colossal crimson cliff & waterfalls
      addMountainGoat3D(
        w,
        { cx: -10.2, cy: -0.5, cz: 2.2, scale: 0.92, facing: 1, pose: 'lookup', totalPoints: 1300, kind: 11 },
        rng
      );
      break;
    }

    case 4: {
      // Cut 04: 소원의 유성우 (4.jpg) — 밤하늘 금빛 유성들이 산양에게 모여드는 구도
      addColossalCliffRange3D(w, 3800, 7.6, rng);

      const goatX = -5.8;
      const goatY = 0.55;
      const goatZ = 1.65;
      addMountainGoat3D(
        w,
        { cx: goatX, cy: goatY, cz: goatZ, scale: 1.48, facing: 1, pose: 'stand', totalPoints: 3400, kind: 11 },
        rng
      );

      // Golden platform gathering light beneath the goat
      w.sampleEllipsoid(goatX, -1.55, goatZ, 3.1, 0.28, 1.6, 650, DRONE_PALETTE.pureWhite, DRONE_PALETTE.champagneGold, rng, 1.05, 2, 0.94, 0, 2, 1);

      // 28 sweeping golden meteor arcs raining from high sky & beach DIRECTLY converging onto the goat!
      const cometCount = 28;
      for (let c = 0; c < cometCount; c++) {
        const u = c / (cometCount - 1);
        const fromSky = c % 4 !== 0;
        const startX = -11.5 + u * 25.0;
        const startY = fromSky ? 6.2 + (c % 5) * 0.95 : ACT4_SEA_Y + 0.35;
        const startZ = -2.2 + Math.sin(u * Math.PI * 2) * 2.2;
        const endX = goatX + Math.sin(c * 2.3) * 0.9;
        const endY = goatY + 0.6 + Math.cos(c * 1.7) * 0.7;
        const endZ = goatZ + (rng() - 0.5) * 0.6;
        const ctrlX = (startX + endX) * 0.5 + (startX > goatX ? 1.8 : -1.2);
        const ctrlY = fromSky ? (startY + endY) * 0.55 + 1.8 : 4.2 + (c % 3) * 0.8;
        const ctrlZ = (startZ + endZ) * 0.5 + 1.2;
        const pts: Vec3[] = [];
        for (let s = 0; s <= 18; s++) {
          const t = s / 18;
          const it = 1 - t;
          pts.push([
            it * it * startX + 2 * it * t * ctrlX + t * t * endX,
            it * it * startY + 2 * it * t * ctrlY + t * t * endY,
            it * it * startZ + 2 * it * t * ctrlZ + t * t * endZ,
          ]);
        }
        w.sampleCurve(pts, 185, 0.06, DRONE_PALETTE.warmAmber, DRONE_PALETTE.pureWhite, rng, 1.08, 12, true, 1, c % 2 === 0 ? 1 : 0);
      }

      // Luminous golden aura ring swirling right around the goat as meteors gather (kind=12 inward energy pulse)
      for (let i = 0; i < 420; i++) {
        const a = (i / 420) * Math.PI * 4.0;
        const r = 1.65 + (i / 420) * 1.55;
        w.add(
          goatX + Math.cos(a) * r,
          goatY + 0.4 + Math.sin(a * 1.5) * 0.9,
          goatZ + Math.sin(a) * r * 0.55,
          mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.pureWhite, (i % 5) / 4),
          1.08,
          12,
          2,
          1
        );
      }
      break;
    }

    case 5: {
      // Cut 05: 양 떼의 다리 — 선명한 8마리 양 떼가 황금 아치 위로 충분한 여백을 두고 세븐 시스터즈 절벽으로 연결
      addSheerCliffWall3D(w, 4800, 4.4, 17.0, 10.8, -1.2, rng, 0);

      // Clean warm-gold sweeping arch rails beneath the white-cloud sheep bridge
      addGoldenArch3D(w, -11.6, -2.05, 5.6, 5.05, 4.95, 0.72, 520, rng);
      addGoldenArch3D(w, -11.2, -2.25, 5.8, 4.85, 4.65, 1.32, 520, rng);

      // 8 large, unmistakable side-profile sheep with generous spacing & high white/gold contrast
      const sheepCount = 8;
      for (let i = 0; i < sheepCount; i++) {
        const u = i / (sheepCount - 1);
        const sx = -10.8 + u * 16.0;
        const sy = -1.0 + Math.pow(u, 0.85) * 6.55 + Math.sin(u * Math.PI) * 1.45;
        const sz = 1.08 + Math.sin(u * Math.PI) * 0.38;
        const sc = 1.30 - u * 0.08;
        const tint = i % 2 === 0 ? DRONE_PALETTE.silverIce : DRONE_PALETTE.champagneGold;
        addFluffySheep3D(w, sx, sy, sz, sc, 1, 860, tint, rng, 8, 2);
      }
      break;
    }

    case 6: {
      // Cut 06: 두 번째 거대 절벽 — 좌측 세븐 시스터즈 단구 + 양 5마리 + 산양 vs 훨씬 거대한 우측 수직 절벽
      addRockyCliff3D(w, 2800, -1.2, 2.35, 0.95, rng);
      addSheerCliffWall3D(w, 6000, 3.6, 17.2, 11.8, -0.8, rng, 0);

      addMountainGoat3D(
        w,
        { cx: -1.8, cy: 3.85, cz: 1.35, scale: 1.36, facing: 1, pose: 'stand', totalPoints: 2800, kind: 13 },
        rng
      );

      // 5 crisp, larger well-spaced sheep ascending the left headland right behind the goat
      const sheepCount = 5;
      for (let i = 0; i < sheepCount; i++) {
        const u = i / (sheepCount - 1);
        const sx = -11.2 + u * 7.2;
        const sy = -0.85 + Math.pow(u, 0.86) * 3.15 + Math.sin(u * Math.PI) * 0.48;
        addFluffySheep3D(w, sx, sy, 1.12, 1.04, 1, 640, DRONE_PALETTE.silverIce, rng, 8, 2);
      }
      break;
    }

    case 7: {
      // Cut 07: 혹등고래의 등장 — 고래를 올려다보는 역동적 자세의 산양 + 두 세븐 시스터즈 절벽 사이 도약 고래
      addRockyCliff3D(w, 2000, -4.6, 1.95, 0.95, rng);
      addSheerCliffWall3D(w, 3800, 5.0, 17.4, 11.6, -1.0, rng, 0);

      // Alert 'gaze' pose: neck lifted & head tilted up directly toward the breaching whale's head!
      addMountainGoat3D(
        w,
        { cx: -5.8, cy: 3.15, cz: 1.25, scale: 1.22, facing: 1, pose: 'gaze', totalPoints: 2200 },
        rng
      );

      // 4 crisp well-spaced sheep trailing seamlessly behind the goat along the left headland
      for (let i = 0; i < 4; i++) {
        const u = i / 3;
        addFluffySheep3D(w, -11.2 + u * 3.8, -0.78 + u * 2.18, 1.08, 0.92, 1, 520, DRONE_PALETTE.silverIce, rng, 8, 2);
      }

      // Cohesive anatomical humpback whale leaping dramatically out of the sea toward the goat
      addGalaxyWhale3D(
        w,
        { cx: 0.8, cy: 3.05, cz: 1.25, scale: 1.56, angleDeg: 138, facing: -1, totalPoints: 6000 },
        rng
      );

      // Clean curved cyan splash crest beneath the whale's tail
      const splashPts: Vec3[] = [];
      for (let i = 0; i <= 18; i++) {
        const u = i / 18;
        splashPts.push([
          -1.8 + u * 5.8,
          ACT4_SEA_Y + 0.3 + Math.sin(u * Math.PI) * 1.1,
          0.95 + Math.cos(u * Math.PI) * 0.6,
        ]);
      }
      w.sampleCurve(splashPts, 420, 0.25, DRONE_PALETTE.deepCyan, DRONE_PALETTE.pureWhite, rng, 0.98, 2, false, 1, 1);
      break;
    }

    case 8: {
      // Cut 08: 하늘로의 도약 — 다리에 붙은 선 제거! 이카루스 깃털 날개를 펼치고 밤하늘을 비상하는 산양
      addMountainGoat3D(
        w,
        { cx: 0.0, cy: 4.35, cz: 1.45, scale: 1.72, facing: 1, pose: 'leap', wings: 1.0, totalPoints: 8600 },
        rng
      );

      // Sweeping golden wingtip vortex ribbons trailing behind the flapping Icarus wings (kind=7)
      for (const side of [-1, 1]) {
        const tipZ = 1.45 + side * 4.55;
        const vortex: Vec3[] = [
          [-1.35, 7.65, tipZ],
          [-3.2, 7.15, tipZ + side * 0.25],
          [-5.4, 6.25, tipZ - side * 0.12],
          [-7.6, 5.15, tipZ + side * 0.18],
        ];
        w.sampleCurve(vortex, 220, 0.14, DRONE_PALETTE.champagneGold, DRONE_PALETTE.pureWhite, rng, 0.92, 7, true, 1, 1);
      }

      // Subtle detached atmospheric stardust arc hovering far below (NEVER connected to legs/hooves!)
      const mistArc: Vec3[] = [
        [-11.5, -0.35, 0.45],
        [-5.2, 0.25, 0.65],
        [1.2, 0.35, 0.65],
        [7.8, 0.0, 0.45],
        [11.8, -0.45, 0.35],
      ];
      w.sampleCurve(mistArc, 1100, 0.36, DRONE_PALETTE.warmAmber, DRONE_PALETTE.champagneGold, rng, 0.86, 2, true, 1, 0);
      break;
    }

    case 9: {
      // Cut 09: 동반 비상 — Cut 08에서 이어지는 날개 달린 산양 + 유선형 혹등고래 상공 동반 비상
      addMountainGoat3D(
        w,
        { cx: -1.8, cy: 5.55, cz: 1.45, scale: 1.42, facing: 1, pose: 'leap', wings: 0.62, totalPoints: 4800 },
        rng
      );

      // Graceful gliding long-bodied humpback whale sweeping diagonally beneath the winged goat
      addGalaxyWhale3D(
        w,
        { cx: 1.6, cy: 2.25, cz: 0.95, scale: 1.56, angleDeg: 22, facing: 1, totalPoints: 6000 },
        rng
      );

      // Detached dual stardust ribbons sweeping softly below both silhouettes for visual unity
      const goldTrail: Vec3[] = [
        [-11.8, 1.1, 0.65],
        [-7.6, 1.9, 0.95],
        [-4.4, 2.55, 1.15],
      ];
      const cyanTrail: Vec3[] = [
        [-8.4, 0.35, 0.4],
        [-3.5, 0.75, 0.75],
        [2.2, 1.45, 0.95],
      ];
      w.sampleCurve(goldTrail, 520, 0.24, DRONE_PALETTE.warmAmber, DRONE_PALETTE.champagneGold, rng, 0.94, 2, true, 1, 0);
      w.sampleCurve(cyanTrail, 560, 0.24, DRONE_PALETTE.deepCyan, DRONE_PALETTE.silverIce, rng, 0.98, 2, true, 1, 1);
      break;
    }

    case 10: {
      // Cut 10: '2027' 정상 착지 — 물리적 착지 자세! 앞발이 먼저 '0' 상단(x=-1.78, y≈4.39)에 닿고 뒷발이 뒤에 들림
      addDigits2027_3D(w, 1.55, 8400, rng);

      addMountainGoat3D(
        w,
        { cx: -2.48, cy: 5.96, cz: 0.95, scale: 1.28, facing: 1, pose: 'land', totalPoints: 3600, kind: 14 },
        rng
      );

      // Kinetic golden landing dust/shockwave ring expanding radially under the FRONT hooves atop '0' (kind=15)
      for (let r = 0; r < 2; r++) {
        const rad = 1.25 + r * 0.72;
        const n = 180;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          w.add(
            -1.78 + Math.cos(a) * rad,
            4.38 + Math.sin(a * 2) * 0.04,
            0.95 + Math.sin(a) * rad * 0.45,
            mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.pureWhite, 0.48),
            1.02,
            15,
            2,
            1
          );
        }
      }
      break;
    }

    case 11:
    default: {
      // Cut 11: 2027 피날레 — '0'에서 걸어가 '7' 끝부분에 머리를 다정하게 비비는 산양 + 실시간 불꽃놀이 & 나이아가라
      addDigits2027_3D(w, 1.55, 7400, rng);
      addNiagaraCurtain3D(w, 2200, 12.2, rng);

      // Goat grounded on top bar of '7' (all 4 hooves at y≈4.35), bowing to rub the right tip (x≈6.64, y≈4.34)
      addMountainGoat3D(
        w,
        { cx: 5.22, cy: 5.58, cz: 0.95, scale: 1.08, facing: 1, pose: 'nuzzle', totalPoints: 3400 },
        rng
      );

      // Delicate golden hoof-step arc showing the walk from '0' -> '2' -> '7' after landing in Cut 10
      const walkTrail: Vec3[] = [
        [-1.78, 4.46, 0.95],
        [0.0, 4.78, 0.98],
        [1.78, 4.42, 0.95],
        [3.15, 4.52, 0.98],
        [4.35, 4.34, 0.95],
      ];
      w.sampleCurve(walkTrail, 260, 0.08, DRONE_PALETTE.warmAmber, DRONE_PALETTE.champagneGold, rng, 0.92, 2, true, 1, 0);

      // Warm golden affection shimmer halo pulsing gently as the goat rubs its head against '7' (kind=10)
      for (let i = 0; i < 160; i++) {
        const a = (i / 160) * Math.PI * 2;
        const rad = 0.65 + (i % 3) * 0.28;
        w.add(
          6.62 + Math.cos(a) * rad,
          4.56 + Math.sin(a) * rad * 0.72,
          0.95 + Math.sin(a * 2) * 0.28,
          mixRgb(DRONE_PALETTE.champagneGold, DRONE_PALETTE.pureWhite, (i % 4) / 3),
          1.08,
          10,
          2,
          1
        );
      }
      break;
    }
  }

  return w.finalize(idx, maxCount, rng);
}

export function computeDroneMorphProgress(localT: number, flightDurationSec = 4.6): number {
  const t = clamp(localT / Math.max(0.1, flightDurationSec), 0, 1);

  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function extractDroneLandmarks(
  buf: DroneFormationBuffer,
  maxFlares = 8,
  maxEmbers = 18
): { flares: DroneLandmark[]; embers: DroneLandmark[] } {
  const flares: DroneLandmark[] = [];
  const embers: DroneLandmark[] = [];
  const minFlareDistSq = 2.6 * 2.6;
  const minEmberDistSq = 1.25 * 1.25;

  const isFar = (list: DroneLandmark[], x: number, y: number, z: number, minSq: number): boolean => {
    for (let i = 0; i < list.length; i++) {
      const dx = list[i].x - x;
      const dy = list[i].y - y;
      const dz = list[i].z - z;
      if (dx * dx + dy * dy + dz * dz < minSq) return false;
    }
    return true;
  };

  for (let pass = 0; pass < 2 && (flares.length < maxFlares || embers.length < maxEmbers); pass++) {
    const stride = pass === 0 ? 7 : 19;
    for (let i = 0; i < buf.count; i += stride) {
      const ly = buf.layer[i];
      const ct = buf.contour[i];
      if (pass === 0 && !(ly === 2 && ct === 1)) continue;
      if (pass === 1 && ct !== 1 && ly < 1) continue;
      const i3 = i * 3;
      const x = buf.pos[i3];
      const y = buf.pos[i3 + 1];
      const z = buf.pos[i3 + 2];
      if (y < ACT4_DECK_Y + 0.5) continue;
      const r = buf.col[i3];
      const g = buf.col[i3 + 1];
      const b = buf.col[i3 + 2];
      const lum = r * 0.3 + g * 0.55 + b * 0.15;
      if (lum < 0.42) continue;

      if (flares.length < maxFlares && isFar(flares, x, y, z, minFlareDistSq)) {
        flares.push({ x, y, z, r, g, b, isFlare: true });
      }
      if (embers.length < maxEmbers && isFar(embers, x, y, z, minEmberDistSq)) {
        embers.push({ x, y, z, r, g, b, isFlare: false });
      }
      if (flares.length >= maxFlares && embers.length >= maxEmbers) break;
    }
  }
  return { flares, embers };
}

export function getSceneSilhouetteSpecs(sceneIndex: number): SilhouetteCoreSpec[] {
  const s = Math.max(1, Math.min(ACT4_FORMATION_COUNT, Math.floor(sceneIndex)));
  const specs: SilhouetteCoreSpec[] = [];

  const pushGoatCore = (
    cx: number,
    cy: number,
    cz: number,
    scale: number,
    facing: 1 | -1,
    pose: 'stand' | 'climb' | 'leap' | 'gaze' | 'lookup' | 'land' | 'nuzzle'
  ) => {
    const pitch =
      pose === 'climb'
        ? 0.24
        : pose === 'leap'
        ? 0.34
        : pose === 'lookup'
        ? 0.04
        : pose === 'gaze'
        ? 0.20
        : pose === 'land'
        ? -0.24
        : pose === 'nuzzle'
        ? -0.06
        : 0.04;
    const torsoTilt =
      pose === 'climb'
        ? 0.22
        : pose === 'leap'
        ? 0.30
        : pose === 'lookup'
        ? 0.02
        : pose === 'gaze'
        ? 0.18
        : pose === 'land'
        ? -0.22
        : pose === 'nuzzle'
        ? -0.05
        : 0.02;
    const cp = Math.cos(torsoTilt);
    const sp = Math.sin(torsoTilt);
    const lp = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + (lx * cp - ly * sp) * facing * scale,
      cy + (lx * sp + ly * cp) * scale,
      cz + lz * scale,
    ];
    const [tx, ty, tz] = lp(-0.12, 0.36, 0);
    const [nx, ny, nz] = lp(
      pose === 'lookup' ? 0.56 : pose === 'gaze' ? 0.50 : pose === 'nuzzle' ? 0.72 : 0.60,
      pose === 'lookup' ? 1.04 : pose === 'gaze' ? 1.08 : pose === 'nuzzle' ? 0.64 : 0.90,
      0
    );
    specs.push({
      id: 'goat_torso',
      shape: 'ellipsoid',
      x: tx,
      y: ty,
      z: tz,
      sx: 0.84 * scale,
      sy: 0.34 * scale,
      sz: 0.26 * scale,
      rotZ: pitch * facing,
      colorHex: '#18141c',
      emissiveHex: '#2c2219',
      opacity: 0.72,
    });
    specs.push({
      id: 'goat_neck',
      shape: 'ellipsoid',
      x: nx,
      y: ny,
      z: nz,
      sx: 0.19 * scale,
      sy: 0.36 * scale,
      sz: 0.17 * scale,
      rotZ: -0.35 * facing,
      colorHex: '#18141c',
      emissiveHex: '#2e241b',
      opacity: 0.68,
    });
  };

  const pushWhaleCore = (cx: number, cy: number, cz: number, scale: number, angleDeg: number, facing: 1 | -1) => {
    const rad = (angleDeg * Math.PI) / 180;
    const rx = Math.atan2(Math.sin(rad), Math.cos(rad) * facing);
    specs.push({
      id: 'whale_body',
      shape: 'ellipsoid',
      x: cx,
      y: cy,
      z: cz,
      sx: 1.92 * scale,
      sy: 0.62 * scale,
      sz: 0.50 * scale,
      rotZ: rx,
      colorHex: '#040d22',
      emissiveHex: '#0a224d',
      opacity: 0.78,
    });
  };

  const pushCliffCore = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => {
    specs.push({
      id: 'cliff_core',
      shape: 'cliff',
      x: cx,
      y: cy,
      z: cz,
      sx,
      sy,
      sz,
      rotZ: 0,
      colorHex: '#14040a',
      emissiveHex: '#3b0814',
      opacity: 0.60,
    });
  };

  switch (s) {
    case 1:
      // Low sea-surface staging ripple has no cliff/goat/whale silhouette cores
      break;
    case 2:
      pushCliffCore(8.8, 3.6, -1.8, 7.6, 8.2, 2.4);
      pushGoatCore(-5.6, 0.25, 1.65, 1.38, 1, 'stand');
      break;
    case 3:
      pushCliffCore(0.0, 3.2, -5.6, 16.5, 7.4, 2.8);
      pushGoatCore(-10.2, -0.5, 2.2, 0.92, 1, 'lookup');
      break;
    case 4:
      pushCliffCore(0.0, 2.4, -5.6, 15.0, 5.8, 2.4);
      pushGoatCore(-5.8, 0.55, 1.65, 1.48, 1, 'stand');
      break;
    case 5:
      // Pure sheep bridge leading to towering sheer right cliff (no overlapping goat!)
      pushCliffCore(10.5, 3.4, -1.8, 6.8, 7.8, 2.2);
      break;
    case 6:
      pushCliffCore(10.2, 3.8, -1.8, 7.2, 8.6, 2.4);
      pushGoatCore(-1.8, 3.85, 1.35, 1.36, 1, 'stand');
      break;
    case 7:
      pushCliffCore(11.0, 3.8, -1.8, 6.6, 8.4, 2.2);
      pushGoatCore(-5.8, 3.15, 1.25, 1.22, 1, 'gaze');
      pushWhaleCore(0.8, 3.05, 1.25, 1.56, 138, -1);
      break;
    case 8:
      // Solo winged leaping goat (no whale, no cliff)
      pushGoatCore(0.0, 4.35, 1.45, 1.72, 1, 'leap');
      break;
    case 9:
      // Joint sky ascent: winged goat + gliding whale matching drone & hero sculpture positions
      pushGoatCore(-1.8, 5.55, 1.45, 1.42, 1, 'leap');
      pushWhaleCore(1.6, 2.25, 0.95, 1.56, 22, 1);
      break;
    case 10:
      // Pure drone '2027' + goat landing front-hooves-first atop '0'
      pushGoatCore(-2.48, 5.96, 0.95, 1.28, 1, 'land');
      break;
    case 11:
    default:
      // Goat walked across to the right tip of '7' and gently nuzzling it
      pushGoatCore(5.10, 5.68, 0.95, 1.20, 1, 'nuzzle');
      break;
  }
  return specs;
}
