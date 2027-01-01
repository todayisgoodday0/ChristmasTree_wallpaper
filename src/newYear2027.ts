

import {
  NY_DRIVE_VIEWS,
  NY_FINALE_ACTS,
  NY_FINALE_DURATION_SEC,
  NY_PALETTE,
  NY_PRE_MIDNIGHT_SEC,
  NY_SCENES,
  NY_SKY_PHASES,
  NY_STORAGE_KEYS,
  NY_VIEW_PRESETS,
  type NyDriveViewId,
  type NySceneId,
  type NySkyPhase,
  type NyWishItem,
  type NyWishKind,
  type SeasonMode,
  clamp01,
  computeWaveHeightAt,
  getNyDDayInfo,
  getNyDriveWindowState,
  getPreMidnightAutoStartOffsetSec,
  getSkyLightingFactor,
  lerp,
  lerpHex,
  normalizeDriveViewId,
  normalizeSceneId,
  normalizeSeasonMode,
  resolveAutoSkyPhase,
  resolveNyFinalePhase,
  resolvePreMidnightEvent,
  rgbaFromHex,
  sanitizeResolutionText,
  shouldAutoEnableNewYear,
} from './newYear2027State.ts';
import {
  BUSAN_BAY_BOATS,
  BUSAN_BRIDGE_CONSTANTS,
  BUSAN_FIREWORK_COORDS,
  BUSAN_SKYLINE,
  EAST_COAST_BOULDERS,
  FERRIS_BOARDWALK_SHOPS,
  FERRIS_PALM_TREES,
  FERRIS_WARM_PALETTE,
  FERRIS_WHEEL_CONSTANTS,
  LIGHTHOUSE_CONSTANTS,
  ORANGDAE_CLIFF_PEAKS,
  ORANGDAE_PAVILION_BASE,
  project3D,
  projectClippedSegment3D,
  type Camera3D,
} from './ny3dGeometry.ts';
import {
  computeDriveSpeedKmh,
  createDriveRainDrops,
  createGlobeFlakes,
  drawRoundedRect,
  getSnowglobeMetrics,
  renderBayAtmosphereEffects,
  renderChillDriveCabin,
  renderFinaleChoreography,
  renderSnowglobeBackdrop,
  renderSnowglobeOpticsAndBase,
  renderTidalWaves,
  renderWishBottles,
  renderWishLanterns,
  type ActiveBottle,
  type ActiveLantern,
  type DriveInteractiveState,
  type DriveRainDrop,
  type GlobeFlake,
  type NyNightFxMode,
} from './nyFeatures.ts';
import {
  drawNyGlowDot,
  getBridgeStageLighting,
  renderInteractiveSeaRipples,
  renderVertical3TierStage,
  type SeaRipple,
  type WishTrailBadge,
} from './nyDroneShow.ts';
import {
  decideDroneBudget,
  sampleBeatEnergy,
  sortWishesForTrail,
} from './nySyncPerf.ts';
import {
  ACT4_WARMUP_START_SEC,
  mapNyAct4ToHybridSec,
  resolveAct4Scene,
} from './act4HybridConfig.ts';
import type { Act4HybridEngine } from './act4HybridEngine.ts';

const MAX_TRAIL_PTS = 10;

interface PooledParticle {
  active: boolean;
  ox: number;
  oy: number;
  lx: number;
  ly: number;
  lz: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  shiftColor: string | null;
  size: number;
  life: number;
  maxLife: number;
  delay: number;
  drag: number;
  gravity: number;
  trail: boolean;
  strobe: boolean;
  crackle: boolean;
  histX: Float32Array;
  histY: Float32Array;
  histZ: Float32Array;
  histCount: number;
  histAccum: number;
}

interface BurstSmokeHalo {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  age: number;
  maxAge: number;
}

class NyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private chordGain: GainNode | null = null;
  private chordTimer = 0;
  private chordStep = 0;

  musicVol = 0;
  seaVol = 0;
  windVol = 0;
  ambientSfxVol = 0;
  trackIdx = 0;
  sfxEnabled = true;
  enabled = false;

  private ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.72;
      this.masterGain.connect(this.ctx.destination);

      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 2, sr);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (last + 0.03 * white) / 1.03;
        last = data[i];
        data[i] *= 2.6;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      this.noiseFilter = this.ctx.createBiquadFilter();
      this.noiseFilter.type = 'lowpass';
      this.noiseFilter.frequency.value = 220;

      this.noiseGain = this.ctx.createGain();
      this.noiseGain.gain.value = 0;

      src.connect(this.noiseFilter);
      this.noiseFilter.connect(this.noiseGain);
      this.noiseGain.connect(this.masterGain);
      src.start();

      this.chordGain = this.ctx.createGain();
      this.chordGain.gain.value = 0;
      const chordFilter = this.ctx.createBiquadFilter();
      chordFilter.type = 'lowpass';
      chordFilter.frequency.value = 760;
      this.chordGain.connect(chordFilter);
      chordFilter.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  hasAnyAudio(): boolean {
    return this.musicVol > 0.01 || this.seaVol > 0.01 || this.windVol > 0.01 || this.ambientSfxVol > 0.01;
  }

  private triggerChordIfDue(nowMs: number): void {
    if (this.musicVol <= 0.01 || !this.ctx || !this.chordGain) return;
    if (nowMs - this.chordTimer < 3400) return;
    this.chordTimer = nowMs;
    const progressions: number[][][] = [

      [[174.61, 220, 261.63, 329.63], [164.81, 196, 246.94, 293.66], [146.83, 174.61, 220, 261.63], [130.81, 164.81, 196, 246.94]],

      [[207.65, 261.63, 311.13, 392], [174.61, 207.65, 261.63, 311.13], [138.59, 174.61, 207.65, 277.18], [155.56, 196, 233.08, 311.13]],

      [[130.81, 196, 293.66], [146.83, 220, 329.63], [164.81, 246.94, 392], [130.81, 196, 261.63]],
    ];
    const prog = progressions[this.trackIdx % progressions.length];
    const notes = prog[this.chordStep % prog.length];
    this.chordStep++;
    const now = this.ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(0.065 / notes.length, now + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 3.8);
      osc.connect(g);
      g.connect(this.chordGain!);
      osc.start(now);
      osc.stop(now + 4.0);
    });
  }

  applyMix(): void {
    this.enabled = this.hasAnyAudio();
    if (!this.enabled && !this.ctx) return;
    const ctx = this.enabled ? this.ensure() : this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.enabled ? 0.72 : 0, now, 0.16);
    if (this.chordGain) {
      this.chordGain.gain.setTargetAtTime(this.musicVol * 1.15, now, 0.22);
    }
    if (this.enabled && this.musicVol > 0.01) {
      this.chordTimer = 0;
      this.triggerChordIfDue(performance.now());
    }
  }

  setVolumes(music: number, sea: number, wind: number, ambientSfx: number): void {
    this.musicVol = Math.max(0, Math.min(1, music));
    this.seaVol = Math.max(0, Math.min(1, sea));
    this.windVol = Math.max(0, Math.min(1, wind));
    this.ambientSfxVol = Math.max(0, Math.min(1, ambientSfx));
    this.applyMix();
  }

  setTrack(idx: number): void {
    this.trackIdx = ((idx % 3) + 3) % 3;
    this.chordStep = 0;
    this.chordTimer = 0;
    if (this.musicVol <= 0.01) this.musicVol = 0.52;
    this.applyMix();
  }

  toggle(): boolean {
    if (this.enabled) {
      this.setVolumes(0, 0, 0, 0);
    } else {
      this.setVolumes(0.50, 0.45, 0.25, 0.35);
    }
    return this.enabled;
  }

  silence(): void {
    this.enabled = false;
    this.musicVol = 0;
    this.seaVol = 0;
    this.windVol = 0;
    this.ambientSfxVol = 0;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
  }

  updateAmbient(driving: boolean, timeSec: number): void {
    if (!this.enabled || !this.ctx || !this.noiseFilter || !this.noiseGain) return;
    const now = this.ctx.currentTime;
    const seaDrive = Math.max(this.seaVol * 0.24, this.windVol * 0.22);
    if (driving) {
      this.noiseFilter.frequency.setTargetAtTime(300 + this.windVol * 160, now, 0.25);
      this.noiseGain.gain.setTargetAtTime(Math.max(0.05, seaDrive * 0.9), now, 0.25);
    } else {
      const wave = seaDrive * (0.65 + Math.sin(timeSec * 0.65) * 0.35);
      this.noiseFilter.frequency.setTargetAtTime(200 + Math.sin(timeSec * 0.65) * 110 + this.windVol * 90, now, 0.35);
      this.noiseGain.gain.setTargetAtTime(wave, now, 0.35);
    }
    this.triggerChordIfDue(performance.now());
  }

  playBell(): void {
    if (!this.sfxEnabled && !this.enabled) return;
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    const gainScale = this.enabled ? Math.max(0.45, this.ambientSfxVol + 0.3) : 0.45;
    const now = ctx.currentTime;
    [110, 220.4, 330.1, 441.5].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.992, now + 4.4);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime([0.38, 0.22, 0.12, 0.07][idx] * gainScale, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, now + (4.8 - idx * 0.6));
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now);
      osc.stop(now + 5.0);
    });
  }

  playPop(soft = false): void {
    if (!this.sfxEnabled) return;
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(soft ? 130 : 112, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.26);
    g.gain.setValueAtTime(soft ? 0.08 : 0.17, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.32);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }
}

function readLs(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeLs(key: string, val: string): void {
  try { window.localStorage.setItem(key, val); } catch {}
}

export class NewYear2027App {
  private season: SeasonMode = 'xmas';
  private sceneId: NySceneId = 'busan_bridge';
  private skyPhase: NySkyPhase = 'night';
  private autoDayNight = true;
  private viewIdx = 0;
  private driveMode = false;
  private driveView: NyDriveViewId = 'panorama';
  private waveLevel = 1;
  private nightFxMode: NyNightFxMode = 'default';
  private driveState: DriveInteractiveState = {
    headlights: 'low',
    hazard: false,
    wiper: false,
    radio: true,
  };
  private snowglobe = false;
  private driveRoadSec = 0;
  private prologueActive = false;
  private prologueElapsed = 0;
  private finaleActive = false;
  private finaleElapsed = 0;
  private finaleCueIndex = 0;
  private finaleCycle = 0;
  private autoMidnightTriggered = false;
  private seaRipples: SeaRipple[] = [];
  private lastRippleAt = 0;

  private hiddenUnlocked = false;
  private hiddenActive = false;

  private yaw = 0;
  private targetYaw = 0;
  private pitch = 0.04;
  private targetPitch = 0.04;
  private camY = -12;
  private targetCamY = -12;
  private horizonRatio = 0.56;
  private targetHorizonRatio = 0.56;
  private fovMul = 1.0;
  private targetFovMul = 1.0;
  private zoom = 1.0;
  private targetZoom = 1.0;
  private dragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragBaseYaw = 0;
  private dragBasePitch = 0;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private switchBtn: HTMLButtonElement | null = null;
  private wishModalEl: HTMLElement | null = null;
  private finaleHudEl: HTMLElement | null = null;
  private finaleRevealBtn: HTMLButtonElement | null = null;
  private finaleNarrationEl: HTMLElement | null = null;
  private finaleDrawerOpen = false;
  private fpvMode: 'beach' | 'goat_fpv' | 'burst_360' = 'beach';
  private timeFrozen = false;
  private zeroGravity = false;
  private rollingFps = 60;
  private lastBeatEnergy = 0;
  private droneBudget = 720;
  private rafId = 0;
  private lastTs = 0;
  private elapsedClock = 0;
  private lastUiSyncMs = 0;
  private isMobile = false;
  private viewW = 1280;
  private viewH = 720;
  private lastCountdownBeep = -1;
  private lastBellAct = -1;
  private wishTrailJoinedAt = new Map<string, number>();
  private act4Engine: Act4HybridEngine | null = null;
  private act4Loading: Promise<Act4HybridEngine | null> | null = null;
  private act4Enabled = true;
  private act4Failed = false;
  private act4Active = false;

  private pool: PooledParticle[] = [];
  private poolCursor = 0;
  private smokeHalos: BurstSmokeHalo[] = [];
  private moonCanvas: HTMLCanvasElement | null = null;
  private stars: Array<{ x: number; y: number; r: number; tw: number; sp: number }> = [];
  private globeFlakes: GlobeFlake[] = [];
  private rainDrops: DriveRainDrop[] = [];
  private lanterns: ActiveLantern[] = [];
  private bottles: ActiveBottle[] = [];
  private wishItems: NyWishItem[] = [];
  private deletedWishIds = new Set<string>();
  private wishMode: NyWishKind = 'lantern';
  private audio = new NyAudioEngine();

  private savedXmasLabels: Array<{ id: string; txt: string; val: string }> = [];
  private savedMerryText = 'MERRY CHRISTMAS';
  private savedAsmrLabels: {
    title: string;
    tracks: string[];
    rows: string[];
  } | null = null;
  private lastDDayText = '';
  private plazaRemoteWishes: NyWishItem[] = [];
  private isSeekingTimeline = false;

  constructor() {
    this.isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
    const maxParticles = this.isMobile ? 1050 : 2100;
    this.pool = Array.from({ length: maxParticles }, () => ({
      active: false, ox: 0, oy: 0, lx: 0, ly: 0, lz: 0,
      x: 0, y: 0, vx: 0, vy: 0, vz: 0,
      color: '#FFD166', shiftColor: null,
      size: 2, life: 0, maxLife: 1, delay: 0, drag: 0.962, gravity: 70,
      trail: false, strobe: false, crackle: false,
      histX: new Float32Array(MAX_TRAIL_PTS),
      histY: new Float32Array(MAX_TRAIL_PTS),
      histZ: new Float32Array(MAX_TRAIL_PTS),
      histCount: 0, histAccum: 0,
    }));

    for (let i = 0; i < (this.isMobile ? 70 : 130); i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random() * 0.56,
        r: 0.6 + Math.random() * 1.6,
        tw: Math.random() * Math.PI * 2,
        sp: 0.7 + Math.random() * 1.5,
      });
    }
    this.globeFlakes = createGlobeFlakes(this.isMobile ? 85 : 140);
    this.rainDrops = createDriveRainDrops(this.isMobile ? 16 : 28);

    this.lanterns.push(
      { text: '', author: '', xNorm: 0.16, yNorm: 0.36, speed: 0.011, phase: 0.6, scale: 0.68, hue: '#FFE2A8' },
      { text: '', author: '', xNorm: 0.84, yNorm: 0.28, speed: 0.009, phase: 2.1, scale: 0.62, hue: '#FFCD94' }
    );

    this.sceneId = normalizeSceneId(readLs(NY_STORAGE_KEYS.scene));
    const savedSky = readLs(NY_STORAGE_KEYS.sky);
    if (savedSky === 'night' || savedSky === 'dawn' || savedSky === 'day' || savedSky === 'sunset') {
      this.skyPhase = savedSky;
      this.autoDayNight = false;
    } else {
      this.skyPhase = resolveAutoSkyPhase(new Date().getHours() + new Date().getMinutes() / 60);
    }
    this.hiddenUnlocked = readLs(NY_STORAGE_KEYS.hiddenUnlocked) === '1';
    this.hiddenActive = this.hiddenUnlocked && readLs(NY_STORAGE_KEYS.hiddenActive) === '1';

    try {
      const rawWishes = readLs(NY_STORAGE_KEYS.wishes);
      if (rawWishes) {
        const parsed = JSON.parse(rawWishes);
        if (Array.isArray(parsed)) {
          this.wishItems = parsed
            .map((item, idx) => {
              if (typeof item === 'string') {
                return { id: `legacy-${idx}`, kind: 'lantern' as NyWishKind, text: item, author: '', createdAt: Date.now() };
              }
              return item as NyWishItem;
            })
            .filter(w => w && typeof w.text === 'string')
            .slice(-10);

          this.wishItems.slice(-4).forEach((w, idx) => this.spawnWishVisual(w, 0.22 + idx * 0.18, 0.45 - idx * 0.06));
        }
      }
    } catch {}

    const params = new URLSearchParams(window.location.search);
    const qs = params.get('season');
    if (qs === 'ny2027' || qs === 'xmas') {
      this.season = normalizeSeasonMode(qs);
    } else {
      const stored = readLs(NY_STORAGE_KEYS.season);
      if (stored === 'ny2027' || stored === 'xmas') {
        this.season = stored;
      } else {
        this.season = shouldAutoEnableNewYear(Date.now()) ? 'ny2027' : 'xmas';
      }
    }
  }

  mount(): void {
    if (document.getElementById('ny2027-canvas')) return;

    const ids = ['btn-bg', 'btn-auto', 'btn-tree', 'btn-view', 'btn-sleigh', 'btn-snow', 'btn-deco', 'btn-globe', 'btn-music', 'btn-wish', 'btn-share', 'btn-snap', 'btn-finale'];
    this.savedXmasLabels = ids.map((id) => {
      const el = document.getElementById(id);
      return {
        id,
        txt: el?.querySelector('.m-txt')?.textContent || '',
        val: el?.querySelector('.m-val')?.textContent || '',
      };
    });
    const merryEl = document.getElementById('merry');
    if (merryEl?.textContent) this.savedMerryText = merryEl.textContent;

    const cv = document.createElement('canvas');
    cv.id = 'ny2027-canvas';
    cv.setAttribute('aria-label', '2027 Happy New Year 3D 캔버스');
    document.body.insertBefore(cv, document.getElementById('c')?.nextSibling || document.body.firstChild);
    this.canvas = cv;
    this.ctx = cv.getContext('2d', { alpha: false });

    const sw = document.createElement('button');
    sw.type = 'button';
    sw.id = 'season-switch-btn';
    sw.setAttribute('aria-label', '크리스마스와 2027 새해 모드 전환');
    sw.addEventListener('click', () => this.setSeason(this.season === 'xmas' ? 'ny2027' : 'xmas'));
    document.body.appendChild(sw);
    this.switchBtn = sw;

    this.buildNyFinaleHud();
    this.buildNyWishModal();
    this.bindControls();
    this.resize();
    this.setSeason(this.season, false);
    this.exposeBridge();
  }

  private buildNyFinaleHud(): void {
    if (document.getElementById('ny-finale-hud')) return;

    const revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.id = 'nyf-reveal-btn';
    revBtn.setAttribute('aria-label', '쇼 컨트롤 열기/닫기');
    revBtn.innerHTML = '쇼 컨트롤';
    revBtn.addEventListener('click', () => this.toggleFinaleDrawer());
    document.body.appendChild(revBtn);
    this.finaleRevealBtn = revBtn;

    const nar = document.createElement('div');
    nar.id = 'nyf-narration';
    nar.setAttribute('aria-live', 'polite');
    document.body.appendChild(nar);
    this.finaleNarrationEl = nar;

    const hud = document.createElement('div');
    hud.id = 'ny-finale-hud';
    hud.setAttribute('role', 'region');
    hud.setAttribute('aria-label', '2027 새해 불꽃쇼 컨트롤러');
    hud.innerHTML = `
      <div class="nyf-head">
        <div class="nyf-title-wrap">
          <div class="nyf-phase-row">
            <span class="nyf-dot" id="nyf-dot" aria-hidden="true"></span>
            <span class="nyf-phase" id="nyf-phase-label">1막 · 새해의 시작</span>
          </div>
          <span class="nyf-cue" id="nyf-cue-label">제야종 · 붉은 타상 불꽃</span>
        </div>
        <div class="nyf-head-right">
          <span class="nyf-time" id="nyf-time" aria-label="남은 시간">12:00</span>
          <button type="button" class="nyf-btn nyf-btn-stop" id="nyf-stop">종료</button>
        </div>
      </div>
      <div class="nyf-timeline">
        <div class="nyf-scrubber" role="tablist" aria-label="막 이동">
          ${NY_FINALE_ACTS.map(a =>
            `<button type="button" class="nyf-seg" role="tab" data-ny-jump="${a.jumpSec}" data-ny-act="${a.act}" style="--seg-col:${a.color}" title="${a.label}"><span>${a.shortLabel}</span></button>`
          ).join('')}
        </div>
        <div class="nyf-prog-wrap">
          <div class="nyf-prog" aria-hidden="true"><i id="nyf-prog-fill"></i></div>
          <input type="range" id="nyf-seek" class="nyf-seek" min="0" max="${NY_FINALE_DURATION_SEC}" step="0.5" value="0" aria-label="쇼 타임라인 슬라이드바" />
        </div>
      </div>
      <div class="nyf-foot">
        <div class="nyf-group">
          <button type="button" class="nyf-btn" id="nyf-freeze" title="정지 및 재생"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg><span>멈춤</span></button>
          <button type="button" class="nyf-btn" id="nyf-fpv" title="시점 전환"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg><span>해변</span></button>
          <button type="button" class="nyf-btn" id="nyf-zerog" title="무중력 잔광 토글"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/></svg><span>무중력</span></button>
          <button type="button" class="nyf-btn active" id="nyf-hybrid3d" title="4막 3D 하이브리드 드론쇼 토글"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg><span>3D드론</span></button>
        </div>
        <div class="nyf-group">
          <button type="button" class="nyf-btn" id="nyf-save" title="기념 엽서 저장"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg><span>저장</span></button>
          <button type="button" class="nyf-btn nyf-btn-icon" id="nyf-sound" aria-label="사운드 토글" title="사운드 토글"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>
        </div>
      </div>
    `;
    document.body.appendChild(hud);
    this.finaleHudEl = hud;

    hud.querySelector('#nyf-stop')?.addEventListener('click', () => this.stopFinale());
    hud.querySelector('#nyf-save')?.addEventListener('click', () => this.capturePostcard());
    hud.querySelector('#nyf-sound')?.addEventListener('click', () => {
      const on = this.audio.toggle();
      this.syncBarLabels();
      const b = hud.querySelector('#nyf-sound');
      if (b) {
        b.innerHTML = on
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
      }
    });
    hud.querySelector('#nyf-freeze')?.addEventListener('click', () => this.setTimeFreeze(!this.timeFrozen));
    hud.querySelector('#nyf-zerog')?.addEventListener('click', () => this.setZeroGravity(!this.zeroGravity));
    hud.querySelector('#nyf-hybrid3d')?.addEventListener('click', () => this.setAct4HybridEnabled(!this.act4Enabled));
    const seekEl = hud.querySelector('#nyf-seek') as HTMLInputElement | null;
    if (seekEl) {
      seekEl.addEventListener('pointerdown', () => { this.isSeekingTimeline = true; });
      const endSeek = () => { this.isSeekingTimeline = false; };
      seekEl.addEventListener('pointerup', endSeek);
      seekEl.addEventListener('pointercancel', endSeek);
      seekEl.addEventListener('change', endSeek);
      seekEl.addEventListener('input', () => {
        this.jumpFinale(Number(seekEl.value), true);
      });
    }
    hud.querySelector('#nyf-fpv')?.addEventListener('click', () => {
      const order: Array<'beach' | 'goat_fpv' | 'burst_360'> = ['beach', 'goat_fpv', 'burst_360'];
      this.setFpvMode(order[(order.indexOf(this.fpvMode) + 1) % order.length]);
    });
    hud.querySelectorAll('.nyf-seg').forEach((seg) => {
      seg.addEventListener('click', () => {
        const sec = Number((seg as HTMLElement).dataset.nyJump || '0');
        this.jumpFinale(sec);
      });
    });
  }

  private toggleFinaleDrawer(force?: boolean): void {
    this.finaleDrawerOpen = typeof force === 'boolean' ? force : !this.finaleDrawerOpen;
    this.finaleHudEl?.classList.toggle('open', this.finaleDrawerOpen);
    document.body.classList.toggle('ny-finale-controls-open', this.finaleDrawerOpen);
    if (this.finaleRevealBtn) {
      this.finaleRevealBtn.textContent = this.finaleDrawerOpen ? '컨트롤 닫기' : '쇼 컨트롤';
    }
  }

  private setFpvMode(mode: 'beach' | 'goat_fpv' | 'burst_360'): void {
    this.fpvMode = mode;
    const btn = this.finaleHudEl?.querySelector('#nyf-fpv');
    if (btn) {
      const label = mode === 'goat_fpv' ? '공중' : mode === 'burst_360' ? '360°' : '해변';
      const icon = mode === 'goat_fpv'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L2 19h20L12 2z"/></svg>'
        : mode === 'burst_360'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><line x1="3" y1="12" x2="21" y2="12"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>';
      btn.innerHTML = `${icon}<span>${label}</span>`;
      btn.classList.toggle('active', mode !== 'beach');
    }
    this.notify(
      mode === 'goat_fpv'
        ? '하늘 위에서 불꽃을 바라봐요.'
        : mode === 'burst_360'
          ? '드래그해서 주변 불꽃을 둘러보세요.'
          : '해변 시점으로 돌아왔어요.'
    );
  }

  private setTimeFreeze(on: boolean): void {
    this.timeFrozen = on;
    const btn = this.finaleHudEl?.querySelector('#nyf-freeze');
    if (btn) {
      btn.innerHTML = on
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg><span>재생</span>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg><span>멈춤</span>';
      btn.classList.toggle('active', on);
    }
    if (on) this.notify('화면을 멈췄어요. 드래그해 둘러본 뒤 엽서로 남겨보세요.');
  }

  private setZeroGravity(on: boolean): void {
    this.zeroGravity = on;
    const btn = this.finaleHudEl?.querySelector('#nyf-zerog');
    if (btn) btn.classList.toggle('active', on);
    if (on) this.notify('불꽃 잔광이 천천히 떠다녀요.');
  }

  private buildNyWishModal(): void {
    if (document.getElementById('ny-wish-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'ny-wish-modal';
    modal.innerHTML = `
      <div class="nyw-card" role="dialog" aria-modal="true" aria-labelledby="nyw-title">
        <div class="nyw-head">
          <h2 id="nyw-title">✨ 2027 새해 소원 보내기</h2>
          <button type="button" class="nyw-close" id="nyw-close" aria-label="닫기">×</button>
        </div>
        <div class="nyw-modes">
          <button type="button" class="nyw-mode-btn active" data-wish-kind="lantern">
            <strong>🏮 소원등 띄우기</strong>
            <span>하늘로 떠오르는 한지 등불</span>
          </button>
          <button type="button" class="nyw-mode-btn" data-wish-kind="bottle">
            <strong>🍾 소원병 띄우기</strong>
            <span>파도를 타고 흐르는 유리병</span>
          </button>
        </div>
        <div class="nyw-field">
          <label for="nyw-author">닉네임 (광장 표시용 · 선택)</label>
          <input type="text" id="nyw-author" maxlength="16" placeholder="익명" />
        </div>
        <div class="nyw-field">
          <label for="nyw-text">소원 메시지 (최대 45자)</label>
          <textarea id="nyw-text" rows="2" maxlength="45" placeholder="2027년 꼭 이루고 싶은 소원을 적어 주세요."></textarea>
        </div>
        <div class="nyw-presets">
          <button type="button" class="nyw-preset" data-preset="2027년 가족 모두 건강하고 행복하길">건강·행복</button>
          <button type="button" class="nyw-preset" data-preset="동해안 첫 일출처럼 찬란한 한 해가 되길">찬란한 일출</button>
          <button type="button" class="nyw-preset" data-preset="원하는 일 모두 이뤄지는 2027년!">목표 성취</button>
        </div>
        <div class="nyw-plaza-note">🌐 보낸 소원은 하늘/바다에 띄워지며 광장 메시지에도 함께 등록됩니다.</div>
        <div class="nyw-btns">
          <button type="button" class="nyw-btn" id="nyw-cancel">닫기</button>
          <button type="button" class="nyw-btn nyw-btn-primary" id="nyw-submit">소원 보내기</button>
        </div>
        <div class="nyw-list" id="nyw-list"></div>
      </div>
    `;
    document.body.appendChild(modal);
    this.wishModalEl = modal;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) this.closeWishModal();
    });
    modal.querySelector('#nyw-close')?.addEventListener('click', () => this.closeWishModal());
    modal.querySelector('#nyw-cancel')?.addEventListener('click', () => this.closeWishModal());

    modal.querySelectorAll('.nyw-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = (btn as HTMLElement).dataset.wishKind as NyWishKind;
        this.wishMode = k === 'bottle' ? 'bottle' : 'lantern';
        modal.querySelectorAll('.nyw-mode-btn').forEach(b => b.classList.toggle('active', b === btn));
        const sub = modal.querySelector('#nyw-submit');
        if (sub) sub.textContent = this.wishMode === 'bottle' ? '🍾 바다로 띄우기' : '🏮 하늘로 띄우기';
      });
    });

    modal.querySelectorAll('.nyw-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ta = modal.querySelector('#nyw-text') as HTMLTextAreaElement | null;
        if (ta) {
          ta.value = (btn as HTMLElement).dataset.preset || '';
          ta.focus();
        }
      });
    });

    modal.querySelector('#nyw-submit')?.addEventListener('click', () => {
      const ta = modal.querySelector('#nyw-text') as HTMLTextAreaElement | null;
      const au = modal.querySelector('#nyw-author') as HTMLInputElement | null;
      const ok = this.submitWish(ta?.value || '', this.wishMode, au?.value || '');
      if (ok) {
        if (ta) ta.value = '';
        this.closeWishModal();
      }
    });
  }

  private openWishModal(): void {
    if (!this.wishModalEl) return;
    const au = this.wishModalEl.querySelector('#nyw-author') as HTMLInputElement | null;
    if (au && !au.value) {
      try {
        au.value = String(
          (window as unknown as { __XMAS_ROOM_STATE__?: { getMyNickname?: () => string } }).__XMAS_ROOM_STATE__?.getMyNickname?.() ||
          window.localStorage.getItem('xmas_public_nickname_v482') || ''
        ).trim();
      } catch {}
    }
    this.renderWishList();
    this.wishModalEl.classList.add('open');
    (this.wishModalEl.querySelector('#nyw-text') as HTMLTextAreaElement | null)?.focus();
  }

  private closeWishModal(): void {
    this.wishModalEl?.classList.remove('open');
  }

  private renderWishList(): void {
    const listEl = this.wishModalEl?.querySelector('#nyw-list');
    if (!listEl) return;
    if (this.wishItems.length === 0) {
      listEl.innerHTML = '<div class="nyw-item"><span class="nyw-item-txt">아직 보낸 소원이 없어요. 첫 소원을 띄워 보세요.</span></div>';
      return;
    }
    const visible = this.wishItems.slice(-8).reverse();
    listEl.innerHTML = visible
      .map(w => {
        const icon = w.kind === 'bottle' ? '🍾' : '🏮';
        const safe = w.text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
        const safeId = w.id.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
        return `<div class="nyw-item"><span class="nyw-item-txt">${icon} ${safe}</span><span class="nyw-item-actions"><small>${w.plazaSynced ? '광장' : '보관'}</small><button type="button" class="nyw-del" data-del-id="${safeId}" aria-label="소원 삭제">삭제</button></span></div>`;
      })
      .join('');
    listEl.querySelectorAll<HTMLButtonElement>('.nyw-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const delId = btn.dataset.delId || '';
        const target = this.wishItems.find(w => w.id === delId);
        if (!target) return;
        this.deleteWish(target);
      });
    });
  }

  private deleteWish(target: NyWishItem): void {
    try {
      const cw = (window as unknown as {
        christmasWishes?: { removeById?: (id: string) => void };
      }).christmasWishes;
      cw?.removeById?.(target.id);
    } catch {}
    this.removeWishByIdentity(target.id, target.id, target.text);
    window.dispatchEvent(new CustomEvent('christmas:wish-deleted', {
      detail: { id: target.id, client_id: target.id, text: target.text },
    }));
    this.notify('소원을 지웠어요.');
  }

  private spawnWishVisual(item: NyWishItem, xNorm?: number, yNorm?: number): void {
    if (this.act4Active && this.act4Engine) {
      this.act4Engine.spawnWishSpark(xNorm ?? 0.5, yNorm ?? 0.42, true);
    }
    if (item.kind === 'bottle') {
      this.bottles.push({
        wishId: item.id,
        text: item.text,
        author: item.author,
        xNorm: xNorm ?? (0.28 + Math.random() * 0.44),
        depthT: 0.36 + Math.random() * 0.32,
        speedX: (Math.random() < 0.5 ? 1 : -1) * (0.012 + Math.random() * 0.01),
        phase: Math.random() * Math.PI * 2,
      });
      if (this.bottles.length > 10) this.bottles.shift();
    } else {
      this.lanterns.push({
        wishId: item.id,
        text: item.text,
        author: item.author,
        xNorm: xNorm ?? (0.24 + Math.random() * 0.52),
        yNorm: yNorm ?? 0.68,
        speed: 0.024 + Math.random() * 0.016,
        phase: Math.random() * Math.PI * 2,
        scale: 0.92 + Math.random() * 0.16,
        hue: Math.random() < 0.5 ? '#FFE2A8' : '#FFC48E',
      });
      if (this.lanterns.length > 12) this.lanterns.shift();
    }
  }

  private syncPlazaWishVisuals(items: NyWishItem[]): void {
    if (!items.length) return;
    const hashUnit = (str: string, seed: number): number => {
      let h = seed >>> 0;
      for (let i = 0; i < str.length; i++) {
        h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
      }
      return (h % 10000) / 10000;
    };

    const existingLanternIds = new Set(this.lanterns.map(ln => ln.wishId).filter(Boolean) as string[]);
    const existingLanternTexts = new Set(
      this.lanterns.map(ln => (ln.text || '').replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim().toLowerCase()).filter(Boolean)
    );
    const existingBottleIds = new Set(this.bottles.map(bt => bt.wishId).filter(Boolean) as string[]);
    const existingBottleTexts = new Set(
      this.bottles.map(bt => (bt.text || '').replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim().toLowerCase()).filter(Boolean)
    );

    const maxLanterns = 12;
    const maxBottles = 10;
    let addedLantern = false;
    let lanternIdx = 0;
    let bottleIdx = 0;

    for (const item of items) {
      if (!item || !item.text) continue;
      if (item.id && this.deletedWishIds.has(item.id)) continue;
      const normText = item.text.replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim().toLowerCase();
      if (!normText) continue;

      if (item.kind === 'bottle') {
        if ((item.id && existingBottleIds.has(item.id)) || existingBottleTexts.has(normText)) continue;
        const realBottleCount = this.bottles.length;
        if (realBottleCount >= maxBottles) continue;
        const key = `${item.id}:${normText}`;
        const spreadX = 0.12 + (((bottleIdx * 0.27) + hashUnit(key, 17) * 0.19) % 0.76);
        const depthT = 0.24 + hashUnit(key, 53) * 0.56;
        this.bottles.push({
          wishId: item.id,
          text: item.text,
          author: item.author,
          xNorm: spreadX,
          depthT,
          speedX: (hashUnit(key, 89) < 0.5 ? 1 : -1) * (0.010 + hashUnit(key, 131) * 0.010),
          phase: hashUnit(key, 197) * Math.PI * 2,
        });
        if (item.id) existingBottleIds.add(item.id);
        existingBottleTexts.add(normText);
        bottleIdx++;
      } else {
        if ((item.id && existingLanternIds.has(item.id)) || existingLanternTexts.has(normText)) continue;
        // Drop empty ambient lanterns once real plaza wishes fill the sky.
        const realLanterns = this.lanterns.filter(ln => !!ln.text);
        if (realLanterns.length >= maxLanterns) continue;
        const key = `${item.id}:${normText}`;
        const spreadX = 0.10 + (((lanternIdx * 0.23) + hashUnit(key, 29) * 0.17) % 0.80);
        const spreadY = 0.16 + (((lanternIdx * 0.17) + hashUnit(key, 71) * 0.22) % 0.56);
        this.lanterns.push({
          wishId: item.id,
          text: item.text,
          author: item.author,
          xNorm: spreadX,
          yNorm: spreadY,
          speed: 0.018 + hashUnit(key, 113) * 0.015,
          phase: hashUnit(key, 179) * Math.PI * 2,
          scale: 0.86 + hashUnit(key, 227) * 0.18,
          hue: hashUnit(key, 269) < 0.5 ? '#FFE2A8' : '#FFC48E',
        });
        if (item.id) existingLanternIds.add(item.id);
        existingLanternTexts.add(normText);
        lanternIdx++;
        addedLantern = true;
      }
    }

    if (addedLantern) {
      const realLanternCount = this.lanterns.filter(ln => !!ln.text).length;
      if (realLanternCount >= 4) {
        this.lanterns = this.lanterns.filter(ln => !!ln.text);
      }
    }
  }

  private ingestPlazaWishes(rawList: Array<Record<string, unknown>>, replaceEmpty = false): void {
    const out: NyWishItem[] = [];
    const seen = new Set<string>();
    for (const row of rawList) {
      if (!row || typeof row !== 'object') continue;
      const rawTxt = String(row.text ?? row.content ?? '').replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim();
      if (!rawTxt) continue;
      const id = String(row.client_id || row.id || `plaza-${out.length}`);
      if (this.deletedWishIds.has(id)) continue;
      const dedupeKey = rawTxt.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const author = String(row.author || row.author_name || row.nickname || '').trim() || '새해 광장';
      const createdRaw = row.createdAt ?? row.created_at;
      const createdAt = typeof createdRaw === 'number'
        ? createdRaw
        : typeof createdRaw === 'string' && Number.isFinite(Date.parse(createdRaw))
          ? Date.parse(createdRaw)
          : Date.now();
      const iconStr = String(row.text ?? row.content ?? '');
      const sealCol = String(row.sealCol ?? row.seal_color ?? '').trim().toUpperCase();
      out.push({
        id,
        text: rawTxt,
        author,
        kind: iconStr.startsWith('🍾') || sealCol === '#223164' ? 'bottle' : 'lantern',
        createdAt,
        plazaSynced: true,
      });
      if (out.length >= 24) break;
    }
    if (out.length > 0 || replaceEmpty) {
      this.plazaRemoteWishes = out;
      if (out.length > 0) {
        this.syncPlazaWishVisuals(out);
      }
    }
  }

  private getDriveHudWishes(): NyWishItem[] {
    if (this.plazaRemoteWishes.length === 0 && typeof window !== 'undefined') {
      const win = window as unknown as { __NY_PLAZA_FEED__?: Array<Record<string, unknown>> };
      if (Array.isArray(win.__NY_PLAZA_FEED__) && win.__NY_PLAZA_FEED__.length > 0) {
        this.ingestPlazaWishes(win.__NY_PLAZA_FEED__);
      }
    }
    const merged: NyWishItem[] = [];
    const seen = new Set<string>();
    for (const item of [...this.plazaRemoteWishes, ...this.wishItems]) {
      if (item.id && this.deletedWishIds.has(item.id)) continue;
      const key = (item.text || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= 24) break;
    }
    return merged;
  }

  private removeWishByIdentity(id?: string, clientId?: string, text?: string): boolean {
    const cleanText = String(text || '').replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim();
    const idSet = new Set([id, clientId].filter(Boolean).map(String));
    for (const k of idSet) this.deletedWishIds.add(k);
    if (this.deletedWishIds.size > 60) {
      const trimmed = Array.from(this.deletedWishIds).slice(-60);
      this.deletedWishIds = new Set(trimmed);
    }
    const matches = (itemId?: string, itemText?: string) => {
      if (itemId && idSet.has(itemId)) return true;
      if (cleanText && String(itemText || '').replace(/^(?:🍾|🏮|🎄|✨)\s*/u, '').trim() === cleanText) return true;
      return false;
    };
    const prevItems = this.wishItems.length;
    const prevLanterns = this.lanterns.length;
    const prevBottles = this.bottles.length;
    this.wishItems = this.wishItems.filter(w => !matches(w.id, w.text));
    this.plazaRemoteWishes = this.plazaRemoteWishes.filter(w => !matches(w.id, w.text));
    this.lanterns = this.lanterns.filter(ln => !ln.text || !matches(ln.wishId, ln.text));
    this.bottles = this.bottles.filter(bt => !bt.text || !matches(bt.wishId, bt.text));
    const changed = this.wishItems.length !== prevItems || this.lanterns.length !== prevLanterns || this.bottles.length !== prevBottles;
    if (changed) {
      writeLs(NY_STORAGE_KEYS.wishes, JSON.stringify(this.wishItems));
      this.renderWishList();
    }
    return changed;
  }

  submitWish(rawText: string, kind: NyWishKind = 'lantern', rawAuthor = ''): boolean {

    const text = sanitizeResolutionText(rawText, 42);
    if (!text) {
      this.notify('소원 메시지를 입력해 주세요.');
      return false;
    }

    const author = sanitizeResolutionText(rawAuthor, 12);
    let plazaSynced = false;
    let assignedId = `ny2027-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const cw = (window as unknown as {
        christmasWishes?: { addWish?: (t: string, o?: { sealCol?: string; author?: string; idPrefix?: string }) => { id: string } | null };
      }).christmasWishes;
      if (cw?.addWish) {
        const res = cw.addWish(`${kind === 'bottle' ? '🍾 ' : '🏮 '}${text}`, {
          sealCol: kind === 'bottle' ? '#223164' : '#EEBA35',
          author,
          idPrefix: 'ny2027-',
        });
        if (res) {
          plazaSynced = true;
          if (res.id) assignedId = String(res.id);
        }
      }
    } catch {}

    const item: NyWishItem = {
      id: assignedId,
      kind,
      text,
      author,
      createdAt: Date.now(),
      plazaSynced,
    };
    this.deletedWishIds.delete(assignedId);
    this.wishItems.push(item);
    if (this.wishItems.length > 10) this.wishItems.shift();
    writeLs(NY_STORAGE_KEYS.wishes, JSON.stringify(this.wishItems));
    this.spawnWishVisual(item);
    this.spawnBurst(this.viewW * 0.5, this.viewH * (kind === 'bottle' ? 0.66 : 0.36), kind === 'bottle' ? '#7AE3DB' : '#FFD166', '#FFFDF4', 42, 'peony', 0.9);
    this.audio.playPop(true);
    this.notify(
      `${kind === 'bottle' ? '소원병을 바다에' : '소원등을 하늘에'} 띄웠어요${plazaSynced ? ' · 광장에도 함께 등록됨' : ''}.`
    );
    this.renderWishList();
    return true;
  }

  private exposeBridge(): void {
    (window as unknown as Record<string, unknown>).NY2027_APP = {
      getSeason: () => this.season,
      setSeason: (m: SeasonMode) => this.setSeason(m),
      setScene: (id: NySceneId) => this.setScene(id),
      setSky: (p: NySkyPhase) => { this.autoDayNight = false; this.skyPhase = p; this.syncBarLabels(); },
      setView: (idx: number) => this.applyViewPreset(idx),
      setWave: (lvl: number) => { this.waveLevel = Math.max(0, Math.min(2, lvl)); this.syncBarLabels(); },
      setNightFx: (fx: NyNightFxMode) => { this.nightFxMode = fx; this.syncBarLabels(); },
      setGlobe: (on: boolean) => { this.snowglobe = on; document.body.classList.toggle('ny-globe', on); this.syncBarLabels(); },
      setDrive: (on: boolean) => this.setDriveMode(on),
      setDriveView: (v: NyDriveViewId) => this.setDriveView(v),
      setDriveState: (partial: Partial<DriveInteractiveState>) => {
        this.driveState = { ...this.driveState, ...partial };
        this.syncDriveHud();
      },
      startPrologue: (initialElapsed?: number) => this.startPrologue(initialElapsed ?? 0),
      stopPrologue: (silent?: boolean) => this.stopPrologue(silent),
      startFinale: (initialElapsed?: number) => this.startFinale(initialElapsed ?? 0),
      jumpFinale: (sec: number) => this.jumpFinale(sec),
      stopFinale: (silent?: boolean) => this.stopFinale(silent),
      toggleFinaleDrawer: (force?: boolean) => this.toggleFinaleDrawer(force),
      setFpvMode: (m: 'beach' | 'goat_fpv' | 'burst_360') => this.setFpvMode(m),
      setTimeFreeze: (on: boolean) => this.setTimeFreeze(on),
      setZeroGravity: (on: boolean) => this.setZeroGravity(on),
      openWishModal: () => this.openWishModal(),
      submitWish: (text: string, kind: NyWishKind = 'lantern', author = '') => this.submitWish(text, kind, author),
      getState: () => ({
        season: this.season,
        sceneId: this.sceneId,
        skyPhase: this.skyPhase,
        autoDayNight: this.autoDayNight,
        viewId: this.driveMode ? this.driveView : NY_VIEW_PRESETS[this.viewIdx].id,
        waveLevel: this.waveLevel,
        nightFxMode: this.nightFxMode,
        snowglobe: this.snowglobe,
        driveMode: this.driveMode,
        driveView: this.driveView,
        driveState: { ...this.driveState },
        prologueActive: this.prologueActive,
        prologueElapsed: Number(this.prologueElapsed.toFixed(1)),
        finaleActive: this.finaleActive,
        finaleDrawerOpen: this.finaleDrawerOpen,
        finaleElapsed: Number(this.finaleElapsed.toFixed(1)),
        fpvMode: this.fpvMode,
        timeFrozen: this.timeFrozen,
        zeroGravity: this.zeroGravity,
        droneBudget: this.droneBudget,
        rollingFps: Math.round(this.rollingFps),
        wishCount: this.wishItems.length,
        lanternCount: this.lanterns.length,
        bottleCount: this.bottles.length,
        hiddenUnlocked: this.hiddenUnlocked,
        dday: getNyDDayInfo(Date.now()),
        driveWindow: getNyDriveWindowState(Date.now()),
      }),
    };
  }

  private applyViewPreset(idx: number): void {
    this.viewIdx = ((idx % NY_VIEW_PRESETS.length) + NY_VIEW_PRESETS.length) % NY_VIEW_PRESETS.length;
    const p = NY_VIEW_PRESETS[this.viewIdx];
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetCamY = p.camY;
    this.targetHorizonRatio = p.horizonRatio;
    this.targetFovMul = p.fovMul;
    this.targetZoom = p.zoom;
    this.syncBarLabels();
  }

  private bindControls(): void {
    window.addEventListener('resize', () => this.resize());

    const maybeSpawnSeaRipple = (cx: number, cy: number) => {
      const hY = this.driveMode ? this.viewH * (this.driveView === 'chase' ? 0.44 : 0.455) : this.getActiveHorizonY(this.viewH);
      const maxRippleY = this.driveMode ? this.viewH * (this.driveView === 'chase' ? 0.88 : 0.67) : this.viewH;
      if (cy < hY || cy > maxRippleY) return;
      const now = performance.now();
      if (now - this.lastRippleAt < 90) return;
      this.lastRippleAt = now;
      if (this.seaRipples.length >= 16) this.seaRipples.shift();
      const tint = this.finaleActive ? getBridgeStageLighting(this.finaleElapsed).tintHex : '#7AE3DB';
      this.seaRipples.push({
        xNorm: clamp01(cx / Math.max(1, this.viewW)),
        yNorm: clamp01((cy - hY) / Math.max(40, this.viewH - hY)),
        age: 0,
        maxAge: 1.9,
        color: tint,
      });
    };

    this.canvas?.addEventListener('pointerdown', (e) => {
      if (this.season !== 'ny2027') return;
      this.dragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragBaseYaw = this.targetYaw;
      this.dragBasePitch = this.targetPitch;
      maybeSpawnSeaRipple(e.clientX, e.clientY);
    });
    this.canvas?.addEventListener('wheel', (e) => {
      if (this.season !== 'ny2027' || this.driveMode) return;
      e.preventDefault();
      this.targetZoom = Math.max(0.76, Math.min(1.42, this.targetZoom - e.deltaY * 0.0007));
    }, { passive: false });
    window.addEventListener('pointermove', (e) => {
      if (this.season !== 'ny2027' || !this.dragging) return;
      const dx = e.clientX - this.dragStartX;
      const dy = e.clientY - this.dragStartY;
      this.targetYaw = Math.max(-0.34, Math.min(0.34, this.dragBaseYaw - dx * 0.0018));
      this.targetPitch = Math.max(-0.14, Math.min(0.24, this.dragBasePitch + dy * 0.0015));
      maybeSpawnSeaRipple(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.season !== 'ny2027') return;
      const moved = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
      if (moved < 8) {
        const hY = this.getActiveHorizonY(this.viewH);
        if (e.clientY >= hY) {
          maybeSpawnSeaRipple(e.clientX, e.clientY);
          this.audio.playPop(false);
        } else {
          const cols = [NY_PALETTE.sunriseGold, NY_PALETTE.aquaLight, NY_PALETTE.rose, NY_PALETTE.pureWhite, NY_PALETTE.crimsonRed];
          this.spawnBurst(e.clientX, e.clientY, cols[Math.floor(Math.random() * cols.length)], NY_PALETTE.ivory, 44, 'chrysanthemum', 1.05);
          this.audio.playPop(true);
        }
      }
    });

    const intercept = (id: string, handler: () => void) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('click', (e) => {
        if (this.season !== 'ny2027') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        handler();
      }, true);
    };

    intercept('btn-bg', () => {
      this.autoDayNight = false;
      const idx = NY_SKY_PHASES.findIndex(p => p.id === this.skyPhase);
      this.skyPhase = NY_SKY_PHASES[(idx + 1) % NY_SKY_PHASES.length].id;
      writeLs(NY_STORAGE_KEYS.sky, this.skyPhase);
      this.syncBarLabels();
      this.notify(`배경 시간대를 '${NY_SKY_PHASES.find(p => p.id === this.skyPhase)?.label}'로 바꿨어요.`);
    });

    intercept('btn-auto', () => {
      this.autoDayNight = !this.autoDayNight;
      if (this.autoDayNight) {
        this.skyPhase = resolveAutoSkyPhase(new Date().getHours() + new Date().getMinutes() / 60);
        try { window.localStorage.removeItem(NY_STORAGE_KEYS.sky); } catch {}
      }
      this.syncBarLabels();
      this.notify(`자동 낮밤 전환을 ${this.autoDayNight ? '켰어요.' : '껐어요.'}`);
    });

    intercept('btn-tree', () => {
      this.driveMode = false;
      const idx = NY_SCENES.findIndex(s => s.id === this.sceneId);
      const next = NY_SCENES[(idx + 1) % NY_SCENES.length];
      this.setScene(next.id);
    });

    intercept('btn-view', () => {
      if (this.driveMode) {
        const idx = NY_DRIVE_VIEWS.findIndex(v => v.id === this.driveView);
        const next = NY_DRIVE_VIEWS[(idx + 1) % NY_DRIVE_VIEWS.length];
        this.setDriveView(next.id);
        return;
      }
      this.applyViewPreset(this.viewIdx + 1);
      const p = NY_VIEW_PRESETS[this.viewIdx];
      this.notify(`시점을 '${p.label}'으로 바꿨어요.`);
    });

    intercept('btn-sleigh', () => this.setDriveMode(!this.driveMode));

    intercept('btn-snow', () => {
      this.waveLevel = (this.waveLevel + 1) % 3;
      this.syncBarLabels();
      this.notify(`파도 세기를 '${['잔잔', '보통', '거침'][this.waveLevel]}'으로 맞췄어요.`);
    });

    intercept('btn-deco', () => {
      const order: NyNightFxMode[] = ['default', 'cruise', 'meteors', 'boost'];
      const labels: Record<NyNightFxMode, string> = {
        default: '기본',
        cruise: '유람선 항해',
        meteors: '유성우',
        boost: '야경 강조',
      };
      this.nightFxMode = order[(order.indexOf(this.nightFxMode) + 1) % order.length];
      this.syncBarLabels();
      this.notify(`연출을 '${labels[this.nightFxMode]}'으로 바꿨어요.`);
    });

    intercept('btn-globe', () => {
      this.snowglobe = !this.snowglobe;
      document.body.classList.toggle('ny-globe', this.snowglobe);
      this.syncBarLabels();
      this.notify(`스노우볼 모드를 ${this.snowglobe ? '켰어요.' : '껐어요.'}`);
    });

    intercept('btn-wish', () => this.openWishModal());

    intercept('btn-finale', () => {
      if (this.finaleActive) this.stopFinale();
      else this.startFinale();
    });

    const syncNySlidersToAudio = () => {
      const vm = Number((document.getElementById('vol-music') as HTMLInputElement | null)?.value || 0) / 100;
      const vf = Number((document.getElementById('vol-fire') as HTMLInputElement | null)?.value || 0) / 100;
      const vw = Number((document.getElementById('vol-wind') as HTMLInputElement | null)?.value || 0) / 100;
      const vt = Number((document.getElementById('vol-train') as HTMLInputElement | null)?.value || 0) / 100;
      this.audio.setVolumes(vm, vf, vw, vt);
      this.syncBarLabels();
    };
    const interceptInput = (id: string, fn: () => void) => {
      document.getElementById(id)?.addEventListener('input', (e) => {
        if (this.season !== 'ny2027') return;
        e.stopImmediatePropagation();
        fn();
      }, true);
    };
    interceptInput('vol-music', syncNySlidersToAudio);
    interceptInput('vol-fire', syncNySlidersToAudio);
    interceptInput('vol-wind', syncNySlidersToAudio);
    interceptInput('vol-train', syncNySlidersToAudio);

    intercept('asmr-preset', () => {
      const set = (id: string, v: number) => {
        const el = document.getElementById(id) as HTMLInputElement | null;
        if (el) el.value = String(v);
      };
      set('vol-music', 52); set('vol-fire', 48); set('vol-wind', 26); set('vol-train', 38);
      this.audio.setVolumes(0.52, 0.48, 0.26, 0.38);
      this.syncBarLabels();
      this.notify('겨울 밤바다 사운드를 켰어요.');
    });
    intercept('asmr-mute-all', () => {
      ['vol-music', 'vol-fire', 'vol-wind', 'vol-train'].forEach((id) => {
        const el = document.getElementById(id) as HTMLInputElement | null;
        if (el) el.value = '0';
      });
      this.audio.setVolumes(0, 0, 0, 0);
      this.syncBarLabels();
      this.notify('모든 소리를 껐어요.');
    });
    document.querySelectorAll('#bgm-track-bar .bgm-pill').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (this.season !== 'ny2027') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const tr = Number((btn as HTMLElement).dataset.track || 0);
        this.audio.setTrack(tr);
        const vmEl = document.getElementById('vol-music') as HTMLInputElement | null;
        if (vmEl && Number(vmEl.value) <= 0) vmEl.value = '52';
        document.querySelectorAll('#bgm-track-bar .bgm-pill').forEach(b => b.classList.toggle('active', b === btn));
        this.syncBarLabels();
        this.notify(`'${btn.textContent || '사운드'}'를 재생해요.`);
      }, true);
    });
    intercept('btn-sfx-toggle', () => {
      this.audio.sfxEnabled = !this.audio.sfxEnabled;
      const b = document.getElementById('btn-sfx-toggle');
      if (b) {
        b.classList.toggle('active', this.audio.sfxEnabled);
        b.textContent = `🔔 타종·불꽃 효과음: ${this.audio.sfxEnabled ? 'ON' : 'OFF'}`;
      }
      if (this.audio.sfxEnabled) this.audio.playBell();
    });

    window.addEventListener('christmas:wish-deleted', (e) => {
      const d = (e as CustomEvent<{ id?: string; client_id?: string; text?: string }>).detail;
      if (!d) return;
      this.removeWishByIdentity(d.id, d.client_id, d.text);
    });
    window.addEventListener('ny2027:remote-wishes-synced', (e) => {
      const d = (e as CustomEvent<{
        wishes?: Array<Record<string, unknown>>;
        plazaWishes?: Array<Record<string, unknown>>;
      }>).detail;
      if (d?.wishes && Array.isArray(d.wishes)) {
        this.ingestPlazaWishes(d.wishes, true);
      }
      if (!d?.wishes || !Array.isArray(d.wishes)) return;
      const now = Date.now();
      const aliveIds = new Set(d.wishes.flatMap(w => [String(w.id || ''), String(w.client_id || '')]).filter(Boolean));
      const aliveTexts = new Set(d.wishes.map(w => String(w.content || '').replace(/^(?:🍾|🏮)\s*/u, '').trim()).filter(Boolean));
      const isAlive = (id?: string, text?: string, createdAt?: number, synced?: boolean) => {
        if (id && this.deletedWishIds.has(id)) return false;
        if (!id) return true;
        if (!id.startsWith('ny2027-')) return true;
        if (aliveIds.has(id)) return true;
        const normTxt = String(text || '').replace(/^(?:🍾|🏮)\s*/u, '').trim();
        if (normTxt && aliveTexts.has(normTxt) && !this.deletedWishIds.has(id)) return true;

        if (createdAt && now - createdAt < 20000 && !this.deletedWishIds.has(id)) return true;
        if (synced === false && createdAt && now - createdAt < 20000) return true;
        return false;
      };
      const prevWishCount = this.wishItems.length;
      const prevVisualCount = this.lanterns.length + this.bottles.length;
      const createdById = new Map(this.wishItems.map(w => [w.id, w.createdAt]));
      const syncedById = new Map(this.wishItems.map(w => [w.id, w.plazaSynced]));
      this.wishItems = this.wishItems.filter(w => isAlive(w.id, w.text, w.createdAt, w.plazaSynced));
      this.lanterns = this.lanterns.filter(ln => !ln.wishId || isAlive(ln.wishId, ln.text, createdById.get(ln.wishId), syncedById.get(ln.wishId)));
      this.bottles = this.bottles.filter(bt => !bt.wishId || isAlive(bt.wishId, bt.text, createdById.get(bt.wishId), syncedById.get(bt.wishId)));
      this.syncPlazaWishVisuals(this.plazaRemoteWishes);
      if (this.wishItems.length !== prevWishCount || this.lanterns.length + this.bottles.length !== prevVisualCount) {
        writeLs(NY_STORAGE_KEYS.wishes, JSON.stringify(this.wishItems));
        this.renderWishList();
      }
    });
    window.addEventListener('ny2027:plaza-feed-updated', (e) => {
      const d = (e as CustomEvent<{ feed?: Array<Record<string, unknown>> }>).detail;
      if (d?.feed && Array.isArray(d.feed)) {
        this.ingestPlazaWishes(d.feed, true);
      }
    });
    const preloadedFeed = (window as unknown as { __NY_PLAZA_FEED__?: Array<Record<string, unknown>> }).__NY_PLAZA_FEED__;
    if (Array.isArray(preloadedFeed) && preloadedFeed.length > 0) {
      this.ingestPlazaWishes(preloadedFeed, true);
    }

    document.getElementById('nyd-lights')?.addEventListener('click', () => {
      const order: Array<'low' | 'high' | 'off'> = ['low', 'high', 'off'];
      this.driveState.headlights = order[(order.indexOf(this.driveState.headlights) + 1) % order.length];
      this.syncDriveHud();
      this.notify(`전조등: ${this.driveState.headlights === 'low' ? '하향등' : this.driveState.headlights === 'high' ? '상향등' : '끔 (달빛 주행)'}`);
    });
    document.getElementById('nyd-hazard')?.addEventListener('click', () => {
      this.driveState.hazard = !this.driveState.hazard;
      this.syncDriveHud();
      this.notify(`비상등을 ${this.driveState.hazard ? '켰어요.' : '껐어요.'}`);
    });
    document.getElementById('nyd-wiper')?.addEventListener('click', () => {
      this.driveState.wiper = !this.driveState.wiper;
      this.syncDriveHud();
      this.notify(`와이퍼를 ${this.driveState.wiper ? '켰어요.' : '껐어요.'}`);
    });
    document.getElementById('nyd-radio')?.addEventListener('click', () => {
      this.driveState.radio = !this.driveState.radio;
      if (this.driveState.radio) {
        this.audio.setTrack(1);
        this.audio.setVolumes(0.45, Math.max(0.28, this.audio.seaVol), Math.max(0.22, this.audio.windVol), this.audio.ambientSfxVol);
      } else {
        this.audio.setVolumes(0, this.audio.seaVol, this.audio.windVol, this.audio.ambientSfxVol);
      }
      this.syncDriveHud();
      this.syncBarLabels();
      this.notify(`겨울 바다 라디오를 ${this.driveState.radio ? '켰어요.' : '껐어요.'}`);
    });
    this.syncDriveHud();
  }

  private setDriveView(id: NyDriveViewId): void {
    this.driveView = normalizeDriveViewId(id);
    const meta = NY_DRIVE_VIEWS.find(v => v.id === this.driveView) ?? NY_DRIVE_VIEWS[0];
    this.targetYaw = 0;
    this.targetPitch = this.driveView === 'chase' ? 0.04 : 0.02;
    this.syncDriveHud();
    this.syncBarLabels();
    this.notify(`시점을 '${meta.label}'으로 바꿨어요.`);
  }

  private syncDriveHud(): void {
    const lv = document.getElementById('nyd-lights-val');
    const lb = document.getElementById('nyd-lights');
    if (lv) lv.textContent = this.driveState.headlights === 'low' ? '하향' : this.driveState.headlights === 'high' ? '상향' : 'OFF';
    lb?.classList.toggle('active', this.driveState.headlights !== 'off');
    document.getElementById('nyd-hazard')?.classList.toggle('active', this.driveState.hazard);
    document.getElementById('nyd-hazard')?.classList.add('is-hazard');
    document.getElementById('nyd-wiper')?.classList.toggle('active', this.driveState.wiper);
    document.getElementById('nyd-radio')?.classList.toggle('active', this.driveState.radio);
  }

  private syncAsmrLabels(nyMode: boolean): void {
    const modal = document.getElementById('asmr-modal');
    if (!modal) return;
    const titleEl = modal.querySelector('div');
    const pills = Array.from(modal.querySelectorAll('#bgm-track-bar .bgm-pill'));
    const rowSpans = Array.from(modal.querySelectorAll('.asmr-grid-ls .asmr-row span'));
    if (!this.savedAsmrLabels) {
      this.savedAsmrLabels = {
        title: titleEl?.textContent || '',
        tracks: pills.map(p => p.textContent || ''),
        rows: rowSpans.map(s => s.textContent || ''),
      };
    }
    if (nyMode) {
      if (titleEl) titleEl.textContent = '🌊 2027 새해 밤바다 사운드 믹서';
      const nyTracks = ['겨울 파도', 'Lo-Fi 드라이브', '새벽 정적'];
      pills.forEach((p, i) => { if (nyTracks[i]) p.textContent = nyTracks[i]; });
      const nyRows = ['📻 Lo-Fi 앰비언트', '🌊 동해안 파도', '🌬️ 겨울 밤바람', '🔔 불꽃·타종 공명'];
      rowSpans.forEach((s, i) => { if (nyRows[i]) s.textContent = nyRows[i]; });
    } else {
      if (titleEl) titleEl.textContent = this.savedAsmrLabels.title;
      pills.forEach((p, i) => { if (this.savedAsmrLabels!.tracks[i]) p.textContent = this.savedAsmrLabels!.tracks[i]; });
      rowSpans.forEach((s, i) => { if (this.savedAsmrLabels!.rows[i]) s.textContent = this.savedAsmrLabels!.rows[i]; });
    }
  }

  private notify(msg: string): void {
    const el = document.getElementById('toast-msg');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    window.setTimeout(() => {
      if (el.textContent === msg) el.classList.remove('show');
    }, 2400);
  }

  private setBtn(id: string, txt?: string, val?: string): void {
    const el = document.getElementById(id);
    if (!el) return;
    const tEl = el.querySelector('.m-txt');
    const vEl = el.querySelector('.m-val');
    if (txt !== undefined && tEl) tEl.textContent = txt;
    if (val !== undefined && vEl) vEl.textContent = val;
  }

  private syncBarLabels(): void {
    if (this.season !== 'ny2027') return;
    const scene = NY_SCENES.find(s => s.id === this.sceneId) || NY_SCENES[0];
    const sky = NY_SKY_PHASES.find(p => p.id === this.skyPhase) || NY_SKY_PHASES[0];
    const fxLabels: Record<NyNightFxMode, string> = {
      default: '기본',
      cruise: '유람선',
      meteors: '유성우',
      boost: '강조',
    };
    this.setBtn('btn-bg', '배경', sky.label);
    this.setBtn('btn-auto', '자동낮밤', this.autoDayNight ? 'ON' : 'OFF');
    this.setBtn('btn-tree', '명소', scene.label);
    const activeDriveMeta = NY_DRIVE_VIEWS.find(v => v.id === this.driveView) ?? NY_DRIVE_VIEWS[0];
    this.setBtn('btn-view', '시점', this.driveMode ? activeDriveMeta.label : NY_VIEW_PRESETS[this.viewIdx].label);
    this.setBtn('btn-sleigh', '드라이빙', this.driveMode ? 'ON' : 'OFF');
    this.setBtn('btn-snow', '파도', ['잔잔', '보통', '거침'][this.waveLevel]);
    this.setBtn('btn-deco', '연출', fxLabels[this.nightFxMode]);
    this.setBtn('btn-globe', '스노우볼', this.snowglobe ? 'ON' : 'OFF');
    this.setBtn('btn-music', '사운드', this.audio.enabled ? 'ON' : '설정');
    this.setBtn('btn-wish', '소원등', '쓰기');
    this.setBtn('btn-share', '공유', '복사');
    this.setBtn('btn-snap', '캡쳐', '엽서');
    this.setBtn('btn-finale', '피날레', this.finaleActive ? '진행중' : '실행');
  }

  setSeason(mode: SeasonMode, announce = true): void {
    this.season = normalizeSeasonMode(mode);
    document.body.dataset.season = this.season;
    writeLs(NY_STORAGE_KEYS.season, this.season);

    if (this.switchBtn) {
      this.switchBtn.innerHTML = this.season === 'xmas' ? '🎆 2027 새해' : '🎄 크리스마스';
    }

    const merryEl = document.getElementById('merry');
    const hintEl = document.getElementById('finale-hint-sub');

    if (this.season === 'ny2027') {
      if (merryEl) {
        merryEl.textContent = 'HAPPY NEW YEAR';
        merryEl.classList.add('ny-dday-logo');
      }
      if (hintEl) hintEl.textContent = '드래그: 3D 시점 회전 · 빈 화면 터치: 불꽃 · 하단 명소: 1~5 전환';
      this.syncAsmrLabels(true);
      this.syncBarLabels();
      this.syncDriveHud();
      this.syncDateAndMerryFill(true);
      this.resize();
      this.lastTs = 0;
      if (!this.rafId) this.rafId = requestAnimationFrame((ts) => this.loop(ts));
      if (announce) this.notify('2027 새해 모드로 전환했어요.');
    } else {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      this.audio.silence();
      this.stopFinale(true);
      this.closeWishModal();
      this.syncAsmrLabels(false);
      document.body.classList.remove('ny-globe', 'ny-driving', 'ny-finale-active');
      this.savedXmasLabels.forEach(({ id, txt, val }) => this.setBtn(id, txt, val));
      if (merryEl) {
        merryEl.textContent = this.savedMerryText;
        merryEl.classList.remove('ny-dday-logo', 'is-done');
        merryEl.style.removeProperty('--fp');
      }
      if (hintEl) hintEl.textContent = '빈 화면 터치: 폭죽 · 캐릭터 터치: 인사 · 하단: 메뉴';
    }
    window.dispatchEvent(new CustomEvent('app:season-changed', { detail: { season: this.season } }));
  }

  setScene(id: NySceneId): void {
    this.sceneId = normalizeSceneId(id);
    this.driveMode = false;
    document.body.classList.remove('ny-driving');
    writeLs(NY_STORAGE_KEYS.scene, this.sceneId);
    const meta = NY_SCENES.find(s => s.id === this.sceneId)!;
    this.applyViewPreset(0);
    if (!this.autoDayNight) {
      this.skyPhase = meta.defaultSky;
    }
    this.syncBarLabels();
    this.notify(`${meta.label}으로 이동했어요.`);
  }

  setDriveMode(on: boolean): void {
    this.driveMode = on;
    document.body.classList.toggle('ny-driving', on);
    if (on) {
      this.setAct4Visible(false);
      for (let i = 0; i < this.pool.length; i++) this.pool[i].active = false;
      this.targetYaw = 0;
      this.targetPitch = 0.02;
      this.targetZoom = 1.0;
      const meta = NY_DRIVE_VIEWS.find(v => v.id === this.driveView) ?? NY_DRIVE_VIEWS[0];
      this.notify(`해안 드라이빙을 시작해요 · ${meta.label}`);
    }
    this.syncDriveHud();
    this.syncBarLabels();
  }

  startPrologue(initialElapsed = 0): void {
    this.finaleActive = false;
    this.finaleElapsed = 0;
    this.finaleDrawerOpen = false;
    this.prologueActive = true;
    this.prologueElapsed = Math.max(0, Math.min(NY_PRE_MIDNIGHT_SEC - 0.5, initialElapsed));
    this.lastCountdownBeep = -1;
    this.skyPhase = 'night';
    document.body.classList.remove('ny-finale-active', 'ny-finale-controls-open', 'menu-open', 'labels-on');
    document.body.classList.add('ny-prologue-active');
    this.finaleHudEl?.classList.remove('open');
    this.syncBarLabels();
    this.syncDateAndMerryFill(true);
    this.notify('새해 3분 전 카운트다운이 시작됐어요.');
  }

  stopPrologue(silent = false): void {
    this.prologueActive = false;
    this.prologueElapsed = 0;
    document.body.classList.remove('ny-prologue-active');
    if (this.finaleNarrationEl && !this.finaleActive) {
      this.finaleNarrationEl.textContent = '';
    }
    this.syncBarLabels();
    if (!silent) this.notify('카운트다운을 종료했어요.');
  }

  startFinale(initialElapsed = 0): void {
    const keepDriving = this.driveMode;
    this.prologueActive = false;
    this.prologueElapsed = 0;
    this.skyPhase = 'night';
    this.finaleActive = true;
    this.finaleElapsed = Math.max(0, Math.min(NY_FINALE_DURATION_SEC - 1, initialElapsed));
    this.finaleCueIndex = 0;
    this.finaleCycle = 0;
    this.timeFrozen = false;
    this.zeroGravity = false;
    this.fpvMode = 'beach';
    this.finaleDrawerOpen = false;
    this.lastCountdownBeep = -1;
    this.lastBellAct = -1;
    this.wishTrailJoinedAt.clear();
    document.body.classList.remove(
      'ny-prologue-active', 'finale-active', 'finale-hud-open',
      'ny-finale-controls-open', 'menu-open', 'labels-on'
    );
    if (!keepDriving) document.body.classList.remove('ny-driving');
    document.getElementById('finale-hud')?.classList.remove('open');
    document.getElementById('sound-modal')?.classList.remove('open');
    document.getElementById('plaza-panel')?.classList.remove('open');
    this.wishModalEl?.classList.remove('open');
    this.finaleHudEl?.classList.remove('open');
    this.finaleHudEl?.querySelector('#nyf-freeze')?.classList.remove('active');
    this.finaleHudEl?.querySelector('#nyf-zerog')?.classList.remove('active');
    this.finaleHudEl?.querySelector('#nyf-fpv')?.classList.remove('active');
    if (this.finaleHudEl) {
      const fz = this.finaleHudEl.querySelector('#nyf-freeze');
      if (fz) fz.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg><span>멈춤</span>';
      const fp = this.finaleHudEl.querySelector('#nyf-fpv');
      if (fp) fp.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg><span>해변</span>';
    }
    if (this.finaleRevealBtn) this.finaleRevealBtn.textContent = '쇼 컨트롤';
    document.body.classList.add('ny-finale-active', 'ny-finale-immersive');
    this.syncBarLabels();
    this.syncDateAndMerryFill(true);
    this.audio.playBell();
    if (keepDriving) {
      this.notify('차창 너머로 새해 불꽃이 펼쳐집니다.');
    }
  }

  jumpFinale(sec: number, silent = false): void {
    if (!this.finaleActive) this.startFinale(sec);
    this.finaleElapsed = Math.max(0, Math.min(NY_FINALE_DURATION_SEC - 0.5, sec));
    this.finaleCueIndex = 0;
    this.finaleCycle = Math.floor(this.finaleElapsed / 4.2);
    this.lastCountdownBeep = -1;
    this.lastBellAct = -1;
    if (!silent) {
      this.timeFrozen = false;
      const fz = this.finaleHudEl?.querySelector('#nyf-freeze');
      if (fz) {
        fz.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg><span>멈춤</span>';
        fz.classList.remove('active');
      }
    }
    const ph = resolveNyFinalePhase(this.finaleElapsed);
    if (ph.act === 4) {
      if (!silent) {
        this.spawnBurst(this.viewW * 0.36, this.viewH * 0.22, '#F4D35E', '#D8B4A0', 84, 'kamuro', 1.32);
        this.spawnBurst(this.viewW * 0.64, this.viewH * 0.22, '#F4D35E', '#FF8A3D', 84, 'kamuro', 1.32);
      }
      if (this.act4Enabled && !this.act4Failed) {
        void this.ensureAct4Engine();
      }
    } else {
      this.setAct4Visible(false);
      if (!silent) {
        if (ph.act === 1) {
          this.audio.playBell();
          this.spawnBurst(this.viewW * 0.24, this.viewH * 0.24, '#E63946', '#F4D35E', 92, 'peony', 1.32);
          this.spawnBurst(this.viewW * 0.54, this.viewH * 0.19, '#FF8A3D', '#FFF5D6', 96, 'kamuro', 1.38);
          this.spawnBurst(this.viewW * 0.78, this.viewH * 0.26, '#E63946', '#F4D35E', 84, 'peony', 1.24);
        } else if (ph.act === 2) {
          this.spawnBurst(this.viewW * 0.22, this.viewH * 0.24, '#FFF8EB', '#FFC4D6', 98, 'kamuro', 1.42);
          this.spawnBurst(this.viewW * 0.50, this.viewH * 0.18, '#FFC4D6', '#F4D35E', 112, 'kamuro', 1.54);
          this.spawnBurst(this.viewW * 0.78, this.viewH * 0.24, '#FFF8EB', '#F4D35E', 98, 'kamuro', 1.42);
        } else if (ph.act === 3) {
          this.spawnBurst(this.viewW * 0.26, this.viewH * 0.20, '#E63946', '#F4D35E', 108, 'kamuro', 1.50);
          this.spawnBurst(this.viewW * 0.50, this.viewH * 0.16, '#E63946', '#F4D35E', 120, 'kamuro', 1.62);
          this.spawnBurst(this.viewW * 0.74, this.viewH * 0.20, '#E63946', '#F4D35E', 108, 'kamuro', 1.50);
        }
      }
    }
    this.syncDateAndMerryFill(true);
    if (!silent) {
      this.notify(`${ph.label} 구간으로 이동했어요.`);
    }
  }

  private setAct4Visible(visible: boolean): void {
    const next = Boolean(visible && this.act4Engine && this.act4Engine.getBackend() !== 'canvas2d');
    if (this.act4Active === next && !next) {
      document.body.classList.remove('ny-act4-hybrid-active');
      return;
    }
    this.act4Active = next;
    this.act4Engine?.setVisible(next);
    document.body.classList.toggle('ny-act4-hybrid-active', next);
  }

  private setAct4HybridEnabled(enabled: boolean): void {
    this.act4Enabled = enabled;
    const btn = this.finaleHudEl?.querySelector('#nyf-hybrid3d');
    btn?.classList.toggle('active', enabled && !this.act4Failed);
    if (!enabled) {
      this.setAct4Visible(false);
      this.notify('4막 3D 드론쇼를 껐어요.');
      return;
    }
    this.act4Failed = false;
    if (this.finaleActive && resolveNyFinalePhase(this.finaleElapsed).act === 4) {
      void this.ensureAct4Engine();
    }
    this.notify('4막 3D 드론쇼를 켰어요.');
  }

  private ensureAct4Engine(): Promise<Act4HybridEngine | null> {
    if (this.act4Failed) return Promise.resolve(null);
    if (this.act4Engine) return Promise.resolve(this.act4Engine);
    if (this.act4Loading) return this.act4Loading;

    this.act4Loading = import('./act4HybridEngine.ts')
      .then(async (mod) => {
        const engine = new mod.Act4HybridEngine((_reason) => {
          this.act4Failed = true;
          this.setAct4Visible(false);
          this.finaleHudEl?.querySelector('#nyf-hybrid3d')?.classList.remove('active');
        });
        const ok = await engine.ensureInitialized(document.body);
        if (!ok || engine.getBackend() === 'canvas2d') {
          this.act4Failed = true;
          engine.dispose();
          this.finaleHudEl?.querySelector('#nyf-hybrid3d')?.classList.remove('active');
          return null;
        }
        engine.resize(this.viewW, this.viewH);
        this.act4Engine = engine;
        return engine;
      })
      .catch(() => {
        this.act4Failed = true;
        this.finaleHudEl?.querySelector('#nyf-hybrid3d')?.classList.remove('active');
        return null;
      })
      .finally(() => {
        this.act4Loading = null;
      });
    return this.act4Loading;
  }

  stopFinale(silent = false): void {
    this.finaleActive = false;
    this.finaleElapsed = 0;
    this.timeFrozen = false;
    this.zeroGravity = false;
    this.fpvMode = 'beach';
    this.finaleDrawerOpen = false;
    this.setAct4Visible(false);
    if (silent) this.smokeHalos.length = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      if (silent) p.active = false;
      else p.life = Math.min(p.life, 0.35);
    }
    document.body.classList.remove(
      'ny-finale-active', 'ny-finale-immersive', 'ny-finale-controls-open',
      'ny-act4-hybrid-active', 'finale-active', 'finale-hud-open'
    );
    document.getElementById('finale-hud')?.classList.remove('open');
    this.finaleHudEl?.classList.remove('open');
    this.syncBarLabels();
    if (!silent) this.notify('피날레를 종료했어요.');
  }

  private capturePostcard(): void {
    if (!this.canvas) return;
    const out = document.createElement('canvas');
    out.width = 1280;
    out.height = 800;
    const octx = out.getContext('2d');
    if (!octx) return;
    octx.drawImage(this.canvas, 0, 0, 1280, 800);
    const hybridCanvas = this.act4Active ? this.act4Engine?.getCanvas() : null;
    if (hybridCanvas) {
      this.act4Engine?.renderForCapture();
      octx.drawImage(hybridCanvas, 0, 0, 1280, 800);
    }
    octx.strokeStyle = rgbaFromHex(NY_PALETTE.sunriseGold, 0.85);
    octx.lineWidth = 8;
    octx.strokeRect(20, 20, 1240, 760);
    octx.fillStyle = 'rgba(5, 12, 31, 0.64)';
    octx.fillRect(24, 678, 1232, 98);
    octx.textAlign = 'center';
    octx.fillStyle = NY_PALETTE.sunriseGold;
    octx.font = '700 32px Georgia, serif';
    octx.fillText('HAPPY NEW YEAR 2027', 640, 722);
    const meta = NY_SCENES.find(s => s.id === this.sceneId)!;
    octx.fillStyle = NY_PALETTE.ivory;
    octx.font = '500 19px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
    octx.fillText(
      this.driveMode
        ? '조수석 새벽 해안 드라이빙 · 일출 07:47'
        : `${meta.label} · ${meta.subtitle}`,
      640,
      756
    );

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `happy-new-year-2027-${this.driveMode ? 'drive' : this.sceneId}.png`;
    a.click();
    this.notify('📸 2027 기념 엽서(1280×800)를 저장했습니다.');
  }

  private resize(): void {
    if (!this.canvas) return;
    this.isMobile = window.matchMedia('(max-width: 768px)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2.0);
    this.viewW = Math.max(1, window.innerWidth);
    this.viewH = Math.max(1, window.innerHeight);
    this.canvas.width = Math.floor(this.viewW * dpr);
    this.canvas.height = Math.floor(this.viewH * dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.viewH}px`;
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.act4Engine?.resize(this.viewW, this.viewH);
  }

  private syncDateAndMerryFill(force = false): void {
    const nowMs = Date.now();
    if (!force && nowMs - this.lastUiSyncMs < 400) return;
    this.lastUiSyncMs = nowMs;

    const now = new Date(nowMs);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayEl = document.getElementById('today-str');
    const clockEl = document.getElementById('clock-str');
    const ddayEl = document.getElementById('dday-pill');
    const merryEl = document.getElementById('merry');

    if (todayEl) todayEl.textContent = `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일 (${days[now.getDay()]})`;
    if (clockEl) clockEl.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const dday = getNyDDayInfo(nowMs);
    if (ddayEl && (dday.pillText !== this.lastDDayText || ddayEl.textContent !== dday.pillText)) {
      this.lastDDayText = dday.pillText;
      ddayEl.textContent = dday.pillText;
    }

    if (merryEl) {
      const fpPct = this.finaleActive
        ? Math.min(100, (this.finaleElapsed / NY_FINALE_DURATION_SEC) * 100)
        : dday.fillProgress * 100;
      merryEl.style.setProperty('--fp', `${fpPct.toFixed(1)}%`);
      merryEl.classList.toggle('is-done', fpPct >= 99.5);
    }

    if (this.autoDayNight && !this.finaleActive) {
      const autoPhase = resolveAutoSkyPhase(now.getHours() + now.getMinutes() / 60);
      if (autoPhase !== this.skyPhase) {
        this.skyPhase = autoPhase;
        this.syncBarLabels();
      }
    }

    if (this.season === 'ny2027' && !this.prologueActive && !this.finaleActive && !this.autoMidnightTriggered) {
      const offset = getPreMidnightAutoStartOffsetSec(nowMs);
      if (offset !== null) {
        this.autoMidnightTriggered = true;
        this.startPrologue(offset);
      }
    }

    if (this.prologueActive && this.finaleNarrationEl) {
      const pr = resolvePreMidnightEvent(this.prologueElapsed);
      const remP = Math.max(0, Math.ceil(pr.remainingSec));
      this.finaleNarrationEl.textContent = pr.countdownNum
        ? `${pr.countdownNum}`
        : `새해 카운트다운 T-${pad(Math.floor(remP / 60))}:${pad(remP % 60)} · ${pr.narration}`;
    } else if (this.finaleActive && this.finaleHudEl) {
      const ph = resolveNyFinalePhase(this.finaleElapsed);
      const act4Sc = ph.act === 4 ? resolveAct4Scene(this.finaleElapsed) : null;
      const lbl = this.finaleHudEl.querySelector('#nyf-phase-label');
      const cue = this.finaleHudEl.querySelector('#nyf-cue-label');
      const timeEl = this.finaleHudEl.querySelector('#nyf-time');
      const fill = this.finaleHudEl.querySelector('#nyf-prog-fill') as HTMLElement | null;
      const seekEl = this.finaleHudEl.querySelector('#nyf-seek') as HTMLInputElement | null;
      const dot = this.finaleHudEl.querySelector('#nyf-dot') as HTMLElement | null;
      const activeColor = act4Sc ? act4Sc.meta.accentHex : ph.sectionColor;
      if (dot) dot.style.background = activeColor;
      if (lbl) {
        lbl.textContent = act4Sc
          ? `4막 · Cut ${String(act4Sc.sceneIndex).padStart(2, '0')}/11 · ${act4Sc.meta.title}`
          : ph.label;
      }
      if (cue) cue.textContent = act4Sc ? act4Sc.meta.cue : ph.cue;
      if (timeEl) {
        const rem = Math.max(0, Math.ceil(NY_FINALE_DURATION_SEC - this.finaleElapsed));
        timeEl.textContent = `${pad(Math.floor(rem / 60))}:${pad(rem % 60)}`;
      }
      if (fill) {
        fill.style.width = `${(ph.progress * 100).toFixed(2)}%`;
        fill.style.background = activeColor;
      }
      if (seekEl) {
        seekEl.style.setProperty('--seek-col', activeColor);
        if (!this.isSeekingTimeline) {
          seekEl.value = this.finaleElapsed.toFixed(1);
        }
      }
      if (this.finaleNarrationEl) {
        this.finaleNarrationEl.textContent = act4Sc ? act4Sc.meta.narration : ph.narration;
      }
      this.finaleHudEl.querySelectorAll('.nyf-seg').forEach((seg) => {
        const isActive = Number((seg as HTMLElement).dataset.nyAct) === ph.act;
        seg.classList.toggle('active', isActive);
        seg.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
    }
  }

  private spawnParticle(
    ox: number, oy: number, vx: number, vy: number,
    color: string, size: number, maxLife: number, gravity: number, trail: boolean,
    vz = 0, shiftColor: string | null = null, delay = 0, drag = 0.962, strobe = false, crackle = false
  ): void {
    const p = this.pool[this.poolCursor];
    this.poolCursor = (this.poolCursor + 1) % this.pool.length;
    p.active = true;
    p.ox = ox; p.oy = oy;
    p.lx = 0; p.ly = 0; p.lz = 0;
    p.x = ox; p.y = oy;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.color = color; p.shiftColor = shiftColor; p.size = size;
    p.life = -delay; p.maxLife = maxLife; p.delay = delay;
    p.drag = drag; p.gravity = gravity;
    p.trail = trail; p.strobe = strobe; p.crackle = crackle;
    p.histX[0] = 0; p.histY[0] = 0; p.histZ[0] = 0;
    p.histCount = 1; p.histAccum = 0;
  }

  private pushSmokeHalo(x: number, y: number, color: string, maxR: number, maxAge = 2.6): void {
    if (this.smokeHalos.length > 18) this.smokeHalos.shift();
    this.smokeHalos.push({ x, y, r: 8, maxR, color, age: 0, maxAge });
  }

  private spawnBurst(
    cx: number, cy: number, color: string, secondary: string,
    count: number, kind: 'chrysanthemum' | 'kamuro' | 'peony' | 'vfan', scale: number
  ): void {
    const mobileScale = this.isMobile ? 0.65 : 1.0;
    const n = Math.max(24, Math.round(count * mobileScale));
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    if (kind === 'vfan') {
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const ang = -Math.PI * 0.84 + u * (Math.PI * 0.68);
        const spd = (205 + Math.random() * 140) * scale;
        const vz = (Math.random() - 0.5) * 90 * scale;
        this.spawnParticle(
          cx, cy, Math.cos(ang) * spd, Math.sin(ang) * spd,
          i % 3 === 0 ? secondary : color, 2.0 + Math.random() * 1.1,
          1.35 + Math.random() * 0.65, 165, true,
          vz, secondary, Math.abs(u - 0.5) * 0.14, 0.962, i % 5 === 0, false
        );
      }
      return;
    }

    this.pushSmokeHalo(cx, cy, color, Math.min(180, 118 * scale), 2.8);

    if (kind === 'kamuro') {
      const innerSparks = Math.floor(n * 0.22);
      for (let i = 0; i < n; i++) {
        const y = 1 - (i / Math.max(1, n - 1)) * 1.62;
        const cyDir = Math.max(-0.58, y);
        const r = Math.sqrt(Math.max(0, 1 - cyDir * cyDir));
        const theta = goldenAngle * i;
        const isInner = i < innerSparks;
        const spd = (isInner ? 185 : 328) * scale * (0.76 + Math.random() * 0.28);
        this.spawnParticle(
          cx, cy,
          Math.cos(theta) * r * spd,
          cyDir * spd - 28 * scale,
          isInner ? '#FFFDF4' : i % 3 === 0 ? '#FFF6D6' : color,
          isInner ? 2.45 : 2.25 + (i % 4 === 0 ? 0.50 : 0),
          (isInner ? 2.0 : 2.65) + Math.random() * 0.65,
          isInner ? 92 : 112,
          true,
          Math.sin(theta) * r * spd,
          secondary,
          isInner ? 0 : 0.03,
          isInner ? 0.954 : 0.958,
          i % 4 === 0,
          i % 13 === 0
        );
      }
      return;
    }

    if (kind === 'chrysanthemum') {
      const innerN = Math.floor(n * 0.36);
      const midN = Math.floor(n * 0.30);
      const outerN = n - innerN - midN;
      for (let i = 0; i < innerN; i++) {
        const y = 1 - (i / Math.max(1, innerN - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * i;
        const spd = 175 * scale * (0.92 + Math.random() * 0.14);
        this.spawnParticle(
          cx, cy, Math.cos(theta) * r * spd, y * spd,
          '#FFF8DC', 2.05, 1.85 + Math.random() * 0.35, 68, true,
          Math.sin(theta) * r * spd, color, 0, 0.964, i % 5 === 0, false
        );
      }
      for (let i = 0; i < midN; i++) {
        const y = 1 - (i / Math.max(1, midN - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * (i + innerN);
        const spd = 262 * scale * (0.90 + Math.random() * 0.14);
        this.spawnParticle(
          cx, cy, Math.cos(theta) * r * spd, y * spd,
          secondary, 2.2, 2.05 + Math.random() * 0.4, 76, true,
          Math.sin(theta) * r * spd, color, 0.04, 0.961, i % 6 === 0, i % 14 === 0
        );
      }
      for (let i = 0; i < outerN; i++) {
        const y = 1 - (i / Math.max(1, outerN - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * (i + innerN + midN);
        const spd = 348 * scale * (0.92 + Math.random() * 0.14);
        this.spawnParticle(
          cx, cy, Math.cos(theta) * r * spd, y * spd,
          color, 2.35, 2.30 + Math.random() * 0.48, 86, true,
          Math.sin(theta) * r * spd, secondary, 0.08, 0.958, i % 5 === 0, i % 9 === 0
        );
      }
      return;
    }

    for (let i = 0; i < n; i++) {
      const y = 1 - (i / Math.max(1, n - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const spd = 256 * scale * (0.84 + Math.random() * 0.26);
      this.spawnParticle(
        cx, cy, Math.cos(theta) * r * spd, y * spd,
        i % 4 === 0 ? secondary : color,
        2.15, 2.05 + Math.random() * 0.50, 76, true,
        Math.sin(theta) * r * spd, secondary, 0, 0.963, i % 6 === 0, i % 14 === 0
      );
    }
  }

  private loop(ts: number): void {
    if (this.season !== 'ny2027' || !this.ctx) return;
    if (!this.lastTs) this.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    this.elapsedClock += dt;

    this.yaw = lerp(this.yaw, this.targetYaw, dt * 6);
    this.pitch = lerp(this.pitch, this.targetPitch, dt * 6);
    this.camY = lerp(this.camY, this.targetCamY, dt * 5);
    this.horizonRatio = lerp(this.horizonRatio, this.targetHorizonRatio, dt * 5);
    this.fovMul = lerp(this.fovMul, this.targetFovMul, dt * 5);
    this.zoom = lerp(this.zoom, this.targetZoom, dt * 6);

    for (let i = 0; i < this.lanterns.length; i++) {
      const ln = this.lanterns[i];
      ln.yNorm -= ln.speed * dt;
      if (ln.yNorm < -0.10) {
        ln.yNorm = 0.86;
        ln.xNorm = 0.14 + Math.random() * 0.72;
      }
    }
    for (let i = 0; i < this.bottles.length; i++) {
      const bt = this.bottles[i];
      bt.xNorm += bt.speedX * dt;
      if (bt.xNorm > 0.92) { bt.xNorm = 0.92; bt.speedX = -Math.abs(bt.speedX); }
      if (bt.xNorm < 0.08) { bt.xNorm = 0.08; bt.speedX = Math.abs(bt.speedX); }
    }

    const instFps = 1 / dt;
    this.rollingFps = lerp(this.rollingFps, Math.min(90, instFps), 0.06);
    this.droneBudget = decideDroneBudget(this.rollingFps, this.isMobile).droneCount;

    for (let i = this.seaRipples.length - 1; i >= 0; i--) {
      this.seaRipples[i].age += dt;
      if (this.seaRipples[i].age >= this.seaRipples[i].maxAge) this.seaRipples.splice(i, 1);
    }

    if (this.driveMode && !this.timeFrozen) {
      const speedKmh = computeDriveSpeedKmh(this.elapsedClock);
      this.driveRoadSec += dt * (speedKmh / 65);
    }

    if (this.prologueActive && !this.timeFrozen) {
      this.prologueElapsed += dt;
      const pr = resolvePreMidnightEvent(this.prologueElapsed);
      if (pr.countdownNum !== null && pr.countdownNum !== this.lastCountdownBeep) {
        this.lastCountdownBeep = pr.countdownNum;
        this.audio.playPop(true);
      }
      if (this.prologueElapsed >= NY_PRE_MIDNIGHT_SEC) {
        this.startFinale(0);
      }
    } else if (this.finaleActive && !this.timeFrozen) {
      this.finaleElapsed += dt;
      const finPhase = resolveNyFinalePhase(this.finaleElapsed);
      this.lastBeatEnergy = sampleBeatEnergy(this.finaleElapsed, finPhase.act);

      if (finPhase.act === 1 && this.lastBellAct !== 1) {
        this.lastBellAct = 1;
        this.audio.playBell();
      }

      const act4Meta = finPhase.act === 4 ? resolveAct4Scene(this.finaleElapsed).meta : null;
      const shouldSpawn =
        finPhase.act === 1 ||
        finPhase.act === 2 ||
        finPhase.act === 3 ||
        finPhase.act === 5 ||
        (finPhase.act === 4 && (!this.act4Active || (act4Meta !== null && act4Meta.fireworkRate >= 0.45)));
      if (shouldSpawn) {
        const cycleLen = finPhase.act === 3 ? 3.2 : finPhase.act === 5 ? 6.4 : finPhase.act === 4 ? 5.2 : 4.2;
        const localT = this.finaleElapsed % cycleLen;
        const cyc = Math.floor(this.finaleElapsed / cycleLen);
        if (cyc !== this.finaleCycle) {
          this.finaleCycle = cyc;
          this.finaleCueIndex = 0;
        }
        while (
          this.finaleCueIndex < BUSAN_FIREWORK_COORDS.length &&
          localT >= BUSAN_FIREWORK_COORDS[this.finaleCueIndex].delay
        ) {
          const cue = BUSAN_FIREWORK_COORDS[this.finaleCueIndex++];
          const sx = this.viewW * (0.5 + cue.nx);
          const sy = this.viewH * cue.ny;
          let colA = cue.color;
          let colB = cue.secondary;
          let kind: 'chrysanthemum' | 'kamuro' | 'peony' | 'vfan' = cue.kind;
          let cntMul = 0.90;
          if (finPhase.act === 1) {
            colA = cue.delay < 2.2 ? '#E63946' : '#FF8A3D';
            colB = '#F4D35E';
            cntMul = 0.95;
          } else if (finPhase.act === 2) {
            colA = cue.delay % 1 < 0.5 ? '#FFF8EB' : '#FFC4D6';
            colB = '#F4D35E';
            kind = 'kamuro';
            cntMul = 1.05;
          } else if (finPhase.act === 3) {
            colA = '#E63946';
            colB = '#F4D35E';
            kind = cue.kind === 'vfan' ? 'vfan' : 'kamuro';
            cntMul = 1.24;
          } else if (finPhase.act === 4) {
            colA = act4Meta?.accentHex ?? '#FF2A3C';
            colB = act4Meta?.secondaryHex ?? '#FFD166';
            kind = 'kamuro';
            cntMul = 0.85;
          } else if (finPhase.act === 5) {
            colA = '#F4D35E';
            colB = '#D8B4A0';
            kind = 'kamuro';
            cntMul = 0.62;
          }
          this.spawnBurst(sx, sy, colA, colB, Math.round((kind === 'kamuro' ? 96 : 78) * cntMul), kind, cue.radius);
          this.audio.playPop(kind === 'peony');
        }
      }
      if (this.finaleElapsed >= NY_FINALE_DURATION_SEC) {
        this.stopFinale(true);
        this.setDriveMode(true);
        this.notify('불꽃쇼가 끝났어요. 해돋이까지 해안 드라이브를 이어가요.');
      }
    }

    if (!this.timeFrozen) {
      const zeroG = this.zeroGravity || (this.finaleActive && resolveNyFinalePhase(this.finaleElapsed).act === 5);
      const stepK = zeroG ? 0.22 : 1;
      for (let i = this.smokeHalos.length - 1; i >= 0; i--) {
        const sh = this.smokeHalos[i];
        sh.age += dt * (zeroG ? 0.4 : 1);
        sh.r = lerp(8, sh.maxR, Math.pow(clamp01(sh.age / sh.maxAge), 0.52));
        if (sh.age >= sh.maxAge) this.smokeHalos.splice(i, 1);
      }
      for (let i = 0; i < this.pool.length; i++) {
        const p = this.pool[i];
        if (!p.active) continue;
        p.life += dt * stepK;
        if (p.life < 0) continue;
        if (p.life >= p.maxLife) { p.active = false; continue; }

        const dragF = zeroG ? 0.996 : Math.pow(p.drag, dt * 60);
        p.vx *= dragF;
        p.vy *= dragF;
        p.vz *= dragF;
        if (!zeroG) {
          const prog = clamp01(p.life / Math.max(0.1, p.maxLife));
          const windX = Math.sin(this.elapsedClock * 0.42 + p.oy * 0.012) * (10 + prog * 18);
          p.vx += windX * dt;
          p.vy += p.gravity * (0.76 + prog * 0.44) * dt;
        }

        p.lx += p.vx * dt * (zeroG ? 0.25 : 1);
        p.ly += p.vy * dt * (zeroG ? 0.25 : 1);
        p.lz += p.vz * dt * (zeroG ? 0.25 : 1);

        const persp = 540 / Math.max(220, 540 - p.lz * 0.65);
        p.x = p.ox + p.lx * persp;
        p.y = p.oy + p.ly * persp;

        if (p.trail) {
          p.histAccum += dt;
          if (p.histAccum >= 0.018 || p.histCount === 0) {
            p.histAccum = 0;
            const limit = Math.min(p.histCount, MAX_TRAIL_PTS - 1);
            for (let k = limit; k > 0; k--) {
              p.histX[k] = p.histX[k - 1];
              p.histY[k] = p.histY[k - 1];
              p.histZ[k] = p.histZ[k - 1];
            }
            p.histX[0] = p.lx;
            p.histY[0] = p.ly;
            p.histZ[0] = p.lz;
            if (p.histCount < MAX_TRAIL_PTS) p.histCount++;
          }
        }
      }
    }

    this.audio.updateAmbient(this.driveMode, this.elapsedClock);

    const light = getSkyLightingFactor(this.skyPhase);
    const nightLights = this.nightFxMode === 'boost'
      ? Math.max(light.nightLights, 1.0)
      : light.nightLights;

    let fpvYaw = 0;
    let fpvPitch = 0;
    let fpvCamY = 0;
    let fpvZoom = 1;
    if (this.finaleActive && this.fpvMode === 'goat_fpv') {
      fpvYaw = Math.sin(this.finaleElapsed * 0.28) * 0.18;
      fpvPitch = -0.10 + Math.cos(this.finaleElapsed * 0.22) * 0.04;
      fpvCamY = -44;
      fpvZoom = 1.24;
    } else if (this.finaleActive && this.fpvMode === 'burst_360') {
      fpvPitch = -0.18;
      fpvCamY = 18;
      fpvZoom = 1.32;
    }
    const cam: Camera3D = {
      cx: this.viewW * 0.5,
      cy: this.viewH * this.horizonRatio,
      camX: 0,
      camY: this.camY + fpvCamY,
      camZ: 0,
      yaw: this.yaw + fpvYaw,
      pitch: this.pitch + fpvPitch,
      fov: Math.min(this.viewW, this.viewH) * (this.viewW < this.viewH ? 0.72 : 0.92) * this.fovMul,
      zoom: this.zoom * fpvZoom,
    };

    const drawWorld = () => {
      if (!this.ctx) return;
      if (this.driveMode) {
        this.renderPassengerDrive(this.ctx, this.viewW, this.viewH, light.dayLight, light.warmGlow, nightLights, cam);
      } else if (this.sceneId === 'east_coast') {
        this.renderEastCoast(this.ctx, this.viewW, this.viewH, cam, light, nightLights);
      } else if (this.sceneId === 'orangdae') {
        this.renderOrangdae(this.ctx, this.viewW, this.viewH, cam, light, nightLights);
      } else if (this.sceneId === 'ferris_wheel') {
        this.renderFerrisWheel(this.ctx, this.viewW, this.viewH, cam, light, nightLights);
      } else if (this.sceneId === 'lighthouse') {
        this.renderLighthouse(this.ctx, this.viewW, this.viewH, cam, light, nightLights);
      } else {
        this.renderBusanBridge(this.ctx, this.viewW, this.viewH, cam, light, nightLights);
      }

      if (!this.driveMode) {
        const activeHorizon = this.getActiveHorizonY(this.viewH);

        renderBayAtmosphereEffects(
          this.ctx, this.viewW, this.viewH, activeHorizon,
          this.nightFxMode, this.elapsedClock, nightLights, 'sky'
        );
        renderWishLanterns(this.ctx, this.viewW, this.viewH, this.lanterns, this.elapsedClock);
        renderWishBottles(this.ctx, this.viewW, this.viewH, activeHorizon, this.bottles, this.waveLevel, this.elapsedClock);
        renderInteractiveSeaRipples(this.ctx, this.viewW, this.viewH, activeHorizon, this.seaRipples);
        if (this.finaleActive) {
          const finPh = resolveNyFinalePhase(this.finaleElapsed);
          const orderedWishes = sortWishesForTrail(this.wishItems).slice(0, 4);
          const trailBadges: WishTrailBadge[] = orderedWishes.map((w) => {
            if (!this.wishTrailJoinedAt.has(w.id)) this.wishTrailJoinedAt.set(w.id, this.finaleElapsed);
            return {
              text: w.text,
              author: w.author,
              joinedAt: this.wishTrailJoinedAt.get(w.id) ?? this.finaleElapsed,
              isPrior: true,
            };
          });
          renderVertical3TierStage(
            this.ctx, this.viewW, this.viewH, activeHorizon, cam, finPh,
            this.finaleElapsed, this.droneBudget, this.lastBeatEnergy,
            this.zeroGravity || finPh.act === 4, trailBadges, this.sceneId
          );
          renderFinaleChoreography(this.ctx, this.viewW, this.viewH, activeHorizon, finPh, this.finaleElapsed, cam, this.sceneId);
        }
        this.renderParticles(this.ctx);
      }
    };

    if (this.snowglobe) {
      this.setAct4Visible(false);
      renderSnowglobeBackdrop(this.ctx, this.viewW, this.viewH);
      const gm = getSnowglobeMetrics(this.viewW, this.viewH);
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.arc(gm.cx, gm.cy, gm.r, 0, Math.PI * 2);
      this.ctx.clip();
      this.ctx.translate(gm.cx, gm.cy);
      const orbScale = Math.max(0.46, (gm.r * 1.64) / Math.min(this.viewW, this.viewH));
      this.ctx.scale(orbScale, orbScale);
      this.ctx.translate(-this.viewW * 0.5, -this.viewH * 0.5);
      drawWorld();
      this.ctx.restore();
      renderSnowglobeOpticsAndBase(this.ctx, this.viewW, this.viewH, this.globeFlakes, this.elapsedClock, this.yaw);
    } else {
      drawWorld();
      const canUseHybrid = this.finaleActive && !this.driveMode && this.act4Enabled && !this.act4Failed;
      if (canUseHybrid && this.finaleElapsed >= ACT4_WARMUP_START_SEC) {
        if (!this.act4Engine && !this.act4Loading) {
          void this.ensureAct4Engine();
        }
        const finPh = resolveNyFinalePhase(this.finaleElapsed);
        if (finPh.act === 4 && this.act4Engine && this.act4Engine.getBackend() !== 'canvas2d') {
          this.setAct4Visible(true);
          const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
          const hybridSec = mapNyAct4ToHybridSec(this.finaleElapsed);
          this.act4Engine.renderFrame(
            hybridSec,
            this.timeFrozen ? 0.001 : dt,
            this.rollingFps,
            this.lastBeatEnergy,
            reducedMotion
          );
        } else {
          this.setAct4Visible(false);
        }
      } else if (this.act4Active) {
        this.setAct4Visible(false);
      }
    }

    this.syncDateAndMerryFill();
    this.rafId = requestAnimationFrame((next) => this.loop(next));
  }

  private getActiveHorizonY(h: number): number {

    const baseOffset = this.sceneId === 'busan_bridge' ? 0.03 : this.sceneId === 'orangdae' ? -0.01 : -0.03;
    return h * Math.max(0.24, Math.min(0.76, this.horizonRatio + baseOffset));
  }

  private renderSkyAndSeaBase(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    horizonY: number,
    light: ReturnType<typeof getSkyLightingFactor>,
    warmTint = '#FFAE6D'
  ): void {
    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    if (this.skyPhase === 'day') {
      sky.addColorStop(0, '#1D67B5');
      sky.addColorStop(0.52, '#62AFE6');
      sky.addColorStop(0.84, '#B9DEF7');
      sky.addColorStop(1, '#E6F3FC');
    } else if (this.skyPhase === 'dawn') {
      sky.addColorStop(0, '#152C5E');
      sky.addColorStop(0.38, '#46679D');
      sky.addColorStop(0.72, '#CFA1A2');
      sky.addColorStop(0.90, '#F5CBA4');
      sky.addColorStop(1, '#FFE8BD');
    } else if (this.skyPhase === 'sunset') {
      sky.addColorStop(0, '#18244E');
      sky.addColorStop(0.42, '#6A4774');
      sky.addColorStop(0.74, '#D97262');
      sky.addColorStop(0.92, '#F7AD6E');
      sky.addColorStop(1, '#FFE08A');
    } else {
      sky.addColorStop(0, '#040916');
      sky.addColorStop(0.45, '#09152E');
      sky.addColorStop(0.82, '#13264A');
      sky.addColorStop(1, '#1E345A');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizonY + 2);

    const starVis = Math.max(0, 1 - light.dayLight * 1.4 - light.warmGlow * 0.45);
    if (starVis > 0.04) {
      for (let i = 0; i < this.stars.length; i++) {
        const s = this.stars[i];
        const a = starVis * (0.32 + 0.68 * Math.abs(Math.sin(this.elapsedClock * s.sp + s.tw)));
        ctx.fillStyle = `rgba(255,248,231,${a.toFixed(2)})`;
        ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
      }
    }

    const cloudDrift = (this.elapsedClock * 4.2) % (w * 0.35);
    const drawCloudBand = (cx: number, cy: number, cw: number, ch: number, col: string, alpha: number) => {
      ctx.save();
      ctx.fillStyle = rgbaFromHex(col, alpha);
      ctx.beginPath();
      ctx.moveTo(cx - cw * 0.5, cy + ch * 0.4);
      ctx.quadraticCurveTo(cx - cw * 0.34, cy - ch * 0.65, cx - cw * 0.08, cy - ch * 0.3);
      ctx.quadraticCurveTo(cx + cw * 0.14, cy - ch * 0.9, cx + cw * 0.36, cy - ch * 0.18);
      ctx.quadraticCurveTo(cx + cw * 0.54, cy + ch * 0.08, cx + cw * 0.5, cy + ch * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    const cloudCol = this.skyPhase === 'day' ? '#FFFFFF' : this.skyPhase === 'dawn' ? '#F3CCB8' : this.skyPhase === 'sunset' ? '#F29B7B' : '#25395E';
    const cloudAlpha = this.skyPhase === 'night' ? 0.22 : this.skyPhase === 'day' ? 0.42 : 0.34;
    drawCloudBand(w * 0.18 + cloudDrift * 0.22, horizonY * 0.68, w * 0.34, 34, cloudCol, cloudAlpha);
    drawCloudBand(w * 0.78 - cloudDrift * 0.18, horizonY * 0.72, w * 0.38, 30, cloudCol, cloudAlpha);
    drawCloudBand(w * 0.46 + cloudDrift * 0.12, horizonY * 0.84, w * 0.46, 22, this.skyPhase === 'night' ? '#1E3156' : '#FFF1DC', cloudAlpha * 0.6);

    if (light.sunElev > -0.1) {
      const sunX = w * 0.50 + this.yaw * 160;
      const sunY = horizonY - light.sunElev * (horizonY * 0.58);
      const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, w * 0.38);
      glow.addColorStop(0, rgbaFromHex('#FFFDF5', 0.96));
      glow.addColorStop(0.18, rgbaFromHex(warmTint, 0.58));
      glow.addColorStop(0.5, rgbaFromHex(warmTint, 0.18));
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, horizonY + 2);
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(sunX, sunY, 24 + (1 - light.dayLight) * 18, 0, Math.PI * 2);
      ctx.fill();
    }

    const sunColX = w * 0.50 + this.yaw * 160;
    renderTidalWaves(
      ctx, w, h, horizonY,
      this.skyPhase, light.dayLight, light.warmGlow,
      this.waveLevel, this.elapsedClock, sunColX, warmTint
    );
  }

  private renderBusanBridge(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    cam: Camera3D,
    light: ReturnType<typeof getSkyLightingFactor>,
    nightLights: number
  ): void {
    const horizonY = this.getActiveHorizonY(h);
    this.renderSkyAndSeaBase(ctx, w, h, horizonY, light, this.finaleActive ? '#FFAE6D' : '#FFE0A3');

    const { deckY, towerX, towerTopY, anchorX, halfSpan, sagY } = BUSAN_BRIDGE_CONSTANTS;
    const zPlane = 232;

    ctx.fillStyle = lerpHex('#0C182D', '#4A688A', light.dayLight * 0.65);
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 2);
    ctx.lineTo(0, horizonY - 34);
    ctx.quadraticCurveTo(w * 0.14, horizonY - 56, w * 0.28, horizonY - 8);
    ctx.quadraticCurveTo(w * 0.5, horizonY - 2, w * 0.68, horizonY - 12);
    ctx.quadraticCurveTo(w * 0.78, horizonY - 48, w * 0.92, horizonY - 26);
    ctx.lineTo(w, horizonY - 36);
    ctx.lineTo(w, horizonY + 2);
    ctx.closePath();
    ctx.fill();

    for (const b of BUSAN_SKYLINE) {
      const p0 = project3D({ x: b.x - b.w * 0.5, y: 28, z: b.z }, cam);
      const p1 = project3D({ x: b.x + b.w * 0.5, y: 28 - b.h, z: b.z }, cam);
      if (!p0 || !p1) continue;
      const bx = p0.x, by = p1.y, bw = Math.max(8, p1.x - p0.x), bh = Math.max(12, p0.y - p1.y);
      const bg = ctx.createLinearGradient(bx, by, bx + bw, by);
      bg.addColorStop(0, lerpHex('#0B172C', '#3F5B7E', light.dayLight * 0.72));
      bg.addColorStop(1, lerpHex('#172947', '#6784A8', light.dayLight * 0.72));
      ctx.fillStyle = bg;
      ctx.fillRect(bx, by, bw, bh);
      if (b.curve) {
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + bw * 0.5, by - 14, bx + bw, by + 6);
        ctx.closePath();
        ctx.fill();
      }
      if (nightLights > 0.1) {
        const rows = Math.min(24, Math.floor(bh / 7));
        const cols = Math.max(2, Math.floor(bw / 7));
        for (let r = 1; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const hash = (r * 13 + c * 7 + Math.abs(Math.floor(b.x))) % 5;
            if (hash < 2) {
              ctx.fillStyle = rgbaFromHex(hash === 0 ? '#FFE8A8' : '#BCE3FF', (0.48 + (hash * 0.12)) * nightLights);
              ctx.fillRect(bx + 2 + c * ((bw - 4) / cols), by + r * (bh / rows), Math.max(2, (bw / cols) * 0.56), 2.5);
            }
          }
        }
        ctx.fillStyle = rgbaFromHex('#8FE3FF', 0.88 * nightLights);
        ctx.fillRect(bx, by, bw, 2.2);
        const rg = ctx.createLinearGradient(bx, p0.y, bx, h * 0.90);
        rg.addColorStop(0, rgbaFromHex('#FFD89B', 0.18 * nightLights));
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(bx + 2, p0.y, bw - 4, h * 0.24);
      }
    }

    const stageLight = this.finaleActive ? getBridgeStageLighting(this.finaleElapsed) : null;
    if (this.finaleActive && stageLight && !stageLight.blackout) {
      const fColors = [stageLight.tintHex, stageLight.accentHex, stageLight.tintHex, stageLight.accentHex, stageLight.tintHex];
      for (let i = 0; i < fColors.length; i++) {
        const rx = w * (0.18 + i * 0.16) + Math.sin(this.elapsedClock * 1.4 + i) * 14;
        for (let row = 0; row < 12; row++) {
          const rt = row / 11;
          const ry = horizonY + 10 + rt * (h - horizonY) * 0.72;
          const rw = (28 + rt * 72 + Math.sin(this.elapsedClock * 2.6 + row + i) * 12);
          ctx.fillStyle = rgbaFromHex(fColors[i], (0.26 - rt * 0.20) * stageLight.deckLight);
          ctx.beginPath();
          ctx.ellipse(rx + Math.sin(this.elapsedClock * 1.8 + row * 0.7 + i) * 8, ry, rw, 3 + rt * 4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    for (const bt of BUSAN_BAY_BOATS) {
      const p = project3D(bt, cam);
      if (!p) continue;
      ctx.fillStyle = '#0F1A2E';
      ctx.fillRect(p.x - 14 * p.s, p.y - 3, 28 * p.s, 4.5);
      ctx.fillRect(p.x - 6 * p.s, p.y - 6, 12 * p.s, 3);
      if (nightLights > 0.1) {
        ctx.fillStyle = rgbaFromHex('#FFF1B8', nightLights);
        ctx.fillRect(p.x - 8 * p.s, p.y - 5, 3, 2);
        ctx.fillRect(p.x + 5 * p.s, p.y - 5, 3, 2);
        ctx.fillStyle = rgbaFromHex('#FFE9A3', 0.25 * nightLights);
        ctx.fillRect(p.x - 9 * p.s, p.y + 3, 18 * p.s, 2.5);
      }
    }

    renderBayAtmosphereEffects(ctx, w, h, horizonY, this.nightFxMode, this.elapsedClock, nightLights, 'sea');

    [-330, -280, -230, 230, 280, 330].forEach((px) => {
      const seg = projectClippedSegment3D({ x: px, y: deckY + 12, z: zPlane }, { x: px, y: 38, z: zPlane }, cam);
      if (!seg) return;
      const [pt, pb] = seg;
      ctx.fillStyle = lerpHex('#1A2742', '#94A3B8', light.dayLight * 0.7);
      ctx.fillRect(pt.x - 4 * pt.s, pt.y, 8 * pt.s, Math.max(4, pb.y - pt.y));
    });

    const bridgeEffLight = stageLight ? stageLight.deckLight * nightLights : nightLights;
    const ledBoost = this.nightFxMode === 'boost' ? 1.0 : this.finaleActive ? (stageLight?.blackout ? 0.16 : 0.96) : 0.78;
    const deckSegs = 28;
    const segStep = (halfSpan * 2) / deckSegs;
    for (let i = 0; i < deckSegs; i++) {
      const x0 = -halfSpan + i * segStep;
      const x1 = x0 + segStep;
      const topSeg = projectClippedSegment3D({ x: x0, y: deckY, z: zPlane }, { x: x1, y: deckY, z: zPlane }, cam);
      const botSeg = projectClippedSegment3D({ x: x0, y: deckY + 14, z: zPlane }, { x: x1, y: deckY + 14, z: zPlane }, cam);
      if (!topSeg || !botSeg) continue;
      const [t0, t1] = topSeg;
      const [b0, b1] = botSeg;

      ctx.fillStyle = lerpHex('#0D1426', '#475D78', light.dayLight * 0.68);
      ctx.beginPath();
      ctx.moveTo(t0.x, t0.y); ctx.lineTo(t1.x, t1.y);
      ctx.lineTo(b1.x, b1.y); ctx.lineTo(b0.x, b0.y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = bridgeEffLight > 0.12
        ? rgbaFromHex(stageLight ? stageLight.accentHex : '#CBD5E1', Math.min(1, 0.78 * bridgeEffLight * ledBoost))
        : '#232E45';
      ctx.lineWidth = 1.25;
      const midX = (x0 + x1) * 0.5;
      const mTop = projectClippedSegment3D({ x: x0, y: deckY, z: zPlane }, { x: midX, y: deckY + 14, z: zPlane }, cam);
      const mBot = projectClippedSegment3D({ x: midX, y: deckY + 14, z: zPlane }, { x: x1, y: deckY, z: zPlane }, cam);
      ctx.beginPath();
      if (mTop) { ctx.moveTo(mTop[0].x, mTop[0].y); ctx.lineTo(mTop[1].x, mTop[1].y); }
      if (mBot) { ctx.moveTo(mBot[0].x, mBot[0].y); ctx.lineTo(mBot[1].x, mBot[1].y); }
      ctx.stroke();

      if (bridgeEffLight > 0.1) {
        const waveT = (Math.sin(this.elapsedClock * 1.9 + i * 0.42) + 1) * 0.5;
        const ledCol = stageLight
          ? lerpHex(stageLight.tintHex, stageLight.accentHex, waveT)
          : this.nightFxMode === 'boost'
            ? lerpHex('#7AE3DB', '#F472B6', waveT)
            : lerpHex('#7AE3DB', '#C4B5FD', waveT);
        ctx.strokeStyle = rgbaFromHex(ledCol, Math.min(1, (0.72 + waveT * 0.28) * bridgeEffLight * (this.nightFxMode === 'boost' ? 1.2 : 1.0)));
        ctx.lineWidth = this.nightFxMode === 'boost' ? 3.2 : 2.3;
        ctx.beginPath(); ctx.moveTo(t0.x, t0.y); ctx.lineTo(t1.x, t1.y); ctx.stroke();
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.stroke();
      }
    }

    if (nightLights > 0.1) {
      ctx.fillStyle = rgbaFromHex('#FFE9A3', Math.min(1, 0.88 * nightLights));
      for (let x = -anchorX + 10; x <= anchorX - 10; x += 18) {
        const lp = project3D({ x, y: deckY - 6, z: zPlane }, cam);
        if (lp) ctx.fillRect(lp.x - 1.3, lp.y - 1.3, 2.6, 2.6);
      }
    }

    const carSpan = halfSpan * 1.9;
    const upperCars = 18;
    const lowerCars = 16;
    for (let i = 0; i < upperCars; i++) {
      const cx = halfSpan * 0.95 - (((this.elapsedClock * (42 + (i % 3) * 8) + i * (carSpan / upperCars)) % carSpan));
      const p = project3D({ x: cx, y: deckY - 1.8, z: zPlane }, cam);
      if (!p) continue;
      ctx.fillStyle = '#FFF9DB';
      ctx.fillRect(p.x - 2.4 * Math.min(1.5, p.s), p.y - 1.2, 4.4 * Math.min(1.5, p.s), 2.1);
      if (nightLights > 0.15) {
        ctx.fillStyle = 'rgba(255, 245, 194, 0.35)';
        ctx.fillRect(p.x - 9 * Math.min(1.4, p.s), p.y - 0.6, 7 * Math.min(1.4, p.s), 1.4);
      }
    }
    for (let i = 0; i < lowerCars; i++) {
      const cx = -halfSpan * 0.95 + (((this.elapsedClock * (34 + (i % 4) * 6) + i * (carSpan / lowerCars)) % carSpan));
      const p = project3D({ x: cx, y: deckY + 10.6, z: zPlane }, cam);
      if (!p) continue;
      ctx.fillStyle = '#FF5C8A';
      ctx.fillRect(p.x - 2.0 * Math.min(1.5, p.s), p.y - 1.0, 3.8 * Math.min(1.5, p.s), 2.0);
      if (nightLights > 0.15) {
        ctx.fillStyle = 'rgba(255, 92, 138, 0.32)';
        ctx.fillRect(p.x - 7 * Math.min(1.4, p.s), p.y - 0.5, 5.5 * Math.min(1.4, p.s), 1.2);
      }
    }

    const drawCatenary = (x0: number, x1: number, sag: number, y0: number, y1: number) => {
      const steps = 28;
      ctx.strokeStyle = nightLights > 0.1
        ? rgbaFromHex(this.nightFxMode === 'boost' ? '#7AE3DB' : '#EDE9FE', Math.min(1, 0.96 * nightLights))
        : '#94A3B8';
      ctx.lineWidth = this.nightFxMode === 'boost' ? 3.0 : 2.5;
      ctx.beginPath();
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const seg = projectClippedSegment3D(
          { x: lerp(x0, x1, t0), y: lerp(y0, y1, t0) + Math.sin(t0 * Math.PI) * sag, z: zPlane },
          { x: lerp(x0, x1, t1), y: lerp(y0, y1, t1) + Math.sin(t1 * Math.PI) * sag, z: zPlane },
          cam
        );
        if (seg) {
          ctx.moveTo(seg[0].x, seg[0].y);
          ctx.lineTo(seg[1].x, seg[1].y);
        }
      }
      ctx.stroke();

      ctx.strokeStyle = nightLights > 0.1 ? rgbaFromHex('#99E9F2', 0.50 * nightLights) : 'rgba(148,163,184,0.45)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const x = lerp(x0, x1, t);
        const cy = lerp(y0, y1, t) + Math.sin(t * Math.PI) * sag;
        const seg = projectClippedSegment3D({ x, y: cy, z: zPlane }, { x, y: deckY, z: zPlane }, cam);
        if (seg) {
          ctx.moveTo(seg[0].x, seg[0].y);
          ctx.lineTo(seg[1].x, seg[1].y);
        }
      }
      ctx.stroke();
    };
    drawCatenary(-anchorX, -towerX, 20, deckY - 4, towerTopY);
    drawCatenary(-towerX, towerX, sagY + 40, towerTopY, towerTopY);
    drawCatenary(towerX, anchorX, 20, towerTopY, deckY - 4);

    [-anchorX, anchorX].forEach((ax) => {
      const seg = projectClippedSegment3D({ x: ax, y: deckY - 12, z: zPlane }, { x: ax, y: 38, z: zPlane }, cam);
      if (!seg) return;
      const [top, bot] = seg;
      const wTop = 15 * top.s;
      const wBot = 32 * bot.s;
      const ag = ctx.createLinearGradient(bot.x - wBot, top.y, bot.x + wBot, bot.y);
      ag.addColorStop(0, lerpHex('#24324E', '#E2E8F0', light.dayLight * 0.78));
      ag.addColorStop(0.55, lerpHex('#334466', '#CBD5E1', light.dayLight * 0.78));
      ag.addColorStop(1, lerpHex('#1A253B', '#94A3B8', light.dayLight * 0.78));
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.moveTo(top.x - wTop, top.y);
      ctx.lineTo(top.x + wTop, top.y);
      ctx.lineTo(bot.x + wBot, bot.y);
      ctx.lineTo(bot.x - wBot, bot.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgbaFromHex('#E0F2FE', Math.max(0.24, 0.62 * nightLights));
      ctx.lineWidth = 1;
      for (let i = 1; i <= 5; i++) {
        const t = i / 6;
        const ry = lerp(top.y, bot.y, t);
        const hw = lerp(wTop, wBot, t);
        ctx.beginPath(); ctx.moveTo(top.x - hw, ry); ctx.lineTo(top.x + hw, ry); ctx.stroke();
      }
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(bot.x - wBot * 1.15, bot.y - 3, wBot * 2.3, 10);
      if (nightLights > 0.14) {
        const upCol = stageLight ? stageLight.accentHex : '#FFE6B0';
        const ug = ctx.createLinearGradient(bot.x, bot.y, bot.x, top.y - 68 * top.s);
        ug.addColorStop(0, rgbaFromHex(upCol, 0.26 * nightLights));
        ug.addColorStop(0.55, rgbaFromHex(stageLight ? stageLight.tintHex : '#7AE3DB', 0.11 * nightLights));
        ug.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = ug;
        ctx.beginPath();
        ctx.moveTo(bot.x - wBot * 0.72, bot.y);
        ctx.lineTo(bot.x + wBot * 0.72, bot.y);
        ctx.lineTo(top.x + wTop * 2.6, top.y - 68 * top.s);
        ctx.lineTo(top.x - wTop * 2.6, top.y - 68 * top.s);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });

    const beaconOn = Math.sin(this.elapsedClock * 3.1) > 0.2;
    [-towerX, towerX].forEach((tx) => {
      const segL = projectClippedSegment3D({ x: tx - 9.5, y: towerTopY, z: zPlane }, { x: tx - 13, y: 38, z: zPlane }, cam);
      const segR = projectClippedSegment3D({ x: tx + 9.5, y: towerTopY, z: zPlane }, { x: tx + 13, y: 38, z: zPlane }, cam);
      if (!segL || !segR) return;
      const [pTopL, pBotL] = segL;
      const [pTopR, pBotR] = segR;

      ctx.fillStyle = '#172236';
      ctx.fillRect(pBotL.x - 18, pBotL.y - 5, (pBotR.x - pBotL.x) + 36, 12);

      const towerEffLight = stageLight ? stageLight.towerLight * nightLights : nightLights;
      const drawLeg = (tp: { x: number; y: number; s: number }, bp: { x: number; y: number; s: number }) => {
        const tw = 3.8 * tp.s;
        const bw = 5.4 * bp.s;
        const lg = ctx.createLinearGradient(bp.x - bw, tp.y, bp.x + bw, bp.y);
        if (stageLight && stageLight.blackout) {
          lg.addColorStop(0, '#141B2D');
          lg.addColorStop(0.5, '#263047');
          lg.addColorStop(1, '#101626');
        } else {
          lg.addColorStop(0, lerpHex('#64748B', '#CBD5E1', light.dayLight));
          lg.addColorStop(0.45, lerpHex('#F8FAFC', '#FFFFFF', light.dayLight));
          lg.addColorStop(1, towerEffLight > 0.1 ? (stageLight ? stageLight.tintHex : (this.nightFxMode === 'boost' ? '#7AE3DB' : '#DDD6FE')) : '#94A3B8');
        }
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.moveTo(tp.x - tw, tp.y);
        ctx.lineTo(tp.x + tw, tp.y);
        ctx.lineTo(bp.x + bw, bp.y);
        ctx.lineTo(bp.x - bw, bp.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = stageLight?.blackout ? 'rgba(200,220,255,0.18)' : 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(tp.x - tw * 0.15, tp.y); ctx.lineTo(bp.x - bw * 0.15, bp.y); ctx.stroke();
      };
      drawLeg(pTopL, pBotL);
      drawLeg(pTopR, pBotR);

      [-60, -24, 2].forEach((barY, bIdx) => {
        const barSeg = projectClippedSegment3D({ x: tx - 9.8, y: barY, z: zPlane }, { x: tx + 9.8, y: barY, z: zPlane }, cam);
        if (!barSeg) return;
        const [l, r] = barSeg;
        const beamH = Math.max(2.6, (bIdx === 0 ? 4.4 : 3.2) * Math.min(1.5, l.s));
        const bg = ctx.createLinearGradient(l.x, l.y - beamH, l.x, l.y + beamH);
        if (stageLight?.blackout) {
          bg.addColorStop(0, '#1D273B');
          bg.addColorStop(0.5, '#2C3A54');
          bg.addColorStop(1, '#141C2C');
        } else {
          const baseTint = stageLight ? lerpHex('#CBD5E1', stageLight.accentHex, 0.38) : '#E2E8F0';
          bg.addColorStop(0, '#F8FAFC');
          bg.addColorStop(0.55, baseTint);
          bg.addColorStop(1, lerpHex('#475569', stageLight ? stageLight.tintHex : '#94A3B8', 0.35));
        }
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(l.x, l.y - beamH * 0.55);
        ctx.lineTo(r.x, r.y - beamH * 0.55);
        ctx.lineTo(r.x, r.y + beamH * 0.55);
        ctx.quadraticCurveTo((l.x + r.x) * 0.5, l.y + beamH * 0.08, l.x, l.y + beamH * 0.55);
        ctx.closePath();
        ctx.fill();
      });

      if (beaconOn || nightLights > 0.1) {
        [pTopL, pTopR].forEach((tp) => {
          const bg = ctx.createRadialGradient(tp.x, tp.y - 4, 0.5, tp.x, tp.y - 4, beaconOn ? 11 : 5);
          bg.addColorStop(0, beaconOn ? 'rgba(255, 82, 82, 1)' : 'rgba(255, 82, 82, 0.35)');
          bg.addColorStop(1, 'rgba(255, 82, 82, 0)');
          ctx.fillStyle = bg;
          ctx.beginPath(); ctx.arc(tp.x, tp.y - 4, beaconOn ? 11 : 5, 0, Math.PI * 2); ctx.fill();
        });
      }

      if (towerEffLight > 0.1) {
        const cx = (pBotL.x + pBotR.x) * 0.5;
        const refCol = stageLight ? stageLight.tintHex : this.nightFxMode === 'boost' ? '#F472B6' : '#E9D5FF';
        const refCol2 = stageLight ? stageLight.accentHex : '#7AE3DB';
        for (let row = 0; row < 12; row++) {
          const rt = row / 11;
          const ry = pBotL.y + 8 + rt * (h * 0.32);
          const rw = (26 + rt * 28) * (0.88 + 0.12 * Math.sin(this.elapsedClock * 2.1 + row));
          ctx.fillStyle = rgbaFromHex(row % 2 === 0 ? refCol : refCol2, Math.min(0.65, (0.30 - rt * 0.22) * towerEffLight * (this.nightFxMode === 'boost' ? 1.45 : 1.0)));
          ctx.beginPath();
          ctx.ellipse(cx + Math.sin(this.elapsedClock * 1.7 + row * 0.8) * 5, ry, rw, 2.5 + rt * 2.8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
  }

  private renderEastCoast(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    cam: Camera3D,
    light: ReturnType<typeof getSkyLightingFactor>,
    _nightLights: number
  ): void {
    const horizonY = this.getActiveHorizonY(h);
    this.renderSkyAndSeaBase(ctx, w, h, horizonY, light, '#FFE0A3');

    ctx.fillStyle = rgbaFromHex(this.skyPhase === 'night' ? '#132445' : '#A690A8', 0.42);
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 1);
    ctx.quadraticCurveTo(w * 0.18, horizonY - 22, w * 0.34, horizonY - 6);
    ctx.quadraticCurveTo(w * 0.52, horizonY - 12, w * 0.72, horizonY - 24);
    ctx.quadraticCurveTo(w * 0.88, horizonY - 16, w, horizonY - 10);
    ctx.lineTo(w, horizonY + 1);
    ctx.closePath();
    ctx.fill();

    renderBayAtmosphereEffects(ctx, w, h, horizonY, this.nightFxMode, this.elapsedClock, _nightLights, 'sea');

    const sandGrad = ctx.createLinearGradient(0, h * 0.76, 0, h);
    sandGrad.addColorStop(0, lerpHex('#2E2A36', '#7A6D67', Math.max(0.28, light.dayLight)));
    sandGrad.addColorStop(0.45, lerpHex('#332A2E', '#B4957A', Math.max(0.28, light.dayLight)));
    sandGrad.addColorStop(1, lerpHex('#201D24', '#8E735E', Math.max(0.28, light.dayLight)));
    ctx.fillStyle = sandGrad;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.83);
    ctx.quadraticCurveTo(w * 0.5, h * 0.77, w, h * 0.83);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    const tideY = computeWaveHeightAt(0.5, this.elapsedClock, this.waveLevel) * (6 + this.waveLevel * 5);
    for (let f = 0; f < 3; f++) {
      const off = f * 11 + tideY + Math.sin(this.elapsedClock * (1.2 + this.waveLevel * 0.8) + f * 2.1) * (4 + this.waveLevel * 4);
      ctx.strokeStyle = rgbaFromHex('#FFFFFF', (f === 0 ? 0.72 : 0.38 - f * 0.08) * (0.65 + this.waveLevel * 0.22));
      ctx.lineWidth = (f === 0 ? 4.5 : 2.6) + this.waveLevel * 1.1;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.825 + off);
      ctx.quadraticCurveTo(w * 0.5, h * 0.765 + off * 0.65, w, h * 0.825 - off * 0.35);
      ctx.stroke();
    }

    for (let i = EAST_COAST_BOULDERS.length - 1; i >= 0; i--) {
      const rk = EAST_COAST_BOULDERS[i];
      const p = project3D({ x: rk.x, y: rk.y, z: rk.z }, cam);
      if (!p) continue;
      const rw = rk.rx * p.s * 1.32;
      const rh = rk.ry * p.s * 1.28;
      if (i % 2 === 0 && rk.z > 88) {
        ctx.fillStyle = rgbaFromHex('#FFFFFF', 0.28 + 0.16 * Math.sin(this.elapsedClock * 2.3 + i));
        ctx.beginPath();
        ctx.ellipse(p.x + (rk.x < 0 ? -rw * 0.75 : rw * 0.75), p.y + rh * 0.35, rw * 0.55, rh * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = lerpHex('#1B2333', '#3E485A', Math.max(0.25, light.dayLight * 0.7) * rk.shade);
      ctx.beginPath();
      ctx.moveTo(p.x - rw, p.y + rh * 0.45);
      ctx.lineTo(p.x - rw * 0.62, p.y - rh * 0.72);
      ctx.lineTo(p.x + rw * 0.18, p.y - rh * 0.92);
      ctx.lineTo(p.x + rw, p.y + rh * 0.18);
      ctx.lineTo(p.x + rw * 0.45, p.y + rh * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = lerpHex('#334059', '#949399', Math.max(0.2, light.dayLight * 0.75 + light.warmGlow * 0.25) * rk.shade);
      ctx.beginPath();
      ctx.moveTo(p.x - rw * 0.62, p.y - rh * 0.72);
      ctx.lineTo(p.x + rw * 0.18, p.y - rh * 0.92);
      ctx.lineTo(p.x + rw * 0.35, p.y - rh * 0.12);
      ctx.lineTo(p.x - rw * 0.28, p.y + rh * 0.08);
      ctx.closePath();
      ctx.fill();
    }

    const nearL = project3D({ x: -19, y: 26, z: 48 }, cam);
    const nearR = project3D({ x: 19, y: 26, z: 48 }, cam);
    const farL = project3D({ x: -16, y: 24, z: 222 }, cam);
    const farR = project3D({ x: 16, y: 24, z: 222 }, cam);
    if (nearL && nearR && farL && farR) {
      const pg = ctx.createLinearGradient(0, farL.y, 0, nearL.y);
      pg.addColorStop(0, lerpHex('#4C5368', '#C5B8AC', Math.max(0.32, light.dayLight + light.warmGlow * 0.4)));
      pg.addColorStop(1, lerpHex('#2E3442', '#8D8682', Math.max(0.3, light.dayLight)));
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.moveTo(nearL.x, nearL.y);
      ctx.lineTo(nearR.x, nearR.y);
      ctx.lineTo(farR.x, farR.y);
      ctx.lineTo(farL.x, farL.y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,244,225,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(nearL.x, nearL.y); ctx.lineTo(farL.x, farL.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(nearR.x, nearR.y); ctx.lineTo(farR.x, farR.y); ctx.stroke();

      ctx.strokeStyle = 'rgba(15, 23, 42, 0.38)';
      ctx.lineWidth = 1.6;
      for (let z = 60; z < 218; z += 16) {
        const l = project3D({ x: -18.5, y: 25.6, z }, cam);
        const r = project3D({ x: 18.5, y: 25.6, z }, cam);
        if (l && r) {
          ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(r.x, r.y); ctx.stroke();
        }
      }
    }
  }

  private renderOrangdae(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    cam: Camera3D,
    light: ReturnType<typeof getSkyLightingFactor>,
    nightLights: number
  ): void {
    const horizonY = this.getActiveHorizonY(h);
    this.renderSkyAndSeaBase(ctx, w, h, horizonY, light, '#FFD166');

    const cliffRef = project3D({ x: 118, y: 34, z: 215 }, cam);
    if (cliffRef) {
      ctx.save();
      ctx.fillStyle = rgbaFromHex('#1A2B45', 0.34);
      for (let i = 0; i < 12; i++) {
        const rw = (96 - i * 4) * cliffRef.s + Math.sin(this.elapsedClock * 1.8 + i) * 14;
        ctx.fillRect(cliffRef.x - rw * 0.5, horizonY + 10 + i * 11, rw, 5);
      }
      ctx.restore();
    }

    renderBayAtmosphereEffects(ctx, w, h, horizonY, this.nightFxMode, this.elapsedClock, nightLights, 'sea');

    for (const rk of ORANGDAE_CLIFF_PEAKS) {
      const p = project3D({ x: rk.x, y: rk.y, z: rk.z }, cam);
      if (!p) continue;
      const rw = rk.rx * p.s * 1.12;
      const rh = rk.ry * p.s * 1.12;
      ctx.fillStyle = lerpHex('#151F30', '#334155', Math.max(0.2, light.dayLight * 0.6) * rk.shade);
      ctx.beginPath();
      ctx.moveTo(p.x - rw, p.y + rh * 0.55);
      ctx.lineTo(p.x - rw * 0.58, p.y - rh * 0.58);
      ctx.lineTo(p.x - rw * 0.12, p.y - rh * 0.96);
      ctx.lineTo(p.x + rw * 0.52, p.y - rh * 0.66);
      ctx.lineTo(p.x + rw, p.y + rh * 0.55);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = lerpHex('#2E3E56', '#74849C', Math.max(0.25, light.dayLight * 0.7 + light.warmGlow * 0.35) * rk.shade);
      ctx.beginPath();
      ctx.moveTo(p.x - rw * 0.85, p.y + rh * 0.48);
      ctx.lineTo(p.x - rw * 0.58, p.y - rh * 0.58);
      ctx.lineTo(p.x - rw * 0.12, p.y - rh * 0.96);
      ctx.lineTo(p.x - rw * 0.02, p.y + rh * 0.48);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = lerpHex('#233045', '#52617A', Math.max(0.22, light.dayLight * 0.6) * rk.shade);
      ctx.beginPath();
      ctx.moveTo(p.x - rw * 0.12, p.y - rh * 0.96);
      ctx.lineTo(p.x + rw * 0.24, p.y - rh * 0.22);
      ctx.lineTo(p.x + rw * 0.08, p.y + rh * 0.55);
      ctx.lineTo(p.x - rw * 0.04, p.y + rh * 0.48);
      ctx.closePath();
      ctx.fill();
    }

    const pav = project3D(ORANGDAE_PAVILION_BASE, cam);
    if (pav) {
      const s = pav.s;
      const pw = 48 * s;
      const ph = 28 * s;
      ctx.fillStyle = lerpHex('#2E3A4E', '#64748B', light.dayLight * 0.6);
      ctx.fillRect(pav.x - pw * 0.68, pav.y, pw * 2.15, 7 * s);
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pav.x + pw * 0.62, pav.y - 11 * s);
      ctx.lineTo(pav.x + pw * 1.45, pav.y - 11 * s);
      ctx.stroke();
      for (let i = 0; i <= 5; i++) {
        const bx = pav.x + pw * (0.62 + i * 0.165);
        ctx.beginPath(); ctx.moveTo(bx, pav.y); ctx.lineTo(bx, pav.y - 11 * s); ctx.stroke();
      }

      ctx.fillStyle = lerpHex('#243044', '#6E798A', light.dayLight * 0.65);
      ctx.fillRect(pav.x - pw * 0.48, pav.y - ph * 0.72, pw * 0.96, ph * 0.72);
      ctx.fillStyle = '#141B29';
      ctx.fillRect(pav.x - pw * 0.50, pav.y - ph * 0.72, 4 * s, ph * 0.72);
      ctx.fillRect(pav.x + pw * 0.46, pav.y - ph * 0.72, 4 * s, ph * 0.72);

      const winCol = rgbaFromHex('#FFE4A0', Math.max(0.55, nightLights));
      ctx.fillStyle = winCol;
      ctx.fillRect(pav.x - pw * 0.15, pav.y - ph * 0.54, pw * 0.30, ph * 0.34);
      ctx.strokeStyle = '#4A3828';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pav.x, pav.y - ph * 0.54); ctx.lineTo(pav.x, pav.y - ph * 0.20);
      ctx.moveTo(pav.x - pw * 0.15, pav.y - ph * 0.37); ctx.lineTo(pav.x + pw * 0.15, pav.y - ph * 0.37);
      ctx.stroke();

      ctx.fillStyle = lerpHex('#121B2B', '#2E3B52', light.dayLight * 0.5);
      ctx.beginPath();
      ctx.moveTo(pav.x - pw * 0.92, pav.y - ph * 0.80);
      ctx.quadraticCurveTo(pav.x - pw * 0.38, pav.y - ph * 0.88, pav.x, pav.y - ph * 1.38);
      ctx.quadraticCurveTo(pav.x + pw * 0.38, pav.y - ph * 0.88, pav.x + pw * 0.92, pav.y - ph * 0.80);
      ctx.quadraticCurveTo(pav.x + pw * 0.52, pav.y - ph * 0.62, pav.x, pav.y - ph * 0.66);
      ctx.quadraticCurveTo(pav.x - pw * 0.52, pav.y - ph * 0.62, pav.x - pw * 0.92, pav.y - ph * 0.80);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = rgbaFromHex('#FFD89B', 0.78);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pav.x - pw * 0.90, pav.y - ph * 0.80);
      ctx.quadraticCurveTo(pav.x - pw * 0.38, pav.y - ph * 0.88, pav.x, pav.y - ph * 1.38);
      ctx.stroke();
      ctx.fillStyle = '#FFD166';
      ctx.fillRect(pav.x - 1.8, pav.y - ph * 1.52, 3.6, 10 * s);
    }
  }

  private sampleWarmCarouselColor(phase: number): string {
    const n = FERRIS_WARM_PALETTE.length;
    const p = ((phase % n) + n) % n;
    const i0 = Math.floor(p);
    const i1 = (i0 + 1) % n;
    return lerpHex(FERRIS_WARM_PALETTE[i0], FERRIS_WARM_PALETTE[i1], p - i0);
  }

  private renderFerrisWheel(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    cam: Camera3D,
    light: ReturnType<typeof getSkyLightingFactor>,
    nightLights: number
  ): void {
    const horizonY = this.getActiveHorizonY(h);

    const skyTint = this.skyPhase === 'sunset' ? '#FBB01B' : this.skyPhase === 'dawn' ? '#F5CBA4' : '#E8D5B5';
    this.renderSkyAndSeaBase(ctx, w, h, horizonY, light, skyTint);

    if (this.skyPhase === 'sunset' || this.skyPhase === 'dawn') {
      const sg = ctx.createRadialGradient(w * 0.90, horizonY * 0.88, 12, w * 0.86, horizonY * 0.78, w * 0.56);
      sg.addColorStop(0, rgbaFromHex('#FFF3D1', 0.58));
      sg.addColorStop(0.38, rgbaFromHex('#FBB01B', 0.24));
      sg.addColorStop(1, 'rgba(255,220,160,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, 0, w, horizonY + 2);
    }

    renderBayAtmosphereEffects(ctx, w, h, horizonY, this.nightFxMode, this.elapsedClock, nightLights, 'sea');

    const warmLightK = this.skyPhase === 'day'
      ? 0.42
      : Math.max(0.72, nightLights, light.warmGlow * 0.92);
    const t = this.elapsedClock;

    const surfTop = h * 0.72;
    const beachY = h * 0.768;
    const beachGrad = ctx.createLinearGradient(0, surfTop, 0, h * 0.84);
    beachGrad.addColorStop(0, lerpHex('#405166', '#9BB1BD', Math.max(0.28, light.dayLight)));
    beachGrad.addColorStop(0.45, lerpHex('#4A423C', '#C7B49E', Math.max(0.26, light.dayLight * 0.92 + light.warmGlow * 0.35)));
    beachGrad.addColorStop(1, lerpHex('#312A27', '#9F8872', Math.max(0.24, light.dayLight * 0.85)));
    ctx.fillStyle = beachGrad;
    ctx.fillRect(0, surfTop, w, h * 0.14);

    for (let f = 0; f < 3; f++) {
      const fAmp = 2 + this.waveLevel * 2.5;
      const fy = surfTop + 4 + f * 9 + Math.sin(t * (1.2 + this.waveLevel * 0.35) + f * 1.9) * fAmp;
      ctx.strokeStyle = rgbaFromHex('#FFF9F0', (0.58 - f * 0.14) * Math.max(0.45, light.dayLight + 0.35));
      ctx.lineWidth = f === 0 ? 3.2 : 1.8;
      ctx.beginPath();
      ctx.moveTo(0, fy);
      for (let x = 0; x <= w; x += w / 16) {
        ctx.lineTo(x, fy + Math.sin(x * 0.015 + t * 1.4 + f) * 2.2);
      }
      ctx.stroke();
    }

    const { centerX, centerY, centerZ, spokes, gondolas, pierY } = FERRIS_WHEEL_CONSTANTS;
    const wc = project3D({ x: centerX, y: centerY, z: centerZ }, cam);
    const wheelYawShift = this.yaw * w * 0.14;
    const wCx = wc ? wc.x * 0.45 + w * 0.50 * 0.55 : w * 0.50 + wheelYawShift;
    const wCy = Math.max(h * 0.36, Math.min(h * 0.54, wc ? wc.y * 0.38 + h * 0.495 * 0.62 : h * 0.495));
    const baseR = Math.min(w * 0.25, h * 0.345) * Math.max(0.84, Math.min(1.22, this.zoom));
    const R = baseR;
    const rIn = R * 0.875;
    const rMid = R * 0.935;
    const deckY = Math.max(beachY + 10, wCy + R * 1.015);

    if (warmLightK > 0.25) {
      const refCol = this.sampleWarmCarouselColor(t * 0.28);
      const refGrad = ctx.createLinearGradient(0, horizonY, 0, beachY);
      refGrad.addColorStop(0, rgbaFromHex(refCol, 0.20 * warmLightK));
      refGrad.addColorStop(0.55, rgbaFromHex('#E8D5B5', 0.12 * warmLightK));
      refGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = refGrad;
      ctx.fillRect(wCx - R * 0.85, horizonY, R * 1.7, beachY - horizonY);
    }

    const deckGrad = ctx.createLinearGradient(0, deckY, 0, h);
    deckGrad.addColorStop(0, lerpHex('#332A24', '#7C6856', Math.max(0.28, light.dayLight * 0.85 + light.warmGlow * 0.35)));
    deckGrad.addColorStop(0.55, lerpHex('#28201C', '#6A5646', Math.max(0.24, light.dayLight * 0.8)));
    deckGrad.addColorStop(1, lerpHex('#1A1412', '#4D3C30', Math.max(0.2, light.dayLight * 0.72)));
    ctx.fillStyle = deckGrad;
    ctx.fillRect(0, deckY, w, h - deckY);

    ctx.strokeStyle = 'rgba(20, 14, 10, 0.24)';
    ctx.lineWidth = 1;
    for (let i = -18; i <= 18; i++) {
      const topX = w * 0.5 + i * (w * 0.036);
      const botX = w * 0.5 + i * (w * 0.068);
      ctx.beginPath();
      ctx.moveTo(topX, deckY);
      ctx.lineTo(botX, h);
      ctx.stroke();
    }
    for (let r = 1; r <= 6; r++) {
      const ry = deckY + Math.pow(r / 6, 1.35) * (h * 0.92 - deckY);
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(w, ry);
      ctx.stroke();
    }

    const drawPalm = (px: number, py: number, ps: number, lean: number) => {
      const trunkH = 62 * ps * (h / 720);
      const topX = px + lean * trunkH * 0.55;
      const topY = py - trunkH;
      ctx.strokeStyle = lerpHex('#2D231B', '#5C4B3B', Math.max(0.25, light.dayLight));
      ctx.lineWidth = Math.max(3, 6 * ps * (h / 720));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + lean * 12, py - trunkH * 0.55, topX, topY);
      ctx.stroke();
      const frondCol = lerpHex('#1F2D22', '#3F5239', Math.max(0.25, light.dayLight));
      ctx.fillStyle = frondCol;
      for (let i = 0; i < 8; i++) {
        const ang = -Math.PI * 0.95 + (i / 7) * Math.PI * 1.9 + Math.sin(t * 0.8 + px) * 0.03;
        const fl = (22 + (i % 2) * 8) * ps * (h / 720);
        const ex = topX + Math.cos(ang) * fl;
        const ey = topY + Math.sin(ang) * fl * 0.72 + Math.abs(Math.cos(ang)) * fl * 0.25;
        ctx.beginPath();
        ctx.moveTo(topX, topY);
        ctx.quadraticCurveTo((topX + ex) * 0.5, topY + Math.sin(ang) * fl * 0.35 - 5, ex, ey);
        ctx.quadraticCurveTo((topX + ex) * 0.5, topY + Math.sin(ang) * fl * 0.35 + 4, topX, topY);
        ctx.fill();
      }
    };

    const drawCarousel = (cx: number, cy: number, cw: number, ch: number, mini = false) => {
      const colAccent = this.sampleWarmCarouselColor(t * 0.32 + (mini ? 2.1 : 0));

      const glow = ctx.createRadialGradient(cx, cy - ch * 0.25, 4, cx, cy, cw * 0.85);
      glow.addColorStop(0, rgbaFromHex('#FBB01B', 0.34 * warmLightK));
      glow.addColorStop(0.55, rgbaFromHex('#E8D5B5', 0.14 * warmLightK));
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.ellipse(cx, cy + 4, cw * 0.85, ch * 0.32, 0, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#4A3A2F';
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw * 0.52, ch * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = lerpHex('#6A4D36', '#B38552', Math.max(0.4, warmLightK));
      ctx.fillRect(cx - cw * 0.28, cy - ch * 0.62, cw * 0.56, ch * 0.62);
      const horseCount = mini ? 5 : 8;
      for (let i = 0; i < horseCount; i++) {
        const ha = t * (mini ? 0.85 : 0.65) + (i * Math.PI * 2) / horseCount;
        const hx = cx + Math.cos(ha) * cw * 0.42;
        const hy = cy - ch * 0.22 + Math.sin(t * 2.2 + i * 1.1) * (ch * 0.08);
        ctx.strokeStyle = '#E8D5B5';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(hx, cy - ch * 0.62); ctx.lineTo(hx, cy); ctx.stroke();
        ctx.fillStyle = i % 2 === 0 ? '#F7F1EC' : '#E1A76E';
        ctx.beginPath(); ctx.ellipse(hx, hy, cw * 0.045, ch * 0.055, 0, 0, Math.PI * 2); ctx.fill();
      }

      const peakY = cy - ch * 1.12;
      const eaveY = cy - ch * 0.62;
      const stripes = mini ? 6 : 8;
      for (let i = 0; i < stripes; i++) {
        const lx = cx - cw * 0.56 + (cw * 1.12 * i) / stripes;
        const rx = cx - cw * 0.56 + (cw * 1.12 * (i + 1)) / stripes;
        ctx.fillStyle = i % 2 === 0 ? '#F7F1EC' : '#C89D76';
        ctx.beginPath();
        ctx.moveTo(cx, peakY);
        ctx.lineTo(lx, eaveY);
        ctx.lineTo(rx, eaveY);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = '#E8D5B5';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, peakY); ctx.lineTo(cx, peakY - ch * 0.16); ctx.stroke();

      const bulbs = mini ? 9 : 14;
      for (let i = 0; i < bulbs; i++) {
        const bx = cx - cw * 0.54 + (cw * 1.08 * i) / (bulbs - 1);
        const bc = this.sampleWarmCarouselColor(t * 1.1 + i * 0.45);
        ctx.fillStyle = bc;
        ctx.beginPath(); ctx.arc(bx, eaveY + 1, mini ? 1.8 : 2.3, 0, Math.PI * 2); ctx.fill();
        if (warmLightK > 0.35) {
          ctx.fillStyle = rgbaFromHex(colAccent, 0.36 * warmLightK);
          ctx.beginPath(); ctx.arc(bx, eaveY + 1, mini ? 4.5 : 5.8, 0, Math.PI * 2); ctx.fill();
        }
      }
    };

    const drawPirateShip = (cx: number, cy: number, sw: number, sh: number) => {
      const pivotY = cy - sh * 0.96;
      const swing = Math.sin(t * 1.15) * 0.44;

      ctx.strokeStyle = '#4B3A30';
      ctx.lineWidth = Math.max(4, sw * 0.048);
      ctx.beginPath();
      ctx.moveTo(cx - sw * 0.48, cy); ctx.lineTo(cx - sw * 0.06, pivotY);
      ctx.moveTo(cx + sw * 0.48, cy); ctx.lineTo(cx + sw * 0.06, pivotY);
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, pivotY);
      ctx.rotate(swing);
      ctx.strokeStyle = '#735843';
      ctx.lineWidth = Math.max(2, sw * 0.022);
      ctx.beginPath();
      ctx.moveTo(-sw * 0.04, 0); ctx.lineTo(-sw * 0.24, sh * 0.72);
      ctx.moveTo(sw * 0.04, 0); ctx.lineTo(sw * 0.24, sh * 0.72);
      ctx.stroke();
      const hullY = sh * 0.72;
      ctx.fillStyle = '#5A3A28';
      ctx.beginPath();
      ctx.moveTo(-sw * 0.46, hullY - sh * 0.14);
      ctx.quadraticCurveTo(-sw * 0.18, hullY + sh * 0.18, 0, hullY + sh * 0.14);
      ctx.quadraticCurveTo(sw * 0.18, hullY + sh * 0.18, sw * 0.46, hullY - sh * 0.14);
      ctx.quadraticCurveTo(0, hullY + sh * 0.02, -sw * 0.46, hullY - sh * 0.14);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = this.sampleWarmCarouselColor(t * 0.4 + 1.2);
      ctx.lineWidth = 2;
      ctx.stroke();

      for (let i = -3; i <= 3; i++) {
        ctx.fillStyle = '#FBB01B';
        ctx.beginPath();
        ctx.arc(i * sw * 0.11, hullY - Math.abs(i) * sh * 0.022, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.strokeStyle = '#6E5544';
      ctx.lineWidth = Math.max(4, sw * 0.048);
      ctx.beginPath();
      ctx.moveTo(cx - sw * 0.36, cy + 4); ctx.lineTo(cx, pivotY);
      ctx.moveTo(cx + sw * 0.36, cy + 4); ctx.lineTo(cx, pivotY);
      ctx.stroke();
      ctx.fillStyle = '#3B2D24';
      ctx.beginPath(); ctx.arc(cx, pivotY, sw * 0.055, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FBB01B';
      ctx.beginPath(); ctx.arc(cx, pivotY, sw * 0.022, 0, Math.PI * 2); ctx.fill();
    };

    const rideScale = Math.min(w / 1280, h / 720);

    for (const p of FERRIS_PALM_TREES) {
      drawPalm(w * p.nx + wheelYawShift * 0.25, h * p.ny, p.s, p.lean);
    }

    for (const k of FERRIS_BOARDWALK_SHOPS) {
      const kp = project3D({ x: k.x, y: pierY - 2, z: k.z }, cam);
      const sx = w * 0.5 + (k.x / 225) * w * 0.48 + wheelYawShift * 0.3;
      const sy = deckY + (k.z < 170 ? 22 : 12) * rideScale;
      const kw = (kp ? Math.max(28, k.w * kp.s * 1.15) : k.w * 2.2) * Math.min(1.15, Math.max(0.75, rideScale * 1.1));
      const kh = kw * (k.h / k.w) * 1.15;
      ctx.fillStyle = lerpHex('#3B2F28', k.bodyColor, Math.max(0.35, light.dayLight * 0.9 + light.warmGlow * 0.3));
      ctx.fillRect(sx - kw * 0.5, sy - kh, kw, kh);

      ctx.fillStyle = rgbaFromHex('#FDE6B8', 0.55 + 0.35 * warmLightK);
      ctx.fillRect(sx - kw * 0.36, sy - kh * 0.62, kw * 0.72, kh * 0.36);

      ctx.fillStyle = lerpHex('#243038', k.roofColor, Math.max(0.4, light.dayLight));
      ctx.beginPath();
      ctx.moveTo(sx - kw * 0.60, sy - kh);
      ctx.lineTo(sx, sy - kh * 1.48);
      ctx.lineTo(sx + kw * 0.60, sy - kh);
      ctx.closePath();
      ctx.fill();
      if (k.awningColor) {
        ctx.fillStyle = k.awningColor;
        ctx.fillRect(sx - kw * 0.52, sy - kh * 0.68, kw * 1.04, 4);
      }

      ctx.fillStyle = this.sampleWarmCarouselColor(t * 0.5 + k.x * 0.05);
      for (let b = 0; b < 4; b++) {
        ctx.beginPath();
        ctx.arc(sx - kw * 0.38 + b * kw * 0.25, sy - kh + 1, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const leftCarouselX = w * 0.135 + wheelYawShift * 0.35;
    const leftCarouselY = deckY + 34 * rideScale;
    drawCarousel(leftCarouselX, leftCarouselY, 152 * rideScale, 92 * rideScale, false);

    drawCarousel(w * 0.755 + wheelYawShift * 0.32, deckY + 22 * rideScale, 92 * rideScale, 58 * rideScale, true);
    drawPirateShip(w * 0.895 + wheelYawShift * 0.35, deckY + 34 * rideScale, 152 * rideScale, 134 * rideScale);

    const legCol = lerpHex('#4B4540', '#DED6CD', Math.max(0.35, light.dayLight * 0.85 + light.warmGlow * 0.3));
    const footSpread = R * 0.62;
    ctx.strokeStyle = lerpHex('#332E2B', '#A89F95', Math.max(0.35, light.dayLight * 0.85));
    ctx.lineWidth = Math.max(5, R * 0.042);
    ctx.beginPath();
    ctx.moveTo(wCx - footSpread * 0.90, deckY + 4); ctx.lineTo(wCx, wCy);
    ctx.moveTo(wCx + footSpread * 0.90, deckY + 4); ctx.lineTo(wCx, wCy);
    ctx.stroke();

    ctx.lineWidth = Math.max(2, R * 0.016);
    ctx.beginPath();
    ctx.moveTo(wCx - footSpread * 0.45, wCy + (deckY - wCy) * 0.55);
    ctx.lineTo(wCx + footSpread * 0.45, wCy + (deckY - wCy) * 0.55);
    ctx.stroke();

    const spin = t * 0.11;

    for (let i = 0; i < spokes; i++) {
      const a = spin + (i * Math.PI * 2) / spokes;
      const aNext = spin + ((i + 1) * Math.PI * 2) / spokes;
      const ox = wCx + Math.cos(a) * R;
      const oy = wCy + Math.sin(a) * R;
      const ix = wCx + Math.cos(a) * rIn;
      const iy = wCy + Math.sin(a) * rIn;
      const nx = wCx + Math.cos(aNext) * rIn;
      const ny = wCy + Math.sin(aNext) * rIn;

      const spokeCol = this.sampleWarmCarouselColor(t * 0.55 + i * 0.32);
      ctx.strokeStyle = lerpHex(legCol, spokeCol, warmLightK * 0.82);
      ctx.lineWidth = Math.max(1.4, R * 0.013);
      ctx.beginPath(); ctx.moveTo(wCx, wCy); ctx.lineTo(ox, oy); ctx.stroke();

      ctx.strokeStyle = rgbaFromHex('#E8D5B5', 0.48 + 0.25 * warmLightK);
      ctx.lineWidth = Math.max(0.9, R * 0.006);
      ctx.beginPath(); ctx.moveTo(ix, iy); ctx.lineTo(nx, ny); ctx.stroke();

      for (let d = 1; d <= 5; d++) {
        const dt = d * 0.18;
        const bx = wCx + Math.cos(a) * R * dt;
        const by = wCy + Math.sin(a) * R * dt;
        const bc = this.sampleWarmCarouselColor(t * 1.15 - d * 0.42 + i * 0.28);
        const twinkle = 0.72 + 0.28 * Math.sin(t * 3.1 + i * 0.9 + d * 1.3);
        ctx.fillStyle = bc;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(1.3, R * 0.011), 0, Math.PI * 2);
        ctx.fill();
        if (warmLightK > 0.32) {
          ctx.fillStyle = rgbaFromHex(bc, 0.26 * warmLightK * twinkle);
          ctx.beginPath();
          ctx.arc(bx, by, Math.max(3.5, R * 0.032), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const rimPrimary = this.sampleWarmCarouselColor(t * 0.35);
    const rimSecondary = this.sampleWarmCarouselColor(t * 0.35 + 1.8);
    const rimGrad = ctx.createLinearGradient(wCx - R, wCy - R, wCx + R, wCy + R);
    rimGrad.addColorStop(0, rimPrimary);
    rimGrad.addColorStop(0.5, '#F7F1EC');
    rimGrad.addColorStop(1, rimSecondary);
    ctx.strokeStyle = lerpHex('#D8CFC5', rimPrimary, warmLightK * 0.6);
    ctx.lineWidth = Math.max(3.2, R * 0.024);
    ctx.beginPath(); ctx.arc(wCx, wCy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = Math.max(2.0, R * 0.014);
    ctx.beginPath(); ctx.arc(wCx, wCy, rMid, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = rgbaFromHex('#E8D5B5', 0.78);
    ctx.lineWidth = Math.max(1.6, R * 0.011);
    ctx.beginPath(); ctx.arc(wCx, wCy, rIn, 0, Math.PI * 2); ctx.stroke();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 36; i++) {
      const a = spin + (i * Math.PI * 2) / 36;
      const bx = wCx + Math.cos(a) * R;
      const by = wCy + Math.sin(a) * R;
      const bc = this.sampleWarmCarouselColor(t * 0.9 + i * 0.25);
      const pulse = 0.65 + 0.35 * Math.sin(t * 2.4 + i * 0.6);
      ctx.fillStyle = rgbaFromHex(bc, 0.38 * warmLightK * pulse);
      ctx.beginPath(); ctx.arc(bx, by, Math.max(3.8, R * 0.036), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgbaFromHex('#FFF9EE', 0.85 * warmLightK * pulse);
      ctx.beginPath(); ctx.arc(bx, by, Math.max(1.4, R * 0.012), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    for (let i = 0; i < gondolas; i++) {
      const a = spin + (i * Math.PI * 2) / gondolas;
      const hx = wCx + Math.cos(a) * R;
      const hy = wCy + Math.sin(a) * R;
      const gw = Math.max(10, R * 0.11);
      const gh = Math.max(11, R * 0.115);

      ctx.strokeStyle = '#6B5D54';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx, hy + gh * 0.32); ctx.stroke();

      ctx.fillStyle = '#F7F1EC';
      drawRoundedRect(ctx, hx - gw * 0.5, hy + gh * 0.24, gw, gh * 0.30, 3); ctx.fill();
      ctx.fillStyle = '#4A3E36';
      drawRoundedRect(ctx, hx - gw * 0.45, hy + gh * 0.50, gw * 0.90, gh * 0.46, 3); ctx.fill();

      const winCol = this.sampleWarmCarouselColor(t * 0.4 + i * 0.35);
      ctx.fillStyle = rgbaFromHex(winCol, 0.72 + 0.25 * warmLightK);
      ctx.fillRect(hx - gw * 0.35, hy + gh * 0.48, gw * 0.70, gh * 0.26);
    }

    ctx.strokeStyle = legCol;
    ctx.lineWidth = Math.max(5.5, R * 0.046);
    ctx.beginPath();
    ctx.moveTo(wCx - footSpread * 0.72, deckY + 12); ctx.lineTo(wCx, wCy);
    ctx.moveTo(wCx + footSpread * 0.72, deckY + 12); ctx.lineTo(wCx, wCy);
    ctx.stroke();

    const hubCol = this.sampleWarmCarouselColor(t * 0.42);
    const hubGlow = ctx.createRadialGradient(wCx, wCy, 2, wCx, wCy, R * 0.16);
    hubGlow.addColorStop(0, rgbaFromHex('#FFF9EE', 0.95));
    hubGlow.addColorStop(0.45, rgbaFromHex(hubCol, 0.58 * warmLightK));
    hubGlow.addColorStop(1, 'rgba(251,176,27,0)');
    ctx.fillStyle = hubGlow;
    ctx.beginPath(); ctx.arc(wCx, wCy, R * 0.16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = lerpHex('#6B5E53', '#E8D5B5', Math.max(0.4, light.dayLight));
    ctx.beginPath(); ctx.arc(wCx, wCy, R * 0.085, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = hubCol;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    const stW = R * 0.86;
    const stH = Math.max(18, R * 0.16);
    ctx.fillStyle = '#3F342E';
    ctx.fillRect(wCx - stW * 0.5, deckY - stH * 0.2, stW, stH * 0.72);
    ctx.fillStyle = '#E8D5B5';
    ctx.fillRect(wCx - stW * 0.52, deckY - stH * 0.25, stW * 1.04, 4);
    ctx.fillStyle = rgbaFromHex('#FBB01B', 0.55 * warmLightK);
    ctx.fillRect(wCx - stW * 0.42, deckY - stH * 0.04, stW * 0.84, stH * 0.34);

    const lampCount = 9;
    for (let i = 0; i < lampCount; i++) {
      const lx = w * (0.08 + i * (0.84 / (lampCount - 1)));
      const ly = deckY + (i % 2 === 0 ? 34 : 26) * rideScale;
      const lh = (i % 2 === 0 ? 34 : 28) * rideScale;
      ctx.strokeStyle = '#2B2520';
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx, ly - lh); ctx.stroke();
      const lg = ctx.createRadialGradient(lx, ly - lh, 1, lx, ly - lh, 15 * rideScale);
      lg.addColorStop(0, '#FFFDF2');
      lg.addColorStop(0.35, rgbaFromHex('#FBB01B', 0.65 * warmLightK));
      lg.addColorStop(1, 'rgba(251,176,27,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(lx, ly - lh, 15 * rideScale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFF9E8';
      ctx.beginPath(); ctx.arc(lx, ly - lh, 3.2 * Math.max(0.7, rideScale), 0, Math.PI * 2); ctx.fill();
    }

    for (let i = 0; i < 14; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const px = ((i * 97 + t * dir * (4 + (i % 3) * 2.5)) % (w + 40) + (w + 40)) % (w + 40) - 20;
      const py = deckY + 24 * rideScale + (i % 4) * 9 * rideScale;
      const ph = (11 + (i % 3) * 2) * Math.max(0.75, rideScale);
      ctx.fillStyle = 'rgba(24, 18, 16, 0.72)';
      ctx.fillRect(px - 2, py - ph, 4, ph * 0.72);
      ctx.beginPath(); ctx.arc(px, py - ph - 2, 2.2, 0, Math.PI * 2); ctx.fill();
    }

    const railTop = h * 0.915;
    ctx.fillStyle = '#33271F';
    ctx.fillRect(0, railTop, w, 6);
    ctx.fillRect(0, railTop + 14, w, 5);
    const posts = Math.floor(w / 46);
    for (let i = 0; i <= posts; i++) {
      const px = (i / posts) * w;
      ctx.fillStyle = '#2B2018';
      ctx.fillRect(px - 3, railTop - 1, 6, h - railTop + 2);
    }
  }

  private renderLighthouse(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    cam: Camera3D,
    light: ReturnType<typeof getSkyLightingFactor>,
    nightLights: number
  ): void {
    const horizonY = this.getActiveHorizonY(h);
    this.renderSkyAndSeaBase(ctx, w, h, horizonY, light, '#FFD88A');

    renderBayAtmosphereEffects(ctx, w, h, horizonY, this.nightFxMode, this.elapsedClock, nightLights, 'sea');

    const { towerX, towerZ, baseY, deckY, lanternTopY, radius, balconyRadius, railingPosts } = LIGHTHOUSE_CONSTANTS;

    const anchor = project3D({ x: towerX, y: baseY, z: towerZ }, cam);
    if (!anchor) return;
    const u = Math.max(0.55, Math.min(2.2, anchor.s));
    const ax = anchor.x;
    const ay = Math.max(h * 0.56, Math.min(h * 0.98, anchor.y));

    const towerH = (baseY - deckY) * u * 1.18;
    const lanH = (deckY - lanternTopY) * u * 1.12;
    const rBot = radius * u * 1.18;
    const rTop = radius * u * 1.04;
    const rBalc = balconyRadius * u * 1.08;
    const dY = ay - towerH;
    const lTopY = dY - lanH;

    ctx.save();

    const deckOx = ax + 24 * u;
    const deckOy = ay + 6 * u;
    const deckRx = 112 * u;
    const deckRy = 34 * u;
    ctx.fillStyle = lerpHex('#334155', '#64748B', Math.max(0.28, light.dayLight));
    ctx.beginPath();
    ctx.ellipse(deckOx, deckOy + 16 * u, deckRx, deckRy, 0, 0, Math.PI * 2);
    ctx.fill();
    const dg = ctx.createLinearGradient(deckOx - deckRx, deckOy, deckOx + deckRx, deckOy);
    dg.addColorStop(0, lerpHex('#475569', '#94A3B8', light.dayLight));
    dg.addColorStop(1, lerpHex('#64748B', '#E2E8F0', light.dayLight));
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.ellipse(deckOx, deckOy, deckRx, deckRy, 0, 0, Math.PI * 2);
    ctx.fill();

    const deckRailH = 26 * u;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = Math.max(2, 2.8 * u);
    ctx.beginPath();
    ctx.ellipse(deckOx, deckOy - deckRailH, deckRx * 0.96, deckRy * 0.96, 0, -Math.PI * 0.58, Math.PI * 0.14);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.2, 1.6 * u);
    for (let i = 0; i < 12; i++) {
      const a = lerp(-Math.PI * 0.55, Math.PI * 0.12, i / 11);
      const bx = deckOx + Math.cos(a) * deckRx * 0.96;
      const by = deckOy + Math.sin(a) * deckRy * 0.96;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - deckRailH); ctx.stroke();
    }
    const pillarX = deckOx + Math.cos(0.12) * deckRx * 0.96;
    const pillarY = deckOy + Math.sin(0.12) * deckRy * 0.96;
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(pillarX - 7 * u, pillarY - deckRailH - 4 * u, 14 * u, deckRailH + 8 * u);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(pillarX - 7 * u, pillarY - deckRailH - 4 * u, 14 * u, deckRailH + 8 * u);

    if (nightLights > 0.12 || this.skyPhase === 'dawn') {
      const beamAlpha = Math.max(0.16, nightLights * 0.36) * (0.76 + 0.24 * Math.sin(this.elapsedClock * 1.4));
      const bg = ctx.createLinearGradient(ax, lTopY + lanH * 0.5, w, lTopY + lanH * 0.5 + 32);
      bg.addColorStop(0, rgbaFromHex('#FFF5C2', beamAlpha));
      bg.addColorStop(1, 'rgba(255,245,194,0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.moveTo(ax, lTopY + lanH * 0.35);
      ctx.lineTo(w, lTopY - 52 * u);
      ctx.lineTo(w, lTopY + 122 * u);
      ctx.closePath();
      ctx.fill();
    }

    const towerGrad = ctx.createLinearGradient(ax - rBot, 0, ax + rBot, 0);
    towerGrad.addColorStop(0, lerpHex('#4B5F7A', '#839AB5', light.dayLight));
    towerGrad.addColorStop(0.55, lerpHex('#CBD5E1', '#F8FAFC', light.dayLight));
    towerGrad.addColorStop(1, '#FFF9EB');
    ctx.fillStyle = towerGrad;
    ctx.beginPath();
    ctx.moveTo(ax - rBot, ay + 4 * u);
    ctx.lineTo(ax - rTop, dY);
    ctx.lineTo(ax + rTop, dY);
    ctx.lineTo(ax + rBot, ay + 4 * u);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#1E293B';
    ctx.fillRect(ax + rBot * 0.32, dY + towerH * 0.38, rBot * 0.16, rBot * 0.28);

    ctx.fillStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.ellipse(ax, dY + 4 * u, rBalc, 13 * u, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.ellipse(ax, dY, rBalc, 12 * u, 0, 0, Math.PI * 2);
    ctx.fill();

    const railH = 21 * u;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = Math.max(1.8, 2.2 * u);
    ctx.beginPath();
    ctx.ellipse(ax, dY - railH, rBalc * 0.96, 10 * u, 0, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < railingPosts; i++) {
      const a = (i * Math.PI * 2) / railingPosts;
      if (Math.sin(a) < -0.1) continue;
      const rx = ax + Math.cos(a) * rBalc * 0.96;
      const ry = dY + Math.sin(a) * 10 * u;
      ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx, ry - railH); ctx.stroke();
    }

    const lanR = rTop * 0.78;
    const glassGrad = ctx.createLinearGradient(ax - lanR, lTopY, ax + lanR, lTopY);
    glassGrad.addColorStop(0, 'rgba(71, 105, 148, 0.55)');
    glassGrad.addColorStop(0.6, 'rgba(186, 230, 253, 0.42)');
    glassGrad.addColorStop(1, 'rgba(255, 244, 214, 0.58)');
    ctx.fillStyle = glassGrad;
    ctx.fillRect(ax - lanR, lTopY, lanR * 2, lanH + 2 * u);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = Math.max(1.6, 2 * u);
    ctx.strokeRect(ax - lanR, lTopY, lanR * 2, lanH + 2 * u);
    for (let m = -2; m <= 2; m++) {
      ctx.beginPath();
      ctx.moveTo(ax + m * (lanR * 0.36), lTopY);
      ctx.lineTo(ax + m * (lanR * 0.36), dY + 2 * u);
      ctx.stroke();
    }
    const fg = ctx.createRadialGradient(ax, lTopY + lanH * 0.5, 4, ax, lTopY + lanH * 0.5, lanR * 0.78);
    fg.addColorStop(0, '#FFFDF0');
    fg.addColorStop(0.45, rgbaFromHex('#FFE9A3', 0.72));
    fg.addColorStop(1, 'rgba(255,233,163,0)');
    ctx.fillStyle = fg;
    ctx.beginPath(); ctx.arc(ax, lTopY + lanH * 0.5, lanR * 0.78, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = towerGrad;
    ctx.beginPath();
    ctx.arc(ax, lTopY + 1, lanR * 1.08, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(ax, lTopY - lanR * 1.08, 3.6 * u, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderPassengerDrive(
    ctx: CanvasRenderingContext2D,
    w: number, h: number,
    dayLight: number,
    warmGlow: number,
    nightLights: number,
    cam?: Camera3D
  ): void {
    if (!this.moonCanvas) {
      const mc = document.createElement('canvas');
      mc.width = 72;
      mc.height = 72;
      const mctx = mc.getContext('2d');
      if (mctx) {
        mctx.fillStyle = '#FFF8D8';
        mctx.beginPath(); mctx.arc(36, 36, 22, 0, Math.PI * 2); mctx.fill();
        mctx.globalCompositeOperation = 'destination-out';
        mctx.beginPath(); mctx.arc(26, 31, 20, 0, Math.PI * 2); mctx.fill();
      }
      this.moonCanvas = mc;
    }
    const finaleGlow = this.finaleActive
      ? {
          color: getBridgeStageLighting(this.finaleElapsed, false).tintHex,
          alpha: 0.42 + this.lastBeatEnergy * 0.25,
        }
      : this.prologueActive
        ? { color: '#E63946', alpha: 0.16 }
        : null;

    renderChillDriveCabin(
      ctx, w, h, dayLight, warmGlow, nightLights,
      this.elapsedClock, this.yaw, this.pitch,
      this.stars, this.rainDrops, this.moonCanvas,
      this.driveState,
      {
        driveView: this.driveView,
        nightFxMode: this.nightFxMode,
        wishes: this.getDriveHudWishes(),
        finaleGlow,
        roadProgressSec: this.driveRoadSec,
        renderAmbientLayer: (actx, horizonY) => {
          renderWishLanterns(actx, w, h, this.lanterns, this.elapsedClock);
          renderWishBottles(actx, w, h, horizonY, this.bottles, this.waveLevel, this.elapsedClock);
          renderInteractiveSeaRipples(actx, w, h, horizonY, this.seaRipples);
          if (!this.finaleActive && !this.prologueActive) {
            this.renderParticles(actx);
          }
        },
        renderExteriorFx: (this.finaleActive || this.prologueActive)
          ? (fctx, horizonY) => {
              if (this.finaleActive) {
                const finPh = resolveNyFinalePhase(this.finaleElapsed);
                const viewCam: Camera3D = cam ?? {
                  cx: w * 0.5, cy: horizonY, camX: 0, camY: -12, camZ: 0,
                  yaw: this.yaw * 0.4, pitch: this.pitch * 0.3, fov: h * 0.9, zoom: 1,
                };
                renderVertical3TierStage(
                  fctx, w, h, horizonY, viewCam, finPh,
                  this.finaleElapsed, this.droneBudget, this.lastBeatEnergy,
                  this.zeroGravity || finPh.act === 4, [], this.sceneId
                );
                renderFinaleChoreography(fctx, w, h, horizonY, finPh, this.finaleElapsed, viewCam, this.sceneId);
              } else if (this.prologueActive) {
                const pr = resolvePreMidnightEvent(this.prologueElapsed);
                if (pr.countdownNum !== null) {
                  fctx.save();
                  fctx.textAlign = 'center';
                  fctx.textBaseline = 'middle';
                  fctx.fillStyle = 'rgba(255, 246, 220, 0.94)';
                  fctx.shadowColor = 'rgba(244, 211, 94, 0.75)';
                  fctx.shadowBlur = 24;
                  fctx.font = `800 ${Math.round(Math.min(w, h) * 0.16)}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;
                  fctx.fillText(String(pr.countdownNum), w * 0.52, horizonY * 0.56);
                  fctx.restore();
                }
              }
              this.renderParticles(fctx);
            }
          : undefined,
      }
    );
  }

  private renderParticles(ctx: CanvasRenderingContext2D): void {

    if (this.smokeHalos.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < this.smokeHalos.length; i++) {
        const sh = this.smokeHalos[i];
        const a = Math.sin(clamp01(sh.age / sh.maxAge) * Math.PI) * 0.16;
        if (a <= 0.005) continue;
        const g = ctx.createRadialGradient(sh.x, sh.y, sh.r * 0.08, sh.x, sh.y, sh.r);
        g.addColorStop(0, rgbaFromHex(sh.color, a));
        g.addColorStop(0.65, rgbaFromHex(sh.color, a * 0.36));
        g.addColorStop(1, 'rgba(10,14,26,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sh.x, sh.y, sh.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const waterY = this.getActiveHorizonY(this.viewH);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < this.smokeHalos.length; i++) {
        const sh = this.smokeHalos[i];
        if (sh.y > waterY) continue;
        const a = Math.sin(clamp01(sh.age / sh.maxAge) * Math.PI) * 0.19;
        if (a <= 0.008) continue;
        const reflTop = waterY + 6;
        const reflH = Math.min(this.viewH - reflTop - 6, Math.max(48, (waterY - sh.y) * 0.65));
        if (reflH <= 12) continue;
        const rows = 6;
        for (let r = 0; r < rows; r++) {
          const rt = r / (rows - 1);
          const ry = reflTop + rt * reflH;
          const rw = sh.r * (0.42 + rt * 0.55);
          const sway = Math.sin(this.elapsedClock * 2.4 + r * 1.1 + i) * (5 + rt * 12);
          ctx.fillStyle = rgbaFromHex(sh.color, a * (1 - rt * 0.78));
          ctx.beginPath();
          ctx.ellipse(sh.x + sway, ry, rw, 2.5 + rt * 4.2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active || p.life < 0) continue;
      const prog = clamp01(p.life / p.maxLife);
      let a = (1 - prog * prog);
      if (p.strobe && prog > 0.25 && Math.sin(p.life * 34 + i * 2.1) < -0.25) a *= 0.26;
      if (a <= 0.02) continue;

      const curCol = prog < 0.11
        ? lerpHex('#FFFDF5', p.color, prog / 0.11)
        : (p.shiftColor && prog > 0.38)
          ? lerpHex(p.color, p.shiftColor, clamp01((prog - 0.38) / 0.48))
          : p.color;
      const persp = 540 / Math.max(220, 540 - p.lz * 0.65);

      if (p.trail && p.histCount >= 2) {
        const tailIdx = p.histCount - 1;
        const tp = 540 / Math.max(220, 540 - p.histZ[tailIdx] * 0.65);
        const tailX = p.ox + p.histX[tailIdx] * tp;
        const tailY = p.oy + p.histY[tailIdx] * tp;
        const tg = ctx.createLinearGradient(p.x, p.y, tailX, tailY);
        tg.addColorStop(0, rgbaFromHex(curCol, a * 0.92));
        tg.addColorStop(0.45, rgbaFromHex(curCol, a * 0.52));
        tg.addColorStop(1, rgbaFromHex(curCol, 0));
        ctx.strokeStyle = tg;
        ctx.lineWidth = Math.max(0.95, p.size * 0.72 * persp);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        for (let k = 0; k < p.histCount; k++) {
          const kp = 540 / Math.max(220, 540 - p.histZ[k] * 0.65);
          ctx.lineTo(p.ox + p.histX[k] * kp, p.oy + p.histY[k] * kp);
        }
        ctx.stroke();
      }
      drawNyGlowDot(ctx, p.x, p.y, Math.max(2.3, p.size * 2.25 * persp), curCol, a * 0.86);
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active || p.life < 0) continue;
      const prog = clamp01(p.life / p.maxLife);
      const cracklePop = p.crackle && prog > 0.68 && Math.sin(p.life * 68 + i * 1.7) > 0.45;
      if (prog >= 0.22 && !cracklePop) continue;
      const persp = 540 / Math.max(220, 540 - p.lz * 0.65);
      const hotAlpha = cracklePop ? 0.78 : (1 - prog / 0.22) * 0.62;
      drawNyGlowDot(ctx, p.x, p.y, Math.max(2.1, p.size * (cracklePop ? 1.85 : 1.55) * persp), '#FFFDF4', hotAlpha);
    }
    ctx.restore();
  }
}

let instance: NewYear2027App | null = null;
export function initNewYear2027(): void {
  if (instance) return;
  instance = new NewYear2027App();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => instance?.mount(), { once: true });
  } else {
    instance.mount();
  }
}

initNewYear2027();
