import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  NY_DRIVE_END_MINUTES_KST,
  NY_DRIVE_VIEWS,
  NY_FINALE_ACTS,
  NY_FINALE_DURATION_SEC,
  NY_PRE_MIDNIGHT_SEC,
  NY_SCENES,
  NY_STORAGE_KEYS,
  NY_VIEW_PRESETS,
  PRESERVED_XMAS_STORAGE_KEYS,
  computeWaveHeightAt,
  getNyDDayInfo,
  getNyDriveWindowState,
  getNySunriseCountdown,
  getPostChristmasSwitchoverMs,
  getPreMidnightAutoStartOffsetSec,
  getSkyLightingFactor,
  normalizeDriveViewId,
  resolveAutoSkyPhase,
  resolveNyFinalePhase,
  resolvePreMidnightEvent,
  sanitizeResolutionText,
  shouldAutoEnableNewYear,
} from './newYear2027State.ts';
import {
  FERRIS_BOARDWALK_SHOPS,
  FERRIS_PALM_TREES,
  FERRIS_WARM_PALETTE,
  projectClippedSegment3D,
} from './ny3dGeometry.ts';
import {
  getBridgeStageLighting,
  getDroneFormation,
  getDroneFormationAspect,
  hasLoadedNyDrone3DData,
  resolveDroneChapterForPhase,
  setNyDrone3DData,
} from './nyDroneShow.ts';
import {
  computeMedianOffset,
  createBatchCoalescer,
  decideDroneBudget,
  getSyncedNowMs,
  sampleBeatEnergy,
  sortWishesForTrail,
} from './nySyncPerf.ts';
import {
  ACT4_FORMATION_COUNT,
  ACT4_MAX_DRONES,
  buildAct4DroneFormation,
  computeDroneMorphProgress,
  extractDroneLandmarks,
  getSceneSilhouetteSpecs,
  hasAct4ExtractedData,
  setAct4ExtractedData,
  type Act4ExtractedDataset,
} from './act4DroneFormations.ts';
import {
  ACT4_END_SEC,
  ACT4_SCENE_COUNT,
  ACT4_SCENES,
  ACT4_START_SEC,
  computeLruEvictions,
  createPerfGovernor,
  getAct4SceneJumpSec,
  getResponsiveCameraParams,
  getWatermarkPatchRect,
  mapNyAct4ToHybridSec,
  resolveAct4Scene,
  updatePerfGovernor,
} from './act4HybridConfig.ts';

test('NY storage keys stay 100% isolated from preserved Christmas keys', () => {
  const xmasSet = new Set(PRESERVED_XMAS_STORAGE_KEYS);
  for (const key of Object.values(NY_STORAGE_KEYS)) {
    assert.equal(xmasSet.has(key), false, `Key collision detected: ${key}`);
  }
});

test('defines all 5 coordinate-extracted scenes in requested order', () => {
  assert.deepEqual(
    NY_SCENES.map(s => s.label),
    ['1. 부산대교', '2. 동해안', '3. 오랑대', '4. 대관람차', '5. 등대']
  );
});

test('defines cinematic view presets including top shot, birds-eye, worms-eye, and low angle', () => {
  assert.deepEqual(
    NY_VIEW_PRESETS.map(v => v.label),
    ['기본', '탑샷', '버즈아이뷰', '웜즈아이뷰', '로우앵글']
  );
  const top = NY_VIEW_PRESETS.find(v => v.id === 'top_shot')!;
  const worm = NY_VIEW_PRESETS.find(v => v.id === 'worms_eye')!;
  assert.ok(top.horizonRatio < worm.horizonRatio);
  assert.ok(top.camY < worm.camY);
});

test('defines strictly the 3 requested driving viewpoints (panorama, driver, chase)', () => {
  assert.deepEqual(
    NY_DRIVE_VIEWS.map(v => v.id),
    ['panorama', 'driver', 'chase']
  );
  assert.deepEqual(
    NY_DRIVE_VIEWS.map(v => v.label),
    ['파노라마', '운전석', '추격뷰']
  );
  assert.equal(normalizeDriveViewId('driver'), 'driver');
  assert.equal(normalizeDriveViewId('chase'), 'chase');
  assert.equal(normalizeDriveViewId('bonnet'), 'panorama');
  assert.equal(normalizeDriveViewId(null), 'panorama');
});

test('post-Christmas Monday 09:00 KST switchover resolves accurately for 2026', () => {
  const sw = getPostChristmasSwitchoverMs(2026);
  // 2026-12-25 is Friday -> Monday is 2026-12-28 09:00 KST (= 00:00 UTC)
  assert.equal(sw, Date.UTC(2026, 11, 28, 0, 0, 0, 0));
  assert.equal(shouldAutoEnableNewYear(sw - 1000, 2026), false);
  assert.equal(shouldAutoEnableNewYear(sw, 2026), true);
});

test('HAPPY NEW YEAR D-Day fillProgress grows monotonically from Mon 09:00 KST to Jan 1 00:00 KST', () => {
  const sw = getPostChristmasSwitchoverMs(2026);
  const target = Date.UTC(2026, 11, 31, 15, 0, 0, 0);
  const d0 = getNyDDayInfo(sw, 2027);
  const dMid = getNyDDayInfo((sw + target) / 2, 2027);
  const dEnd = getNyDDayInfo(target, 2027);
  assert.ok(d0.fillProgress < dMid.fillProgress);
  assert.ok(dMid.fillProgress < dEnd.fillProgress);
  assert.equal(dEnd.fillProgress, 1);
  assert.equal(dEnd.isArrived, true);
  assert.match(d0.pillText, /^D-\d+/);
});

test('drive mode window stays active from countdown end until 5 min before sunrise (07:42 KST)', () => {
  assert.equal(NY_DRIVE_END_MINUTES_KST, 7 * 60 + 42);
  // 02:30 KST = 2026-12-31 17:30 UTC
  const active = getNyDriveWindowState(Date.UTC(2026, 11, 31, 17, 30));
  assert.equal(active.activeWindow, true);
  // 07:42 KST = 2026-12-31 22:42 UTC -> arrives right at 5 min before sunrise!
  const ended = getNyDriveWindowState(Date.UTC(2026, 11, 31, 22, 42));
  assert.equal(ended.activeWindow, false);
});

test('auto day/night sky phase and lighting factors respond properly', () => {
  assert.equal(resolveAutoSkyPhase(6.2), 'dawn');
  assert.equal(resolveAutoSkyPhase(12.5), 'day');
  assert.equal(resolveAutoSkyPhase(18.1), 'sunset');
  assert.equal(resolveAutoSkyPhase(23.0), 'night');
  assert.equal(getSkyLightingFactor('day').dayLight, 1.0);
  assert.equal(getSkyLightingFactor('night').nightLights, 1.0);
});

test('wave height scales visibly from calm to rough tide levels', () => {
  const calm = Math.abs(computeWaveHeightAt(0.25, 1.4, 0));
  const mid = Math.abs(computeWaveHeightAt(0.25, 1.4, 1));
  const rough = Math.abs(computeWaveHeightAt(0.25, 1.4, 2));
  assert.ok(calm < mid && mid < rough);
});

test('12-min (720s) 5-act NY finale includes 300s Act 4 3D drone show + standalone 3-min prologue & sunrise countdown', () => {
  assert.equal(NY_FINALE_DURATION_SEC, 720);
  assert.equal(NY_PRE_MIDNIGHT_SEC, 180);
  assert.deepEqual(NY_FINALE_ACTS.map(a => a.shortLabel), ['1막', '2막', '3막', '4막 드론쇼', '커튼콜']);
  // Standalone 3-min pre-midnight countdown event (0..180s)
  assert.equal(resolvePreMidnightEvent(60).countdownNum, null);
  assert.equal(resolvePreMidnightEvent(60).remainingSec, 120);
  assert.equal(resolvePreMidnightEvent(170.5).countdownNum, 10);
  assert.equal(resolvePreMidnightEvent(179.2).countdownNum, 1);
  // Pure 1막 0..120s with bell pulse at 0..14s
  assert.equal(resolveNyFinalePhase(2).act, 1);
  assert.ok(resolveNyFinalePhase(2).bellPulse > 0.3);
  // 2막 120..240s full-width Niagara waterfall
  assert.equal(resolveNyFinalePhase(160).act, 2);
  assert.equal(resolveNyFinalePhase(160).waterfallMode, 'full');
  assert.equal(resolveNyFinalePhase(160).showWaterfall, true);
  // 3막 240..360s soft sheen waterfall
  assert.equal(resolveNyFinalePhase(280).act, 3);
  assert.equal(resolveNyFinalePhase(280).waterfallMode, 'soft');
  // 4막 드론쇼 360..660s (Cut 10+11 = 605..660s 2027 burst, Cut 11 = 635..660s full Niagara)
  assert.equal(resolveNyFinalePhase(385).act, 4);
  assert.equal(resolveNyFinalePhase(610).show2027Burst, true);
  assert.equal(resolveNyFinalePhase(645).waterfallMode, 'full');
  // 커튼콜 660..720s
  assert.equal(resolveNyFinalePhase(685).act, 5);
  assert.equal(resolveNyFinalePhase(685).show2027Burst, true);
  assert.equal(resolveNyFinalePhase(NY_FINALE_DURATION_SEC).act, 5);
  assert.equal(sanitizeResolutionText('새해\n복  많이\t받으세요!'), '새해 복 많이 받으세요!');

  // Sunrise countdown against Jan 1 07:47 KST (= Dec 31 22:47 UTC)
  const twoHoursBefore = Date.UTC(2026, 11, 31, 20, 47, 0, 0);
  const sr = getNySunriseCountdown(twoHoursBefore, 2027);
  assert.equal(sr.hours, 2);
  assert.equal(sr.minutes, 0);
  assert.equal(sr.text, '일출까지 02:00:00');

  // Pre-midnight auto-start window (Jan 1 00:00 KST = 2026-12-31 15:00 UTC)
  const midnightUtc = Date.UTC(2026, 11, 31, 15, 0, 0, 0);
  assert.equal(getPreMidnightAutoStartOffsetSec(midnightUtc - 181_000, 2027), null);
  assert.equal(getPreMidnightAutoStartOffsetSec(midnightUtc - 120_000, 2027), 60);
  assert.equal(getPreMidnightAutoStartOffsetSec(midnightUtc + 1000, 2027), null);
});

test('v7 3D drone show builds all 7 verified img66..74 chapters + embers with finite (nx, ny, nz, intensity) and stage blackout', () => {
  assert.equal(resolveDroneChapterForPhase(555).chapter, 'fog_voyage');
  assert.equal(resolveDroneChapterForPhase(600).chapter, 'sheep_flock');
  assert.equal(resolveDroneChapterForPhase(645).chapter, 'goat_lantern');
  assert.equal(resolveDroneChapterForPhase(695).chapter, 'goat_climb');
  assert.equal(resolveDroneChapterForPhase(740).chapter, 'white_goat_gallop');
  assert.equal(resolveDroneChapterForPhase(780).chapter, 'goat_leap');
  assert.equal(resolveDroneChapterForPhase(815).chapter, 'red_sun_2027');
  assert.equal(resolveDroneChapterForPhase(865).chapter, 'curtain_embers');

  for (const ch of [
    'fog_voyage',
    'goat_lantern',
    'sheep_flock',
    'goat_climb',
    'goat_leap',
    'white_goat_gallop',
    'red_sun_2027',
    'curtain_embers',
  ] as const) {
    const pts = getDroneFormation(ch, 360);
    assert.equal(pts.length, 360);
    assert.ok(
      pts.every(p =>
        Number.isFinite(p.nx) &&
        Number.isFinite(p.ny) &&
        Number.isFinite(p.nz) &&
        Number.isFinite(p.intensity)
      ),
      `Non-finite 3D drone point in ${ch}`
    );
  }

  // Dynamic Gwangandaegyo stage lighting (explicit prologue blackout, pure 420s Act 1..4)
  assert.equal(getBridgeStageLighting(60, true).blackout, true);
  assert.equal(getBridgeStageLighting(380).blackout, false);
  assert.equal(getBridgeStageLighting(380).tintHex, '#F4D35E');
  assert.equal(getBridgeStageLighting(280).deckLight, 1.0);

  // External Poisson-disk + distance-transform JSON dataset loader & resampling
  assert.equal(hasLoadedNyDrone3DData(), false);
  setNyDrone3DData({
    version: 2,
    formations: {
      goat_leap: {
        aspect: 1.87,
        points: [
          [-0.5, 0.3, 0.1, 255, 220, 140, 1.2, 2],
          [0.0, 0.5, 0.25, 230, 57, 70, 1.0, 1],
          [0.5, 0.4, -0.1, 255, 240, 210, 1.35, 3],
        ],
      },
    },
  });
  assert.equal(hasLoadedNyDrone3DData(), true);
  assert.equal(getDroneFormationAspect('goat_leap'), 1.87);
  const resampled = getDroneFormation('goat_leap', 240);
  assert.equal(resampled.length, 240);
  assert.ok(resampled.every(p => Number.isFinite(p.nx) && Number.isFinite(p.ny) && Number.isFinite(p.nz)));
  // Reset back to procedural fallback for other tests
  setNyDrone3DData(null);
  assert.equal(hasLoadedNyDrone3DData(), false);
});

test('sync/perf module computes median NTP offset, batches triggers, governs FPS budget, and prioritizes prior wishes', async () => {
  const sync = computeMedianOffset([
    { clientSendMs: 1000, serverMs: 1200, clientRecvMs: 1060 }, // offset = +170, rtt=60
    { clientSendMs: 2000, serverMs: 2210, clientRecvMs: 2040 }, // offset = +190, rtt=40 (low RTT)
    { clientSendMs: 3000, serverMs: 3500, clientRecvMs: 3400 }, // offset = +300, rtt=400 (outlier)
  ]);
  assert.ok(Math.abs(sync.offsetMs - 180) <= 15);
  assert.equal(getSyncedNowMs(sync, 5000), 5000 + sync.offsetMs);

  const flushed: string[][] = [];
  const batcher = createBatchCoalescer<string>((items) => flushed.push(items), 25);
  batcher.push('top');
  batcher.push('mid');
  batcher.flushNow();
  batcher.dispose();
  assert.deepEqual(flushed, [['top', 'mid']]);

  assert.ok(decideDroneBudget(28, true).droneCount < decideDroneBudget(58, false).droneCount);
  const energy = sampleBeatEnergy(1.0, 6);
  assert.ok(energy >= 0 && energy <= 1);

  const sorted = sortWishesForTrail([
    { id: '2', text: '나중', author: 'b', createdAt: 200 },
    { id: '1', text: '기존 먼저', author: 'a', createdAt: 100 },
    { id: '3', text: '   ', author: 'c', createdAt: 50 },
  ]);
  assert.deepEqual(sorted.map(x => x.id), ['1', '2']);
});

test('projectClippedSegment3D keeps bridge span intact when one endpoint crosses behind camera near plane', () => {
  const cam = { cx: 640, cy: 360, camX: 0, camY: -12, camZ: 0, yaw: 0.48, pitch: 0.12, fov: 640, zoom: 1 };
  const clipped = projectClippedSegment3D(
    { x: -440, y: 16, z: 212 },
    { x: 440, y: 16, z: 212 },
    cam,
    14
  );
  assert.ok(clipped, 'Span must clip smoothly instead of dropping completely');
  assert.ok(Number.isFinite(clipped[0].x) && Number.isFinite(clipped[1].x));
  assert.ok(clipped[0].z >= 14 && clipped[1].z >= 14);
  const behind = projectClippedSegment3D({ x: -10, y: 0, z: -50 }, { x: 10, y: 0, z: -20 }, cam, 14);
  assert.equal(behind, null);
});

test('warm carousel Ferris wheel palette and boardwalk coordinates stay valid', () => {
  assert.deepEqual(FERRIS_WARM_PALETTE, ['#F7F1EC', '#E8D5B5', '#FBB01B', '#E1A76E', '#DBBEBB']);
  assert.ok(FERRIS_BOARDWALK_SHOPS.length >= 6);
  assert.ok(FERRIS_PALM_TREES.length >= 4);
  // Ensure 42-char wish body + 2-3 char emoji prefix never violates Postgres xmas_wishes_content_len_chk (<= 45 code points)
  const longText = sanitizeResolutionText('가'.repeat(60), 42);
  assert.equal(Array.from(`🏮 ${longText}`).length <= 45, true);
  assert.equal(Array.from(`🍾 ${longText}`).length <= 45, true);
  assert.equal(Array.from(sanitizeResolutionText('새해닉네임길이가긴경우테스트', 12)).length <= 12, true);
});

test('Act 4 hybrid 11-cut (300s) timeline, hysteresis FPS governor, watermark patch, responsive camera, and LRU cache', () => {
  assert.equal(ACT4_SCENES.length, ACT4_SCENE_COUNT);
  assert.equal(ACT4_SCENE_COUNT, 11);
  assert.equal(ACT4_START_SEC, 360);
  assert.equal(ACT4_END_SEC, 660);
  assert.equal(ACT4_SCENES.reduce((sum, s) => sum + s.durationSec, 0), 300);
  assert.equal(resolveAct4Scene(360).sceneIndex, 1);
  assert.equal(resolveAct4Scene(384.5).blendToNext > 0, true);
  assert.equal(resolveAct4Scene(getAct4SceneJumpSec(8)).sceneIndex, 8);
  // Cut 08 starts at offset 190 (360 + 190 = 550) with slowMoWindowSec [12, 18]
  assert.equal(resolveAct4Scene(550 + 14.0).isSlowMo, true);
  assert.equal(resolveAct4Scene(550 + 14.0).timeScale < 1, true);
  // Cut 11 starts at offset 275 (360 + 275 = 635), showShareCard at localT >= 17 (652+)
  assert.equal(resolveAct4Scene(655).showShareCard, true);
  assert.equal(resolveAct4Scene(640).showShareCard, false);
  assert.equal(mapNyAct4ToHybridSec(360), ACT4_START_SEC);
  assert.equal(resolveAct4Scene(mapNyAct4ToHybridSec(360)).sceneIndex, 1);
  assert.equal(resolveAct4Scene(mapNyAct4ToHybridSec(525)).sceneIndex, 7);
  assert.equal(resolveAct4Scene(mapNyAct4ToHybridSec(659)).sceneIndex, 11);

  // Watermark patch stays safely inside bottom-right ocean area with valid donor strip
  const wm = getWatermarkPatchRect(1376, 768);
  assert.ok(wm.x > 1376 * 0.85 && wm.x + wm.w <= 1376 * 1.01);
  assert.ok(wm.y > 768 * 0.78 && wm.y + wm.h <= 768 * 1.01);
  assert.ok(wm.srcX >= 0 && wm.srcX < wm.x);

  // Hysteresis governor: fast downshift (1.5s), cautious upshift (6s + margin)
  const gov = createPerfGovernor(false, false);
  assert.equal(gov.tier, 'high');
  for (let i = 0; i < 12; i++) updatePerfGovernor(gov, 30, 0.2, false, false);
  assert.equal(gov.tier, 'mid');
  // Brief high FPS does NOT instantly flicker back to high
  updatePerfGovernor(gov, 60, 0.2, false, false);
  assert.equal(gov.tier, 'mid');
  // Sustained high FPS (>55) for >=6s promotes cleanly back to high
  for (let i = 0; i < 45; i++) updatePerfGovernor(gov, 60, 0.2, false, false);
  assert.equal(gov.tier, 'high');

  // Software WebGL stays strictly in low-cost mode
  const swGov = createPerfGovernor(false, true);
  const swBudget = updatePerfGovernor(swGov, 60, 0.5, false, true);
  assert.equal(swBudget.tier, 'low');
  assert.equal(swBudget.allowPostBloom, false);

  // Responsive framing widens FOV & pulls back on portrait viewports
  const land = getResponsiveCameraParams(16 / 9);
  const port = getResponsiveCameraParams(9 / 16);
  assert.equal(land.isPortrait, false);
  assert.equal(port.isPortrait, true);
  assert.ok(port.fov > land.fov && port.distance > land.distance);

  // LRU cache evicts oldest unpinned entries only
  assert.deepEqual(
    computeLruEvictions(['s1', 's2', 's3', 's4', 's5'], 3, new Set(['s1', 's5'])),
    ['s2', 's3']
  );
});

test('Act 4 pure 3D luminous drone formations build all 12 scenes with finite volumetric depth and monotonic morph easing', () => {
  for (let s = 1; s <= ACT4_FORMATION_COUNT; s++) {
    const f = buildAct4DroneFormation(s, ACT4_MAX_DRONES);
    assert.equal(f.sceneIndex, s);
    assert.equal(f.count, ACT4_MAX_DRONES);
    assert.equal(f.pos.length, ACT4_MAX_DRONES * 3);
    assert.equal(f.col.length, ACT4_MAX_DRONES * 3);
    assert.equal(f.layer.length, ACT4_MAX_DRONES);

    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let heroCount = 0;

    for (let i = 0; i < ACT4_MAX_DRONES; i++) {
      const i3 = i * 3;
      const x = f.pos[i3];
      const y = f.pos[i3 + 1];
      const z = f.pos[i3 + 2];
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `Non-finite pos in scene ${s}`);
      assert.ok(Number.isFinite(f.col[i3]) && Number.isFinite(f.col[i3 + 1]) && Number.isFinite(f.col[i3 + 2]), `Non-finite col in scene ${s}`);
      assert.ok(Number.isFinite(f.size[i]) && f.size[i] > 0, `Invalid size in scene ${s}`);
      assert.ok(f.layer[i] === 0 || f.layer[i] === 1 || f.layer[i] === 2, `Invalid layer ${f.layer[i]} in scene ${s}`);
      if (f.layer[i] === 2) heroCount++;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (y > maxY) maxY = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }

    if ([3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(s)) {
      assert.ok(heroCount >= 500, `Scene ${s} should tag hero focal subject drones with layer=2 (got ${heroCount})`);
    }
    assert.ok(maxZ - minZ >= 0.8, `Scene ${s} should have true 3D volumetric depth`);
    assert.ok(maxY >= 3.5, `Scene ${s} should populate sky zone`);
    assert.ok(maxX - minX >= 10, `Scene ${s} should span stage cleanly`);

    // Prefix slice (9000 drones low-tier) should still span both left and right halves
    let leftCount = 0;
    let rightCount = 0;
    for (let i = 0; i < 9000; i++) {
      if (f.pos[i * 3] < 0) leftCount++;
      else rightCount++;
    }
    assert.ok(leftCount > 1500 && rightCount > 1500, `Scene ${s} prefix slice unbalanced`);
  }

  // Validate revised 12-scene storyboard metadata & hero-vs-background lighting profiles
  for (const scene of ACT4_SCENES) {
    assert.equal(scene.stormIntensity, 0, `Scene ${scene.index} must not include old storm intensity`);
    const combinedText = `${scene.title} ${scene.shortTitle} ${scene.cue} ${scene.narration}`;
    assert.equal(combinedText.includes('폭풍'), false, `Stale storm label in scene ${scene.index}`);
    assert.equal(combinedText.includes('별자리 양'), false, `Stale constellation-sheep label in scene ${scene.index}`);
    assert.ok(scene.lighting.heroLight > scene.lighting.bgLight, `Scene ${scene.index} heroLight must exceed bgLight`);
    assert.ok(scene.lighting.laserMaxOpacity > 0 && scene.lighting.laserMaxOpacity <= 0.16, `Scene ${scene.index} laser cap out of range`);
    assert.ok(scene.lighting.exposure >= 0.9 && scene.lighting.exposure <= 1.2, `Scene ${scene.index} exposure out of range`);
  }

  // Smooth morph easing curve 0 -> 0.5 -> 1
  assert.equal(computeDroneMorphProgress(0, 4.6), 0);
  assert.ok(Math.abs(computeDroneMorphProgress(2.3, 4.6) - 0.5) < 0.01);
  assert.equal(computeDroneMorphProgress(4.6, 4.6), 1);
  assert.equal(computeDroneMorphProgress(12, 4.6), 1);
});

test('Act 4 Option B dual-pass contour flags, 3D normal shading variance, Pass 3 landmarks, and dark silhouette cores', () => {
  for (const s of [3, 5, 7, 8, 10, 11, 12]) {
    const f = buildAct4DroneFormation(s, ACT4_MAX_DRONES);
    assert.equal(f.contour.length, ACT4_MAX_DRONES);
    let heroContourCount = 0;
    for (let i = 0; i < ACT4_MAX_DRONES; i++) {
      assert.ok(f.contour[i] === 0 || f.contour[i] === 1, `Invalid contour flag ${f.contour[i]} in scene ${s}`);
      if (f.layer[i] === 2 && f.contour[i] === 1) heroContourCount++;
    }
    assert.ok(heroContourCount >= 180, `Scene ${s} must contain hero contour peaks (got ${heroContourCount})`);

    const lm = extractDroneLandmarks(f, 8, 18);
    assert.ok(lm.flares.length >= 2 && lm.flares.length <= 8, `Scene ${s} flare landmark count out of range: ${lm.flares.length}`);
    assert.ok(lm.embers.length >= 4 && lm.embers.length <= 18, `Scene ${s} ember landmark count out of range: ${lm.embers.length}`);
    for (const pt of [...lm.flares, ...lm.embers]) {
      assert.ok(
        Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z) &&
        Number.isFinite(pt.r) && Number.isFinite(pt.g) && Number.isFinite(pt.b),
        `Non-finite landmark in scene ${s}`
      );
    }
  }

  for (let s = 2; s <= ACT4_FORMATION_COUNT; s++) {
    const specs = getSceneSilhouetteSpecs(s);
    assert.ok(specs.length >= 1, `Scene ${s} must supply silhouette core specs`);
    for (const sp of specs) {
      assert.ok(Number.isFinite(sp.x) && Number.isFinite(sp.y) && Number.isFinite(sp.z));
      assert.ok(sp.sx > 0 && sp.sy > 0 && sp.sz > 0, `Invalid core scale in scene ${s}`);
      assert.ok(sp.opacity > 0 && sp.opacity <= 1, `Invalid core opacity in scene ${s}`);
    }
  }

  // Verify genuine 3D directional shading luminance contrast on Scene 3 hero white goat
  const s3 = buildAct4DroneFormation(3, ACT4_MAX_DRONES);
  let minLum = Infinity;
  let maxLum = -Infinity;
  for (let i = 0; i < ACT4_MAX_DRONES; i++) {
    if (s3.layer[i] !== 2) continue;
    const i3 = i * 3;
    const lum = s3.col[i3] * 0.3 + s3.col[i3 + 1] * 0.55 + s3.col[i3 + 2] * 0.15;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }
  assert.ok(maxLum - minLum >= 0.45, `Scene 3 hero goat needs strong 3D shading contrast (got delta ${(maxLum - minLum).toFixed(3)})`);
});

test('Act 4 11-cut extracted 3D drone dataset loads all 11 storyboard cuts (1~11.jpg) cleanly', () => {
  const requiredKeys = [
    'cut_01',
    'cut_02',
    'cut_03',
    'cut_04',
    'cut_05',
    'cut_06',
    'cut_07',
    'cut_08',
    'cut_09',
    'cut_10',
    'cut_11',
  ] as const;

  const assetPath = 'public/data/act4-drones-11cuts.json';
  const dataset = JSON.parse(fs.readFileSync(assetPath, 'utf8')) as Act4ExtractedDataset;

  for (const key of requiredKeys) {
    const entry = dataset.formations[key];
    assert.ok(entry, `Missing extracted formation: ${key}`);
    assert.ok(entry.points.length >= 2500, `Expected dense cloud for ${key}, got ${entry.points.length}`);
    assert.ok(Number.isFinite(entry.aspect) && entry.aspect > 1.0 && entry.aspect < 3.0, `Invalid aspect for ${key}`);
  }

  try {
    setAct4ExtractedData(dataset);
    assert.equal(hasAct4ExtractedData(), true);

    for (let s = 1; s <= ACT4_FORMATION_COUNT; s++) {
      const f = buildAct4DroneFormation(s, ACT4_MAX_DRONES);
      assert.equal(f.count, ACT4_MAX_DRONES);
      let contourCount = 0;
      for (let i = 0; i < ACT4_MAX_DRONES; i++) {
        const i3 = i * 3;
        assert.ok(
          Number.isFinite(f.pos[i3]) && Number.isFinite(f.pos[i3 + 1]) && Number.isFinite(f.pos[i3 + 2]),
          `Non-finite extracted pos in cut ${s}`
        );
        assert.ok(
          Number.isFinite(f.col[i3]) && Number.isFinite(f.col[i3 + 1]) && Number.isFinite(f.col[i3 + 2]),
          `Non-finite extracted col in cut ${s}`
        );
        assert.ok(f.contour[i] === 0 || f.contour[i] === 1, `Invalid contour flag in cut ${s}`);
        if (f.contour[i] === 1) contourCount++;
      }
      assert.ok(contourCount >= 1000, `Extracted cut ${s} should have dense contour peaks (got ${contourCount})`);
    }
  } finally {
    setAct4ExtractedData(null);
    assert.equal(hasAct4ExtractedData(), false);
  }
});
