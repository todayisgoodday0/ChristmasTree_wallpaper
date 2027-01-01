import * as THREE from 'three';
import { GPUComputationRenderer, type Variable } from 'three/examples/jsm/misc/GPUComputationRenderer.js';
import { ACT4_DECK_Y, ACT4_MAX_DRONES, ACT4_SEA_Y } from './act4DroneFormations.ts';

/** 144 x 144 = 20,736 texels => covers full ACT4_MAX_DRONES (20,000) in one ping-pong pass */
export const SWARM_TEX_SIZE = 144;

/**
 * Builds a sleek, ultra-low-poly 3D quadcopter chassis geometry (~44 triangles)
 * for GPU InstancedMesh rendering:
 *  - aPart = 0.0: central LED emitter octahedron dome (bright saturated formation color)
 *  - aPart = 0.5: 4 angled X-frame carbon arms (subtle metallic dark rim)
 *  - aPart = 1.0: 4 horizontal spinning rotor discs (faint airspeed-reactive halo)
 */
export function buildQuadcopterDroneGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const parts: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    part: number
  ) => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    parts.push(part, part, part);
  };

  // 1) Central LED emitter octahedron (radius 0.55 so LED reads crisply at show distance)
  const r = 0.52;
  const h = 0.42;
  const top: [number, number, number] = [0, h, 0];
  const bot: [number, number, number] = [0, -h * 1.15, 0];
  const ring: Array<[number, number, number]> = [
    [r, 0, 0],
    [0, 0, r],
    [-r, 0, 0],
    [0, 0, -r],
  ];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    pushTri(top, b, a, 0.0);
    pushTri(bot, a, b, 0.0);
  }

  // 2) 4 X-frame arms + 4 rotor discs
  const armAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  const armLen = 1.05;
  const armW = 0.14;
  const armY = 0.16;
  const rotorR = 0.42;
  const rotorY = 0.24;

  for (const ang of armAngles) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const px = -sa * armW;
    const pz = ca * armW;
    const tipX = ca * armLen;
    const tipZ = sa * armLen;

    // Slender arm blade (double-sided quad via 2 tris)
    const a0: [number, number, number] = [px * 0.8, 0.05, pz * 0.8];
    const a1: [number, number, number] = [-px * 0.8, 0.05, -pz * 0.8];
    const a2: [number, number, number] = [tipX - px * 0.55, armY, tipZ - pz * 0.55];
    const a3: [number, number, number] = [tipX + px * 0.55, armY, tipZ + pz * 0.55];
    pushTri(a0, a2, a1, 0.5);
    pushTri(a0, a3, a2, 0.5);

    // 4-segment spinning rotor disc diamond centered on motor pod
    const center: [number, number, number] = [tipX, rotorY, tipZ];
    for (let s = 0; s < 4; s++) {
      const th0 = ang + (s / 4) * Math.PI * 2;
      const th1 = ang + ((s + 1) / 4) * Math.PI * 2;
      const r0: [number, number, number] = [tipX + Math.cos(th0) * rotorR, rotorY, tipZ + Math.sin(th0) * rotorR];
      const r1: [number, number, number] = [tipX + Math.cos(th1) * rotorR, rotorY, tipZ + Math.sin(th1) * rotorR];
      pushTri(center, r1, r0, 1.0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  return geo;
}

/**
 * Generates packed UV texel coordinates for instanced drones inside SWARM_TEX_SIZE x SWARM_TEX_SIZE.
 */
export function buildSwarmUvs(count = ACT4_MAX_DRONES): Float32Array {
  const uvs = new Float32Array(count * 2);
  const inv = 1 / SWARM_TEX_SIZE;
  for (let i = 0; i < count; i++) {
    const col = i % SWARM_TEX_SIZE;
    const row = Math.floor(i / SWARM_TEX_SIZE);
    uvs[i * 2] = (col + 0.5) * inv;
    uvs[i * 2 + 1] = (row + 0.5) * inv;
  }
  return uvs;
}

const SIM_COMMON_GLSL = /* glsl */ `
  float easeInOutCubic(float t) {
    return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;
  }

  vec3 computeChoreoSeat(float k, vec3 refPos, float ph, float uTime, float uSeaY, float uDeckY) {
    vec3 pos = refPos;
    float skyLift = 2.15;
    if (k > 0.5 && k < 1.5) {
      pos.y += sin(refPos.x * 0.45 - uTime * 2.0 + ph * 3.0) * 0.14;
      pos.z += cos(refPos.x * 0.35 - uTime * 1.5) * 0.16;
    } else if (k > 2.5 && k < 3.5) {
      if (refPos.y < uDeckY + 0.14) {
        float span = max(1.6, (uDeckY - uSeaY) + 0.7);
        float flow = fract((uDeckY + 0.08 - refPos.y) / span + uTime * (0.48 + ph * 0.24));
        float accel = flow * flow;
        pos.y = uDeckY + 0.08 - accel * span;
        pos.z += flow * (0.14 + 0.22 * flow);
        skyLift = 0.0;
      } else {
        float uW = clamp((refPos.x + 17.5) / 35.0, 0.0, 1.0);
        float dL2 = (uW - 0.16) / 0.14;
        float dL1 = (uW - 0.33) / 0.135;
        float dC  = (uW - 0.50) / 0.145;
        float dR1 = (uW - 0.67) / 0.135;
        float dR2 = (uW - 0.84) / 0.14;
        float pL2 = 0.72 * exp(-(dL2 * dL2) * 2.15);
        float pL1 = 0.86 * exp(-(dL1 * dL1) * 2.15);
        float pC  = 1.00 * exp(-(dC * dC) * 2.15);
        float pR1 = 0.86 * exp(-(dR1 * dR1) * 2.15);
        float pR2 = 0.72 * exp(-(dR2 * dR2) * 2.15);
        float peakEnv = max(0.30, max(max(pL2, pR2), max(max(pL1, pR1), pC)));
        float crestY = uSeaY + (9.8 - uSeaY) * peakEnv - 0.35;
        float baseDeckY = uDeckY + 0.18;
        float fallSpan = max(1.6, crestY - baseDeckY);
        float fall = fract((crestY - refPos.y) / fallSpan + uTime * (0.36 + ph * 0.20));
        float accel = fall * fall;
        pos.y = crestY - accel * fallSpan;
        pos.z += fall * (0.16 + 0.26 * fall);
        pos.x += sin(uTime * 3.4 + ph * 19.0) * smoothstep(0.72, 1.0, fall) * 0.14;
        skyLift = 2.15;
      }
    } else if (k > 4.5 && k < 5.5) {
      float va = uTime * 0.28;
      float cv = cos(va);
      float sv = sin(va);
      pos.x = refPos.x * cv - refPos.z * sv;
      pos.z = refPos.x * sv + refPos.z * cv;
      float rDist = length(refPos.xz);
      float rWave = sin(rDist * 0.92 - uTime * 2.4);
      pos.y += rWave * 0.15 * smoothstep(1.2, 5.2, rDist);
      skyLift = 0.0;
    } else if (k > 5.5 && k < 6.5) {
      // Humpback whale (Cut 07 & 09): cohesive S-curve swimming wave + pectoral/fluke sweep
      float wPhase = uTime * 2.15 + refPos.x * 0.42;
      float tailEnv = clamp((1.6 - refPos.x) * 0.22, 0.12, 1.0);
      float finSpan = max(0.0, abs(refPos.z - 1.05) - 0.85);
      pos.y += sin(wPhase) * (0.14 + 0.30 * tailEnv) + sin(uTime * 1.65 - finSpan * 0.45) * finSpan * 0.14;
      pos.z += cos(wPhase * 0.85) * (0.06 + 0.12 * tailEnv);
    } else if (k > 6.5 && k < 7.5) {
      // Aerodynamic Icarus wing flapping + wingtip vortex trails (Cut 08 & 09)
      float wingSpan = max(0.0, abs(refPos.z - 1.45) - 0.36);
      float wPhase = uTime * 3.15 - wingSpan * 0.58;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      float twist = cos(wPhase - 0.45) * wingSpan * 0.09;
      pos.y += flapWave * wingSpan * 0.34;
      pos.x += twist;
      pos.z += sign(refPos.z - 1.45) * (-abs(flapWave) * wingSpan * 0.06);
    } else if (k > 7.5 && k < 8.5) {
      // Sheep flock (Cut 05, 06, 07): cohesive wave-walk bounce along the bridge
      float sPhase = uTime * 2.85 - refPos.x * 0.55;
      pos.y += abs(sin(sPhase)) * 0.16;
      pos.x += sin(sPhase * 0.5) * 0.04;
    } else if (k > 8.5 && k < 9.5) {
      // Winged goat body/legs (Cut 08 & 09): Newtonian lift recoil synced to kind=7 wingbeat
      float wPhase = uTime * 3.15 - 0.55;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      pos.y += -flapWave * 0.22;
      pos.x += cos(wPhase) * 0.06;
    } else if (k > 9.5 && k < 10.5) {
      // Cut 11 happy tail wag & warm affection spark pulse at tip of '7'
      float wag = sin(uTime * 6.8 + ph * 2.5);
      pos.z += wag * 0.22;
      pos.y += abs(wag) * 0.09;
    } else if (k > 10.5 && k < 11.5) {
      // Cut 02/03/04 goat breathing + subtle determined hoof stomp
      float breath = sin(uTime * 1.65);
      float stomp = pow(max(0.0, sin(uTime * 1.35)), 6.0);
      pos.y += breath * 0.06 - stomp * 0.09;
      pos.x += stomp * 0.06;
    } else if (k > 11.5 && k < 12.5) {
      // Cut 04 meteor shower energy pulse converging inward onto goat (-5.8, 1.15, 1.65)
      vec3 toGoat = vec3(-5.8, 1.15, 1.65) - refPos;
      float gDist = length(toGoat);
      vec3 gDir = toGoat / max(0.25, gDist);
      float eWave = pow(max(0.0, sin(gDist * 0.55 + uTime * 3.8)), 4.0);
      pos += gDir * (eWave * 0.16);
    } else if (k > 12.5 && k < 13.5) {
      // Cut 06 goat anticipation crouch-coil before the leap
      float coil = pow(max(0.0, sin(uTime * 1.55)), 2.5);
      float relH = max(0.0, refPos.y - 2.35);
      pos.y += -relH * 0.08 * coil - coil * 0.08;
      pos.x += -coil * 0.14;
    } else if (k > 13.5 && k < 14.5) {
      // Cut 10 goat landing squash & damped rebound anchored at front hooves (y=4.38)
      float lt = fract(uTime * 0.34);
      float win = smoothstep(0.0, 0.08, lt) * (1.0 - smoothstep(0.76, 1.0, lt));
      float imp = sin(lt * 15.70796) * exp(-lt * 4.2) * win;
      float relY = max(0.0, refPos.y - 4.38);
      pos.y += -relY * 0.13 * imp - imp * 0.05;
      pos.x += imp * 0.05;
    } else if (k > 14.5) {
      // Cut 10 golden shockwave ring expanding radially from front hooves (-1.78, 4.38, 0.95)
      float lt = fract(uTime * 0.34);
      float burst = smoothstep(0.0, 0.85, lt);
      vec3 rVec = vec3(refPos.x + 1.78, 0.0, refPos.z - 0.95);
      float rLen = max(0.15, length(rVec));
      pos += (rVec / rLen) * (burst * 0.85);
      pos.y += sin(lt * 3.14159265) * 0.10;
    }
    pos.y += skyLift;
    return pos;
  }

  vec3 computeTarget(
    vec4 fromData,
    vec4 toData,
    vec4 seed,
    float uMorph,
    float uTime,
    float uSeaY,
    float uDeckY,
    out float localM
  ) {
    float stagger = seed.x;
    float arcH = seed.y;
    float ph = seed.z;
    localM = clamp((uMorph - stagger * 0.65) / 0.68, 0.0, 1.0);
    float eM = easeInOutCubic(localM);
    float arcEnv = sin(localM * 3.14159265);

    vec3 cFrom = computeChoreoSeat(fromData.w, fromData.xyz, ph, uTime, uSeaY, uDeckY);
    vec3 cTo = computeChoreoSeat(toData.w, toData.xyz, ph, uTime, uSeaY, uDeckY);
    vec3 p = mix(cFrom, cTo, eM);

    // Curved 3D flocking sweep during morphs
    float swirlAng = (1.0 - eM) * (ph * 2.0 - 1.0) * 1.45;
    float cs = cos(swirlAng * arcEnv * 0.45);
    float sn = sin(swirlAng * arcEnv * 0.45);
    vec2 rotXZ = vec2(p.x * cs - p.z * sn, p.x * sn + p.z * cs);
    p.x = mix(p.x, rotXZ.x, arcEnv * 0.30);
    p.z = mix(p.z, rotXZ.y, arcEnv * 0.30) + sin(ph * 6.283 + uTime * 1.1) * arcEnv * 1.15;
    p.y += arcEnv * (0.75 + arcH * 1.85);

    // Subtle idle hover drift
    p.x += sin(uTime * 0.85 + ph * 12.0) * 0.032;
    p.y += cos(uTime * 1.05 + ph * 16.0) * 0.032;
    return p;
  }
`;

const SIM_VEL_FRAG = /* glsl */ `
  uniform sampler2D uFromPosTex;
  uniform sampler2D uToPosTex;
  uniform sampler2D uSeedTex;
  uniform float uMorph;
  uniform float uTime;
  uniform float uDt;
  uniform float uSeaY;
  uniform float uDeckY;
  uniform float uSnap;

  ${SIM_COMMON_GLSL}

  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec4 curPos = texture2D(texturePosition, uv);
    vec4 curVel = texture2D(textureVelocity, uv);
    vec4 fromData = texture2D(uFromPosTex, uv);
    vec4 toData = texture2D(uToPosTex, uv);
    vec4 seed = texture2D(uSeedTex, uv);

    float localM;
    vec3 target = computeTarget(fromData, toData, seed, uMorph, uTime, uSeaY, uDeckY, localM);

    if (uSnap > 0.5) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }

    vec3 diff = target - curPos.xyz;
    float arcEnv = sin(localM * 3.14159265);

    // Spring-damper steering: agile flocking mid-transit, tight lock-in when settled
    float kSpring = mix(42.0, 18.0, arcEnv);
    float damping = mix(9.2, 4.8, arcEnv);
    vec3 acc = diff * kSpring - curVel.xyz * damping;

    // Pairwise collision avoidance against 6 golden-ratio strided neighbor probes
    // Keeps drones safely separated during morph crossings so swarms flow around each other
    float sepWeight = 0.35 + arcEnv * 3.6;
    float minSep = mix(0.16, 0.56, arcEnv);
    vec3 sep = vec3(0.0);
    for (int i = 1; i <= 6; i++) {
      float fi = float(i);
      vec2 offset = vec2(
        fract(fi * 0.6180339 + seed.z) - 0.5,
        fract(fi * 0.3819660 + seed.x) - 0.5
      ) * 0.38;
      vec2 nUv = fract(uv + offset);
      vec3 nPos = texture2D(texturePosition, nUv).xyz;
      vec3 away = curPos.xyz - nPos;
      float dSq = dot(away, away);
      if (dSq > 0.0001 && dSq < minSep * minSep) {
        float d = sqrt(dSq);
        sep += (away / d) * (minSep - d);
      }
    }
    acc += sep * sepWeight;

    // Gentle curl-like swirl during active transit prevents deadlocks on head-on crossings
    if (arcEnv > 0.05) {
      acc.x += sin(curPos.y * 0.7 + uTime * 1.9 + seed.z * 6.283) * arcEnv * 2.2;
      acc.z += cos(curPos.x * 0.7 - uTime * 1.6 + seed.x * 6.283) * arcEnv * 2.2;
    }

    // Fast waterfalls/swirl seats track target velocity cleanly without lag
    float isDynamicSeat = step(2.5, toData.w) * (1.0 - step(3.5, toData.w))
                        + step(4.5, toData.w) * (1.0 - step(5.5, toData.w));
    vec3 nextVel = curVel.xyz + acc * uDt;
    float spd = length(nextVel);
    float maxSpd = mix(24.0, 32.0, isDynamicSeat);
    if (spd > maxSpd) {
      nextVel = (nextVel / spd) * maxSpd;
      spd = maxSpd;
    }
    gl_FragColor = vec4(nextVel, spd);
  }
`;

const SIM_POS_FRAG = /* glsl */ `
  uniform sampler2D uFromPosTex;
  uniform sampler2D uToPosTex;
  uniform sampler2D uSeedTex;
  uniform float uMorph;
  uniform float uTime;
  uniform float uDt;
  uniform float uSeaY;
  uniform float uDeckY;
  uniform float uSnap;

  ${SIM_COMMON_GLSL}

  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec4 curPos = texture2D(texturePosition, uv);
    vec4 vel = texture2D(textureVelocity, uv);
    vec4 fromData = texture2D(uFromPosTex, uv);
    vec4 toData = texture2D(uToPosTex, uv);
    vec4 seed = texture2D(uSeedTex, uv);

    float localM;
    vec3 target = computeTarget(fromData, toData, seed, uMorph, uTime, uSeaY, uDeckY, localM);

    if (uSnap > 0.5) {
      gl_FragColor = vec4(target, localM);
      return;
    }

    // Keep dynamic waterfalls/swirls locked smoothly while morphing swarms use full ping-pong integration
    float isInstantSeat = step(2.5, toData.w) * (1.0 - step(3.5, toData.w)) * step(0.95, uMorph);
    vec3 nextPos = curPos.xyz + vel.xyz * uDt;
    // Soft safety tether ensures zero numeric blow-ups on frame drops
    vec3 err = target - nextPos;
    float errLen = length(err);
    if (errLen > 4.5 && localM > 0.85) {
      nextPos = mix(nextPos, target, 0.35);
    }
    nextPos = mix(nextPos, target, isInstantSeat * 0.72);
    gl_FragColor = vec4(nextPos, localM);
  }
`;

/**
 * Ping-pong GPUComputationRenderer drone swarm simulation (WebGL2 only).
 * Computes collision-avoiding flocking trajectories and true aerodynamic velocities
 * in floating-point textures so InstancedMesh quadcopters bank/tilt into motion.
 */
export class Act4GpuSwarmSim {
  private gpuCompute: GPUComputationRenderer;
  private posVar: Variable;
  private velVar: Variable;
  private fromPosData: Float32Array;
  private toPosData: Float32Array;
  private seedData: Float32Array;
  private fromPosTex: THREE.DataTexture;
  private toPosTex: THREE.DataTexture;
  private seedTex: THREE.DataTexture;
  private initialized = false;

  private constructor(renderer: THREE.WebGLRenderer, seeds: Float32Array) {
    this.gpuCompute = new GPUComputationRenderer(SWARM_TEX_SIZE, SWARM_TEX_SIZE, renderer);
    this.gpuCompute.setDataType(THREE.FloatType);

    const texelCount = SWARM_TEX_SIZE * SWARM_TEX_SIZE;
    this.fromPosData = new Float32Array(texelCount * 4);
    this.toPosData = new Float32Array(texelCount * 4);
    this.seedData = new Float32Array(texelCount * 4);
    this.seedData.set(seeds.subarray(0, Math.min(seeds.length, this.seedData.length)));

    this.fromPosTex = new THREE.DataTexture(this.fromPosData, SWARM_TEX_SIZE, SWARM_TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);
    this.toPosTex = new THREE.DataTexture(this.toPosData, SWARM_TEX_SIZE, SWARM_TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);
    this.seedTex = new THREE.DataTexture(this.seedData, SWARM_TEX_SIZE, SWARM_TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);
    for (const t of [this.fromPosTex, this.toPosTex, this.seedTex]) {
      t.minFilter = THREE.NearestFilter;
      t.magFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
    }

    const dtPos = this.gpuCompute.createTexture();
    const dtVel = this.gpuCompute.createTexture();
    this.posVar = this.gpuCompute.addVariable('texturePosition', SIM_POS_FRAG, dtPos);
    this.velVar = this.gpuCompute.addVariable('textureVelocity', SIM_VEL_FRAG, dtVel);

    this.gpuCompute.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    this.gpuCompute.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);

    for (const v of [this.posVar, this.velVar]) {
      v.material.uniforms = {
        uFromPosTex: { value: this.fromPosTex },
        uToPosTex: { value: this.toPosTex },
        uSeedTex: { value: this.seedTex },
        uMorph: { value: 1.0 },
        uTime: { value: 0.0 },
        uDt: { value: 0.016 },
        uSeaY: { value: ACT4_SEA_Y },
        uDeckY: { value: ACT4_DECK_Y },
        uSnap: { value: 1.0 },
      };
    }

    const err = this.gpuCompute.init();
    if (err !== null) {
      this.dispose();
      throw new Error(`GPUComputationRenderer init failed: ${err}`);
    }
    this.initialized = true;
  }

  /**
   * Attempts to initialize GPU ping-pong simulation if WebGL2 float render targets are supported.
   * Returns null cleanly on legacy WebGL1 or software renderers so the engine falls back safely.
   */
  static tryCreate(
    renderer: THREE.WebGLRenderer,
    seeds: Float32Array,
    isSoftwareGl: boolean
  ): Act4GpuSwarmSim | null {
    if (isSoftwareGl) return null;
    try {
      const gl = renderer.getContext();
      if (!renderer.capabilities.isWebGL2) return null;
      const extFloat = gl.getExtension('EXT_color_buffer_float');
      if (!extFloat) return null;
      return new Act4GpuSwarmSim(renderer, seeds);
    } catch {
      return null;
    }
  }

  uploadTargets(
    fromPos: Float32Array,
    toPos: Float32Array,
    fromMeta: Float32Array,
    toMeta: Float32Array,
    snapImmediately: boolean
  ): void {
    const count = Math.min(ACT4_MAX_DRONES, Math.floor(fromPos.length / 3));
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      this.fromPosData[i4] = fromPos[i3];
      this.fromPosData[i4 + 1] = fromPos[i3 + 1];
      this.fromPosData[i4 + 2] = fromPos[i3 + 2];
      this.fromPosData[i4 + 3] = fromMeta[i * 2];

      this.toPosData[i4] = toPos[i3];
      this.toPosData[i4 + 1] = toPos[i3 + 1];
      this.toPosData[i4 + 2] = toPos[i3 + 2];
      this.toPosData[i4 + 3] = toMeta[i * 2];
    }
    this.fromPosTex.needsUpdate = true;
    this.toPosTex.needsUpdate = true;
    if (snapImmediately) {
      this.step(1.0, 0.0, 0.016, true);
    }
  }

  step(morph: number, animTime: number, dtSec: number, forceSnap = false): void {
    if (!this.initialized) return;
    const clampedDt = Math.min(0.05, Math.max(0.001, dtSec));
    for (const v of [this.posVar, this.velVar]) {
      const u = v.material.uniforms;
      u.uMorph.value = morph;
      u.uTime.value = animTime;
      u.uDt.value = clampedDt;
      u.uSnap.value = forceSnap ? 1.0 : 0.0;
    }
    this.gpuCompute.compute();
  }

  getPositionTexture(): THREE.Texture {
    return this.gpuCompute.getCurrentRenderTarget(this.posVar).texture;
  }

  getVelocityTexture(): THREE.Texture {
    return this.gpuCompute.getCurrentRenderTarget(this.velVar).texture;
  }

  dispose(): void {
    this.fromPosTex?.dispose();
    this.toPosTex?.dispose();
    this.seedTex?.dispose();
    this.gpuCompute?.dispose();
    this.initialized = false;
  }
}
