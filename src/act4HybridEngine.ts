

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Act4HeroSculptureLayer } from './act4HeroSculptures.ts';
import {
  ACT4_SCENES,
  type Act4Backend,
  type Act4PerfBudget,
  type Act4PerfTier,
  type Act4SceneMeta,
  createPerfGovernor,
  getResponsiveCameraParams,
  resolveAct4Scene,
  updatePerfGovernor,
} from './act4HybridConfig.ts';
import {
  ACT4_DECK_Y,
  ACT4_MAX_DRONES,
  ACT4_SEA_Y,
  type DroneFormationBuffer,
  type DroneLandmark,
  buildAct4DroneFormation,
  computeDroneMorphProgress,
  extractDroneLandmarks,
  getSceneSilhouetteSpecs,
} from './act4DroneFormations.ts';
import {
  Act4GpuSwarmSim,
  buildQuadcopterDroneGeometry,
  buildSwarmUvs,
} from './act4DroneSwarm.ts';

const MAX_WISH_SPARKS = 32;
const FW_RAYS_PER_BURST = 28;
const FW_TRAIL_PER_RAY = 8;
const SPARK_PER_BURST = FW_RAYS_PER_BURST * FW_TRAIL_PER_RAY;
const TOTAL_SPARK_POINTS = MAX_WISH_SPARKS * SPARK_PER_BURST;
const STAR_COUNT = 1800;

export interface Act4EngineStatus {
  backend: Act4Backend;
  tier: Act4PerfTier;
  sceneIndex: number;
  activeParticles: number;
  isSoftwareGl: boolean;
}

type BurstKind = 'chrysanthemum' | 'willow' | 'double' | 'ring';

interface WishBurst {
  ox: number;
  oy: number;
  oz: number;
  age: number;
  maxAge: number;
  colA: THREE.Color;
  colB: THREE.Color;
  isUserWish: boolean;
  kind?: BurstKind;
  scale?: number;
  tiltX?: number;
  tiltZ?: number;
}

function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function mapTierDroneCount(tier: Act4PerfTier, isSoftwareGl: boolean, isMobile = false): number {
  // Larger, more luminous LED drone points allow fewer active drones with crisper cohesion.
  if (isMobile) {
    if (isSoftwareGl || tier === 'low') return 5800;
    if (tier === 'mid') return 7600;
    return 9600;
  }
  if (isSoftwareGl || tier === 'low') return 8600;
  if (tier === 'mid') return 11200;
  return 14500;
}

const DRONE_VERT_GLSL =  `
  attribute vec3 aFromPos;
  attribute vec3 aToPos;
  attribute vec3 aFromCol;
  attribute vec3 aToCol;
  attribute vec4 aSeed; // x=stagger(0..0.44), y=arcHeight, z=shimmerPhase, w=sizeScale
  attribute vec2 aFromMeta; // outgoing scene: x=kind, y=layer + contour*0.5
  attribute vec2 aMeta;     // incoming scene: x=kind, y=layer + contour*0.5 (0=bg, 1=mid, 2=hero; frac>=0.25 => contour peak)

  uniform float uMorph;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uIsReflection;
  uniform float uIsTrail;
  uniform float uPassMode; // 0.0 = Normal saturated body pass, 1.0 = Additive contour peak pass
  uniform float uSeaY;
  uniform float uDeckY;
  uniform float uPointScale;
  uniform float uBeat;
  uniform float uHeroLight;
  uniform float uMidLight;
  uniform float uBgLight;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vHot;
  varying float vCoreMix;
  varying float vPassMode;

  float easeInOutCubic(float t) {
    return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;
  }

  void applyChoreo(
    float k,
    vec3 refPos,
    float ph,
    inout vec3 pos,
    inout vec3 colMul,
    out float skyLift
  ) {
    skyLift = 2.15;
    if (k > 0.5 && k < 1.5) {
      pos.y += sin(refPos.x * 0.45 - uTime * 2.0 + ph * 3.0) * 0.14;
      pos.z += cos(refPos.x * 0.35 - uTime * 1.5) * 0.16;
    } else if (k > 1.5 && k < 2.5) {
      colMul *= 0.80 + 0.28 * sin(uTime * 4.6 + ph * 31.4);
    } else if (k > 2.5 && k < 3.5) {
      // Strictly separate bridge-level Niagara curtain (Cut 11) from elevated cliff waterfall (Cut 3)
      // Uses parabolic gravitational free-fall (y ~ t^2) instead of constant linear escalator drop
      if (refPos.y < uDeckY + 0.14) {
        float span = max(1.6, (uDeckY - uSeaY) + 0.7);
        float flow = fract((uDeckY + 0.08 - refPos.y) / span + uTime * (0.48 + ph * 0.24));
        float accel = flow * flow;
        pos.y = uDeckY + 0.08 - accel * span;
        pos.z += flow * (0.14 + 0.22 * flow);
        colMul *= (0.76 + (1.0 - flow) * 0.24 + smoothstep(0.78, 1.0, flow) * 0.28);
        skyLift = 0.0;
      } else {
        // Cut 3 vertical crimson waterfall cascading under gravity from the 5 Irworobongdo peaks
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
        // Mist spread near splash impact
        pos.x += sin(uTime * 3.4 + ph * 19.0) * smoothstep(0.72, 1.0, fall) * 0.14;
        colMul *= (0.82 + (1.0 - fall) * 0.24 + smoothstep(0.76, 1.0, fall) * 0.32);
        skyLift = 2.15;
      }
    } else if (k > 3.5 && k < 4.5) {
      colMul *= 0.92 + 0.14 * sin(uTime * 2.4 + ph * 9.0) + uBeat * 0.10;
    } else if (k > 4.5 && k < 5.5) {
      // Cut 01 sea-surface staging swirl + expanding radial water ripple (skyLift = 0.0)
      float va = uTime * 0.28;
      float cv = cos(va);
      float sv = sin(va);
      pos.x = refPos.x * cv - refPos.z * sv;
      pos.z = refPos.x * sv + refPos.z * cv;
      float rDist = length(refPos.xz);
      float rWave = sin(rDist * 0.92 - uTime * 2.4);
      pos.y += rWave * 0.15 * smoothstep(1.2, 5.2, rDist);
      colMul *= 0.88 + 0.20 * max(-0.4, rWave);
      skyLift = 0.0;
    } else if (k > 5.5 && k < 6.5) {
      float wPhase = uTime * 2.15 + refPos.x * 0.42;
      float tailEnv = clamp((1.6 - refPos.x) * 0.22, 0.12, 1.0);
      float finSpan = max(0.0, abs(refPos.z - 1.05) - 0.85);
      pos.y += sin(wPhase) * (0.14 + 0.30 * tailEnv) + sin(uTime * 1.65 - finSpan * 0.45) * finSpan * 0.14;
      pos.z += cos(wPhase * 0.85) * (0.06 + 0.12 * tailEnv);
      colMul *= 0.90 + 0.18 * sin(uTime * 2.4 + refPos.x * 0.55);
    } else if (k > 6.5 && k < 7.5) {
      float wingSpan = max(0.0, abs(refPos.z - 1.45) - 0.36);
      float wPhase = uTime * 3.15 - wingSpan * 0.58;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      float twist = cos(wPhase - 0.45) * wingSpan * 0.09;
      pos.y += flapWave * wingSpan * 0.34;
      pos.x += twist;
      pos.z += sign(refPos.z - 1.45) * (-abs(flapWave) * wingSpan * 0.06);
      colMul *= 0.94 + 0.14 * max(-0.4, flapWave);
    } else if (k > 7.5 && k < 8.5) {
      float sPhase = uTime * 2.85 - refPos.x * 0.55;
      pos.y += abs(sin(sPhase)) * 0.16;
      pos.x += sin(sPhase * 0.5) * 0.04;
      colMul *= 0.90 + 0.24 * max(0.0, sin(uTime * 1.85 - refPos.x * 0.32));
    } else if (k > 8.5 && k < 9.5) {
      float wPhase = uTime * 3.15 - 0.55;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      pos.y += -flapWave * 0.22;
      pos.x += cos(wPhase) * 0.06;
      colMul *= 0.96 + 0.10 * max(0.0, -flapWave);
    } else if (k > 9.5 && k < 10.5) {
      float wag = sin(uTime * 6.8 + ph * 2.5);
      pos.z += wag * 0.22;
      pos.y += abs(wag) * 0.09;
      colMul *= 0.92 + 0.32 * abs(sin(uTime * 2.3 + ph * 6.0));
    } else if (k > 10.5 && k < 11.5) {
      float breath = sin(uTime * 1.65);
      float stomp = pow(max(0.0, sin(uTime * 1.35)), 6.0);
      pos.y += breath * 0.06 - stomp * 0.09;
      pos.x += stomp * 0.06;
      colMul *= 0.95 + 0.08 * breath + 0.22 * stomp;
    } else if (k > 11.5 && k < 12.5) {
      vec3 toGoat = vec3(-5.8, 1.15, 1.65) - refPos;
      float gDist = length(toGoat);
      vec3 gDir = toGoat / max(0.25, gDist);
      float eWave = pow(max(0.0, sin(gDist * 0.55 + uTime * 3.8)), 4.0);
      pos += gDir * (eWave * 0.16);
      colMul *= 0.80 + 0.65 * eWave;
    } else if (k > 12.5 && k < 13.5) {
      float coil = pow(max(0.0, sin(uTime * 1.55)), 2.5);
      float relH = max(0.0, refPos.y - 2.35);
      pos.y += -relH * 0.08 * coil - coil * 0.08;
      pos.x += -coil * 0.14;
      colMul *= 0.94 + 0.24 * coil;
    } else if (k > 13.5 && k < 14.5) {
      float lt = fract(uTime * 0.34);
      float win = smoothstep(0.0, 0.08, lt) * (1.0 - smoothstep(0.76, 1.0, lt));
      float imp = sin(lt * 15.70796) * exp(-lt * 4.2) * win;
      float relY = max(0.0, refPos.y - 4.38);
      pos.y += -relY * 0.13 * imp - imp * 0.05;
      pos.x += imp * 0.05;
      colMul *= 0.95 + 0.18 * max(0.0, imp);
    } else if (k > 14.5) {
      float lt = fract(uTime * 0.34);
      float burst = smoothstep(0.0, 0.85, lt);
      vec3 rVec = vec3(refPos.x + 1.78, 0.0, refPos.z - 0.95);
      float rLen = max(0.15, length(rVec));
      pos += (rVec / rLen) * (burst * 0.85);
      pos.y += sin(lt * 3.14159265) * 0.10;
      colMul *= 0.65 + (1.0 - burst) * 0.72;
    }
  }

  void main() {
    float stagger = aSeed.x;
    float arcH = aSeed.y;
    float ph = aSeed.z;
    float szMul = aSeed.w;

    float localM = clamp((uMorph - stagger * 0.65) / 0.68, 0.0, 1.0);
    float eM = easeInOutCubic(localM);
    float arcEnv = sin(localM * 3.14159265);
    float isMorphing = step(0.001, 1.0 - uMorph);

    // Switch role metadata smoothly during the dim transit phase so outgoing drones don't pop
    vec2 activeMeta = mix(aFromMeta, aMeta, step(0.5, localM));
    float layerIdx = floor(activeMeta.y + 0.1);
    float isContour = step(0.25, activeMeta.y - layerIdx);

    // Pass 2 (Additive) renders ONLY structured contour / rim / peak points!
    if (uPassMode > 0.5 && isContour < 0.5) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vHot = 0.0;
      vCoreMix = 0.0;
      vPassMode = uPassMode;
      return;
    }

    // Compute outgoing and incoming live choreography + skyLift independently to avoid transition pops
    vec3 fromPos = aFromPos;
    vec3 fromMul = vec3(1.0);
    float fromLift = 2.15;
    applyChoreo(aFromMeta.x, aFromPos, ph, fromPos, fromMul, fromLift);

    vec3 toPos = aToPos;
    vec3 toMul = vec3(1.0);
    float toLift = 2.15;
    applyChoreo(aMeta.x, aToPos, ph, toPos, toMul, toLift);

    vec3 choreoFrom = fromPos + vec3(0.0, fromLift, 0.0);
    vec3 choreoTo = toPos + vec3(0.0, toLift, 0.0);
    vec3 basePos = mix(choreoFrom, choreoTo, eM);

    // Slight curved 3D formation transit sweep
    float swirlAng = (1.0 - eM) * (ph * 2.0 - 1.0) * 1.45;
    float cs = cos(swirlAng * arcEnv * 0.45);
    float sn = sin(swirlAng * arcEnv * 0.45);
    vec2 rotXZ = vec2(basePos.x * cs - basePos.z * sn, basePos.x * sn + basePos.z * cs);
    basePos.x = mix(basePos.x, rotXZ.x, arcEnv * 0.30);
    basePos.z = mix(basePos.z, rotXZ.y, arcEnv * 0.30) + sin(ph * 6.283 + uTime * 1.1) * arcEnv * 1.15;
    basePos.y += arcEnv * (0.75 + arcH * 1.85);

    // Subtle idle hover drift
    basePos.x += sin(uTime * 0.85 + ph * 12.0) * 0.032;
    basePos.y += cos(uTime * 1.05 + ph * 16.0) * 0.032;

    // Outgoing formation dims -> dark transit nav light -> sequential contour-first ignition!
    float dimOut = 1.0 - smoothstep(0.02, 0.24, localM);
    float igniteStart = mix(0.76, 0.60, isContour);
    float igniteIn = smoothstep(igniteStart, igniteStart + 0.22, localM);
    float litFactor = mix(1.0, max(dimOut, igniteIn), isMorphing);

    vec3 navCol = vec3(0.30, 0.44, 0.72);
    vec3 col = mix(aFromCol * fromMul, aToCol * toMul, smoothstep(0.28, 0.62, localM));
    col = mix(navCol * 0.42, col, litFactor);

    // Subtle crisp lock-in twinkle ONLY as drone reaches its seat (never blinding flash!)
    float lockTwinkle = smoothstep(0.84, 0.94, localM) * (1.0 - smoothstep(0.94, 1.0, localM)) * isMorphing;
    col += vec3(0.18, 0.16, 0.12) * lockTwinkle * isContour;

    // Hero vs. midground vs. background illuminance separation (rich saturated color, zero whiteout!)
    float isHero = step(1.5, layerIdx);
    float isBg = 1.0 - step(0.5, layerIdx);
    float isPeak = step(0.5, uPassMode);

    float layerGainNormal = mix(mix(uMidLight * 1.06, uBgLight * 1.26, isBg), uHeroLight * 1.15, isHero);
    float layerGainPeak = mix(mix(uMidLight * 0.78, uBgLight * 0.60, isBg), uHeroLight * 0.96, isHero);
    float layerGain = mix(layerGainNormal, layerGainPeak, isPeak);

    // Pinpoint jewel LEDs: smaller interior fill + crisper outer contour
    float ptRoleSize = mix(0.80, 1.12, isContour);
    float layerSize = mix(
      mix(mix(0.96, 0.94, isBg), 1.04, isHero),
      mix(mix(0.94, 0.88, isBg), 1.06, isHero),
      isPeak
    ) * ptRoleSize;
    float baseAlpha = mix(
      mix(mix(0.78, 0.82, isBg), mix(0.78, 0.95, isContour), isHero),
      mix(mix(0.32, 0.24, isBg), 0.48, isHero),
      isPeak
    );
    float alpha = baseAlpha * mix(0.34, 1.0, litFactor);
    float coreMix = mix(
      mix(0.14, 0.30, isContour),
      mix(0.24, 0.52, isContour),
      isPeak
    ) * litFactor;
    col *= layerGain;

    if (uIsTrail > 0.5) {
      if (isMorphing < 0.5) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        vAlpha = 0.0;
        vColor = col;
        vHot = 0.0;
        vCoreMix = 0.0;
        vPassMode = uPassMode;
        return;
      }
      // Faint trailing light-streak behind flying drones during cut morphs
      float trailM = clamp(localM - 0.055, 0.0, 1.0);
      float teM = easeInOutCubic(trailM);
      float tArc = sin(trailM * 3.14159265);
      vec3 tPos = mix(choreoFrom, choreoTo, teM);
      tPos.y += tArc * (0.75 + arcH * 1.85);
      basePos = tPos;
      alpha *= 0.28 * arcEnv;
      col = mix(col, vec3(0.95, 0.85, 0.65), 0.25);
    }

    if (uIsReflection > 0.5) {
      // Mirror sky drones across the night sea surface with horizontal wave ripple
      float aboveSea = basePos.y - uSeaY;
      if (aboveSea <= 0.08) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        vAlpha = 0.0;
        vColor = col;
        vHot = 0.0;
        vCoreMix = 0.0;
        vPassMode = uPassMode;
        return;
      }
      float ripple = sin(uTime * 2.3 + aboveSea * 2.6 + basePos.x * 0.72) * (0.14 + aboveSea * 0.032);
      basePos.y = uSeaY - aboveSea * 0.64;
      basePos.x += ripple;
      basePos.z += cos(uTime * 1.8 + basePos.x * 0.5) * 0.12;
      float atten = exp(-aboveSea * 0.12);
      alpha *= 0.30 * atten;
      col *= vec3(0.86, 0.84, 0.96);
    }

    vec4 mvPos = modelViewMatrix * vec4(basePos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float dist = max(6.0, -mvPos.z);
    // 3D aerial depth cue: nearer drones on front shell pop crisper than far back-shell drones
    float depthCue = clamp(1.14 - (dist - 19.0) * 0.015, 0.72, 1.16);
    col *= depthCue;

    float baseSize = (isPeak > 0.5 ? 142.0 : uIsReflection > 0.5 ? 160.0 : 156.0) * szMul * layerSize * uPointScale;
    float transitShrink = mix(0.72, 1.0, litFactor);
    gl_PointSize = clamp((baseSize * transitShrink * uPixelRatio) / dist, 2.8, isPeak > 0.5 ? 7.0 : 7.6);

    vColor = col;
    vAlpha = alpha;
    vHot = clamp(0.24 + lockTwinkle * 0.25 + isContour * 0.24, 0.0, 1.0) * litFactor;
    vCoreMix = coreMix;
    vPassMode = uPassMode;
  }
`;

const QUADCOPTER_VERT_GLSL = /* glsl */ `
  attribute float aPart;     // 0.0 = LED dome, 0.5 = carbon X-arm, 1.0 = rotor disc
  attribute vec2 aSwarmUv;   // texel coordinate inside GPUComputationRenderer textures
  attribute vec3 aFromPos;
  attribute vec3 aToPos;
  attribute vec3 aFromCol;
  attribute vec3 aToCol;
  attribute vec4 aSeed;      // x=stagger(0..0.44), y=arcHeight, z=shimmerPhase, w=sizeScale
  attribute vec2 aFromMeta;  // x=kind, y=layer + contour*0.5
  attribute vec2 aMeta;      // x=kind, y=layer + contour*0.5

  uniform sampler2D uSimPosTex;
  uniform sampler2D uSimVelTex;
  uniform float uUseSim;
  uniform float uMorph;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uIsReflection;
  uniform float uIsTrail;
  uniform float uPassMode;
  uniform float uSeaY;
  uniform float uDeckY;
  uniform float uPointScale;
  uniform float uBeat;
  uniform float uHeroLight;
  uniform float uMidLight;
  uniform float uBgLight;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vHot;
  varying float vCoreMix;
  varying float vPassMode;
  varying float vPart;
  varying float vSpeed;
  varying vec3 vNormal;

  float easeInOutCubic(float t) {
    return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;
  }

  void applyChoreo(
    float k,
    vec3 refPos,
    float ph,
    inout vec3 pos,
    inout vec3 colMul,
    out float skyLift
  ) {
    skyLift = 2.15;
    if (k > 0.5 && k < 1.5) {
      pos.y += sin(refPos.x * 0.45 - uTime * 2.0 + ph * 3.0) * 0.14;
      pos.z += cos(refPos.x * 0.35 - uTime * 1.5) * 0.16;
    } else if (k > 1.5 && k < 2.5) {
      colMul *= 0.80 + 0.28 * sin(uTime * 4.6 + ph * 31.4);
    } else if (k > 2.5 && k < 3.5) {
      if (refPos.y < uDeckY + 0.14) {
        float span = max(1.6, (uDeckY - uSeaY) + 0.7);
        float flow = fract((uDeckY + 0.08 - refPos.y) / span + uTime * (0.48 + ph * 0.24));
        float accel = flow * flow;
        pos.y = uDeckY + 0.08 - accel * span;
        pos.z += flow * (0.14 + 0.22 * flow);
        colMul *= (0.76 + (1.0 - flow) * 0.24 + smoothstep(0.78, 1.0, flow) * 0.28);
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
        colMul *= (0.82 + (1.0 - fall) * 0.24 + smoothstep(0.76, 1.0, fall) * 0.32);
        skyLift = 2.15;
      }
    } else if (k > 3.5 && k < 4.5) {
      colMul *= 0.92 + 0.14 * sin(uTime * 2.4 + ph * 9.0) + uBeat * 0.10;
    } else if (k > 4.5 && k < 5.5) {
      float va = uTime * 0.28;
      float cv = cos(va);
      float sv = sin(va);
      pos.x = refPos.x * cv - refPos.z * sv;
      pos.z = refPos.x * sv + refPos.z * cv;
      float rDist = length(refPos.xz);
      float rWave = sin(rDist * 0.92 - uTime * 2.4);
      pos.y += rWave * 0.15 * smoothstep(1.2, 5.2, rDist);
      colMul *= 0.88 + 0.20 * max(-0.4, rWave);
      skyLift = 0.0;
    } else if (k > 5.5 && k < 6.5) {
      // Humpback whale (Cut 07 & 09): cohesive S-curve swimming wave + pectoral/fluke sweep + bioluminescent ripple
      float wPhase = uTime * 2.15 + refPos.x * 0.42;
      float tailEnv = clamp((1.6 - refPos.x) * 0.22, 0.12, 1.0);
      float finSpan = max(0.0, abs(refPos.z - 1.05) - 0.85);
      pos.y += sin(wPhase) * (0.14 + 0.30 * tailEnv) + sin(uTime * 1.65 - finSpan * 0.45) * finSpan * 0.14;
      pos.z += cos(wPhase * 0.85) * (0.06 + 0.12 * tailEnv);
      colMul *= 0.90 + 0.18 * sin(uTime * 2.4 + refPos.x * 0.55);
    } else if (k > 6.5 && k < 7.5) {
      // Aerodynamic Icarus wing flapping + wingtip vortex trails (Cut 08 & 09)
      float wingSpan = max(0.0, abs(refPos.z - 1.45) - 0.36);
      float wPhase = uTime * 3.15 - wingSpan * 0.58;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      float twist = cos(wPhase - 0.45) * wingSpan * 0.09;
      pos.y += flapWave * wingSpan * 0.34;
      pos.x += twist;
      pos.z += sign(refPos.z - 1.45) * (-abs(flapWave) * wingSpan * 0.06);
      colMul *= 0.94 + 0.14 * max(-0.4, flapWave);
    } else if (k > 7.5 && k < 8.5) {
      // Sheep flock (Cut 05, 06, 07): cohesive wave-walk bounce + golden relay glow pulse
      float sPhase = uTime * 2.85 - refPos.x * 0.55;
      pos.y += abs(sin(sPhase)) * 0.16;
      pos.x += sin(sPhase * 0.5) * 0.04;
      colMul *= 0.90 + 0.24 * max(0.0, sin(uTime * 1.85 - refPos.x * 0.32));
    } else if (k > 8.5 && k < 9.5) {
      // Winged goat body/legs (Cut 08 & 09): Newtonian lift recoil synced to kind=7 wingbeat
      float wPhase = uTime * 3.15 - 0.55;
      float flapWave = sin(wPhase) + 0.18 * sin(wPhase * 2.0);
      pos.y += -flapWave * 0.22;
      pos.x += cos(wPhase) * 0.06;
      colMul *= 0.96 + 0.10 * max(0.0, -flapWave);
    } else if (k > 9.5 && k < 10.5) {
      // Cut 11 happy tail wag & warm affection spark pulse at tip of '7'
      float wag = sin(uTime * 6.8 + ph * 2.5);
      pos.z += wag * 0.22;
      pos.y += abs(wag) * 0.09;
      colMul *= 0.92 + 0.32 * abs(sin(uTime * 2.3 + ph * 6.0));
    } else if (k > 10.5 && k < 11.5) {
      // Cut 02/03/04 goat breathing + subtle determined hoof stomp
      float breath = sin(uTime * 1.65);
      float stomp = pow(max(0.0, sin(uTime * 1.35)), 6.0);
      pos.y += breath * 0.06 - stomp * 0.09;
      pos.x += stomp * 0.06;
      colMul *= 0.95 + 0.08 * breath + 0.22 * stomp;
    } else if (k > 11.5 && k < 12.5) {
      // Cut 04 meteor shower energy pulse converging inward onto goat (-5.8, 1.15, 1.65)
      vec3 toGoat = vec3(-5.8, 1.15, 1.65) - refPos;
      float gDist = length(toGoat);
      vec3 gDir = toGoat / max(0.25, gDist);
      float eWave = pow(max(0.0, sin(gDist * 0.55 + uTime * 3.8)), 4.0);
      pos += gDir * (eWave * 0.16);
      colMul *= 0.80 + 0.65 * eWave;
    } else if (k > 12.5 && k < 13.5) {
      // Cut 06 goat anticipation crouch-coil before the leap
      float coil = pow(max(0.0, sin(uTime * 1.55)), 2.5);
      float relH = max(0.0, refPos.y - 2.35);
      pos.y += -relH * 0.08 * coil - coil * 0.08;
      pos.x += -coil * 0.14;
      colMul *= 0.94 + 0.24 * coil;
    } else if (k > 13.5 && k < 14.5) {
      // Cut 10 goat landing squash & damped rebound anchored at front hooves (y=4.38)
      float lt = fract(uTime * 0.34);
      float win = smoothstep(0.0, 0.08, lt) * (1.0 - smoothstep(0.76, 1.0, lt));
      float imp = sin(lt * 15.70796) * exp(-lt * 4.2) * win;
      float relY = max(0.0, refPos.y - 4.38);
      pos.y += -relY * 0.13 * imp - imp * 0.05;
      pos.x += imp * 0.05;
      colMul *= 0.95 + 0.18 * max(0.0, imp);
    } else if (k > 14.5) {
      // Cut 10 golden shockwave ring expanding radially from front hooves (-1.78, 4.38, 0.95)
      float lt = fract(uTime * 0.34);
      float burst = smoothstep(0.0, 0.85, lt);
      vec3 rVec = vec3(refPos.x + 1.78, 0.0, refPos.z - 0.95);
      float rLen = max(0.15, length(rVec));
      pos += (rVec / rLen) * (burst * 0.85);
      pos.y += sin(lt * 3.14159265) * 0.10;
      colMul *= 0.65 + (1.0 - burst) * 0.72;
    }
  }

  void main() {
    float stagger = aSeed.x;
    float arcH = aSeed.y;
    float ph = aSeed.z;
    float szMul = aSeed.w;

    float localM = clamp((uMorph - stagger * 0.65) / 0.68, 0.0, 1.0);
    float eM = easeInOutCubic(localM);
    float arcEnv = sin(localM * 3.14159265);
    float isMorphing = step(0.001, 1.0 - uMorph);

    vec2 activeMeta = mix(aFromMeta, aMeta, step(0.5, localM));
    float layerIdx = floor(activeMeta.y + 0.1);
    float isContour = step(0.25, activeMeta.y - layerIdx);

    // Peak additive pass renders only contour LED domes (never arms/rotors)
    if (uPassMode > 0.5 && (isContour < 0.5 || aPart > 0.25)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vHot = 0.0;
      vCoreMix = 0.0;
      vPassMode = uPassMode;
      vPart = aPart;
      vSpeed = 0.0;
      vNormal = normal;
      return;
    }

    vec3 fromPos = aFromPos;
    vec3 fromMul = vec3(1.0);
    float fromLift = 2.15;
    applyChoreo(aFromMeta.x, aFromPos, ph, fromPos, fromMul, fromLift);

    vec3 toPos = aToPos;
    vec3 toMul = vec3(1.0);
    float toLift = 2.15;
    applyChoreo(aMeta.x, aToPos, ph, toPos, toMul, toLift);

    vec3 choreoFrom = fromPos + vec3(0.0, fromLift, 0.0);
    vec3 choreoTo = toPos + vec3(0.0, toLift, 0.0);
    vec3 basePos;
    vec3 simVel;

    if (uUseSim > 0.5) {
      vec4 simP = texture2D(uSimPosTex, aSwarmUv);
      vec4 simV = texture2D(uSimVelTex, aSwarmUv);
      basePos = simP.xyz;
      simVel = simV.xyz;
    } else {
      basePos = mix(choreoFrom, choreoTo, eM);
      float swirlAng = (1.0 - eM) * (ph * 2.0 - 1.0) * 1.45;
      float cs = cos(swirlAng * arcEnv * 0.45);
      float sn = sin(swirlAng * arcEnv * 0.45);
      vec2 rotXZ = vec2(basePos.x * cs - basePos.z * sn, basePos.x * sn + basePos.z * cs);
      basePos.x = mix(basePos.x, rotXZ.x, arcEnv * 0.30);
      basePos.z = mix(basePos.z, rotXZ.y, arcEnv * 0.30) + sin(ph * 6.283 + uTime * 1.1) * arcEnv * 1.15;
      basePos.y += arcEnv * (0.75 + arcH * 1.85);
      basePos.x += sin(uTime * 0.85 + ph * 12.0) * 0.032;
      basePos.y += cos(uTime * 1.05 + ph * 16.0) * 0.032;
      // Analytic morph velocity for fallback banking tilt
      simVel = (choreoTo - choreoFrom) * (arcEnv * 0.65);
      simVel.y += cos(localM * 3.14159265) * (0.75 + arcH * 1.85) * 0.9;
    }

    float dimOut = 1.0 - smoothstep(0.02, 0.24, localM);
    float igniteStart = mix(0.76, 0.60, isContour);
    float igniteIn = smoothstep(igniteStart, igniteStart + 0.22, localM);
    float litFactor = mix(1.0, max(dimOut, igniteIn), isMorphing);

    vec3 navCol = vec3(0.30, 0.44, 0.72);
    vec3 col = mix(aFromCol * fromMul, aToCol * toMul, smoothstep(0.28, 0.62, localM));
    col = mix(navCol * 0.42, col, litFactor);

    float lockTwinkle = smoothstep(0.84, 0.94, localM) * (1.0 - smoothstep(0.94, 1.0, localM)) * isMorphing;
    col += vec3(0.18, 0.16, 0.12) * lockTwinkle * isContour;

    float isHero = step(1.5, layerIdx);
    float isBg = 1.0 - step(0.5, layerIdx);
    float isPeak = step(0.5, uPassMode);

    float layerGainNormal = mix(mix(uMidLight * 1.06, uBgLight * 1.26, isBg), uHeroLight * 1.16, isHero);
    float layerGainPeak = mix(mix(uMidLight * 0.78, uBgLight * 0.60, isBg), uHeroLight * 0.98, isHero);
    float layerGain = mix(layerGainNormal, layerGainPeak, isPeak);

    float ptRoleSize = mix(0.84, 1.14, isContour);
    float layerSize = mix(
      mix(mix(0.96, 0.92, isBg), 1.06, isHero),
      mix(mix(0.94, 0.88, isBg), 1.08, isHero),
      isPeak
    ) * ptRoleSize;
    float baseAlpha = mix(
      mix(mix(0.80, 0.84, isBg), mix(0.82, 0.96, isContour), isHero),
      mix(mix(0.32, 0.24, isBg), 0.50, isHero),
      isPeak
    );
    float alpha = baseAlpha * mix(0.38, 1.0, litFactor);
    float coreMix = mix(
      mix(0.16, 0.34, isContour),
      mix(0.28, 0.58, isContour),
      isPeak
    ) * litFactor;
    col *= layerGain;

    if (uIsTrail > 0.5) {
      if (isMorphing < 0.5 || aPart > 0.25) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vAlpha = 0.0;
        vColor = col;
        vHot = 0.0;
        vCoreMix = 0.0;
        vPassMode = uPassMode;
        vPart = aPart;
        vSpeed = 0.0;
        vNormal = normal;
        return;
      }
      float trailM = clamp(localM - 0.055, 0.0, 1.0);
      float teM = easeInOutCubic(trailM);
      float tArc = sin(trailM * 3.14159265);
      vec3 tPos = mix(choreoFrom, choreoTo, teM);
      tPos.y += tArc * (0.75 + arcH * 1.85);
      basePos = tPos;
      alpha *= 0.30 * arcEnv;
      col = mix(col, vec3(0.95, 0.85, 0.65), 0.25);
    }

    if (uIsReflection > 0.5) {
      float aboveSea = basePos.y - uSeaY;
      if (aboveSea <= 0.08 || aPart > 0.25) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vAlpha = 0.0;
        vColor = col;
        vHot = 0.0;
        vCoreMix = 0.0;
        vPassMode = uPassMode;
        vPart = aPart;
        vSpeed = 0.0;
        vNormal = normal;
        return;
      }
      float ripple = sin(uTime * 2.3 + aboveSea * 2.6 + basePos.x * 0.72) * (0.14 + aboveSea * 0.032);
      basePos.y = uSeaY - aboveSea * 0.64;
      basePos.x += ripple;
      basePos.z += cos(uTime * 1.8 + basePos.x * 0.5) * 0.12;
      float atten = exp(-aboveSea * 0.12);
      alpha *= 0.32 * atten;
      col *= vec3(0.86, 0.84, 0.96);
    }

    // Distance-adaptive quadcopter chassis scale so LEDs stay crisp far away and X-arms read up close
    float camDist = max(6.0, length(cameraPosition - basePos));
    float depthCue = clamp(1.14 - (camDist - 19.0) * 0.014, 0.76, 1.18);
    col *= depthCue;

    float transitShrink = mix(0.80, 1.0, litFactor);
    float worldScale = clamp(camDist * 0.0056, 0.068, 0.165) * szMul * layerSize * transitShrink * uPointScale;
    if (isPeak > 0.5) worldScale *= 1.45;
    if (uIsReflection > 0.5) worldScale *= 1.32;

    // Aerodynamic velocity-tilt basis: quadcopter pitches/rolls into its horizontal flight vector
    vec3 hVel = vec3(simVel.x, 0.0, simVel.z);
    float hSpd = length(hVel);
    float spd = length(simVel);
    vec3 fwdDir = hSpd > 0.08 ? (hVel / hSpd) : vec3(cos(ph * 6.283), 0.0, sin(ph * 6.283));
    vec3 rightDir = normalize(cross(vec3(0.0, 1.0, 0.0), fwdDir));
    float tiltAng = clamp(hSpd * 0.085, 0.0, 0.62); // max ~35 deg real quadcopter bank
    float cTilt = cos(tiltAng);
    float sTilt = sin(tiltAng);
    vec3 upTilted = normalize(vec3(0.0, 1.0, 0.0) * cTilt + fwdDir * sTilt);
    vec3 fwdTilted = normalize(fwdDir * cTilt - vec3(0.0, 1.0, 0.0) * sTilt);

    vec3 localV = position * worldScale;
    // Slight rotor disc spin buzz for live realism
    if (aPart > 0.75) {
      float buzz = sin(uTime * 34.0 + ph * 29.0) * 0.006 * (1.0 + clamp(spd * 0.1, 0.0, 1.2));
      localV.y += buzz;
    }
    vec3 worldOffset = rightDir * localV.x + upTilted * localV.y + fwdTilted * localV.z;
    vec3 worldNorm = normalize(rightDir * normal.x + upTilted * normal.y + fwdTilted * normal.z);

    vec4 mvPos = modelViewMatrix * vec4(basePos + worldOffset, 1.0);
    gl_Position = projectionMatrix * mvPos;

    vColor = col;
    vAlpha = alpha;
    vHot = clamp(0.28 + lockTwinkle * 0.25 + isContour * 0.26, 0.0, 1.0) * litFactor;
    vCoreMix = coreMix;
    vPassMode = uPassMode;
    vPart = aPart;
    vSpeed = spd;
    vNormal = worldNorm;
  }
`;

const QUADCOPTER_FRAG_GLSL = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHot;
  varying float vCoreMix;
  varying float vPassMode;
  varying float vPart;
  varying float vSpeed;
  varying vec3 vNormal;

  void main() {
    if (vAlpha < 0.015) discard;

    // 1) Central LED dome emitter (full saturated show color + pinpoint jewel hotspot)
    if (vPart < 0.25) {
      float facing = clamp(abs(vNormal.z) * 0.65 + vNormal.y * 0.35 + 0.35, 0.35, 1.0);
      if (vPassMode > 0.5) {
        vec3 hdrPeak = mix(vColor * 1.08, vec3(1.0, 0.96, 0.88), vCoreMix * vHot * 0.68);
        gl_FragColor = vec4(hdrPeak, vAlpha * 0.62 * facing);
      } else {
        vec3 satCol = min(vColor, vec3(1.0));
        vec3 domeCol = mix(satCol, vec3(1.0, 0.98, 0.92), facing * (0.18 + vCoreMix * vHot * 0.52));
        gl_FragColor = vec4(domeCol, clamp(vAlpha * 1.04, 0.0, 1.0));
      }
      return;
    }

    // 2) Carbon X-frame arms (subtle dark metallic silhouette catching soft key rim)
    if (vPart < 0.75) {
      float rim = clamp(vNormal.y * 0.6 + 0.4, 0.2, 1.0);
      vec3 armCol = mix(vec3(0.08, 0.11, 0.17), vColor * 0.42, 0.38) * rim;
      gl_FragColor = vec4(armCol, vAlpha * 0.62);
      return;
    }

    // 3) Spinning rotor discs (faint airspeed-reactive cyan/gold prop blur halo)
    float speedGlow = clamp(0.28 + vSpeed * 0.06, 0.28, 0.95);
    vec3 rotorCol = mix(vec3(0.55, 0.72, 0.98), vColor, 0.55) * (0.8 + speedGlow * 0.45);
    gl_FragColor = vec4(rotorCol, vAlpha * 0.24 * speedGlow);
  }
`;

const SPARK_VERT_GLSL =  `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    vec3 sp = position;
    sp.y += 1.65;
    vec4 mvPos = modelViewMatrix * vec4(sp, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float dist = max(6.0, -mvPos.z);
    gl_PointSize = clamp((aSize * uPixelRatio * 105.0) / dist, 2.2, 10.0);
    vColor = aColor;
  }
`;

const SPARK_FRAG_GLSL =  `
  varying vec3 vColor;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 7.5);
    float halo = pow(1.0 - d, 1.9) * 0.62;
    gl_FragColor = vec4(mix(vColor * 1.25, vec3(1.0), core * 0.5), core * 0.95 + halo * 0.55);
  }
`;

const _cAccent = new THREE.Color();
const _cSecond = new THREE.Color();
const _cLerp = new THREE.Color();
const _cWhite = new THREE.Color(0xffffff);
const _cKey = new THREE.Color();
const _cHemiSky = new THREE.Color();
const _cHemiGround = new THREE.Color();
const _cRim = new THREE.Color();

export class Act4HybridEngine {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private webgpuRenderer: {
    domElement: HTMLCanvasElement;
    init: () => Promise<unknown>;
    setSize: (w: number, h: number, updateStyle?: boolean) => void;
    setPixelRatio: (dpr: number) => void;
    render: (scene: THREE.Scene, camera: THREE.Camera) => void;
    dispose: () => void;
  } | null = null;
  private webgpuPipeline: {
    render: () => void;
    dispose?: () => void;
  } | null = null;
  private webglComposer: EffectComposer | null = null;
  private webglBloomPass: UnrealBloomPass | null = null;
  private heroSculptures: Act4HeroSculptureLayer | null = null;

  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private backend: Act4Backend = 'webgl2';
  private isSoftwareGl = false;
  private isMobile = false;
  private disposed = false;
  private tabHidden = false;
  private visible = false;
  private contextLostCount = 0;
  private onFatalFallback: ((reason: string) => void) | null = null;

  private govState = createPerfGovernor(false, false);
  private currentBudget: Act4PerfBudget = {
    tier: 'mid',
    particleCount: 12500,
    maxDpr: 1.5,
    reflectionScale: 0.65,
    bloomStrength: 0.55,
    allowPostBloom: true,
  };

  private viewW = 1280;
  private viewH = 720;
  private animTime = 0;
  private lastRenderTimeMs = 0;
  private activeSceneIdx = 0;
  private prevSceneIdx = 0;
  private morphOverrideActive = false;
  private morphOverrideStartMs = 0;
  private morphOverrideDur = 2.8;
  private morphLockedScene = 0;
  private lastFireworkSpawn = -10;

  private pointerYawTarget = 0;
  private pointerPitchTarget = 0;
  private pointerYaw = 0;
  private pointerPitch = 0;

  private formationCache = new Map<number, DroneFormationBuffer>();

  private droneGeo: THREE.BufferGeometry | null = null;
  private droneInstGeo: THREE.InstancedBufferGeometry | null = null;
  private fromPosAttr: THREE.BufferAttribute | null = null;
  private toPosAttr: THREE.BufferAttribute | null = null;
  private fromColAttr: THREE.BufferAttribute | null = null;
  private toColAttr: THREE.BufferAttribute | null = null;
  private seedAttr: THREE.BufferAttribute | null = null;
  private fromMetaAttr: THREE.BufferAttribute | null = null;
  private metaAttr: THREE.BufferAttribute | null = null;

  private dronePoints: THREE.Points | THREE.Mesh | null = null;
  private peakPoints: THREE.Points | THREE.Mesh | null = null;
  private reflectPoints: THREE.Points | THREE.Mesh | null = null;
  private trailPoints: THREE.Points | THREE.Mesh | null = null;
  private swarmSim: Act4GpuSwarmSim | null = null;
  private swarmSimTexUniforms: {
    uSimPosTex: { value: THREE.Texture | null };
    uSimVelTex: { value: THREE.Texture | null };
    uUseSim: { value: number };
  } = {
    uSimPosTex: { value: null },
    uSimVelTex: { value: null },
    uUseSim: { value: 0 },
  };

  private droneUniforms: {
    uMorph: { value: number };
    uTime: { value: number };
    uPixelRatio: { value: number };
    uBeat: { value: number };
    uPointScale: { value: number };
    uQuadScale: { value: number };
    uHeroLight: { value: number };
    uMidLight: { value: number };
    uBgLight: { value: number };
  } = {
    uMorph: { value: 1 },
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uBeat: { value: 0 },
    uPointScale: { value: 1 },
    uQuadScale: { value: (2 * Math.tan(THREE.MathUtils.degToRad(23))) / 720 },
    uHeroLight: { value: 1.12 },
    uMidLight: { value: 0.84 },
    uBgLight: { value: 0.42 },
  };
  private webgpuMats: THREE.Material[] = [];

  private ambientLight: THREE.AmbientLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private rimPointLight: THREE.PointLight | null = null;

  private bridgeAccentMats: THREE.MeshBasicMaterial[] = [];
  private bridgeCableMats: THREE.LineBasicMaterial[] = [];
  private seaPlaneMat: THREE.MeshBasicMaterial | null = null;
  private seaHighlightMat: THREE.MeshBasicMaterial | null = null;
  private seaHighlightMesh: THREE.Mesh | null = null;
  private laserGroup: THREE.Group | null = null;
  private laserMats: THREE.MeshBasicMaterial[] = [];

  private mistGroup: THREE.Group | null = null;
  private mistMats: THREE.MeshBasicMaterial[] = [];
  private cliff3dGroup: THREE.Group | null = null;
  private cliff3dMat: THREE.MeshStandardMaterial | null = null;
  private cliff3dRidgeMat: THREE.MeshStandardMaterial | null = null;
  private silhouetteGroup: THREE.Group | null = null;
  private silhouetteMats: THREE.MeshStandardMaterial[] = [];
  private silhouetteBaseOpacities: number[] = [];
  private silhouetteSphereGeo: THREE.SphereGeometry | null = null;
  private silhouetteCliffGeo: THREE.ConeGeometry | null = null;

  private flareGroup: THREE.Group | null = null;
  private flareMeshes: THREE.Mesh[] = [];
  private flareMats: THREE.MeshBasicMaterial[] = [];
  private flareBaseColors: THREE.Color[] = [];
  private emberLine: THREE.LineSegments | null = null;
  private emberGeo: THREE.BufferGeometry | null = null;
  private emberMat: THREE.LineBasicMaterial | null = null;
  private emberPosArr = new Float32Array(18 * 2 * 3);
  private emberColArr = new Float32Array(18 * 2 * 3);
  private currentLandmarks: { flares: DroneLandmark[]; embers: DroneLandmark[] } = { flares: [], embers: [] };

  private wishBursts: WishBurst[] = [];
  private sparkPosArr = new Float32Array(TOTAL_SPARK_POINTS * 3);
  private sparkColArr = new Float32Array(TOTAL_SPARK_POINTS * 3);
  private sparkSizeArr = new Float32Array(TOTAL_SPARK_POINTS);
  private sparkGeo: THREE.BufferGeometry | null = null;
  private sparkInstGeo: THREE.InstancedBufferGeometry | null = null;
  private sparkPosAttr: THREE.BufferAttribute | null = null;
  private sparkColAttr: THREE.BufferAttribute | null = null;
  private sparkSizeAttr: THREE.BufferAttribute | null = null;
  private sparkMat: THREE.Material | null = null;
  private sparkPoints: THREE.Points | THREE.Mesh | null = null;

  private ownedTextures: THREE.Texture[] = [];
  private ownedGeoms: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];
  private boundVisibility: () => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private initPromise: Promise<boolean> | null = null;
  private initialized = false;
  private debugOrbitYaw: number | null = null;
  private debugOrbitPitch: number | null = null;

  constructor(onFatalFallback?: (reason: string) => void) {
    this.onFatalFallback = onFatalFallback ?? null;
    this.isMobile =
      typeof window !== 'undefined' &&
      (window.innerWidth <= 820 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));
    this.isSoftwareGl = detectSoftwareGl();
    this.govState = createPerfGovernor(this.isMobile, this.isSoftwareGl);
    this.currentBudget = {
      ...this.currentBudget,
      tier: this.govState.tier,
      particleCount: mapTierDroneCount(this.govState.tier, this.isSoftwareGl, this.isMobile),
      maxDpr: this.isSoftwareGl ? 1.0 : this.isMobile ? 1.5 : 2.0,
      allowPostBloom: !this.isSoftwareGl,
    };

    this.boundVisibility = () => {
      this.tabHidden = document.visibilityState === 'hidden';
    };
    this.boundPointerMove = (e: PointerEvent) => {
      if (!this.visible) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      this.pointerYawTarget = nx * 0.42;
      this.pointerPitchTarget = -ny * 0.14;
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibility, { passive: true });
      window.addEventListener('pointermove', this.boundPointerMove, { passive: true });
    }
    if (typeof window !== 'undefined' && import.meta.env?.DEV) {
      (window as unknown as Record<string, unknown>).__ACT4_DEBUG__ = {
        setOrbit: (yawRad: number, pitchRad = 0) => {
          this.debugOrbitYaw = Number.isFinite(yawRad) ? yawRad : 0;
          this.debugOrbitPitch = Number.isFinite(pitchRad) ? pitchRad : 0;
        },
        clearOrbit: () => {
          this.debugOrbitYaw = null;
          this.debugOrbitPitch = null;
        },
        getStatus: () => this.getStatus(),
      };
    }
  }

  getBackend(): Act4Backend {
    return this.backend;
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  getStatus(): Act4EngineStatus {
    return {
      backend: this.backend,
      tier: this.govState.tier,
      sceneIndex: this.activeSceneIdx || 1,
      activeParticles: mapTierDroneCount(this.govState.tier, this.isSoftwareGl, this.isMobile),
      isSoftwareGl: this.isSoftwareGl,
    };
  }

  setVisible(vis: boolean): void {
    this.visible = vis;
    if (this.canvas) {
      this.canvas.style.opacity = vis ? '1' : '0';
      this.canvas.style.pointerEvents = 'none';
    }
  }

  resize(w: number, h: number): void {
    this.viewW = Math.max(1, Math.floor(w));
    this.viewH = Math.max(1, Math.floor(h));
    const aspect = this.viewW / this.viewH;
    const dpr = Math.min(window.devicePixelRatio || 1, this.currentBudget.maxDpr);
    this.droneUniforms.uPixelRatio.value = dpr;
    this.droneUniforms.uPointScale.value = aspect < 0.9 ? 0.88 : 1.0;

    if (this.camera) {
      const p = getResponsiveCameraParams(aspect, 46);
      this.camera.fov = p.fov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      const fovRad = THREE.MathUtils.degToRad(p.fov * 0.5);
      this.droneUniforms.uQuadScale.value = (2.0 * Math.tan(fovRad)) / Math.max(1, this.viewH);
    }
    if (this.webgpuRenderer) {
      this.webgpuRenderer.setPixelRatio(dpr);
      this.webgpuRenderer.setSize(this.viewW, this.viewH, false);
    } else if (this.renderer) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(this.viewW, this.viewH, false);
      if (this.webglComposer) {
        this.webglComposer.setPixelRatio(dpr);
        this.webglComposer.setSize(this.viewW, this.viewH);
      }
      if (this.webglBloomPass) {
        this.webglBloomPass.setSize(this.viewW, this.viewH);
      }
    }
  }

  preloadScene(sceneIndex: number): void {
    const idx = Math.max(1, Math.min(ACT4_SCENES.length, Math.floor(sceneIndex)));
    if (!this.formationCache.has(idx)) {
      this.formationCache.set(idx, buildAct4DroneFormation(idx, ACT4_MAX_DRONES));
    }
  }

  async ensureInitialized(mountHost: HTMLElement): Promise<boolean> {
    if (this.disposed) return false;
    if (this.initialized) return this.backend !== 'canvas2d';
    if (!this.initPromise) {
      this.initPromise = this.init(mountHost).then((ok) => {
        this.initialized = true;
        return ok;
      });
    }
    return this.initPromise;
  }

  async init(mountHost: HTMLElement): Promise<boolean> {
    if (this.disposed) return false;
    if (this.canvas) return this.backend !== 'canvas2d';
    this.viewW = Math.max(1, mountHost.clientWidth || window.innerWidth || 1280);
    this.viewH = Math.max(1, mountHost.clientHeight || window.innerHeight || 720);

    const canvas = document.createElement('canvas');
    canvas.id = 'act4-hybrid-canvas';
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.zIndex = '3';
    canvas.style.opacity = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.transition = 'opacity 0.55s ease';
    mountHost.appendChild(canvas);
    this.canvas = canvas;

    this.preloadScene(1);
    this.preloadScene(2);

    if (!this.isSoftwareGl && typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const ok = await Promise.race([
          this.tryInitWebGpu(canvas),
          new Promise<boolean>(res => window.setTimeout(() => res(false), 2600)),
        ]);
        if (ok) {
          this.backend = 'webgpu';
          this.setSceneTarget(1, true);
          this.resize(this.viewW, this.viewH);
          return true;
        }
      } catch {

      }
    }

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !this.isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.98;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.currentBudget.maxDpr));
      renderer.setSize(this.viewW, this.viewH, false);

      canvas.addEventListener('webglcontextlost', (ev) => {
        ev.preventDefault();
        this.contextLostCount++;
        if (this.contextLostCount >= 2) {
          this.backend = 'canvas2d';
          this.setVisible(false);
          this.onFatalFallback?.('webgl_context_lost');
        }
      });

      this.renderer = renderer;
      this.backend = 'webgl2';
      this.buildSceneGraph(false);
      if (this.scene && this.camera && !(this.isMobile && this.isSoftwareGl)) {
        try {
          const composer = new EffectComposer(renderer);
          composer.addPass(new RenderPass(this.scene, this.camera));
          const bloomW = this.isMobile ? Math.max(1, Math.floor(this.viewW * 0.5)) : this.viewW;
          const bloomH = this.isMobile ? Math.max(1, Math.floor(this.viewH * 0.5)) : this.viewH;
          const bloomPass = new UnrealBloomPass(
            new THREE.Vector2(bloomW, bloomH),
            this.isMobile ? 0.20 : 0.24,
            0.28,
            0.78
          );
          composer.addPass(bloomPass);
          composer.addPass(new OutputPass());
          this.webglComposer = composer;
          this.webglBloomPass = bloomPass;
        } catch {
          this.webglComposer = null;
          this.webglBloomPass = null;
        }
      }
      this.setSceneTarget(1, true);
      this.resize(this.viewW, this.viewH);
      return true;
    } catch {

      this.backend = 'canvas2d';
      canvas.remove();
      this.canvas = null;
      this.onFatalFallback?.('no_webgl');
      return false;
    }
  }

  private async tryInitWebGpu(canvas: HTMLCanvasElement): Promise<boolean> {
    const [webgpuMod, tslMod, bloomMod] = await Promise.all([
      import('three/webgpu'),
      import('three/tsl'),
      import('three/addons/tsl/display/BloomNode.js'),
    ]);

    const WebGPURendererCtor = (webgpuMod as unknown as Record<string, unknown>).WebGPURenderer as new (
      opts: Record<string, unknown>
    ) => {
      domElement: HTMLCanvasElement;
      init: () => Promise<unknown>;
      setSize: (w: number, h: number, updateStyle?: boolean) => void;
      setPixelRatio: (dpr: number) => void;
      render: (scene: THREE.Scene, camera: THREE.Camera) => void;
      dispose: () => void;
    };
    const RenderPipelineCtor = (webgpuMod as unknown as Record<string, unknown>).RenderPipeline as new (
      r: unknown
    ) => { outputNode: unknown; render: () => void; dispose?: () => void };

    const r = new WebGPURendererCtor({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    await r.init();
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.currentBudget.maxDpr));
    r.setSize(this.viewW, this.viewH, false);
    this.webgpuRenderer = r;

    this.buildSceneGraph(true, webgpuMod, tslMod);

    try {
      const pipeline = new RenderPipelineCtor(r);
      const scenePass = tslMod.pass(this.scene!, this.camera!);
      const passColor = scenePass.getTextureNode('output');
      const bloomPass = bloomMod.bloom(passColor);
      bloomPass.threshold.value = 0.72;
      bloomPass.strength.value = 0.24;
      bloomPass.radius.value = 0.26;
      pipeline.outputNode = passColor.add(bloomPass);
      this.webgpuPipeline = pipeline;
    } catch {
      this.webgpuPipeline = null;
    }
    return true;
  }

  private buildSceneGraph(
    isWebGpu: boolean,
    webgpuMod?: typeof import('three/webgpu'),
    tslMod?: typeof import('three/tsl')
  ): void {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x030714);
    scene.fog = new THREE.FogExp2(0x050c1f, 0.0115);
    this.scene = scene;

    const aspect = this.viewW / Math.max(1, this.viewH);
    const camParams = getResponsiveCameraParams(aspect, 46);
    const camera = new THREE.PerspectiveCamera(camParams.fov, aspect, 0.2, 160);
    camera.position.set(0, 0.6, 22.8);
    camera.lookAt(0, 1.8, 0);
    this.camera = camera;

    this.buildBackgroundStars(scene);

    this.buildLightingRig(scene);

    this.buildGwangandaegyoBridge(scene);

    this.buildOceanSurface(scene);

    this.buildVolumetricMistLayer(scene);

    this.buildLaserCones(scene);

    this.buildSilhouetteCoreGroup(scene);

    this.heroSculptures = new Act4HeroSculptureLayer(isWebGpu, this.isMobile, webgpuMod, tslMod);
    scene.add(this.heroSculptures.root);

    this.buildDroneSystem(scene, isWebGpu, webgpuMod, tslMod);

    this.buildWishSparkSystem(scene, isWebGpu, webgpuMod, tslMod);

    this.buildPass3Accents(scene);
  }

  private buildLightingRig(scene: THREE.Scene): void {
    const ambient = new THREE.AmbientLight(0x16203a, 0.22);
    const hemi = new THREE.HemisphereLight(0x263961, 0x280d14, 0.44);
    const key = new THREE.DirectionalLight(0xffecc2, 1.25);
    key.position.set(10, 14, 16);
    const rim = new THREE.PointLight(0xdc143c, 2.5, 42, 1.5);
    rim.position.set(0, ACT4_DECK_Y + 3.0, -3.2);

    scene.add(ambient, hemi, key, rim);
    this.ambientLight = ambient;
    this.hemiLight = hemi;
    this.keyLight = key;
    this.rimPointLight = rim;
  }

  private buildBackgroundStars(scene: THREE.Scene): void {
    const pos = new Float32Array(STAR_COUNT * 3);
    const col = new Float32Array(STAR_COUNT * 3);
    for (let i = 0; i < STAR_COUNT; i++) {
      const u = Math.sin(i * 12.9898) * 43758.5453;
      const r1 = u - Math.floor(u);
      const v = Math.sin(i * 78.233 + 1.3) * 43758.5453;
      const r2 = v - Math.floor(v);
      const w = Math.sin(i * 39.425 + 4.1) * 43758.5453;
      const r3 = w - Math.floor(w);

      const theta = r1 * Math.PI * 2;
      const phi = r2 * Math.PI * 0.48;
      const dist = 62 + r3 * 24;
      pos[i * 3] = Math.cos(theta) * Math.cos(phi) * dist;
      pos[i * 3 + 1] = Math.sin(phi) * dist * 0.72 + ACT4_DECK_Y;
      pos[i * 3 + 2] = -Math.abs(Math.sin(theta) * Math.cos(phi) * dist) - 8;

      const bri = 0.25 + r3 * 0.55;
      col[i * 3] = bri * (0.85 + r1 * 0.15);
      col[i * 3 + 1] = bri * (0.90 + r2 * 0.10);
      col[i * 3 + 2] = bri * 1.05;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.22,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    scene.add(pts);
    this.ownedGeoms.push(geo);
    this.ownedMats.push(mat);
  }

  private buildGwangandaegyoBridge(scene: THREE.Scene): void {
    const group = new THREE.Group();
    const deckY = ACT4_DECK_Y;
    const towerX = 6.2;
    const towerTopY = deckY + 3.85;

    const whiteDeckMat = new THREE.MeshStandardMaterial({
      color: 0x5c7296,
      roughness: 0.62,
      metalness: 0.46,
      emissive: 0x0b1220,
      emissiveIntensity: 0.35,
    });
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x4b6084,
      roughness: 0.66,
      metalness: 0.50,
      emissive: 0x080f1c,
      emissiveIntensity: 0.32,
    });
    const accentMat = new THREE.MeshBasicMaterial({ color: 0xdc143c, transparent: true, opacity: 0.72 });
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x334461,
      roughness: 0.76,
      metalness: 0.35,
      emissive: 0x060b14,
      emissiveIntensity: 0.25,
    });
    const mainCableMat = new THREE.LineBasicMaterial({ color: 0xf7e7ce, transparent: true, opacity: 0.72 });
    const suspCableMat = new THREE.LineBasicMaterial({ color: 0x8eaad6, transparent: true, opacity: 0.22 });
    this.bridgeAccentMats.push(accentMat);
    this.bridgeCableMats.push(mainCableMat);
    this.ownedMats.push(whiteDeckMat, towerMat, accentMat, pierMat, mainCableMat, suspCableMat);

    const mainSpanGeo = new THREE.BoxGeometry(44, 0.14, 0.42);
    const mainSpan = new THREE.Mesh(mainSpanGeo, whiteDeckMat);
    mainSpan.position.set(0, deckY, -0.35);
    group.add(mainSpan);

    const ribbonGeo = new THREE.BoxGeometry(42, 0.08, 0.46);
    const ribbon = new THREE.Mesh(ribbonGeo, accentMat);
    ribbon.position.set(0, deckY - 0.14, -0.32);
    group.add(ribbon);
    this.ownedGeoms.push(mainSpanGeo, ribbonGeo);

    const legGeo = new THREE.BoxGeometry(0.18, towerTopY - (ACT4_SEA_Y - 0.15), 0.24);
    const crossGeo = new THREE.BoxGeometry(1.06, 0.10, 0.22);
    const beaconGeo = new THREE.SphereGeometry(0.09, 8, 8);
    const towerRimGeo = new THREE.BoxGeometry(0.04, towerTopY - (ACT4_SEA_Y - 0.15), 0.26);
    const towerRimMat = new THREE.MeshBasicMaterial({ color: 0xd6e6ff, transparent: true, opacity: 0.48 });
    this.ownedGeoms.push(legGeo, crossGeo, beaconGeo, towerRimGeo);
    this.ownedMats.push(towerRimMat);

    for (const side of [-1, 1]) {
      const tx = side * towerX;
      for (const lz of [-1, 1]) {
        const lx = tx + lz * 0.36;
        const leg = new THREE.Mesh(legGeo, towerMat);
        leg.position.set(lx, (towerTopY + ACT4_SEA_Y) * 0.5 - 0.08, -0.35);
        group.add(leg);
        const rim = new THREE.Mesh(towerRimGeo, towerRimMat);
        rim.position.set(lx + lz * 0.08, (towerTopY + ACT4_SEA_Y) * 0.5 - 0.08, -0.32);
        group.add(rim);
      }

      for (const by of [deckY + 0.9, deckY + 2.15, deckY + 3.45]) {
        const cross = new THREE.Mesh(crossGeo, towerMat);
        cross.position.set(tx, by, -0.35);
        group.add(cross);
        const cRim = new THREE.Mesh(crossGeo, towerRimMat);
        cRim.scale.set(1.02, 0.3, 1.04);
        cRim.position.set(tx, by + 0.05, -0.32);
        group.add(cRim);
      }
      const beacon = new THREE.Mesh(beaconGeo, accentMat);
      beacon.position.set(tx, towerTopY + 0.08, -0.35);
      group.add(beacon);
    }

    const pierGeo = new THREE.BoxGeometry(0.18, deckY - ACT4_SEA_Y + 0.1, 0.26);
    this.ownedGeoms.push(pierGeo);
    for (const px of [-16.2, -13.4, -10.8, 10.8, 13.4, 16.2]) {
      const p = new THREE.Mesh(pierGeo, pierMat);
      p.position.set(px, (deckY + ACT4_SEA_Y) * 0.5, -0.35);
      group.add(p);
    }

    const cablePts: number[] = [];
    const suspPts: number[] = [];
    const segs = 28;

    for (let i = 0; i < segs; i++) {
      const u0 = i / segs;
      const u1 = (i + 1) / segs;
      const x0 = -towerX + u0 * towerX * 2;
      const x1 = -towerX + u1 * towerX * 2;
      const y0 = deckY + 0.55 + Math.pow((u0 - 0.5) * 2, 2) * (towerTopY - deckY - 0.55);
      const y1 = deckY + 0.55 + Math.pow((u1 - 0.5) * 2, 2) * (towerTopY - deckY - 0.55);
      cablePts.push(x0, y0, -0.32, x1, y1, -0.32);
      if (i % 2 === 0) {
        suspPts.push(x0, deckY + 0.05, -0.32, x0, y0, -0.32);
      }
    }

    for (const side of [-1, 1]) {
      for (let i = 0; i < 12; i++) {
        const u0 = i / 12;
        const u1 = (i + 1) / 12;
        const x0 = side * (towerX + u0 * 5.4);
        const x1 = side * (towerX + u1 * 5.4);
        const y0 = deckY + 0.1 + Math.pow(1 - u0, 1.75) * (towerTopY - deckY - 0.1);
        const y1 = deckY + 0.1 + Math.pow(1 - u1, 1.75) * (towerTopY - deckY - 0.1);
        cablePts.push(x0, y0, -0.32, x1, y1, -0.32);
        if (i % 2 === 0) {
          suspPts.push(x0, deckY + 0.05, -0.32, x0, y0, -0.32);
        }
      }
    }
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.Float32BufferAttribute(cablePts, 3));
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(suspPts, 3));
    group.add(new THREE.LineSegments(cGeo, mainCableMat));
    group.add(new THREE.LineSegments(sGeo, suspCableMat));
    this.ownedGeoms.push(cGeo, sGeo);

    const lampCount = 54;
    const lampGeo = new THREE.SphereGeometry(0.085, 6, 6);
    const lampMat = new THREE.MeshBasicMaterial({
      color: 0xffe4b8,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const lampInst = new THREE.InstancedMesh(lampGeo, lampMat, lampCount);
    const lampDummy = new THREE.Object3D();
    for (let i = 0; i < lampCount; i++) {
      lampDummy.position.set(-18.5 + (i / (lampCount - 1)) * 37.0, deckY + 0.22, -0.18);
      lampDummy.updateMatrix();
      lampInst.setMatrixAt(i, lampDummy.matrix);
    }
    lampInst.instanceMatrix.needsUpdate = true;
    lampInst.computeBoundingSphere();
    group.add(lampInst);
    this.ownedGeoms.push(lampGeo);
    this.ownedMats.push(lampMat);

    scene.add(group);
  }

  private buildOceanSurface(scene: THREE.Scene): void {

    const seaGeo = new THREE.PlaneGeometry(120, 44);
    const seaMat = new THREE.MeshBasicMaterial({
      color: 0x050e24,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const seaMesh = new THREE.Mesh(seaGeo, seaMat);
    seaMesh.rotation.x = -Math.PI / 2;
    seaMesh.position.set(0, ACT4_SEA_Y - 0.04, 8);
    seaMesh.renderOrder = 1;
    scene.add(seaMesh);
    this.seaPlaneMat = seaMat;
    this.ownedGeoms.push(seaGeo);
    this.ownedMats.push(seaMat);

    const sc = document.createElement('canvas');
    sc.width = 256;
    sc.height = 128;
    const ctx = sc.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 128);
    for (let i = 0; i < 65; i++) {
      const y = (i / 65) * 128;
      const x = ((i * 67) % 240);
      const bw = 24 + (i % 5) * 16;
      const g = ctx.createLinearGradient(x, y, x + bw, y);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, `rgba(255,244,224,${(0.06 + (i % 4) * 0.035).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, bw, 2);
    }
    const sheenTex = new THREE.CanvasTexture(sc);
    sheenTex.wrapS = THREE.RepeatWrapping;
    sheenTex.wrapT = THREE.RepeatWrapping;
    sheenTex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTextures.push(sheenTex);

    const hlGeo = new THREE.PlaneGeometry(54, 18);
    const hlMat = new THREE.MeshBasicMaterial({
      map: sheenTex,
      color: 0xdc143c,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const hlMesh = new THREE.Mesh(hlGeo, hlMat);
    hlMesh.rotation.x = -Math.PI / 2;
    hlMesh.position.set(0, ACT4_SEA_Y + 0.02, 5.5);
    scene.add(hlMesh);
    this.seaHighlightMat = hlMat;
    this.seaHighlightMesh = hlMesh;
    this.ownedGeoms.push(hlGeo);
    this.ownedMats.push(hlMat);
  }

  private buildLaserCones(scene: THREE.Scene): void {
    const group = new THREE.Group();

    const lc = document.createElement('canvas');
    lc.width = 64;
    lc.height = 256;
    const lctx = lc.getContext('2d')!;
    const img = lctx.createImageData(64, 256);
    for (let y = 0; y < 256; y++) {
      const v = 1 - y / 255;
      const vFade = Math.sin(Math.min(1, v * 5.0) * Math.PI * 0.5) * Math.pow(1 - v, 1.65);
      for (let x = 0; x < 64; x++) {
        const u = (x / 63) * 2 - 1;
        const hFade = Math.exp(-u * u * 5.2);
        const a = Math.max(0, Math.min(255, Math.round(vFade * hFade * 255)));
        const idx = (y * 64 + x) * 4;
        img.data[idx] = 255;
        img.data[idx + 1] = 255;
        img.data[idx + 2] = 255;
        img.data[idx + 3] = a;
      }
    }
    lctx.putImageData(img, 0, 0);
    const lTex = new THREE.CanvasTexture(lc);
    lTex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTextures.push(lTex);

    const beamGeo = new THREE.PlaneGeometry(3.2, 24);
    beamGeo.translate(0, 12, 0);
    this.ownedGeoms.push(beamGeo);

    const xs = [-12.2, -9.4, -6.8, -4.2, -1.8, 1.8, 4.2, 6.8, 9.4, 12.2];
    for (let i = 0; i < xs.length; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: lTex,
        color: i % 3 === 0 ? 0xdc143c : i % 3 === 1 ? 0xf7e7ce : 0xffd166,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const beam = new THREE.Mesh(beamGeo, mat);
      beam.position.set(xs[i], ACT4_DECK_Y + 0.05, -2.4 - (i % 2) * 1.4);
      beam.rotation.z = (i - (xs.length - 1) * 0.5) * 0.16;
      group.add(beam);
      this.laserMats.push(mat);
      this.ownedMats.push(mat);
    }
    this.laserGroup = group;
    scene.add(group);
  }

  private buildVolumetricMistLayer(scene: THREE.Scene): void {

    const mc = document.createElement('canvas');
    mc.width = 512;
    mc.height = 256;
    const mctx = mc.getContext('2d')!;
    mctx.clearRect(0, 0, 512, 256);

    const drawPuff = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
      mctx.save();
      mctx.translate(cx, cy);
      mctx.scale(1, ry / rx);
      const g = mctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0.0, `rgba(255, 224, 212, ${alpha.toFixed(3)})`);
      g.addColorStop(0.32, `rgba(218, 42, 62, ${(alpha * 0.72).toFixed(3)})`);
      g.addColorStop(0.68, `rgba(112, 12, 28, ${(alpha * 0.30).toFixed(3)})`);
      g.addColorStop(1.0, 'rgba(20, 4, 12, 0.0)');
      mctx.fillStyle = g;
      mctx.beginPath();
      mctx.arc(0, 0, rx, 0, Math.PI * 2);
      mctx.fill();
      mctx.restore();
    };

    drawPuff(256, 178, 175, 96, 0.62);
    drawPuff(156, 165, 118, 86, 0.50);
    drawPuff(358, 152, 132, 96, 0.56);
    drawPuff(230, 128, 110, 74, 0.44);
    drawPuff(315, 112, 96, 70, 0.48);
    drawPuff(102, 198, 92, 54, 0.36);
    drawPuff(418, 194, 98, 56, 0.40);

    for (let i = 0; i < 18; i++) {
      const px = 90 + (i * 21) % 330;
      const py = 120 + (i * 37) % 90;
      drawPuff(px, py, 28 + (i % 4) * 10, 46 + (i % 3) * 12, 0.22);
    }

    const mistTex = new THREE.CanvasTexture(mc);
    mistTex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTextures.push(mistTex);

    const group = new THREE.Group();
    const layers = [
      { w: 36, h: 19, x: 0.4, y: 2.55, z: -4.2, col: 0xd92638, op: 0.68 },
      { w: 46, h: 22, x: -0.6, y: 3.1, z: -5.8, col: 0x8c1024, op: 0.52 },
    ];
    for (const ly of layers) {
      const geo = new THREE.PlaneGeometry(ly.w, ly.h);
      const mat = new THREE.MeshBasicMaterial({
        map: mistTex,
        color: ly.col,
        transparent: true,
        opacity: ly.op,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(ly.x, ly.y, ly.z);
      mesh.renderOrder = 2;
      group.add(mesh);
      this.mistMats.push(mat);
      this.ownedGeoms.push(geo);
      this.ownedMats.push(mat);
    }
    this.mistGroup = group;
    scene.add(group);

    const cliffGroup = new THREE.Group();
    const cliffMat = new THREE.MeshStandardMaterial({
      color: 0x3b121b,
      emissive: 0x5c0c18,
      emissiveIntensity: 0.42,
      roughness: 0.88,
      metalness: 0.12,
      flatShading: true,
      transparent: true,
      opacity: 0.0,
    });
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0x0d1528,
      emissive: 0x070d1c,
      emissiveIntensity: 0.35,
      roughness: 0.94,
      metalness: 0.05,
      flatShading: true,
    });
    this.cliff3dMat = cliffMat;
    this.cliff3dRidgeMat = ridgeMat;
    this.ownedMats.push(cliffMat, ridgeMat);

    const hillPositions: Array<[number, number, number, number, number, number]> = [
      [-18, ACT4_SEA_Y + 0.6, -9, 9.5, 4.2, 4.5],
      [-12, ACT4_SEA_Y + 0.4, -10.5, 7.2, 2.8, 4.0],
      [13, ACT4_SEA_Y + 0.4, -10.5, 7.8, 3.0, 4.0],
      [19, ACT4_SEA_Y + 0.7, -9, 10.2, 4.8, 4.8],
    ];
    for (const [hx, hy, hz, sx, sy, sz] of hillPositions) {
      const hGeo = new THREE.ConeGeometry(1, 2, 7, 1);
      const hMesh = new THREE.Mesh(hGeo, ridgeMat);
      hMesh.position.set(hx, hy, hz);
      hMesh.scale.set(sx, sy, sz);
      hMesh.rotation.y = hx * 0.13;
      hMesh.renderOrder = 2;
      cliffGroup.add(hMesh);
      this.ownedGeoms.push(hGeo);
    }

    const cliffMassGeo = new THREE.ConeGeometry(1.35, 1.9, 10, 4);
    const cp = cliffMassGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cp.count; i++) {
      const vx = cp.getX(i);
      const vy = cp.getY(i);
      const vz = cp.getZ(i);
      const normY = (vy + 0.95) / 1.9;

      const shelf = normY > 0.62 ? 0.62 + (normY - 0.62) * 0.35 : normY;
      const ridgeJag = 0.78 + 0.34 * Math.sin(vx * 3.8 + vz * 2.9 + normY * 4.5);
      const leanX = vx * ridgeJag * (1.35 + normY * 0.35) + normY * 0.38;
      const steepY = shelf * 1.48 - 0.42;
      const flatZ = vz * ridgeJag * 0.52;
      cp.setXYZ(i, leanX, steepY, flatZ);
    }
    cliffMassGeo.computeVertexNormals();
    const mainCliff = new THREE.Mesh(cliffMassGeo, cliffMat);
    mainCliff.name = 'hero_3d_cliff';
    mainCliff.position.set(-0.6, ACT4_SEA_Y + 2.5, -4.6);
    mainCliff.scale.set(6.2, 4.4, 2.8);
    mainCliff.renderOrder = 3;
    cliffGroup.add(mainCliff);
    this.ownedGeoms.push(cliffMassGeo);

    this.cliff3dGroup = cliffGroup;
    scene.add(cliffGroup);
  }

  private buildSilhouetteCoreGroup(scene: THREE.Scene): void {
    const group = new THREE.Group();
    group.renderOrder = 6;
    const sphereGeo = new THREE.SphereGeometry(1, 16, 12);
    const cliffGeo = new THREE.ConeGeometry(1, 1.85, 10, 2);
    this.silhouetteSphereGeo = sphereGeo;
    this.silhouetteCliffGeo = cliffGeo;
    this.ownedGeoms.push(sphereGeo, cliffGeo);
    this.silhouetteGroup = group;
    scene.add(group);
  }

  private rebuildSilhouetteCores(sceneIdx: number): void {
    const group = this.silhouetteGroup;
    if (!group || !this.silhouetteSphereGeo || !this.silhouetteCliffGeo) return;

    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    for (const mat of this.silhouetteMats) {
      mat.dispose();
    }
    this.silhouetteMats = [];
    this.silhouetteBaseOpacities = [];

    const specs = getSceneSilhouetteSpecs(sceneIdx);
    for (const sp of specs) {
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(sp.colorHex),
        emissive: new THREE.Color(sp.emissiveHex),
        emissiveIntensity: 0.42,
        roughness: 0.92,
        metalness: 0.08,
        transparent: true,
        opacity: sp.opacity,
        depthWrite: true,
      });
      const mesh = new THREE.Mesh(
        sp.shape === 'cliff' ? this.silhouetteCliffGeo : this.silhouetteSphereGeo,
        mat
      );

      mesh.position.set(sp.x, sp.y + 2.15, sp.z);
      mesh.scale.set(sp.sx, sp.sy, sp.sz);
      mesh.rotation.z = sp.rotZ;
      mesh.renderOrder = 6;
      group.add(mesh);
      this.silhouetteMats.push(mat);
      this.silhouetteBaseOpacities.push(sp.opacity);
    }
  }

  private buildPass3Accents(scene: THREE.Scene): void {

    const fc = document.createElement('canvas');
    fc.width = 64;
    fc.height = 64;
    const fctx = fc.getContext('2d')!;
    fctx.clearRect(0, 0, 64, 64);

    const cg = fctx.createRadialGradient(32, 32, 0, 32, 32, 16);
    cg.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    cg.addColorStop(0.28, 'rgba(255, 244, 214, 0.72)');
    cg.addColorStop(0.68, 'rgba(255, 224, 178, 0.14)');
    cg.addColorStop(1.0, 'rgba(255, 224, 178, 0.0)');
    fctx.fillStyle = cg;
    fctx.fillRect(0, 0, 64, 64);

    const hg = fctx.createLinearGradient(0, 32, 64, 32);
    hg.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    hg.addColorStop(0.5, 'rgba(255, 252, 240, 0.92)');
    hg.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    fctx.fillStyle = hg;
    fctx.fillRect(0, 30.8, 64, 2.4);

    const vg = fctx.createLinearGradient(32, 0, 32, 64);
    vg.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    vg.addColorStop(0.5, 'rgba(255, 252, 240, 0.92)');
    vg.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    fctx.fillStyle = vg;
    fctx.fillRect(30.8, 0, 2.4, 64);

    const flareTex = new THREE.CanvasTexture(fc);
    flareTex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTextures.push(flareTex);

    const flareGeo = new THREE.PlaneGeometry(1.12, 1.12);
    this.ownedGeoms.push(flareGeo);
    const flareGroup = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: flareTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      });
      const mesh = new THREE.Mesh(flareGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 13;
      flareGroup.add(mesh);
      this.flareMeshes.push(mesh);
      this.flareMats.push(mat);
      this.flareBaseColors.push(new THREE.Color(0xffffff));
      this.ownedMats.push(mat);
    }
    this.flareGroup = flareGroup;
    scene.add(flareGroup);

    const eGeo = new THREE.BufferGeometry();
    eGeo.setAttribute('position', new THREE.BufferAttribute(this.emberPosArr, 3));
    eGeo.setAttribute('color', new THREE.BufferAttribute(this.emberColArr, 3));
    const eMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const line = new THREE.LineSegments(eGeo, eMat);
    line.frustumCulled = false;
    line.renderOrder = 12;
    this.emberGeo = eGeo;
    this.emberMat = eMat;
    this.emberLine = line;
    scene.add(line);
    this.ownedGeoms.push(eGeo);
    this.ownedMats.push(eMat);
  }

  private updatePass3Landmarks(buf: DroneFormationBuffer): void {
    const lm = extractDroneLandmarks(buf, 4, 12);
    this.currentLandmarks = lm;

    for (let i = 0; i < this.flareMeshes.length; i++) {
      const mesh = this.flareMeshes[i];
      if (i < lm.flares.length) {
        const f = lm.flares[i];
        mesh.position.set(f.x, f.y + 2.15, f.z + 0.12);
        this.flareBaseColors[i].setRGB(
          Math.min(1, 0.45 + f.r * 0.55),
          Math.min(1, 0.45 + f.g * 0.55),
          Math.min(1, 0.45 + f.b * 0.55)
        );
        this.flareMats[i].color.copy(this.flareBaseColors[i]);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    if (this.emberGeo) {
      for (let i = 0; i < 18; i++) {
        const i6 = i * 6;
        if (i < lm.embers.length) {
          const em = lm.embers[i];
          const topY = em.y + 2.15;
          const dropLen = 0.85 + (i % 4) * 0.36;
          this.emberPosArr[i6] = em.x;
          this.emberPosArr[i6 + 1] = topY;
          this.emberPosArr[i6 + 2] = em.z;
          this.emberPosArr[i6 + 3] = em.x;
          this.emberPosArr[i6 + 4] = Math.max(ACT4_SEA_Y + 0.1, topY - dropLen);
          this.emberPosArr[i6 + 5] = em.z;

          this.emberColArr[i6] = Math.min(1, em.r * 0.95);
          this.emberColArr[i6 + 1] = Math.min(1, em.g * 0.92);
          this.emberColArr[i6 + 2] = Math.min(1, em.b * 0.92);

          this.emberColArr[i6 + 3] = em.r * 0.04;
          this.emberColArr[i6 + 4] = em.g * 0.03;
          this.emberColArr[i6 + 5] = em.b * 0.02;
        } else {
          this.emberPosArr[i6] = 0;
          this.emberPosArr[i6 + 1] = -999;
          this.emberPosArr[i6 + 2] = 0;
          this.emberPosArr[i6 + 3] = 0;
          this.emberPosArr[i6 + 4] = -999;
          this.emberPosArr[i6 + 5] = 0;
        }
      }
      this.emberGeo.attributes.position.needsUpdate = true;
      this.emberGeo.attributes.color.needsUpdate = true;
    }
  }

  private buildDroneSystem(
    scene: THREE.Scene,
    isWebGpu: boolean,
    webgpuMod?: typeof import('three/webgpu'),
    tslMod?: typeof import('three/tsl')
  ): void {
    const fPos = new Float32Array(ACT4_MAX_DRONES * 3);
    const tPos = new Float32Array(ACT4_MAX_DRONES * 3);
    const fCol = new Float32Array(ACT4_MAX_DRONES * 3);
    const tCol = new Float32Array(ACT4_MAX_DRONES * 3);
    const seeds = new Float32Array(ACT4_MAX_DRONES * 4);
    const fMetas = new Float32Array(ACT4_MAX_DRONES * 2);
    const metas = new Float32Array(ACT4_MAX_DRONES * 2);
    for (let i = 0; i < ACT4_MAX_DRONES; i++) {
      fMetas[i * 2 + 1] = 1;
      metas[i * 2 + 1] = 1;
    }

    for (let i = 0; i < ACT4_MAX_DRONES; i++) {
      const h1 = Math.sin(i * 12.9898) * 43758.5453;
      const r1 = h1 - Math.floor(h1);
      const h2 = Math.sin(i * 78.233 + 2.1) * 43758.5453;
      const r2 = h2 - Math.floor(h2);
      const h3 = Math.sin(i * 37.719 + 5.7) * 43758.5453;
      const r3 = h3 - Math.floor(h3);
      seeds[i * 4] = r1 * 0.42;
      seeds[i * 4 + 1] = 0.25 + r2 * 0.95;
      seeds[i * 4 + 2] = r3;
      seeds[i * 4 + 3] = 0.8 + r2 * 0.45;
    }

    if (isWebGpu && webgpuMod && tslMod) {

      const basePlane = new THREE.PlaneGeometry(1, 1);
      const instGeo = new THREE.InstancedBufferGeometry();
      if (basePlane.index) instGeo.setIndex(basePlane.index.clone());
      instGeo.setAttribute('position', basePlane.getAttribute('position').clone());
      basePlane.dispose();

      this.fromPosAttr = new THREE.InstancedBufferAttribute(fPos, 3);
      this.toPosAttr = new THREE.InstancedBufferAttribute(tPos, 3);
      this.fromColAttr = new THREE.InstancedBufferAttribute(fCol, 3);
      this.toColAttr = new THREE.InstancedBufferAttribute(tCol, 3);
      this.seedAttr = new THREE.InstancedBufferAttribute(seeds, 4);
      this.fromMetaAttr = new THREE.InstancedBufferAttribute(fMetas, 2);
      this.metaAttr = new THREE.InstancedBufferAttribute(metas, 2);

      instGeo.setAttribute('aFromPos', this.fromPosAttr);
      instGeo.setAttribute('aToPos', this.toPosAttr);
      instGeo.setAttribute('aFromCol', this.fromColAttr);
      instGeo.setAttribute('aToCol', this.toColAttr);
      instGeo.setAttribute('aSeed', this.seedAttr);
      instGeo.setAttribute('aFromMeta', this.fromMetaAttr);
      instGeo.setAttribute('aMeta', this.metaAttr);
      instGeo.instanceCount = this.currentBudget.particleCount;

      this.droneInstGeo = instGeo;
      this.droneGeo = null;
      this.ownedGeoms.push(instGeo);
      this.buildWebGpuDroneMaterials(scene, instGeo, webgpuMod, tslMod);
    } else {
      // Real 3D InstancedBufferGeometry quadcopter drones + GPUComputationRenderer ping-pong flocking
      const quadBase = buildQuadcopterDroneGeometry();
      const instGeo = new THREE.InstancedBufferGeometry();
      instGeo.setAttribute('position', quadBase.getAttribute('position').clone());
      instGeo.setAttribute('normal', quadBase.getAttribute('normal').clone());
      instGeo.setAttribute('aPart', quadBase.getAttribute('aPart').clone());
      quadBase.dispose();

      const swarmUvs = buildSwarmUvs(ACT4_MAX_DRONES);
      this.fromPosAttr = new THREE.InstancedBufferAttribute(fPos, 3);
      this.toPosAttr = new THREE.InstancedBufferAttribute(tPos, 3);
      this.fromColAttr = new THREE.InstancedBufferAttribute(fCol, 3);
      this.toColAttr = new THREE.InstancedBufferAttribute(tCol, 3);
      this.seedAttr = new THREE.InstancedBufferAttribute(seeds, 4);
      this.fromMetaAttr = new THREE.InstancedBufferAttribute(fMetas, 2);
      this.metaAttr = new THREE.InstancedBufferAttribute(metas, 2);

      instGeo.setAttribute('aSwarmUv', new THREE.InstancedBufferAttribute(swarmUvs, 2));
      instGeo.setAttribute('aFromPos', this.fromPosAttr);
      instGeo.setAttribute('aToPos', this.toPosAttr);
      instGeo.setAttribute('aFromCol', this.fromColAttr);
      instGeo.setAttribute('aToCol', this.toColAttr);
      instGeo.setAttribute('aSeed', this.seedAttr);
      instGeo.setAttribute('aFromMeta', this.fromMetaAttr);
      instGeo.setAttribute('aMeta', this.metaAttr);
      instGeo.instanceCount = this.currentBudget.particleCount;

      this.droneInstGeo = instGeo;
      this.droneGeo = null;
      this.ownedGeoms.push(instGeo);

      if (this.renderer) {
        this.swarmSim = Act4GpuSwarmSim.tryCreate(this.renderer, seeds, this.isSoftwareGl);
        if (this.swarmSim) {
          this.swarmSimTexUniforms.uUseSim.value = 1.0;
          this.swarmSimTexUniforms.uSimPosTex.value = this.swarmSim.getPositionTexture();
          this.swarmSimTexUniforms.uSimVelTex.value = this.swarmSim.getVelocityTexture();
        } else {
          const dummy = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
          dummy.minFilter = THREE.NearestFilter;
          dummy.magFilter = THREE.NearestFilter;
          dummy.needsUpdate = true;
          this.ownedTextures.push(dummy);
          this.swarmSimTexUniforms.uUseSim.value = 0.0;
          this.swarmSimTexUniforms.uSimPosTex.value = dummy;
          this.swarmSimTexUniforms.uSimVelTex.value = dummy;
        }
      }
      this.buildGlslDroneMaterials(scene, instGeo);
    }
  }

  private buildGlslDroneMaterials(scene: THREE.Scene, geo: THREE.InstancedBufferGeometry): void {
    const makeMat = (isRefl: boolean, isTrail: boolean, isPeakPass: boolean) =>
      new THREE.ShaderMaterial({
        vertexShader: QUADCOPTER_VERT_GLSL,
        fragmentShader: QUADCOPTER_FRAG_GLSL,
        transparent: true,
        depthWrite: !isPeakPass && !isTrail && !isRefl,
        depthTest: !isRefl,
        blending: isPeakPass || isTrail ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uSimPosTex: this.swarmSimTexUniforms.uSimPosTex,
          uSimVelTex: this.swarmSimTexUniforms.uSimVelTex,
          uUseSim: this.swarmSimTexUniforms.uUseSim,
          uMorph: this.droneUniforms.uMorph,
          uTime: this.droneUniforms.uTime,
          uPixelRatio: this.droneUniforms.uPixelRatio,
          uBeat: this.droneUniforms.uBeat,
          uPointScale: this.droneUniforms.uPointScale,
          uHeroLight: this.droneUniforms.uHeroLight,
          uMidLight: this.droneUniforms.uMidLight,
          uBgLight: this.droneUniforms.uBgLight,
          uIsReflection: { value: isRefl ? 1.0 : 0.0 },
          uIsTrail: { value: isTrail ? 1.0 : 0.0 },
          uPassMode: { value: isPeakPass ? 1.0 : 0.0 },
          uSeaY: { value: ACT4_SEA_Y },
          uDeckY: { value: ACT4_DECK_Y },
        },
      });

    const mainMat = makeMat(false, false, false);
    const peakMat = makeMat(false, false, true);
    const reflMat = makeMat(true, false, false);
    const trailMat = makeMat(false, true, false);

    this.dronePoints = new THREE.Mesh(geo, mainMat);
    this.peakPoints = new THREE.Mesh(geo, peakMat);
    this.reflectPoints = new THREE.Mesh(geo, reflMat);
    this.trailPoints = new THREE.Mesh(geo, trailMat);

    this.dronePoints.frustumCulled = false;
    this.peakPoints.frustumCulled = false;
    this.reflectPoints.frustumCulled = false;
    this.trailPoints.frustumCulled = false;

    this.reflectPoints.renderOrder = 4;
    this.trailPoints.renderOrder = 9;
    this.dronePoints.renderOrder = 10;
    this.peakPoints.renderOrder = 11;

    this.reflectPoints.visible = true;
    this.trailPoints.visible = true;

    scene.add(this.reflectPoints, this.trailPoints, this.dronePoints, this.peakPoints);
    this.ownedMats.push(mainMat, peakMat, reflMat, trailMat);
  }

  private buildWebGpuDroneMaterials(
    scene: THREE.Scene,
    instGeo: THREE.InstancedBufferGeometry,
    webgpuMod: typeof import('three/webgpu'),
    tslMod: typeof import('three/tsl')
  ): void {
    const {
      abs,
      cameraProjectionMatrix,
      clamp,
      cos,
      exp,
      float,
      floor,
      Fn,
      fract,
      instancedBufferAttribute,
      length,
      max,
      min,
      mix,
      modelViewMatrix,
      positionLocal,
      pow,
      select,
      sin,
      smoothstep,
      uniform,
      varyingProperty,
      vec2,
      vec3,
      vec4,
    } = tslMod;

    const uMorph = uniform(1.0);
    const uTime = uniform(0.0);
    const uPixelRatio = uniform(this.droneUniforms.uPixelRatio.value);
    const uBeat = uniform(0.0);
    const uPointScale = uniform(this.droneUniforms.uPointScale.value);
    const uQuadScale = uniform(this.droneUniforms.uQuadScale.value);
    const uHeroLight = uniform(this.droneUniforms.uHeroLight.value);
    const uMidLight = uniform(this.droneUniforms.uMidLight.value);
    const uBgLight = uniform(this.droneUniforms.uBgLight.value);

    this.droneUniforms.uMorph = uMorph as unknown as { value: number };
    this.droneUniforms.uTime = uTime as unknown as { value: number };
    this.droneUniforms.uPixelRatio = uPixelRatio as unknown as { value: number };
    this.droneUniforms.uBeat = uBeat as unknown as { value: number };
    this.droneUniforms.uPointScale = uPointScale as unknown as { value: number };
    this.droneUniforms.uQuadScale = uQuadScale as unknown as { value: number };
    this.droneUniforms.uHeroLight = uHeroLight as unknown as { value: number };
    this.droneUniforms.uMidLight = uMidLight as unknown as { value: number };
    this.droneUniforms.uBgLight = uBgLight as unknown as { value: number };

    const aFromPos = instancedBufferAttribute(this.fromPosAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
    const aToPos = instancedBufferAttribute(this.toPosAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
    const aFromCol = instancedBufferAttribute(this.fromColAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
    const aToCol = instancedBufferAttribute(this.toColAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
    const aSeed = instancedBufferAttribute(this.seedAttr as THREE.InstancedBufferAttribute, 'vec4') as unknown as ReturnType<typeof vec4>;
    const aFromMeta = instancedBufferAttribute(this.fromMetaAttr as THREE.InstancedBufferAttribute, 'vec2') as unknown as ReturnType<typeof vec2>;
    const aMeta = instancedBufferAttribute(this.metaAttr as THREE.InstancedBufferAttribute, 'vec2') as unknown as ReturnType<typeof vec2>;

    const computeTslChoreo = (
      kNode: typeof aMeta.x,
      refPos: ReturnType<typeof vec3>,
      ph: typeof aSeed.z
    ) => {
      const pOut = refPos.toVar();
      const mul = vec3(1.0, 1.0, 1.0).toVar();
      const isK1 = kNode.greaterThan(0.5).and(kNode.lessThan(1.5));
      const isK2 = kNode.greaterThan(1.5).and(kNode.lessThan(2.5));
      const isK3 = kNode.greaterThan(2.5).and(kNode.lessThan(3.5));
      const isK4 = kNode.greaterThan(3.5).and(kNode.lessThan(4.5));
      const isK5 = kNode.greaterThan(4.5).and(kNode.lessThan(5.5));
      const isK6 = kNode.greaterThan(5.5).and(kNode.lessThan(6.5));
      const isK7 = kNode.greaterThan(6.5).and(kNode.lessThan(7.5));
      const isK8 = kNode.greaterThan(7.5).and(kNode.lessThan(8.5));
      const isK9 = kNode.greaterThan(8.5).and(kNode.lessThan(9.5));
      const isK10 = kNode.greaterThan(9.5).and(kNode.lessThan(10.5));
      const isK11 = kNode.greaterThan(10.5).and(kNode.lessThan(11.5));
      const isK12 = kNode.greaterThan(11.5).and(kNode.lessThan(12.5));
      const isK13 = kNode.greaterThan(12.5).and(kNode.lessThan(13.5));
      const isK14 = kNode.greaterThan(13.5).and(kNode.lessThan(14.5));
      const isK15 = kNode.greaterThan(14.5);

      pOut.y.addAssign(select(isK1, sin(refPos.x.mul(0.45).sub(uTime.mul(2.0)).add(ph.mul(3.0))).mul(0.14), float(0.0)));
      pOut.z.addAssign(select(isK1, cos(refPos.x.mul(0.35).sub(uTime.mul(1.5))).mul(0.16), float(0.0)));

      const tw = float(0.80).add(sin(uTime.mul(4.6).add(ph.mul(31.4))).mul(0.28));
      mul.mulAssign(select(isK2, tw, float(1.0)));

      // Separate bridge-level Niagara curtain (Cut 11) from vertical cliff waterfall (Cut 3)
      // Parabolic gravitational free-fall (accel = t^2) + splash mist brightening
      const isNiagara = refPos.y.lessThan(float(ACT4_DECK_Y + 0.14));
      const span = float(Math.max(1.6, ACT4_DECK_Y - ACT4_SEA_Y + 0.7));
      const flow = fract(float(ACT4_DECK_Y + 0.08).sub(refPos.y).div(span).add(uTime.mul(float(0.48).add(ph.mul(0.24)))));
      const flowAcc = flow.mul(flow);

      const uW = clamp(refPos.x.add(17.5).div(35.0), 0.0, 1.0);
      const dL2 = uW.sub(0.16).div(0.14);
      const dL1 = uW.sub(0.33).div(0.135);
      const dC = uW.sub(0.50).div(0.145);
      const dR1 = uW.sub(0.67).div(0.135);
      const dR2 = uW.sub(0.84).div(0.14);
      const pL2 = float(0.72).mul(exp(dL2.mul(dL2).mul(-2.15)));
      const pL1 = float(0.86).mul(exp(dL1.mul(dL1).mul(-2.15)));
      const pC = exp(dC.mul(dC).mul(-2.15));
      const pR1 = float(0.86).mul(exp(dR1.mul(dR1).mul(-2.15)));
      const pR2 = float(0.72).mul(exp(dR2.mul(dR2).mul(-2.15)));
      const peakEnv = max(float(0.30), max(max(pL2, pR2), max(max(pL1, pR1), pC)));
      const crestY = float(ACT4_SEA_Y).add(peakEnv.mul(9.8 - ACT4_SEA_Y)).sub(0.35);
      const baseDeckY = float(ACT4_DECK_Y + 0.18);
      const fallSpan = max(float(1.6), crestY.sub(baseDeckY));
      const fall = fract(crestY.sub(refPos.y).div(fallSpan).add(uTime.mul(float(0.36).add(ph.mul(0.20)))));
      const fallAcc = fall.mul(fall);

      const fallY = select(isNiagara, float(ACT4_DECK_Y + 0.08).sub(flowAcc.mul(span)), crestY.sub(fallAcc.mul(fallSpan)));
      const fallZ = select(
        isNiagara,
        refPos.z.add(flow.mul(float(0.14).add(flow.mul(0.22)))),
        refPos.z.add(fall.mul(float(0.16).add(fall.mul(0.26))))
      );
      const fallSpreadX = select(
        isNiagara,
        float(0.0),
        sin(uTime.mul(3.4).add(ph.mul(19.0))).mul(smoothstep(0.72, 1.0, fall)).mul(0.14)
      );
      const fallMul = select(
        isNiagara,
        float(0.76).add(float(1.0).sub(flow).mul(0.24)).add(smoothstep(0.78, 1.0, flow).mul(0.28)),
        float(0.82).add(float(1.0).sub(fall).mul(0.24)).add(smoothstep(0.76, 1.0, fall).mul(0.32))
      );
      pOut.x.addAssign(select(isK3, fallSpreadX, float(0.0)));
      pOut.y.assign(select(isK3, fallY, pOut.y));
      pOut.z.assign(select(isK3, fallZ, pOut.z));
      mul.mulAssign(select(isK3, fallMul, float(1.0)));

      const pulse = float(0.92).add(sin(uTime.mul(2.4).add(ph.mul(9.0))).mul(0.14)).add(uBeat.mul(0.10));
      mul.mulAssign(select(isK4, pulse, float(1.0)));

      const va = uTime.mul(0.28);
      const cv = cos(va);
      const sv = sin(va);
      const vx = refPos.x.mul(cv).sub(refPos.z.mul(sv));
      const vz = refPos.x.mul(sv).add(refPos.z.mul(cv));
      const rDist = length(vec2(refPos.x, refPos.z));
      const rWave = sin(rDist.mul(0.92).sub(uTime.mul(2.4)));
      pOut.x.assign(select(isK5, vx, pOut.x));
      pOut.z.assign(select(isK5, vz, pOut.z));
      pOut.y.addAssign(select(isK5, rWave.mul(0.15).mul(smoothstep(float(1.2), float(5.2), rDist)), float(0.0)));
      mul.mulAssign(select(isK5, float(0.88).add(max(float(-0.4), rWave).mul(0.20)), float(1.0)));

      // Humpback whale (kind=6): S-curve swimming wave + pectoral/fluke sweep + bioluminescent ripple
      const whalePhase = uTime.mul(2.15).add(refPos.x.mul(0.42));
      const tailEnv = clamp(float(1.6).sub(refPos.x).mul(0.22), 0.12, 1.0);
      const finSpan = max(float(0.0), abs(refPos.z.sub(float(1.05))).sub(float(0.85)));
      const whaleDy = sin(whalePhase).mul(float(0.14).add(tailEnv.mul(0.30))).add(sin(uTime.mul(1.65).sub(finSpan.mul(0.45))).mul(finSpan).mul(0.14));
      const whaleDz = cos(whalePhase.mul(0.85)).mul(float(0.06).add(tailEnv.mul(0.12)));
      pOut.y.addAssign(select(isK6, whaleDy, float(0.0)));
      pOut.z.addAssign(select(isK6, whaleDz, float(0.0)));
      mul.mulAssign(select(isK6, float(0.90).add(sin(uTime.mul(2.4).add(refPos.x.mul(0.55))).mul(0.18)), float(1.0)));

      // Aerodynamic Icarus wing flapping (kind=7): asymmetric wingbeat + spanwise phase lag + twist
      const zOff = refPos.z.sub(float(1.45));
      const wSpan = max(float(0.0), abs(zOff).sub(float(0.36)));
      const wPhase = uTime.mul(3.15).sub(wSpan.mul(0.58));
      const flapWave = sin(wPhase).add(sin(wPhase.mul(2.0)).mul(0.18));
      const wTwist = cos(wPhase.sub(0.45)).mul(wSpan).mul(0.09);
      const zSign = select(zOff.greaterThanEqual(0.0), float(1.0), float(-1.0));
      pOut.y.addAssign(select(isK7, flapWave.mul(wSpan).mul(0.34), float(0.0)));
      pOut.x.addAssign(select(isK7, wTwist, float(0.0)));
      pOut.z.addAssign(select(isK7, zSign.mul(abs(flapWave).mul(wSpan).mul(-0.06)), float(0.0)));
      mul.mulAssign(select(isK7, float(0.94).add(max(float(-0.4), flapWave).mul(0.14)), float(1.0)));

      // Sheep flock wave-walk bounce (kind=8) + golden relay glow pulse
      const sPhase = uTime.mul(2.85).sub(refPos.x.mul(0.55));
      pOut.y.addAssign(select(isK8, abs(sin(sPhase)).mul(0.16), float(0.0)));
      pOut.x.addAssign(select(isK8, sin(sPhase.mul(0.5)).mul(0.04), float(0.0)));
      mul.mulAssign(select(isK8, float(0.90).add(max(float(0.0), sin(uTime.mul(1.85).sub(refPos.x.mul(0.32)))).mul(0.24)), float(1.0)));

      // Winged goat body/legs (kind=9): Newtonian lift recoil synced to kind=7 wingbeat
      const bPhase = uTime.mul(3.15).sub(float(0.55));
      const bFlap = sin(bPhase).add(sin(bPhase.mul(2.0)).mul(0.18));
      pOut.y.addAssign(select(isK9, bFlap.mul(-0.22), float(0.0)));
      pOut.x.addAssign(select(isK9, cos(bPhase).mul(0.06), float(0.0)));
      mul.mulAssign(select(isK9, float(0.96).add(max(float(0.0), bFlap.negate()).mul(0.10)), float(1.0)));

      // Cut 11 happy tail wag & affection spark pulse (kind=10)
      const wag = sin(uTime.mul(6.8).add(ph.mul(2.5)));
      pOut.z.addAssign(select(isK10, wag.mul(0.22), float(0.0)));
      pOut.y.addAssign(select(isK10, abs(wag).mul(0.09), float(0.0)));
      mul.mulAssign(select(isK10, float(0.92).add(abs(sin(uTime.mul(2.3).add(ph.mul(6.0)))).mul(0.32)), float(1.0)));

      // Cut 02/03/04 goat breathing + subtle determined hoof stomp (kind=11)
      const breath = sin(uTime.mul(1.65));
      const stomp = pow(max(float(0.0), sin(uTime.mul(1.35))), float(6.0));
      pOut.y.addAssign(select(isK11, breath.mul(0.06).sub(stomp.mul(0.09)), float(0.0)));
      pOut.x.addAssign(select(isK11, stomp.mul(0.06), float(0.0)));
      mul.mulAssign(select(isK11, float(0.95).add(breath.mul(0.08)).add(stomp.mul(0.22)), float(1.0)));

      // Cut 04 meteor shower energy pulse converging inward onto goat (-5.8, 1.15, 1.65) (kind=12)
      const toGoat = vec3(-5.8, 1.15, 1.65).sub(refPos);
      const gDist = length(toGoat);
      const gDir = toGoat.div(max(float(0.25), gDist));
      const eWave = pow(max(float(0.0), sin(gDist.mul(0.55).add(uTime.mul(3.8)))), float(4.0));
      pOut.addAssign(select(isK12, gDir.mul(eWave.mul(0.16)), vec3(0.0, 0.0, 0.0)));
      mul.mulAssign(select(isK12, float(0.80).add(eWave.mul(0.65)), float(1.0)));

      // Cut 06 goat anticipation crouch-coil before the leap (kind=13)
      const coil = pow(max(float(0.0), sin(uTime.mul(1.55))), float(2.5));
      const relH = max(float(0.0), refPos.y.sub(float(2.35)));
      pOut.y.addAssign(select(isK13, relH.mul(-0.08).mul(coil).sub(coil.mul(0.08)), float(0.0)));
      pOut.x.addAssign(select(isK13, coil.mul(-0.14), float(0.0)));
      mul.mulAssign(select(isK13, float(0.94).add(coil.mul(0.24)), float(1.0)));

      // Cut 10 goat landing squash & damped rebound anchored at front hooves (y=4.38) (kind=14)
      const lt = fract(uTime.mul(0.34));
      const win = smoothstep(float(0.0), float(0.08), lt).mul(float(1.0).sub(smoothstep(float(0.76), float(1.0), lt)));
      const imp = sin(lt.mul(15.70796)).mul(exp(lt.mul(-4.2))).mul(win);
      const relY = max(float(0.0), refPos.y.sub(float(4.38)));
      pOut.y.addAssign(select(isK14, relY.mul(-0.13).mul(imp).sub(imp.mul(0.05)), float(0.0)));
      pOut.x.addAssign(select(isK14, imp.mul(0.05), float(0.0)));
      mul.mulAssign(select(isK14, float(0.95).add(max(float(0.0), imp).mul(0.18)), float(1.0)));

      // Cut 10 golden shockwave ring expanding radially from front hooves (-1.78, 4.38, 0.95) (kind=15)
      const burst = smoothstep(float(0.0), float(0.85), lt);
      const rVec = vec3(refPos.x.add(float(1.78)), float(0.0), refPos.z.sub(float(0.95)));
      const rLen = max(float(0.15), length(rVec));
      const rPush = rVec.div(rLen).mul(burst.mul(0.85));
      pOut.addAssign(select(isK15, rPush, vec3(0.0, 0.0, 0.0)));
      pOut.y.addAssign(select(isK15, sin(lt.mul(Math.PI)).mul(0.10), float(0.0)));
      mul.mulAssign(select(isK15, float(0.65).add(float(1.0).sub(burst).mul(0.72)), float(1.0)));

      // Both Niagara (bridge-level Cut 11) and Cut 01 staging ripples/spiral stay grounded at skyLift=0
      const skyLift = select(isK3.and(isNiagara).or(isK5), float(0.0), float(2.15));
      pOut.y.addAssign(skyLift);
      return { pos: pOut, mul };
    };

    const makeTslMat = (isRefl: boolean, isTrail: boolean, isPeakPass: boolean) => {
      const mat = new webgpuMod.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: !isRefl,
        blending: isPeakPass || isTrail ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: THREE.DoubleSide,
      });
      mat.fog = false;

      const tag = isPeakPass ? 'Peak' : isTrail ? 'Trail' : isRefl ? 'Refl' : 'Main';
      const vCol = varyingProperty('vec3', `vDroneCol${tag}`);
      const vAlpha = varyingProperty('float', `vDroneAlpha${tag}`);
      const vHot = varyingProperty('float', `vDroneHot${tag}`);
      const vCoreMix = varyingProperty('float', `vDroneCoreMix${tag}`);
      const vQuadUv = varyingProperty('vec2', `vDroneUv${tag}`);

      const buildVertex = Fn(() => {
        const stagger = aSeed.x;
        const arcH = aSeed.y;
        const ph = aSeed.z;
        const szMul = aSeed.w;

        const localM = clamp(uMorph.sub(stagger.mul(0.65)).div(float(0.68)), 0.0, 1.0);
        const invM = float(1.0).sub(localM);
        const eM = select(
          localM.lessThan(0.5),
          localM.mul(localM).mul(localM).mul(4.0),
          float(1.0).sub(invM.mul(invM).mul(invM).mul(4.0))
        );
        const arcEnv = sin(localM.mul(Math.PI));
        const isMorphing = select(uMorph.lessThan(0.999), float(1.0), float(0.0));

        // Switch role metadata smoothly during dim transit phase to match GLSL
        const useNewMeta = localM.greaterThanEqual(0.5);
        const activeMetaY = select(useNewMeta, aMeta.y, aFromMeta.y);
        const layerIdx = floor(activeMetaY.add(0.1));
        const isContour = activeMetaY.sub(layerIdx).greaterThan(0.25);

        const fromCh = computeTslChoreo(aFromMeta.x, aFromPos, ph);
        const toCh = computeTslChoreo(aMeta.x, aToPos, ph);
        const p = mix(fromCh.pos, toCh.pos, eM).toVar();

        const swirlAng = float(1.0).sub(eM).mul(ph.mul(2.0).sub(1.0)).mul(1.45);
        const swirlArg = swirlAng.mul(arcEnv).mul(0.45);
        const cs = cos(swirlArg);
        const sn = sin(swirlArg);
        const rotX = p.x.mul(cs).sub(p.z.mul(sn));
        const rotZ = p.x.mul(sn).add(p.z.mul(cs));
        p.x.assign(mix(p.x, rotX, arcEnv.mul(0.30)));
        p.z.assign(
          mix(p.z, rotZ, arcEnv.mul(0.30)).add(sin(ph.mul(6.283).add(uTime.mul(1.1))).mul(arcEnv).mul(1.15))
        );
        p.y.addAssign(arcEnv.mul(float(0.75).add(arcH.mul(1.85))));

        p.x.addAssign(sin(uTime.mul(0.85).add(ph.mul(12.0))).mul(0.032));
        p.y.addAssign(cos(uTime.mul(1.05).add(ph.mul(16.0))).mul(0.032));

        const dimOut = float(1.0).sub(smoothstep(0.02, 0.24, localM));
        const igniteStart = select(isContour, float(0.60), float(0.76));
        const igniteIn = smoothstep(igniteStart, igniteStart.add(0.22), localM);
        const litFactor = mix(float(1.0), max(dimOut, igniteIn), isMorphing);

        const navCol = vec3(0.30, 0.44, 0.72).mul(0.42);
        const col = mix(
          navCol,
          mix(aFromCol.mul(fromCh.mul), aToCol.mul(toCh.mul), smoothstep(0.28, 0.62, localM)),
          litFactor
        ).toVar();

        const lockTwinkle = smoothstep(0.84, 0.94, localM)
          .mul(float(1.0).sub(smoothstep(0.94, 1.0, localM)))
          .mul(isMorphing);
        col.addAssign(select(isContour, vec3(0.18, 0.16, 0.12).mul(lockTwinkle), vec3(0.0, 0.0, 0.0)));

        const isHero = layerIdx.greaterThan(1.5);
        const isBg = layerIdx.lessThan(0.5);
        const layerGain = isPeakPass
          ? select(isHero, uHeroLight.mul(0.96), select(isBg, uBgLight.mul(0.60), uMidLight.mul(0.78)))
          : select(isHero, uHeroLight.mul(1.15), select(isBg, uBgLight.mul(1.26), uMidLight.mul(1.06)));
        const ptRoleSize = select(isContour, float(1.12), float(0.80));
        const layerSize = (isPeakPass
          ? select(isHero, float(1.06), select(isBg, float(0.88), float(0.94)))
          : select(isHero, float(1.04), select(isBg, float(0.94), float(0.96)))
        ).mul(ptRoleSize);
        const baseAlpha = isPeakPass
          ? select(isHero, float(0.48), select(isBg, float(0.24), float(0.32)))
          : select(isHero, select(isContour, float(0.95), float(0.78)), select(isBg, float(0.82), float(0.78)));
        const coreMix = (isPeakPass
          ? select(isContour, float(0.52), float(0.24))
          : select(isContour, float(0.30), float(0.14))
        ).mul(litFactor);
        col.mulAssign(layerGain);

        const alpha = baseAlpha.mul(mix(float(0.34), float(1.0), litFactor)).toVar();
        const visible = float(1.0).toVar();
        if (isPeakPass) {
          visible.assign(select(isContour, float(1.0), float(0.0)));
        }
        if (isTrail) {
          // Parity with GLSL transit trail streak
          const trailM = clamp(localM.sub(0.055), 0.0, 1.0);
          const invTM = float(1.0).sub(trailM);
          const teM = select(
            trailM.lessThan(0.5),
            trailM.mul(trailM).mul(trailM).mul(4.0),
            float(1.0).sub(invTM.mul(invTM).mul(invTM).mul(4.0))
          );
          const tArc = sin(trailM.mul(Math.PI));
          const tPos = mix(fromCh.pos, toCh.pos, teM).toVar();
          tPos.y.addAssign(tArc.mul(float(0.75).add(arcH.mul(1.85))));
          p.assign(tPos);
          alpha.mulAssign(arcEnv.mul(0.28));
          col.assign(mix(col, vec3(0.95, 0.85, 0.65), 0.25));
          visible.assign(isMorphing);
        }
        if (isRefl) {
          const aboveSea = p.y.sub(float(ACT4_SEA_Y));
          const isAbove = aboveSea.greaterThan(0.08);
          const ripple = sin(uTime.mul(2.3).add(aboveSea.mul(2.6)).add(p.x.mul(0.72))).mul(
            float(0.14).add(aboveSea.mul(0.032))
          );
          p.y.assign(float(ACT4_SEA_Y).sub(aboveSea.mul(0.64)));
          p.x.addAssign(ripple);
          p.z.addAssign(cos(uTime.mul(1.8).add(p.x.mul(0.5))).mul(0.12));
          const atten = exp(aboveSea.mul(-0.12));
          alpha.mulAssign(atten.mul(0.30));
          col.mulAssign(vec3(0.86, 0.84, 0.96));
          visible.assign(select(isAbove, float(1.0), float(0.0)));
        }

        const mvCenter = modelViewMatrix.mul(vec4(p, 1.0));
        const dist = max(float(6.0), mvCenter.z.negate());
        const depthCue = clamp(float(1.14).sub(dist.sub(19.0).mul(0.015)), float(0.72), float(1.16));
        col.mulAssign(depthCue);

        // Exact GLSL parity for larger luminous LED baseSize, DPR scaling, and point clamp
        const baseCss = float(isPeakPass ? 142.0 : isRefl ? 160.0 : 156.0)
          .mul(szMul)
          .mul(layerSize)
          .mul(uPointScale);
        const transitShrink = mix(float(0.72), float(1.0), litFactor);
        const cssPx = clamp(baseCss.mul(transitShrink).mul(uPixelRatio).div(dist), float(2.8), float(isPeakPass ? 7.0 : 7.6));
        const worldQuad = cssPx.mul(dist).mul(uQuadScale).mul(visible);

        vCol.assign(col);
        vAlpha.assign(alpha);
        vHot.assign(
          clamp(float(0.24).add(lockTwinkle.mul(0.25)).add(select(isContour, float(0.24), float(0.0))), 0.0, 1.0).mul(
            litFactor
          )
        );
        vCoreMix.assign(coreMix);
        vQuadUv.assign(vec2(positionLocal.x, positionLocal.y));

        const bx = mvCenter.x.add(positionLocal.x.mul(worldQuad));
        const by = mvCenter.y.add(positionLocal.y.mul(worldQuad));
        return cameraProjectionMatrix.mul(vec4(bx, by, mvCenter.z, 1.0));
      });

      const d = length(vQuadUv).mul(2.0);
      const edgeMask = float(1.0).sub(smoothstep(0.92, 1.0, d));

      // Parity with GLSL DRONE_FRAG_GLSL (both WebGL2 EffectComposer+OutputPass & WebGPU render linear)
      if (isPeakPass) {
        const peakCore = exp(d.mul(d).mul(-15.5));
        const hdrPeak = mix(vCol.mul(1.04), vec3(1.0, 0.96, 0.88), peakCore.mul(vCoreMix).mul(vHot).mul(0.72));
        mat.colorNode = hdrPeak;
        mat.opacityNode = peakCore.mul(vAlpha).mul(0.88).mul(edgeMask);
      } else {
        const core = exp(d.mul(d).mul(-9.5));
        const halo = pow(max(float(0.0001), float(1.0).sub(d)), float(2.1)).mul(0.34);
        const radial = clamp(core.mul(1.0).add(halo), 0.0, 1.0);
        const satCol = min(vCol, vec3(0.98, 0.98, 0.98));
        mat.colorNode = mix(satCol, vec3(1.0, 0.97, 0.90), core.mul(float(0.14).add(vCoreMix.mul(vHot).mul(0.55))));
        mat.opacityNode = radial.mul(vAlpha).mul(edgeMask);
      }

      mat.vertexNode = buildVertex();
      this.webgpuMats.push(mat);
      this.ownedMats.push(mat);
      return mat;
    };

    const mainMat = makeTslMat(false, false, false);
    const peakMat = makeTslMat(false, false, true);
    const reflMat = makeTslMat(true, false, false);
    const trailMat = makeTslMat(false, true, false);

    this.dronePoints = new THREE.Mesh(instGeo, mainMat);
    this.peakPoints = new THREE.Mesh(instGeo, peakMat);
    this.reflectPoints = new THREE.Mesh(instGeo, reflMat);
    this.trailPoints = new THREE.Mesh(instGeo, trailMat);

    this.dronePoints.frustumCulled = false;
    this.peakPoints.frustumCulled = false;
    this.reflectPoints.frustumCulled = false;
    this.trailPoints.frustumCulled = false;

    this.reflectPoints.renderOrder = 4;
    this.trailPoints.renderOrder = 9;
    this.dronePoints.renderOrder = 10;
    this.peakPoints.renderOrder = 11;

    this.reflectPoints.visible = true;
    this.trailPoints.visible = true;

    scene.add(this.reflectPoints, this.trailPoints, this.dronePoints, this.peakPoints);
  }

  private buildWishSparkSystem(
    scene: THREE.Scene,
    isWebGpu: boolean,
    webgpuMod?: typeof import('three/webgpu'),
    tslMod?: typeof import('three/tsl')
  ): void {
    if (isWebGpu && webgpuMod && tslMod) {
      const {
        cameraProjectionMatrix,
        clamp,
        exp,
        float,
        Fn,
        instancedBufferAttribute,
        length,
        max,
        mix,
        modelViewMatrix,
        positionLocal,
        pow,
        select,
        smoothstep,
        uv,
        varyingProperty,
        vec2,
        vec3,
        vec4,
      } = tslMod;

      const basePlane = new THREE.PlaneGeometry(1, 1);
      const instGeo = new THREE.InstancedBufferGeometry();
      if (basePlane.index) instGeo.setIndex(basePlane.index.clone());
      instGeo.setAttribute('position', basePlane.getAttribute('position').clone());
      instGeo.setAttribute('uv', basePlane.getAttribute('uv').clone());
      basePlane.dispose();

      this.sparkPosAttr = new THREE.InstancedBufferAttribute(this.sparkPosArr, 3);
      this.sparkColAttr = new THREE.InstancedBufferAttribute(this.sparkColArr, 3);
      this.sparkSizeAttr = new THREE.InstancedBufferAttribute(this.sparkSizeArr, 1);
      instGeo.setAttribute('aSparkPos', this.sparkPosAttr);
      instGeo.setAttribute('aSparkCol', this.sparkColAttr);
      instGeo.setAttribute('aSparkSize', this.sparkSizeAttr);
      instGeo.instanceCount = 0;
      this.sparkInstGeo = instGeo;
      this.sparkGeo = null;

      const aSparkPos = instancedBufferAttribute(this.sparkPosAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
      const aSparkCol = instancedBufferAttribute(this.sparkColAttr as THREE.InstancedBufferAttribute, 'vec3') as unknown as ReturnType<typeof vec3>;
      const aSparkSize = instancedBufferAttribute(this.sparkSizeAttr as THREE.InstancedBufferAttribute, 'float') as unknown as ReturnType<typeof float>;
      const uQuadScale = this.droneUniforms.uQuadScale as unknown as ReturnType<typeof float>;

      const mat = new webgpuMod.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      mat.fog = false;

      const vSparkCol = varyingProperty('vec3', 'vSparkCol');
      const buildSparkVert = Fn(() => {
        const sp = aSparkPos.toVar();
        sp.y.addAssign(1.65);
        const mvCenter = modelViewMatrix.mul(vec4(sp, 1.0));
        const dist = max(float(6.0), mvCenter.z.negate());
        const visible = select(aSparkSize.greaterThan(0.001), float(1.0), float(0.0));
        const cssPx = clamp(aSparkSize.mul(105.0).div(dist), float(2.2), float(10.0));
        const worldQuad = cssPx.mul(dist).mul(uQuadScale).mul(visible);
        vSparkCol.assign(aSparkCol);
        const bx = mvCenter.x.add(positionLocal.x.mul(worldQuad));
        const by = mvCenter.y.add(positionLocal.y.mul(worldQuad));
        return cameraProjectionMatrix.mul(vec4(bx, by, mvCenter.z, 1.0));
      });

      const qUv = uv().sub(vec2(0.5, 0.5));
      const d = length(qUv).mul(2.0);
      const edgeMask = float(1.0).sub(smoothstep(0.92, 1.0, d));
      const core = exp(d.mul(d).mul(-7.5));
      const halo = pow(max(float(0.0001), float(1.0).sub(d)), float(1.9)).mul(0.52);
      const linSpark = pow(max(vSparkCol, vec3(0.001, 0.001, 0.001)), vec3(1.85, 1.85, 1.85));

      mat.vertexNode = buildSparkVert();
      mat.colorNode = mix(linSpark.mul(1.02), vec3(1.0, 0.96, 0.90), core.mul(0.45));
      mat.opacityNode = core.mul(0.90).add(halo.mul(0.45)).mul(edgeMask);

      this.sparkMat = mat;
      this.webgpuMats.push(mat);
      const mesh = new THREE.Mesh(instGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 12;
      this.sparkPoints = mesh;
      scene.add(mesh);
      this.ownedGeoms.push(instGeo);
      this.ownedMats.push(mat);
      return;
    }

    const geo = new THREE.BufferGeometry();
    this.sparkPosAttr = new THREE.BufferAttribute(this.sparkPosArr, 3);
    this.sparkColAttr = new THREE.BufferAttribute(this.sparkColArr, 3);
    this.sparkSizeAttr = new THREE.BufferAttribute(this.sparkSizeArr, 1);
    geo.setAttribute('position', this.sparkPosAttr);
    geo.setAttribute('aColor', this.sparkColAttr);
    geo.setAttribute('aSize', this.sparkSizeAttr);
    this.sparkGeo = geo;
    this.sparkInstGeo = null;

    const mat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT_GLSL,
      fragmentShader: SPARK_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: this.droneUniforms.uPixelRatio,
      },
    });
    this.sparkMat = mat;
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 12;
    this.sparkPoints = pts;
    scene.add(pts);
    this.ownedGeoms.push(geo);
    this.ownedMats.push(mat);
  }

  private setSceneTarget(nextSceneIdx: number, snapImmediately: boolean): void {
    const idx = Math.max(1, Math.min(ACT4_SCENES.length, Math.floor(nextSceneIdx)));
    if (this.activeSceneIdx === idx && !snapImmediately) return;

    this.preloadScene(idx);
    if (idx < ACT4_SCENES.length) this.preloadScene(idx + 1);

    const nextBuf = this.formationCache.get(idx);
    if (
      !nextBuf ||
      !this.fromPosAttr ||
      !this.toPosAttr ||
      !this.fromColAttr ||
      !this.toColAttr ||
      !this.fromMetaAttr ||
      !this.metaAttr
    ) {
      return;
    }

    const fromPos = this.fromPosAttr.array as Float32Array;
    const toPos = this.toPosAttr.array as Float32Array;
    const fromCol = this.fromColAttr.array as Float32Array;
    const toCol = this.toColAttr.array as Float32Array;
    const fromMetas = this.fromMetaAttr.array as Float32Array;
    const metas = this.metaAttr.array as Float32Array;
    const isSnap = snapImmediately || this.activeSceneIdx === 0;

    if (isSnap) {
      fromPos.set(nextBuf.pos);
      toPos.set(nextBuf.pos);
      fromCol.set(nextBuf.col);
      toCol.set(nextBuf.col);
      this.morphOverrideActive = false;
    } else {
      fromPos.set(toPos);
      fromCol.set(toCol);
      fromMetas.set(metas);
      toPos.set(nextBuf.pos);
      toCol.set(nextBuf.col);
      this.prevSceneIdx = this.activeSceneIdx;
    }

    for (let i = 0; i < ACT4_MAX_DRONES; i++) {
      metas[i * 2] = nextBuf.kind[i];
      metas[i * 2 + 1] = nextBuf.layer[i] + nextBuf.contour[i] * 0.5;
    }
    if (isSnap) {
      fromMetas.set(metas);
    }

    this.fromPosAttr.needsUpdate = true;
    this.toPosAttr.needsUpdate = true;
    this.fromColAttr.needsUpdate = true;
    this.toColAttr.needsUpdate = true;
    this.fromMetaAttr.needsUpdate = true;
    this.metaAttr.needsUpdate = true;
    if (this.swarmSim) {
      this.swarmSim.uploadTargets(fromPos, toPos, fromMetas, metas, isSnap);
      this.swarmSimTexUniforms.uSimPosTex.value = this.swarmSim.getPositionTexture();
      this.swarmSimTexUniforms.uSimVelTex.value = this.swarmSim.getVelocityTexture();
    }
    this.activeSceneIdx = idx;
    if (isSnap) {
      this.morphLockedScene = idx;
    }

    this.rebuildSilhouetteCores(idx);
    this.heroSculptures?.rebuildForScene(idx);
    this.updatePass3Landmarks(nextBuf);
  }

  spawnWishSpark(normX: number, normY: number, isUserWish = false): void {
    const wx = (normX - 0.5) * 20.0;
    const wy = ACT4_DECK_Y + 2.0 + (1.0 - normY) * 7.8;
    const wz = isUserWish ? 1.5 : -0.8 + (Math.random() - 0.5) * 2.2;
    const scMeta = ACT4_SCENES[Math.max(0, (this.activeSceneIdx || 1) - 1)];
    this.wishBursts.push({
      ox: wx,
      oy: wy,
      oz: wz,
      age: 0,
      maxAge: isUserWish ? 3.2 : 2.5,
      colA: new THREE.Color(isUserWish ? '#FFE8A3' : scMeta.accentHex),
      colB: new THREE.Color(isUserWish ? '#FF5E78' : scMeta.secondaryHex),
      isUserWish,
    });
    if (this.wishBursts.length > MAX_WISH_SPARKS) {
      this.wishBursts.shift();
    }
  }

  renderFrame(
    finaleElapsedSec: number,
    dtSec: number,
    fpsSample: number,
    beatEnergy: number,
    reducedMotion: boolean
  ): Act4EngineStatus | null {
    if (this.disposed || this.tabHidden || this.backend === 'canvas2d') return null;
    if (!this.scene || !this.camera || (!this.renderer && !this.webgpuRenderer)) return null;

    const nowMs = performance.now();
    if (this.isSoftwareGl && nowMs - this.lastRenderTimeMs < 90) {
      return this.getStatus();
    }
    this.lastRenderTimeMs = nowMs;

    const sc = resolveAct4Scene(finaleElapsedSec);
    const meta = sc.meta;

    const nextBudget = updatePerfGovernor(this.govState, fpsSample, dtSec, this.isMobile, this.isSoftwareGl);
    const targetDrones = mapTierDroneCount(nextBudget.tier, this.isSoftwareGl, this.isMobile);
    if (nextBudget.tier !== this.currentBudget.tier) {
      this.currentBudget = { ...nextBudget, particleCount: targetDrones };
      this.resize(this.viewW, this.viewH);
    }
    if (this.droneInstGeo) {
      this.droneInstGeo.instanceCount = targetDrones;
    } else if (this.droneGeo) {
      this.droneGeo.setDrawRange(0, targetDrones);
    }

    const effDt = Math.min(0.08, Math.max(0.001, dtSec)) * (reducedMotion ? 0.25 : sc.timeScale);
    this.animTime += effDt;

    if (sc.sceneIndex !== this.activeSceneIdx) {
      const prev = this.activeSceneIdx;
      const isSequential = prev > 0 && Math.abs(sc.sceneIndex - prev) === 1;
      const isDirectJumpNearStart = sc.localT < 0.9;
      this.morphLockedScene = 0;
      if (!isSequential && prev > 0 && !isDirectJumpNearStart) {

        this.setSceneTarget(sc.sceneIndex, true);
        this.morphOverrideActive = false;
        this.morphLockedScene = sc.sceneIndex;
      } else if (!isSequential && prev > 0) {

        this.setSceneTarget(sc.sceneIndex, false);
        this.morphOverrideActive = true;
        this.morphOverrideStartMs = nowMs;
        this.morphOverrideDur = 3.4;
      } else {

        this.setSceneTarget(sc.sceneIndex, prev === 0);
        this.morphOverrideActive = false;
        if (prev === 0) this.morphLockedScene = sc.sceneIndex;
      }
    }

    let morphVal = computeDroneMorphProgress(sc.localT, 5.6);
    if (this.morphOverrideActive) {
      morphVal = Math.min(1, Math.max(0, (nowMs - this.morphOverrideStartMs) / 1000 / this.morphOverrideDur));
      if (morphVal >= 1) {
        this.morphOverrideActive = false;
        this.morphLockedScene = this.activeSceneIdx;
      }
    } else if (this.morphLockedScene === this.activeSceneIdx) {
      morphVal = 1;
    }

    this.droneUniforms.uMorph.value = morphVal;
    this.droneUniforms.uTime.value = this.animTime;
    this.droneUniforms.uBeat.value = beatEnergy;
    if (this.swarmSim) {
      this.swarmSim.step(morphVal, this.animTime, effDt);
      this.swarmSimTexUniforms.uSimPosTex.value = this.swarmSim.getPositionTexture();
      this.swarmSimTexUniforms.uSimVelTex.value = this.swarmSim.getVelocityTexture();
    }

    const lgt = meta.lighting;
    const lerpK = Math.min(1, effDt * 3.0);
    this.droneUniforms.uHeroLight.value += (lgt.heroLight - this.droneUniforms.uHeroLight.value) * lerpK;
    this.droneUniforms.uMidLight.value += (lgt.midLight - this.droneUniforms.uMidLight.value) * lerpK;
    this.droneUniforms.uBgLight.value += (lgt.bgLight - this.droneUniforms.uBgLight.value) * lerpK;

    _cKey.set(lgt.keyHex);
    _cHemiSky.set(lgt.hemiSkyHex);
    _cHemiGround.set(lgt.hemiGroundHex);
    _cRim.set(lgt.rimHex);
    if (this.keyLight) {
      this.keyLight.color.lerp(_cKey, lerpK);
      this.keyLight.intensity += (lgt.keyIntensity - this.keyLight.intensity) * lerpK;
    }
    if (this.hemiLight) {
      this.hemiLight.color.lerp(_cHemiSky, lerpK);
      this.hemiLight.groundColor.lerp(_cHemiGround, lerpK);
      this.hemiLight.intensity += (lgt.hemiIntensity - this.hemiLight.intensity) * lerpK;
    }
    if (this.rimPointLight) {
      this.rimPointLight.color.lerp(_cRim, lerpK);
      this.rimPointLight.intensity += (lgt.rimIntensity - this.rimPointLight.intensity) * lerpK;
    }
    if (this.ambientLight) {
      this.ambientLight.intensity = 0.20 + lgt.hemiIntensity * 0.14;
    }
    if (this.renderer) {
      const targetExposure = Math.min(1.04, Math.max(0.92, lgt.exposure * 0.94));
      this.renderer.toneMappingExposure += (targetExposure - this.renderer.toneMappingExposure) * lerpK;
    }

    const settleFade = THREE.MathUtils.smoothstep(morphVal, 0.58, 0.96);
    for (let i = 0; i < this.silhouetteMats.length; i++) {
      this.silhouetteMats[i].opacity = this.silhouetteBaseOpacities[i] * settleFade;
    }
    this.heroSculptures?.update(this.animTime, morphVal, this.droneUniforms.uBeat.value, reducedMotion);

    const isAbyss = meta.index === 1;
    const isNoCliff = meta.index === 1 || meta.index >= 8;
    const isFinale = meta.index >= 10;
    const isRightSheer = meta.index === 2 || meta.index === 5 || meta.index === 6 || meta.index === 7;
    const cliffTargetOp = isNoCliff ? 0.0 : meta.index === 3 ? 0.62 : isRightSheer ? 0.56 : 0.42;
    if (this.cliff3dMat) {
      const opFadeRate = isNoCliff ? 5.2 : 2.8;
      this.cliff3dMat.opacity += (cliffTargetOp - this.cliff3dMat.opacity) * Math.min(1, effDt * opFadeRate);
      if (cliffTargetOp === 0 && this.cliff3dMat.opacity < 0.03) {
        this.cliff3dMat.opacity = 0;
      }
      const emPulse = 0.62 + 0.14 * Math.sin(this.animTime * 1.4);
      this.cliff3dMat.emissiveIntensity += (emPulse - this.cliff3dMat.emissiveIntensity) * Math.min(1, effDt * 2.4);
    }
    if (this.cliff3dGroup) {
      const heroCliff = this.cliff3dGroup.getObjectByName('hero_3d_cliff');
      if (heroCliff) {
        const tx = isRightSheer ? 8.2 : 0.0;
        const sx = isRightSheer ? 6.2 : 11.0;
        const sy = isRightSheer ? 7.2 : 6.4;
        const lk = Math.min(1, effDt * 2.8);
        heroCliff.position.x += (tx - heroCliff.position.x) * lk;
        heroCliff.scale.x += (sx - heroCliff.scale.x) * lk;
        heroCliff.scale.y += (sy - heroCliff.scale.y) * lk;
        heroCliff.visible = (this.cliff3dMat?.opacity ?? 0) > 0.02;
      }
    }

    const mistTargetHex = isAbyss ? 0x263870 : isFinale ? 0x741e38 : 0xd92638;
    const mistBaseOp = isAbyss ? 0.14 : isFinale ? 0.06 : 0.16;
    _cLerp.setHex(mistTargetHex);
    for (let i = 0; i < this.mistMats.length; i++) {
      this.mistMats[i].color.lerp(_cLerp, Math.min(1, effDt * 2.2));
      const targetOp = i === 0 ? mistBaseOp : mistBaseOp * 0.68;
      this.mistMats[i].opacity += (targetOp - this.mistMats[i].opacity) * Math.min(1, effDt * 2.5);
    }

    const pass3Fade = isAbyss ? 0.0 : settleFade;
    if (this.camera) {
      for (let i = 0; i < this.flareMeshes.length; i++) {
        const mesh = this.flareMeshes[i];
        if (!mesh.visible) continue;
        mesh.quaternion.copy(this.camera.quaternion);
        const tw = 0.65 + 0.35 * Math.sin(this.animTime * 2.4 + i * 1.9);
        this.flareMats[i].opacity = 0.42 * tw * pass3Fade;
        const scF = 0.82 + 0.28 * tw;
        mesh.scale.set(scF, scF, 1);
      }
    }
    if (this.emberMat) {
      this.emberMat.opacity = 0.24 * pass3Fade;
    }

    _cAccent.set(meta.accentHex);
    _cSecond.set(meta.secondaryHex);
    for (const m of this.bridgeAccentMats) {
      m.color.lerp(_cAccent, Math.min(1, effDt * 2.5));
    }
    for (const m of this.bridgeCableMats) {
      m.color.lerp(_cLerp.copy(_cSecond).lerp(_cWhite, 0.45), Math.min(1, effDt * 2.0));
    }
    if (this.seaHighlightMat) {
      this.seaHighlightMat.color.lerp(_cAccent, Math.min(1, effDt * 2.0));
      this.seaHighlightMat.opacity = 0.19 + meta.waterfallStrength * 0.13;
    }
    if (this.seaHighlightMesh && this.seaHighlightMat?.map) {
      this.seaHighlightMat.map.offset.x = (this.animTime * 0.025) % 1;
      this.seaHighlightMat.map.offset.y = (this.animTime * 0.04) % 1;
    }

    if (this.laserGroup) {
      const nBeams = this.laserGroup.children.length;
      this.laserGroup.children.forEach((child, i) => {
        const sweep = reducedMotion ? 0 : Math.sin(this.animTime * (0.42 + (i % 3) * 0.13) + i * 0.95) * 0.26;
        child.rotation.z = (i - (nBeams - 1) * 0.5) * 0.16 + sweep;
        const mat = this.laserMats[i];
        const cut11Boost = meta.index === 11 ? 1.35 : 1.0;
        mat.opacity = Math.min(lgt.laserMaxOpacity * cut11Boost, (0.018 + meta.laserIntensity * lgt.laserMaxOpacity) * cut11Boost);
        mat.color.lerp(i % 2 === 0 ? _cAccent : _cSecond, Math.min(1, effDt * 2.5));
      });
    }

    this.pointerYaw += (this.pointerYawTarget - this.pointerYaw) * Math.min(1, dtSec * 3.5);
    this.pointerPitch += (this.pointerPitchTarget - this.pointerPitch) * Math.min(1, dtSec * 3.5);
    this.updateCamera(meta, sc.sceneProgress, effDt, reducedMotion);

    if (meta.index === 11) {
      const maxActive = this.isMobile ? 10 : 16;
      const pushCut11Shell = (
        nx: number, ny: number, colA: string, colB: string,
        kind: BurstKind, scale: number, ageSeed = 0
      ) => {
        this.wishBursts.push({
          ox: (nx - 0.5) * 28.0,
          oy: ACT4_DECK_Y + 2.4 + (1.0 - ny) * 9.8,
          oz: -1.8 - Math.random() * 3.2,
          age: ageSeed,
          maxAge: kind === 'willow' ? 3.5 + Math.random() * 0.8 : 2.5 + Math.random() * 0.9,
          colA: new THREE.Color(colA),
          colB: new THREE.Color(colB),
          isUserWish: true,
          kind,
          scale,
          tiltX: (Math.random() - 0.5) * 0.9,
          tiltZ: (Math.random() - 0.5) * 0.65,
        });
        if (this.wishBursts.length > MAX_WISH_SPARKS) {
          this.wishBursts.shift();
        }
      };

      if (this.wishBursts.length < 4) {
        pushCut11Shell(0.14, 0.24, '#FFD166', '#FF3B30', 'double', 1.18, 0.05);
        pushCut11Shell(0.86, 0.24, '#FFD166', '#FF5E78', 'double', 1.18, 0.08);
        pushCut11Shell(0.50, 0.12, '#FFF6DC', '#FFD166', 'willow', 1.32, 0.02);
        pushCut11Shell(0.28, 0.34, '#FF6B4A', '#FFF4DE', 'ring', 1.05, 0.12);
        pushCut11Shell(0.72, 0.34, '#FFE8A3', '#FF2A3C', 'ring', 1.05, 0.14);
        this.lastFireworkSpawn = this.animTime;
      } else if (this.wishBursts.length < maxActive && this.animTime - this.lastFireworkSpawn > (this.isMobile ? 0.38 : 0.26)) {
        this.lastFireworkSpawn = this.animTime;
        const slots: Array<[number, number, string, string, BurstKind, number]> = [
          [0.09, 0.26, '#FFD166', '#FF3B30', 'willow', 1.18],
          [0.21, 0.14, '#FFF6DE', '#FF6B4A', 'double', 1.12],
          [0.33, 0.28, '#FF5E78', '#FFD166', 'chrysanthemum', 1.02],
          [0.67, 0.28, '#FFF4DE', '#FF3B30', 'chrysanthemum', 1.02],
          [0.79, 0.14, '#FFD166', '#FF5E78', 'double', 1.12],
          [0.91, 0.26, '#FFE8A3', '#FF2A3C', 'willow', 1.18],
          [0.14, 0.44, '#FFF4DE', '#FFD166', 'ring', 0.96],
          [0.86, 0.42, '#FF6B4A', '#FFF4DE', 'ring', 0.96],
          [0.42, 0.10, '#FFF8E0', '#FF9F43', 'willow', 1.24],
          [0.58, 0.10, '#FFE4A0', '#FF5E78', 'willow', 1.24],
          [0.06, 0.36, '#FF3B30', '#FFE699', 'chrysanthemum', 0.98],
          [0.94, 0.36, '#FFD166', '#FFF8E0', 'chrysanthemum', 0.98],
        ];
        const pairMode = !this.isMobile && Math.random() < 0.45 && this.wishBursts.length <= maxActive - 2;
        const pick = slots[Math.floor(Math.random() * slots.length)];
        const jx = (Math.random() - 0.5) * 0.06;
        const jy = (Math.random() - 0.5) * 0.05;
        pushCut11Shell(pick[0] + jx, pick[1] + jy, pick[2], pick[3], pick[4], pick[5], Math.random() * 0.08);
        if (pairMode) {
          pushCut11Shell(1.0 - (pick[0] + jx), pick[1] + jy, pick[3], pick[2], pick[4], pick[5], Math.random() * 0.10);
        }
      }
    } else if (
      meta.fireworkRate > 0.2 &&
      this.animTime - this.lastFireworkSpawn > 1.35 / Math.max(0.25, meta.fireworkRate)
    ) {
      this.lastFireworkSpawn = this.animTime;
      const fx = Math.random() < 0.5 ? 0.08 + Math.random() * 0.18 : 0.74 + Math.random() * 0.18;
      const fy = 0.10 + Math.random() * 0.26;
      this.spawnWishSpark(fx, fy, false);
    }

    this.updateWishSparks(effDt);

    if (this.webgpuPipeline) {
      this.webgpuPipeline.render();
    } else if (this.webgpuRenderer) {
      this.webgpuRenderer.render(this.scene, this.camera);
    } else if (this.webglComposer && !(this.isMobile && this.govState.tier === 'low')) {
      this.webglComposer.render();
    } else if (this.renderer) {
      this.renderer.render(this.scene, this.camera);
    }

    return this.getStatus();
  }

  private updateCamera(meta: Act4SceneMeta, progress: number, _dt: number, reducedMotion: boolean): void {
    if (!this.camera) return;
    const aspect = this.viewW / Math.max(1, this.viewH);
    const isPortrait = aspect < 0.9;

    const baseDist = isPortrait ? 33.5 + (0.9 - aspect) * 16.0 : 25.0;
    const t = this.animTime;

    let camX = 0;
    let camY = 0.25;
    let camZ = baseDist;
    let lookY = 1.65;

    if (!reducedMotion) {
      switch (meta.cameraMotion) {
        case 'abyss_rise':
          camY = -1.6 + progress * 0.9;
          camZ = baseDist + 0.5;
          lookY = -1.25 + progress * 0.65;
          break;
        case 'wave_tilt_up':
          camY = -0.5;
          lookY = 2.6 + progress * 1.4;
          camX = Math.sin(t * 0.22) * 2.2;
          break;
        case 'goat_push':
          camZ = baseDist - progress * 1.6 + 1.2;
          camX = Math.sin(t * 0.24) * 2.2;
          lookY = 2.95;
          break;
        case 'meteor_pan':
          camX = -2.2 + progress * 4.0;
          camY = 0.4 + Math.sin(progress * Math.PI) * 0.8;
          lookY = 2.45;
          break;
        case 'herd_orbit':
        case 'ridge_track':
          camX = Math.sin(t * 0.26) * 4.8;
          camY = 0.6 + Math.cos(t * 0.22) * 0.8;
          lookY = 2.65;
          break;
        case 'cliff_watch':

          camX = -1.6 + Math.sin(t * 0.18) * 2.2;
          camY = 0.35 + Math.cos(t * 0.15) * 0.35;
          camZ = baseDist;
          lookY = 2.35;
          break;
        case 'whale_breach':
          camY = -0.4 + Math.sin(progress * Math.PI) * 1.6;
          camX = Math.sin(t * 0.3) * 3.4;
          lookY = 2.85;
          break;
        case 'aurora_glide':
          camX = Math.sin(t * 0.24) * 3.8;
          camY = 0.7 + Math.sin(progress * Math.PI) * 1.1;
          lookY = 2.95;
          break;
        case 'leap_arc':
          camX = -2.6 + progress * 5.2;
          camY = 0.4 + Math.sin(progress * Math.PI) * 1.5;
          camZ = baseDist;
          lookY = 3.2;
          break;
        case 'niagara_wide':
          camZ = baseDist + 1.4;
          camX = Math.sin(t * 0.18) * 2.2;
          lookY = 1.95;
          break;
        case 'finale_crown':
        default:
          camX = Math.sin(t * 0.20) * 2.8;
          camY = 0.9 + Math.cos(t * 0.16) * 0.55;
          lookY = 2.15;
          break;
      }
    }

    const yaw = this.debugOrbitYaw !== null ? this.debugOrbitYaw : this.pointerYaw;
    const pitch = this.debugOrbitPitch !== null ? this.debugOrbitPitch : this.pointerPitch;
    const rad = Math.sqrt(camX * camX + camZ * camZ);
    const curYaw = this.debugOrbitYaw !== null ? yaw : Math.atan2(camX, camZ) + yaw;
    this.camera.position.set(
      Math.sin(curYaw) * rad,
      camY + pitch * 5.5,
      Math.cos(curYaw) * rad
    );
    this.camera.lookAt(0, lookY, 0);
  }

  private updateWishSparks(dt: number): void {
    if (!this.sparkPosAttr || !this.sparkColAttr || !this.sparkSizeAttr) return;
    let cursor = 0;
    const golden = Math.PI * (3 - Math.sqrt(5));

    for (let b = this.wishBursts.length - 1; b >= 0; b--) {
      const wb = this.wishBursts[b];
      wb.age += dt;
      if (wb.age >= wb.maxAge) {
        this.wishBursts.splice(b, 1);
        continue;
      }
      const p = wb.age / wb.maxAge;
      const bKind: BurstKind = wb.kind ?? 'chrysanthemum';
      const bScale = wb.scale ?? 1.0;
      const radiusMax = (wb.isUserWish ? 5.6 : 3.9) * bScale;
      const fade = Math.max(0, 1 - Math.pow(p, bKind === 'willow' ? 1.55 : 1.85));

      const dragK = bKind === 'willow' ? 2.15 : bKind === 'ring' ? 3.1 : 2.65;
      const gAcc = (bKind === 'willow' ? 2.65 : wb.isUserWish ? 1.75 : 1.35) * (bKind === 'ring' ? 0.55 : 1.0);
      const vNorm = radiusMax * dragK / (1 - Math.exp(-dragK));
      const tiltX = wb.tiltX ?? 0.25;
      const tiltZ = wb.tiltZ ?? 0.15;
      const cosTX = Math.cos(tiltX), sinTX = Math.sin(tiltX);
      const cosTZ = Math.cos(tiltZ), sinTZ = Math.sin(tiltZ);
      const trailStep = bKind === 'willow' ? 0.056 : 0.044;

      for (let r = 0; r < FW_RAYS_PER_BURST && cursor < TOTAL_SPARK_POINTS; r++) {
        let dx: number;
        let dy: number;
        let dz: number;
        let speedMul = 0.88 + (((r * 37 + b * 17) % 13) / 12) * 0.24;
        let isInner = false;

        if (bKind === 'ring') {
          const ang = (r / FW_RAYS_PER_BURST) * Math.PI * 2;
          const rx = Math.cos(ang);
          const ry = Math.sin(ang);
          const x1 = rx * cosTZ - ry * sinTZ;
          const y1 = rx * sinTZ + ry * cosTZ;
          dx = x1;
          dy = y1 * cosTX;
          dz = y1 * sinTX;
          speedMul = 0.96 + (r % 2) * 0.08;
        } else {
          const fy = 1 - ((r + 0.5) / FW_RAYS_PER_BURST) * 2;
          const rr = Math.sqrt(Math.max(0, 1 - fy * fy));
          const th = golden * r + (b % 5) * 0.37;
          dx = Math.cos(th) * rr;
          dy = fy;
          dz = Math.sin(th) * rr;
          if (bKind === 'double' && r % 3 === 0) {
            isInner = true;
            speedMul *= 0.56;
          }
        }

        const twinkle = (p > 0.45 && ((r + b) % 4 === 0))
          ? (0.55 + 0.45 * Math.sin(wb.age * 28.0 + r * 3.7))
          : 1.0;

        for (let t = 0; t < FW_TRAIL_PER_RAY && cursor < TOTAL_SPARK_POINTS; t++) {
          const trailLag = t * trailStep;
          const pt = Math.max(0, p - trailLag);
          const expand = ((vNorm * speedMul) / dragK) * (1 - Math.exp(-dragK * pt));
          const droop = 0.5 * gAcc * pt * pt * (bKind === 'willow' ? 2.85 : 2.05);
          const swayX = Math.sin(wb.age * 0.9 + b * 1.4) * pt * pt * 0.55;
          const tailFade = 1 - (t / FW_TRAIL_PER_RAY) * (bKind === 'willow' ? 0.68 : 0.80);
          const c3 = cursor * 3;
          this.sparkPosArr[c3] = wb.ox + dx * expand + swayX;
          this.sparkPosArr[c3 + 1] = wb.oy + dy * expand - droop;
          this.sparkPosArr[c3 + 2] = wb.oz + dz * expand;

          const col1 = isInner ? wb.colB : wb.colA;
          const col2 = isInner ? wb.colA : wb.colB;
          const hotFlash = pt < 0.10 ? (1 - pt / 0.10) * 0.55 : 0;
          const mixK = Math.min(1, t / FW_TRAIL_PER_RAY + pt * 0.38);
          const lum = fade * tailFade * twinkle * (t === 0 ? 1.72 : 1.18);
          this.sparkColArr[c3] = Math.min(2.2, (col1.r + (col2.r - col1.r) * mixK + hotFlash) * lum);
          this.sparkColArr[c3 + 1] = Math.min(2.2, (col1.g + (col2.g - col1.g) * mixK + hotFlash) * lum);
          this.sparkColArr[c3 + 2] = Math.min(2.2, (col1.b + (col2.b - col1.b) * mixK + hotFlash * 0.85) * lum);
          this.sparkSizeArr[cursor] =
            (wb.isUserWish ? 1.78 : 1.32) * bScale * (t === 0 ? 1.32 : 0.94 - t * 0.085) * (0.46 + fade * 0.72);
          cursor++;
        }
      }
    }

    for (let k = cursor; k < TOTAL_SPARK_POINTS; k++) {
      this.sparkSizeArr[k] = 0;
    }

    if (this.sparkInstGeo) {
      this.sparkInstGeo.instanceCount = cursor;
    }

    this.sparkPosAttr.needsUpdate = true;
    this.sparkColAttr.needsUpdate = true;
    this.sparkSizeAttr.needsUpdate = true;
  }

  renderForCapture(): void {
    if (this.disposed || this.backend === 'canvas2d') return;
    if (!this.scene || !this.camera) return;
    if (this.webgpuPipeline) {
      this.webgpuPipeline.render();
    } else if (this.webgpuRenderer) {
      this.webgpuRenderer.render(this.scene, this.camera);
    } else if (this.webglComposer && !(this.isMobile && this.govState.tier === 'low')) {
      this.webglComposer.render();
    } else if (this.renderer) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibility);
      window.removeEventListener('pointermove', this.boundPointerMove);
    }
    this.formationCache.clear();
    this.ownedTextures.forEach(t => t.dispose());
    this.ownedGeoms.forEach(g => g.dispose());
    this.ownedMats.forEach(m => m.dispose());
    this.silhouetteMats.forEach(m => m.dispose());
    this.silhouetteMats = [];
    this.ownedTextures = [];
    this.ownedGeoms = [];
    this.ownedMats = [];
    this.heroSculptures?.dispose();
    this.heroSculptures = null;
    this.swarmSim?.dispose();
    this.swarmSim = null;
    this.webglBloomPass?.dispose();
    this.webglBloomPass = null;
    this.webglComposer?.dispose();
    this.webglComposer = null;
    this.webgpuPipeline?.dispose?.();
    this.webgpuRenderer?.dispose();
    this.renderer?.dispose();
    this.canvas?.remove();
    this.canvas = null;
    this.renderer = null;
    this.webgpuRenderer = null;
    this.webgpuPipeline = null;
    this.scene = null;
    this.camera = null;
  }
}
