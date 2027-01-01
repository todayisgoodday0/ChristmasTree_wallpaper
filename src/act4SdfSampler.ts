import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export interface SdfSamplePoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** Normalized signed distance inside the mesh: 0 = surface, 1 = deep core */
  depth: number;
  /** True when the point lies on/near the outer SDF shell */
  isShell: boolean;
}

export interface SdfVolumeSampleOptions {
  /** Total desired volumetric points (shell + interior) */
  count: number;
  /** Fraction of points dedicated to the outer SDF shell (0..1) */
  shellRatio?: number;
  /** Maximum shell band thickness as a fraction of bounding radius */
  shellThickness?: number;
  /** Minimum spacing between any two emitted points (blue-noise exclusion) */
  minSpacing?: number;
  /** Deterministic RNG returning [0, 1) */
  rng: () => number;
  /** Optional world-space offset/scale applied to output points */
  offset?: [number, number, number];
  scale?: number;
}

export interface SdfRelaxOptions {
  /** Desired minimum distance between neighboring drones in the same layer */
  minDist: number;
  /** Number of spatial-hash repulsion iterations */
  iterations?: number;
  /** Maximum total drift allowed from the original surface anchor */
  maxDrift?: number;
  /** Optional predicate returning true to skip relaxing a specific drone index */
  lockMask?: (index: number) => boolean;
}

/**
 * O(1) spatial hash grid key packed into a string/bigint-free integer hash.
 * Works cleanly for drone coordinates in [-64, +64] world units.
 */
function cellKey(cx: number, cy: number, cz: number): number {
  const ox = cx + 512;
  const oy = cy + 512;
  const oz = cz + 512;
  return ox + (oy << 10) + (oz << 20);
}

/**
 * Fast closed-form odd-even ray parity inside test using MeshBVH raycasting.
 * Uses an off-axis ray direction to minimize grazing triangle hits.
 */
function isPointInsideBvh(bvh: MeshBVH, pt: THREE.Vector3, tmpRay: THREE.Ray): boolean {
  tmpRay.origin.copy(pt);
  // Slightly irrational axis avoids hitting shared edges/vertices cleanly
  tmpRay.direction.set(0.7314, 0.4821, 0.4826).normalize();
  const hits = bvh.raycast(tmpRay, THREE.DoubleSide);
  return (hits.length & 1) === 1;
}

/**
 * Generates evenly distributed shell + interior points inside any BufferGeometry
 * using a real three-mesh-bvh Signed Distance Field (closestPointToPoint + ray parity)
 * combined with 3D spatial-hash blue-noise exclusion.
 */
export function sampleMeshVolumeSdf(
  geometry: THREE.BufferGeometry,
  opts: SdfVolumeSampleOptions
): SdfSamplePoint[] {
  const count = Math.max(1, Math.floor(opts.count));
  const shellRatio = Math.max(0.15, Math.min(0.95, opts.shellRatio ?? 0.62));
  const shellWant = Math.round(count * shellRatio);
  const innerWant = Math.max(0, count - shellWant);

  const workGeo = geometry.index ? geometry.clone() : geometry.clone();
  if (!workGeo.getAttribute('normal')) workGeo.computeVertexNormals();
  workGeo.computeBoundingBox();
  const box = workGeo.boundingBox;
  if (!box) {
    workGeo.dispose();
    return [];
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const diag = Math.max(0.1, size.length());
  const shellBand = Math.max(0.015, (opts.shellThickness ?? 0.085) * diag * 0.5);

  // Estimate blue-noise spacing automatically from surface/volume if not provided
  const approxVol = Math.max(0.01, size.x * size.y * size.z);
  const minSpacing = Math.max(0.012, opts.minSpacing ?? Math.cbrt(approxVol / Math.max(1, count)) * 0.52);
  const cellSize = minSpacing;
  const minDistSq = minSpacing * minSpacing;

  const bvh = new MeshBVH(workGeo, { targetLeafSize: 8 });
  const normAttr = workGeo.getAttribute('normal') as THREE.BufferAttribute;
  const idxAttr = workGeo.getIndex();
  const posAttr = workGeo.getAttribute('position') as THREE.BufferAttribute;

  const grid = new Map<number, number[]>();
  const out: SdfSamplePoint[] = [];

  const insertGrid = (x: number, y: number, z: number, id: number) => {
    const k = cellKey(Math.floor(x / cellSize), Math.floor(y / cellSize), Math.floor(z / cellSize));
    const bucket = grid.get(k);
    if (bucket) bucket.push(id);
    else grid.set(k, [id]);
  };

  const hasNeighborTooClose = (x: number, y: number, z: number, rSq: number): boolean => {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    const gz = Math.floor(z / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(cellKey(gx + dx, gy + dy, gz + dz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const p = out[bucket[i]];
            const ex = p.x - x;
            const ey = p.y - y;
            const ez = p.z - z;
            if (ex * ex + ey * ey + ez * ez < rSq) return true;
          }
        }
      }
    }
    return false;
  };

  const tmpPt = new THREE.Vector3();
  const tmpRay = new THREE.Ray();
  const hitTarget = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const tmpAB = new THREE.Vector3();
  const tmpAC = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  const readTriNormal = (faceIdx: number, outN: THREE.Vector3) => {
    const i0 = idxAttr ? idxAttr.getX(faceIdx * 3) : faceIdx * 3;
    const i1 = idxAttr ? idxAttr.getX(faceIdx * 3 + 1) : faceIdx * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(faceIdx * 3 + 2) : faceIdx * 3 + 2;
    if (normAttr) {
      outN
        .set(
          normAttr.getX(i0) + normAttr.getX(i1) + normAttr.getX(i2),
          normAttr.getY(i0) + normAttr.getY(i1) + normAttr.getY(i2),
          normAttr.getZ(i0) + normAttr.getZ(i1) + normAttr.getZ(i2)
        )
        .normalize();
      if (outN.lengthSq() > 0.01) return;
    }
    tmpA.fromBufferAttribute(posAttr, i0);
    tmpB.fromBufferAttribute(posAttr, i1);
    tmpC.fromBufferAttribute(posAttr, i2);
    tmpAB.subVectors(tmpB, tmpA);
    tmpAC.subVectors(tmpC, tmpA);
    outN.crossVectors(tmpAB, tmpAC).normalize();
  };

  // Pre-build cumulative triangle area table for unbiased surface shell sampling
  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
  const cumArea = new Float32Array(triCount);
  let totalArea = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
    tmpA.fromBufferAttribute(posAttr, i0);
    tmpB.fromBufferAttribute(posAttr, i1);
    tmpC.fromBufferAttribute(posAttr, i2);
    tmpAB.subVectors(tmpB, tmpA);
    tmpAC.subVectors(tmpC, tmpA);
    totalArea += 0.5 * tmpN.crossVectors(tmpAB, tmpAC).length();
    cumArea[t] = totalArea;
  }

  // Pass 1: Area-weighted surface shell with blue-noise exclusion
  let shellEmitted = 0;
  const maxShellAttempts = Math.max(shellWant * 5, 120);
  for (let attempt = 0; attempt < maxShellAttempts && shellEmitted < shellWant; attempt++) {
    const targetArea = opts.rng() * totalArea;
    let lo = 0;
    let hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumArea[mid] < targetArea) lo = mid + 1;
      else hi = mid;
    }
    const i0 = idxAttr ? idxAttr.getX(lo * 3) : lo * 3;
    const i1 = idxAttr ? idxAttr.getX(lo * 3 + 1) : lo * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(lo * 3 + 2) : lo * 3 + 2;
    tmpA.fromBufferAttribute(posAttr, i0);
    tmpB.fromBufferAttribute(posAttr, i1);
    tmpC.fromBufferAttribute(posAttr, i2);

    const su = Math.sqrt(opts.rng());
    const b0 = 1 - su;
    const b1 = opts.rng() * su;
    const b2 = 1 - b0 - b1;
    const px = tmpA.x * b0 + tmpB.x * b1 + tmpC.x * b2;
    const py = tmpA.y * b0 + tmpB.y * b1 + tmpC.y * b2;
    const pz = tmpA.z * b0 + tmpB.z * b1 + tmpC.z * b2;

    const relax = attempt > maxShellAttempts * 0.65 ? 0.42 : 1.0;
    if (hasNeighborTooClose(px, py, pz, minDistSq * relax)) continue;

    readTriNormal(lo, tmpN);
    const id = out.length;
    out.push({
      x: px,
      y: py,
      z: pz,
      nx: tmpN.x,
      ny: tmpN.y,
      nz: tmpN.z,
      depth: 0,
      isShell: true,
    });
    insertGrid(px, py, pz, id);
    shellEmitted++;
  }

  // Pass 2: True BVH SDF interior volume filling (even spacing inside, never clumped at surface)
  let innerEmitted = 0;
  const maxDistNorm = Math.max(0.08, Math.min(size.x, size.y, size.z) * 0.45);
  const maxInnerAttempts = Math.max(innerWant * 10, 200);
  for (let attempt = 0; attempt < maxInnerAttempts && innerEmitted < innerWant; attempt++) {
    tmpPt.set(
      box.min.x + opts.rng() * size.x,
      box.min.y + opts.rng() * size.y,
      box.min.z + opts.rng() * size.z
    );
    if (!isPointInsideBvh(bvh, tmpPt, tmpRay)) continue;

    const hit = bvh.closestPointToPoint(tmpPt, hitTarget);
    if (!hit) continue;

    const dist = hit.distance;
    const relax = attempt > maxInnerAttempts * 0.7 ? 0.36 : 0.85;
    if (hasNeighborTooClose(tmpPt.x, tmpPt.y, tmpPt.z, minDistSq * relax)) continue;

    readTriNormal(hit.faceIndex, tmpN);
    // Point normal radially outward along vector from interior sample to closest surface hit
    if (dist > 1e-4) {
      tmpAB.subVectors(hit.point, tmpPt).normalize();
      tmpN.lerp(tmpAB, 0.5).normalize();
    }
    const isShell = dist <= shellBand;
    const id = out.length;
    out.push({
      x: tmpPt.x,
      y: tmpPt.y,
      z: tmpPt.z,
      nx: tmpN.x,
      ny: tmpN.y,
      nz: tmpN.z,
      depth: Math.min(1, dist / maxDistNorm),
      isShell,
    });
    insertGrid(tmpPt.x, tmpPt.y, tmpPt.z, id);
    innerEmitted++;
  }

  workGeo.dispose();

  const sc = opts.scale ?? 1;
  const ox = opts.offset?.[0] ?? 0;
  const oy = opts.offset?.[1] ?? 0;
  const oz = opts.offset?.[2] ?? 0;
  if (sc !== 1 || ox !== 0 || oy !== 0 || oz !== 0) {
    for (let i = 0; i < out.length; i++) {
      out[i].x = out[i].x * sc + ox;
      out[i].y = out[i].y * sc + oy;
      out[i].z = out[i].z * sc + oz;
    }
  }
  return out;
}

/**
 * Fast 3D spatial-hash blue-noise/SDF repulsion pass over raw DroneWriter points.
 * Eliminates bright overlap clumps at joints (shoulders/legs/digits) and spreads
 * drones evenly into adjacent gaps while gently anchoring them back to their silhouette.
 */
export function relaxDroneFormationSdf(
  xs: number[],
  ys: number[],
  zs: number[],
  layers: number[],
  kinds: number[],
  opts: SdfRelaxOptions
): number {
  const n = xs.length;
  if (n < 2) return 0;

  const minDist = Math.max(0.05, opts.minDist);
  const minDistSq = minDist * minDist;
  const invCell = 1 / minDist;
  const iters = Math.max(1, Math.min(4, opts.iterations ?? 2));
  const maxDrift = Math.max(0.02, opts.maxDrift ?? minDist * 0.85);
  const maxDriftSq = maxDrift * maxDrift;

  const ax = Float32Array.from(xs);
  const ay = Float32Array.from(ys);
  const az = Float32Array.from(zs);
  const dxBuf = new Float32Array(n);
  const dyBuf = new Float32Array(n);
  const dzBuf = new Float32Array(n);

  const locked = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    // Keep grounded waterfalls/niagara/cut01 swirl & custom masked points tightly seated
    if (opts.lockMask?.(i) || kinds[i] === 3 || kinds[i] === 5) locked[i] = 1;
  }

  let movedPairs = 0;
  for (let it = 0; it < iters; it++) {
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (locked[i]) continue;
      const k = cellKey(
        Math.floor(xs[i] * invCell),
        Math.floor(ys[i] * invCell),
        Math.floor(zs[i] * invCell)
      );
      const bucket = grid.get(k);
      if (bucket) bucket.push(i);
      else grid.set(k, [i]);
    }

    dxBuf.fill(0);
    dyBuf.fill(0);
    dzBuf.fill(0);

    for (let i = 0; i < n; i++) {
      if (locked[i]) continue;
      const xi = xs[i];
      const yi = ys[i];
      const zi = zs[i];
      const li = layers[i];
      const gx = Math.floor(xi * invCell);
      const gy = Math.floor(yi * invCell);
      const gz = Math.floor(zi * invCell);

      let checked = 0;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            const bucket = grid.get(cellKey(gx + ox, gy + oy, gz + oz));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const j = bucket[b];
              if (j <= i || layers[j] !== li) continue;
              // Cap neighbor checks in super-dense clumps so runtime stays linear
              if (++checked > 22) break;
              const rx = xi - xs[j];
              const ry = yi - ys[j];
              const rz = zi - zs[j];
              const dSq = rx * rx + ry * ry + rz * rz;
              if (dSq >= minDistSq) continue;
              const d = Math.sqrt(dSq);
              const invD = d > 1e-4 ? 1 / d : 0;
              // Deterministic fallback separation axis for exact coincidences
              const px = d > 1e-4 ? rx * invD : ((i * 7 + j * 13) % 11 - 5) * 0.2;
              const py = d > 1e-4 ? ry * invD : ((i * 11 + j * 5) % 11 - 5) * 0.2;
              const pz = d > 1e-4 ? rz * invD : ((i * 3 + j * 17) % 11 - 5) * 0.2;
              const push = (minDist - d) * 0.34;
              dxBuf[i] += px * push;
              dyBuf[i] += py * push;
              dzBuf[i] += pz * push;
              dxBuf[j] -= px * push;
              dyBuf[j] -= py * push;
              dzBuf[j] -= pz * push;
              movedPairs++;
            }
          }
        }
      }
    }

    // Apply repulsion + gentle spring pull back to original anchor + hard drift clamp
    const anchorPull = 0.24;
    for (let i = 0; i < n; i++) {
      if (locked[i]) continue;
      let nx = xs[i] + dxBuf[i] + (ax[i] - xs[i]) * anchorPull;
      let ny = ys[i] + dyBuf[i] + (ay[i] - ys[i]) * anchorPull;
      let nz = zs[i] + dzBuf[i] + (az[i] - zs[i]) * anchorPull;
      const ex = nx - ax[i];
      const ey = ny - ay[i];
      const ez = nz - az[i];
      const eSq = ex * ex + ey * ey + ez * ez;
      if (eSq > maxDriftSq) {
        const s = maxDrift / Math.sqrt(eSq);
        nx = ax[i] + ex * s;
        ny = ay[i] + ey * s;
        nz = az[i] + ez * s;
      }
      xs[i] = nx;
      ys[i] = ny;
      zs[i] = nz;
    }
  }

  return movedPairs;
}
