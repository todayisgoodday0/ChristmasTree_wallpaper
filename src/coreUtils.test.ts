import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sha256PureJs,
  verifyRtpSecret,
  encodeWishesCompact,
  decodeWishesCompact,
  hexToRgba,
  mixHexRgb,
  resolveCurrentActNumber,
  resolveFinalePhaseInfo,
} from './coreUtils.ts';

const codecOpts = {
  houseCols: ['#AE0001', '#2A623D', '#223164', '#EEBA35'],
  normSealCol: (c: string) => (['#AE0001', '#2A623D', '#223164', '#EEBA35'].includes(c) ? c : '#AE0001'),
  clampWishText: (s: string) => Array.from(s.trim()).slice(0, 45).join(''),
  maxWishes: 5,
};

test('sha256PureJs matches standard SHA-256 vector and verifyRtpSecret rejects wrong input', async () => {
  assert.equal(
    sha256PureJs('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  assert.equal(await verifyRtpSecret('DEFINITELY_NOT_THE_SECRET'), false);
});

test('encodeWishesCompact and decodeWishesCompact round-trip Korean wishes cleanly', async () => {
  const input = [
    { text: '메리 크리스마스!', sealCol: '#EEBA35', yOffset: -42.3, phase: 1.24 },
    { text: '행복한 겨울밤 되세요', sealCol: '#223164', yOffset: 999, phase: 3.7 },
  ];
  const encoded = await encodeWishesCompact(input, codecOpts);
  assert.ok(encoded.length > 0);
  const decoded = await decodeWishesCompact(encoded, codecOpts);
  assert.deepEqual(decoded, [
    ['메리 크리스마스!', '#EEBA35', -42, 1.2],
    ['행복한 겨울밤 되세요', '#223164', 155, 3.7],
  ]);
  assert.deepEqual(await decodeWishesCompact('', codecOpts), []);
  assert.deepEqual(await decodeWishesCompact('%%%INVALID%%%', codecOpts), []);
});

test('hexToRgba and mixHexRgb handle 3-digit, 6-digit, and invalid inputs accurately', () => {
  assert.equal(hexToRgba('#f0a', 0.5), 'rgba(255,0,170,0.5)');
  assert.equal(hexToRgba('#AE0001', 0.8), 'rgba(174,0,1,0.8)');
  assert.equal(hexToRgba('bad', 0.4), 'rgba(255,251,235,0.4)');
  assert.deepEqual(mixHexRgb(0x000000, 0xffffff, 0.5), [128, 128, 128]);
  assert.deepEqual(mixHexRgb(0xff0000, 0x0000ff, 2), [0, 0, 255]);
});

test('resolveCurrentActNumber and resolveFinalePhaseInfo match standard and hidden act timelines (+20s shift)', () => {
  assert.equal(resolveCurrentActNumber(10, false, 0), 1);
  assert.equal(resolveCurrentActNumber(45, false, 0), 2);
  assert.equal(resolveCurrentActNumber(150, false, 0), 3);
  assert.equal(resolveCurrentActNumber(200, false, 0), 4);
  assert.equal(resolveCurrentActNumber(260, false, 0), 5);
  assert.equal(resolveCurrentActNumber(295, false, 0), 6);

  assert.equal(resolveFinalePhaseInfo(254.2, false, 0).key, 'breath');
  assert.equal(resolveFinalePhaseInfo(190, true, 20).key, 'seer');
  assert.equal(resolveFinalePhaseInfo(315, true, 20).key, 'curtain');
  assert.equal(resolveFinalePhaseInfo(325, true, 20).key, 'epilogue');
});
