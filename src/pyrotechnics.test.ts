import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FestivalPyrotechnics,
  UNIFIED_ACT_PALETTES,
  shouldCenterFestivalBatch,
  computeWaterfallLayout,
  computePhotoFinaleLayout,
  createNiagaraCurtainState,
  stepNiagaraCurtainPhysics,
  buildGiantKamuroParticles,
  buildMultiColorChrysParticles,
  buildBargeVFanParticles,
  interleaveSymmetricParticles,
  computePriorityEvictCount,
} from './pyrotechnics.ts';

test('shouldCenterFestivalBatch centers waterfall and V-fan batches even when count <= 360', () => {
  const niagara = Array.from({ length: 252 }, (_, i) => ({
    x: -8 + (16 * i) / 251,
  }));
  assert.equal(shouldCenterFestivalBatch(niagara), true);

  const vfan = Array.from({ length: 50 }, (_, i) => ({
    x: i < 25 ? -6 : 6,
  }));
  assert.equal(shouldCenterFestivalBatch(vfan), true);

  assert.equal(shouldCenterFestivalBatch([{ x: 0, centered: true }]), true);
  assert.equal(shouldCenterFestivalBatch([{ x: 4 }, { x: 4.5 }]), false);
});

test('computeWaterfallLayout spans left-to-right symmetrically behind the tree', () => {
  const desk = computeWaterfallLayout(1440, 900, false, false);
  assert.ok(desk.leftX < 1440 * 0.2, `expected leftX near left side, got ${desk.leftX}`);
  assert.ok(desk.rightX > 1440 * 0.8, `expected rightX near right side, got ${desk.rightX}`);
  assert.ok(Math.abs((desk.leftX + desk.rightX) / 2 - 720) < 1);
  assert.ok(desk.widthPx > 1440 * 0.65);

  const mob = computeWaterfallLayout(390, 844, true, true);
  assert.ok(mob.leftX < 390 * 0.1);
  assert.ok(mob.rightX > 390 * 0.9);
  assert.ok(Math.abs((mob.leftX + mob.rightX) / 2 - 195) < 1);
});

test('createNiagaraCurtainState ignites progressively from left to right', () => {
  const curtain = createNiagaraCurtainState(1280, 720, false, false, 6.8);
  assert.ok(curtain.columns.length >= 120);
  const first = curtain.columns[0];
  const mid = curtain.columns[Math.floor(curtain.columns.length / 2)];
  const last = curtain.columns[curtain.columns.length - 1];
  assert.ok(first.x < mid.x && mid.x < last.x);
  assert.ok(first.igniteAt < mid.igniteAt && mid.igniteAt < last.igniteAt);
});

test('photo-modeled builders produce ribbon-enabled Kamuro, Chrysanthemum, and symmetric V-Fan bursts', () => {
  const layout = computePhotoFinaleLayout(1440, 900, false, false);
  const kamuro = buildGiantKamuroParticles(layout.leftKamuro.x, layout.leftKamuro.y, layout.leftKamuro.scale, { isClimax: true });
  assert.ok(kamuro.length >= 120);
  assert.ok(kamuro.every((p) => p.ribbon && p.maxTrail >= 8));

  const chrys = buildMultiColorChrysParticles(layout.leftChrys.x, layout.leftChrys.y, layout.leftChrys.scale);
  const colors = new Set(chrys.map((p) => p.col));
  assert.ok(colors.has('#ef4444') && colors.has('#3b82f6') && colors.has('#10b981') && colors.has('#fbbf24'));

  const fans = buildBargeVFanParticles(layout, false);
  const leftCount = fans.filter((p) => p.x < 720).length;
  const rightCount = fans.filter((p) => p.x > 720).length;
  assert.ok(leftCount > 20 && rightCount > 20);
  assert.equal(leftCount, rightCount);
});

test('stepNiagaraCurtainPhysics spawns left-to-right and accelerates droplets downward', () => {
  const curtain = createNiagaraCurtainState(1440, 900, false, false, 6.0);
  for (let i = 0; i < 6; i++) stepNiagaraCurtainPhysics(curtain, 0.033);
  assert.ok(curtain.sparks.length > 0);
  const midX = 720;
  const earlyLeft = curtain.sparks.filter((s) => s.x < midX).length;
  const earlyRight = curtain.sparks.filter((s) => s.x >= midX).length;
  assert.ok(earlyLeft > earlyRight, `expected left-first spark emission: L=${earlyLeft} R=${earlyRight}`);

  const tracked = curtain.sparks[0];
  const prevY = tracked.y;
  const prevVy = tracked.vy;
  stepNiagaraCurtainPhysics(curtain, 0.04);
  assert.ok(tracked.y > prevY, 'spark must fall downward');
  assert.ok(tracked.vy > prevVy, 'spark must accelerate downward under gravity');

  for (let i = 0; i < 60; i++) stepNiagaraCurtainPhysics(curtain, 0.05);
  assert.ok(curtain.sparks.filter((s) => s.x >= midX).length > 50, 'right half sparks should ignite cleanly');

  for (let i = 0; i < 160; i++) stepNiagaraCurtainPhysics(curtain, 0.05);
  assert.equal(curtain.sparks.length, 0, 'all sparks must expire after curtain hold ends');
});

test('interleaveSymmetricParticles keeps both halves balanced under truncation', () => {
  const left = Array.from({ length: 10 }, (_, i) => ({ side: 'L', i }));
  const right = Array.from({ length: 10 }, (_, i) => ({ side: 'R', i }));
  const interleaved = interleaveSymmetricParticles([...left, ...right]);
  assert.equal(interleaved.length, 20);
  const firstTen = interleaved.slice(0, 10);
  assert.equal(firstTen.filter((p) => p.side === 'L').length, 5);
  assert.equal(firstTen.filter((p) => p.side === 'R').length, 5);
});

test('computePriorityEvictCount computes exact headroom deficit safely', () => {
  assert.equal(computePriorityEvictCount(455, 24, 740), 0);
  assert.equal(computePriorityEvictCount(740, 46, 740), 46);
  assert.equal(computePriorityEvictCount(100, 180, 120), 100);
  assert.equal(computePriorityEvictCount(-5, 10, 50), 0);
});

test('unified FestivalPyrotechnics keeps shiftColor, crackle, explicit strobe, customColors, and mobile cap', () => {
  assert.ok(Array.isArray(UNIFIED_ACT_PALETTES[1]) && UNIFIED_ACT_PALETTES[1].length >= 2);

  const customColors = ['#ff0055', '#00e5ff'];
  const deskFan = FestivalPyrotechnics.spawnDoubleVFanSweep(9.2, 2.0, -3.8, 7, customColors, { isMobile: false });
  const mobFan = FestivalPyrotechnics.spawnDoubleVFanSweep(6.0, 2.0, -3.8, 7, customColors, { isMobile: true });

  // Desktop uses 8 sparks/ray (2 * 7 * 8 = 112); mobile caps at 5 sparks/ray and safeRays=5 (2 * 5 * 5 = 50)
  assert.equal(deskFan.length, 2 * 7 * 8);
  assert.equal(mobFan.length, 2 * 5 * 5);

  const customInts = new Set([0xff0055, 0x00e5ff]);
  assert.ok(deskFan.some((p) => p.color === 0xfffbeb), 'tip sparks should keep ivory flash highlight');
  assert.ok(
    deskFan.every((p) => customInts.has(p.color) || p.color === 0xfffbeb),
    '5th arg customColors must drive V-Fan ray palette (tips are 0xfffbeb)',
  );
  assert.ok(deskFan.every((p) => typeof p.strobe === 'boolean'), 'explicit strobe flag must exist on particles');

  const triple = FestivalPyrotechnics.spawnOmagariTripleShell({ x: 0, y: 12, z: -4 }, 4.2, ['#ff0000', '#00ff00', '#0000ff']);
  assert.ok(triple.some((p) => typeof p.shiftColor === 'number'), 'triple shell must include shiftColor transition');
  assert.ok(triple.some((p) => p.crackle === true), 'triple shell must include crackle tips');

  const phoenix = FestivalPyrotechnics.spawnNagaokaPhoenixPanorama(18, 13.5, -6);
  assert.ok(phoenix.some((p) => p.crackle === true), 'phoenix panorama must keep crackle');
  assert.ok(phoenix.every((p) => typeof p.strobe === 'boolean'), 'phoenix particles must carry explicit strobe');

  const decal = FestivalPyrotechnics.spawnSeoulDecalcomania(7.8, 12.2, -4, ['#fde68a', '#38bdf8']);
  assert.ok(decal.some((p) => typeof p.shiftColor === 'number'), 'decalcomania must keep shiftColor');
  assert.ok(decal.some((p) => p.crackle === true), 'decalcomania must keep crackle');
});
