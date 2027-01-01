

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ProjectedPt {
  x: number;
  y: number;
  s: number;
  z: number;
}

export interface Camera3D {
  cx: number;
  cy: number;
  camX: number;
  camY: number;
  camZ: number;
  yaw: number;
  pitch: number;
  fov: number;
  zoom: number;
}

export function project3D(p: Vec3, cam: Camera3D): ProjectedPt | null {
  const dx = p.x - cam.camX;
  const dy = p.y - cam.camY;
  const dz = p.z - cam.camZ;

  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const rx = dx * cy - dz * sy;
  const rz1 = dx * sy + dz * cy;

  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const ry = dy * cp - rz1 * sp;
  const rz = dy * sp + rz1 * cp;

  if (rz <= 8) return null;
  const f = cam.fov * cam.zoom;
  const s = f / rz;
  return {
    x: cam.cx + rx * s,
    y: cam.cy + ry * s,
    s,
    z: rz,
  };
}

function toCameraSpace(p: Vec3, cam: Camera3D): Vec3 {
  const dx = p.x - cam.camX;
  const dy = p.y - cam.camY;
  const dz = p.z - cam.camZ;
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const rx = dx * cy - dz * sy;
  const rz1 = dx * sy + dz * cy;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  return {
    x: rx,
    y: dy * cp - rz1 * sp,
    z: dy * sp + rz1 * cp,
  };
}

export function projectClippedSegment3D(
  a: Vec3,
  b: Vec3,
  cam: Camera3D,
  nearZ = 14
): [ProjectedPt, ProjectedPt] | null {
  let ca = toCameraSpace(a, cam);
  let cb = toCameraSpace(b, cam);
  if (ca.z < nearZ && cb.z < nearZ) return null;
  if (ca.z < nearZ) {
    const t = (nearZ - ca.z) / Math.max(0.0001, cb.z - ca.z);
    ca = { x: ca.x + (cb.x - ca.x) * t, y: ca.y + (cb.y - ca.y) * t, z: nearZ };
  } else if (cb.z < nearZ) {
    const t = (nearZ - cb.z) / Math.max(0.0001, ca.z - cb.z);
    cb = { x: cb.x + (ca.x - cb.x) * t, y: cb.y + (ca.y - cb.y) * t, z: nearZ };
  }
  const f = cam.fov * cam.zoom;
  const sa = f / ca.z;
  const sb = f / cb.z;
  return [
    { x: cam.cx + ca.x * sa, y: cam.cy + ca.y * sa, s: sa, z: ca.z },
    { x: cam.cx + cb.x * sb, y: cam.cy + cb.y * sb, s: sb, z: cb.z },
  ];
}

export interface Building3D {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  tiers?: number;
  curve?: boolean;
}

export const BUSAN_BRIDGE_CONSTANTS = Object.freeze({
  deckY: 16,
  towerX: 98,
  towerTopY: -78,
  anchorX: 176,
  halfSpan: 440,
  deckDepth: 11,
  sagY: 22,
});

export const BUSAN_SKYLINE: readonly Building3D[] = Object.freeze([
  { x: 186, z: 232, w: 15, d: 12, h: 48 },
  { x: 204, z: 224, w: 18, d: 14, h: 110, curve: true },
  { x: 225, z: 228, w: 16, d: 14, h: 74 },
  { x: 244, z: 220, w: 21, d: 16, h: 132, tiers: 2 },
  { x: 268, z: 226, w: 17, d: 14, h: 102 },
  { x: 288, z: 232, w: 15, d: 12, h: 66 },
  { x: 306, z: 236, w: 16, d: 12, h: 52 },
  { x: 325, z: 240, w: 18, d: 12, h: 42 },
  { x: -292, z: 246, w: 20, d: 12, h: 36 },
  { x: -268, z: 244, w: 16, d: 12, h: 28 },
  { x: -248, z: 242, w: 19, d: 12, h: 52 },
  { x: -226, z: 248, w: 16, d: 12, h: 30 },
  { x: -206, z: 250, w: 18, d: 12, h: 40 },
  { x: -186, z: 252, w: 15, d: 12, h: 24 },
]);

export const BUSAN_BAY_BOATS: readonly Vec3[] = Object.freeze([
  { x: -72, y: 27, z: 212 },
  { x: 22, y: 27, z: 218 },
  { x: 148, y: 27, z: 188 },
]);

export interface FireworkCueCoord {
  nx: number;
  ny: number;
  radius: number;
  color: string;
  secondary: string;
  kind: 'chrysanthemum' | 'kamuro' | 'peony' | 'vfan';
  delay: number;
}

export const BUSAN_FIREWORK_COORDS: readonly FireworkCueCoord[] = Object.freeze([
  { nx: -0.31, ny: 0.24, radius: 1.38, color: '#FFD89B', secondary: '#FFF5DC', kind: 'kamuro', delay: 0.0 },
  { nx: -0.11, ny: 0.19, radius: 1.25, color: '#5A8DFF', secondary: '#E0F2FE', kind: 'chrysanthemum', delay: 0.35 },
  { nx: -0.01, ny: 0.15, radius: 1.15, color: '#FFE4A3', secondary: '#FFAE66', kind: 'kamuro', delay: 0.7 },
  { nx: 0.14, ny: 0.19, radius: 1.42, color: '#FF5C8A', secondary: '#FFD166', kind: 'chrysanthemum', delay: 1.05 },
  { nx: 0.30, ny: 0.25, radius: 1.22, color: '#34D399', secondary: '#E6FFFA', kind: 'chrysanthemum', delay: 1.4 },
  { nx: -0.22, ny: 0.36, radius: 1.06, color: '#FF5C8A', secondary: '#FFE4E6', kind: 'peony', delay: 1.75 },
  { nx: -0.08, ny: 0.28, radius: 0.96, color: '#FF9E64', secondary: '#FFF8E7', kind: 'peony', delay: 2.05 },
  { nx: 0.04, ny: 0.28, radius: 1.14, color: '#60A5FA', secondary: '#F472B6', kind: 'chrysanthemum', delay: 2.35 },
  { nx: 0.22, ny: 0.32, radius: 1.08, color: '#FFD166', secondary: '#FFFDF0', kind: 'kamuro', delay: 2.7 },
  { nx: -0.27, ny: 0.42, radius: 0.88, color: '#FFE08A', secondary: '#FFFFFF', kind: 'kamuro', delay: 3.0 },
  { nx: -0.02, ny: 0.42, radius: 0.92, color: '#FFF0B8', secondary: '#F9A8D4', kind: 'chrysanthemum', delay: 3.3 },
  { nx: 0.10, ny: 0.43, radius: 0.84, color: '#FFD166', secondary: '#FF8A5B', kind: 'peony', delay: 3.6 },
  { nx: 0.19, ny: 0.41, radius: 0.92, color: '#F43F5E', secondary: '#FDE68A', kind: 'peony', delay: 3.85 },
  { nx: -0.23, ny: 0.60, radius: 1.15, color: '#FFD166', secondary: '#FFF8E7', kind: 'vfan', delay: 0.18 },
  { nx: 0.00, ny: 0.63, radius: 1.28, color: '#FFE082', secondary: '#FF8A5B', kind: 'vfan', delay: 1.25 },
  { nx: 0.21, ny: 0.60, radius: 1.15, color: '#FFD166', secondary: '#FFF8E7', kind: 'vfan', delay: 2.45 },
]);

export interface RockPoly3D {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  shade: number;
}

export const EAST_COAST_BOULDERS: readonly RockPoly3D[] = (() => {
  const list: RockPoly3D[] = [];
  for (let i = 0; i < 20; i++) {
    const z = 50 + i * 9.5;
    const widthSpread = 21 + ((i * 7) % 10);
    list.push({
      x: -widthSpread - ((i * 3) % 8),
      y: 26 + ((i * 5) % 4) - 2,
      z,
      rx: 10 + (i % 4) * 3.2,
      ry: 7 + (i % 3) * 2.5,
      rz: 8 + (i % 3) * 2,
      shade: 0.72 + (i % 3) * 0.1,
    });
    list.push({
      x: widthSpread + ((i * 5) % 9),
      y: 26 + ((i * 3) % 4) - 2,
      z: z + 2.5,
      rx: 10 + ((i + 1) % 4) * 3.2,
      ry: 6.5 + ((i + 2) % 3) * 2.5,
      rz: 8 + ((i + 1) % 3) * 2,
      shade: 0.68 + (i % 4) * 0.08,
    });
  }
  return Object.freeze(list);
})();

export const ORANGDAE_CLIFF_PEAKS: readonly RockPoly3D[] = Object.freeze([
  { x: 118, y: 12, z: 215, rx: 56, ry: 54, rz: 36, shade: 0.85 },
  { x: 90, y: 21, z: 212, rx: 34, ry: 34, rz: 28, shade: 0.72 },
  { x: 156, y: 22, z: 222, rx: 46, ry: 30, rz: 30, shade: 0.66 },
  { x: 202, y: 31, z: 230, rx: 52, ry: 20, rz: 26, shade: 0.62 },
  { x: -138, y: 25, z: 188, rx: 20, ry: 12, rz: 14, shade: 0.68 },
  { x: -108, y: 28, z: 196, rx: 12, ry: 7.5, rz: 10, shade: 0.74 },
  { x: -168, y: 27, z: 194, rx: 15, ry: 9.5, rz: 12, shade: 0.64 },
  { x: -42, y: 38, z: 118, rx: 36, ry: 13, rz: 22, shade: 0.54 },
  { x: 20, y: 40, z: 112, rx: 46, ry: 15, rz: 24, shade: 0.48 },
  { x: 84, y: 39, z: 114, rx: 48, ry: 17, rz: 26, shade: 0.44 },
  { x: 148, y: 41, z: 116, rx: 54, ry: 15, rz: 24, shade: 0.50 },
]);

export const ORANGDAE_PAVILION_BASE: Vec3 = Object.freeze({ x: 118, y: -40, z: 214 });

export const FERRIS_WARM_PALETTE = Object.freeze([
  '#F7F1EC',
  '#E8D5B5',
  '#FBB01B',
  '#E1A76E',
  '#DBBEBB',
] as const);

export const FERRIS_WHEEL_CONSTANTS = Object.freeze({
  centerX: 0,
  centerY: -36,
  centerZ: 238,
  outerRadius: 82,
  innerRadius: 72,
  hubRadius: 9,
  spokes: 18,
  gondolas: 18,
  pierY: 42,
});

export interface PierKiosk3D {
  x: number;
  z: number;
  w: number;
  h: number;
  roofColor: string;
  bodyColor: string;
  awningColor?: string;
}

export const FERRIS_BOARDWALK_SHOPS: readonly PierKiosk3D[] = Object.freeze([
  { x: -162, z: 162, w: 32, h: 16, roofColor: '#2B6E7D', bodyColor: '#D9C7B0', awningColor: '#C87654' },
  { x: -120, z: 170, w: 20, h: 13, roofColor: '#A84E3E', bodyColor: '#EADBC8', awningColor: '#F3D29C' },
  { x: -94, z: 176, w: 18, h: 12, roofColor: '#D67C4F', bodyColor: '#F2E8DA', awningColor: '#E5B26B' },
  { x: -58, z: 166, w: 24, h: 15, roofColor: '#2B7D74', bodyColor: '#69493E', awningColor: '#C9895B' },
  { x: 64, z: 168, w: 24, h: 15, roofColor: '#7A6756', bodyColor: '#D9C6AF', awningColor: '#9C7E5F' },
  { x: 112, z: 176, w: 18, h: 12, roofColor: '#C28A42', bodyColor: '#EFE4D2', awningColor: '#B55B46' },
  { x: 178, z: 164, w: 26, h: 15, roofColor: '#285E7A', bodyColor: '#D7CBB8', awningColor: '#4B8AA8' },
]);

export const FERRIS_PALM_TREES: readonly { nx: number; ny: number; s: number; lean: number }[] = Object.freeze([
  { nx: 0.055, ny: 0.80, s: 0.92, lean: -0.14 },
  { nx: 0.212, ny: 0.785, s: 0.86, lean: 0.12 },
  { nx: 0.268, ny: 0.782, s: 0.80, lean: -0.06 },
  { nx: 0.042, ny: 0.96, s: 1.32, lean: 0.18 },
  { nx: 0.155, ny: 0.97, s: 1.24, lean: -0.12 },
]);

export const FERRIS_PIER_KIOSKS = FERRIS_BOARDWALK_SHOPS;

export const LIGHTHOUSE_CONSTANTS = Object.freeze({
  towerX: -94,
  towerZ: 138,
  baseY: 56,
  deckY: -8,
  lanternTopY: -58,
  radius: 34,
  balconyRadius: 44,
  railingPosts: 22,
});

export interface HighwayCurveSample {
  z: number;
  curveX: number;
  elevY: number;
}

export function sampleCoastalHighway(z: number, phase: number): HighwayCurveSample {
  const norm = z / 280;
  const bend = Math.sin(norm * 2.2 + phase * 0.65) * 42 * norm - 38 * norm * norm;
  const elev = Math.sin(norm * 1.4 + phase * 0.25) * 5 * norm;
  return { z, curveX: -36 + bend, elevY: elev };
}
