import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdaptiveDpr,
  decideAutoQuality,
  parseCssColor,
  isSoftwareWebGlRenderer,
  ParticleBatchBuffer,
  PARTICLE_STRIDE,
} from './gpuParticles.ts';

test('computeAdaptiveDpr enforces quality cap and pixel budget on high-DPI phones/tablets', () => {
  // Desktop 1440x900 @ DPR 1
  assert.equal(computeAdaptiveDpr({ width: 1440, height: 900, deviceDpr: 1, maxCap: 2, maxPixelBudget: 2_600_000 }), 1);
  // Desktop 2560x1440 @ DPR 2 capped by 2.6M pixel budget
  const wide = computeAdaptiveDpr({ width: 2560, height: 1440, deviceDpr: 2, maxCap: 2, maxPixelBudget: 2_600_000 });
  assert.equal(wide, 1);
  // iPhone 390x844 @ DPR 3 capped at mobile maxCap 1.5
  assert.equal(computeAdaptiveDpr({ width: 390, height: 844, deviceDpr: 3, maxCap: 1.5, maxPixelBudget: 1_350_000 }), 1.5);
  // iPad Pro 1024x1366 @ DPR 2 capped by mobile budget ~1.35M (~0.98 -> floor 1)
  assert.equal(computeAdaptiveDpr({ width: 1024, height: 1366, deviceDpr: 2, maxCap: 1.5, maxPixelBudget: 1_350_000 }), 1);
});

test('decideAutoQuality steps down smoothly on sustained slow frames and restores carefully', () => {
  assert.equal(decideAutoQuality('high', 0.5, 0.1, false), 'balanced');
  assert.equal(decideAutoQuality('balanced', 0.5, 0.1, true), 'low');
  assert.equal(decideAutoQuality('low', 0.05, 0.9, true), 'balanced');
  // Mobile stays capped at balanced even when fast
  assert.equal(decideAutoQuality('balanced', 0.02, 0.95, true), 'balanced');
  // Desktop restores to high when fast
  assert.equal(decideAutoQuality('balanced', 0.02, 0.95, false), 'high');
});

test('parseCssColor parses hex, short hex, rgba, and numeric colors accurately', () => {
  const red = parseCssColor('#ff0000');
  assert.deepEqual(red, { r: 1, g: 0, b: 0, a: 1 });
  const shortGold = parseCssColor('#fa0');
  assert.ok(Math.abs(shortGold.r - 1) < 0.01 && Math.abs(shortGold.g - 170 / 255) < 0.01);
  const rgba = parseCssColor('rgba(51, 102, 204, 0.5)');
  assert.ok(Math.abs(rgba.r - 0.2) < 0.01 && Math.abs(rgba.b - 0.8) < 0.01 && rgba.a === 0.5);
  const num = parseCssColor(0x00ff00);
  assert.deepEqual(num, { r: 0, g: 1, b: 0, a: 1 });
  const pureGreenHsl = parseCssColor('hsl(120, 100%, 50%)');
  assert.ok(pureGreenHsl.r < 0.01 && Math.abs(pureGreenHsl.g - 1) < 0.01 && pureGreenHsl.b < 0.01 && pureGreenHsl.a === 1);
  const treeLeaf = parseCssColor('hsl(148.62, 78%, 37.5%)');
  assert.ok(treeLeaf.g > treeLeaf.r * 2.5 && treeLeaf.g > treeLeaf.b * 1.2 && treeLeaf.g < 0.75 && treeLeaf.a === 1);
  const hsla = parseCssColor('hsla(240, 100%, 50%, 0.4)');
  assert.ok(hsla.r < 0.01 && hsla.g < 0.01 && Math.abs(hsla.b - 1) < 0.01 && Math.abs(hsla.a - 0.4) < 0.001);
});

test('isSoftwareWebGlRenderer identifies CPU fallback renderers', () => {
  assert.equal(isSoftwareWebGlRenderer('Google SwiftShader'), true);
  assert.equal(isSoftwareWebGlRenderer('llvmpipe (LLVM 15.0.7)'), true);
  assert.equal(isSoftwareWebGlRenderer('Apple GPU'), false);
  assert.equal(isSoftwareWebGlRenderer('Adreno (TM) 740'), false);
});

test('ParticleBatchBuffer grows dynamically and writes stride-aligned floats', () => {
  const buf = new ParticleBatchBuffer(4);
  for (let i = 0; i < 100; i++) {
    buf.push(i, i * 2, 4, 1, 0.5, 0.25, 0.9, 1);
  }
  assert.equal(buf.count, 100);
  const sub = buf.subarray();
  assert.equal(sub.length, 100 * PARTICLE_STRIDE);
  assert.equal(sub[99 * PARTICLE_STRIDE], 99);
  assert.equal(sub[99 * PARTICLE_STRIDE + 1], 198);
  assert.equal(sub[99 * PARTICLE_STRIDE + 7], 1);
  buf.reset();
  assert.equal(buf.count, 0);
});
