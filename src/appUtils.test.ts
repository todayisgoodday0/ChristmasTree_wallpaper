import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeWishContent,
  sanitizeWishNickname,
  isTransientSafariNetworkError,
  isAuthSessionError,
  isMissingNicknameColumnError,
  resolveWishDisplayAuthor,
  normalizeSealColor,
  isValidClientId,
  computeWishDiff,
  explainSupabaseError,
  filterOutDeletedWishRows,
  mergePlazaAndLocalWishes,
  getFinaleDurationSeconds,
  normalizePreservingWhitespace,
  wrapParagraphByWord,
  wrapPreservingText,
  fitWishTextLayout,
  estimateWishTextWidth,
} from './wishUtils.ts';
import {
  extractChoseong,
  mergeParticipantDirectory,
  filterParticipants,
  resolveTargetUuid,
  formatShortUuid,
  createLifecycleScope,
  debounce,
  throttle,
  runChunked,
  scheduleIdleTask,
} from './adminUtils.ts';

// ===== wishSync =====
test('sanitizeWishContent strips control, zero-width, and BiDi characters and clamps to 45 chars', () => {
  assert.equal(sanitizeWishContent('  안녕\u200B\u202E하세요\n\t겨울  '), '안녕 하세요 겨울'.replace('안녕 하세요', '안녕하세요'));
  assert.equal(sanitizeWishContent('\u200B\uFEFF   \x07'), '');
  const longText = '가'.repeat(60);
  assert.equal(Array.from(sanitizeWishContent(longText)).length, 45);
});

test('normalizeSealColor maps legacy hex colors to valid seal colors', () => {
  assert.equal(normalizeSealColor('#ff2a55'), '#AE0001');
  assert.equal(normalizeSealColor('#10b981'), '#2A623D');
  assert.equal(normalizeSealColor('#00d4ff'), '#223164');
  assert.equal(normalizeSealColor('#ffd700'), '#EEBA35');
  assert.equal(normalizeSealColor('invalid'), '#AE0001');
});

test('isValidClientId mirrors SQL client_id constraint', () => {
  assert.equal(isValidClientId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidClientId('local-m123abc-xyz'), true);
  assert.equal(isValidClientId('bad id with spaces'), false);
  assert.equal(isValidClientId(''), false);
  assert.equal(isValidClientId('a'.repeat(121)), false);
});

test('computeWishDiff detects unjoined local wishes as added when remote baseline is empty', () => {
  const local = [
    { id: 'local-1', text: '따뜻한 겨울밤 되세요', sealCol: '#ff2a55' },
    { id: 'local-2', text: '   \u200B  ', sealCol: '#AE0001' },
  ];
  const syncedRemote = new Map();
  const diff = computeWishDiff(local, syncedRemote);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].id, 'local-1');
  assert.equal(diff.added[0].sealCol, '#AE0001');
  assert.equal(diff.updated.length, 0);
  assert.equal(diff.removedIds.length, 0);
});

test('computeWishDiff detects updates and removals against server-confirmed state', () => {
  const local = [
    { id: 'w-1', text: '수정된 소원', sealCol: '#2A623D' },
    { id: 'w-2', text: '그대로인 소원', sealCol: '#223164' },
  ];
  const syncedRemote = new Map([
    ['w-1', { id: 'w-1', text: '원래 소원', sealCol: '#AE0001' }],
    ['w-2', { id: 'w-2', text: '그대로인 소원', sealCol: '#223164' }],
    ['w-3', { id: 'w-3', text: '삭제될 소원', sealCol: '#EEBA35' }],
  ]);
  const diff = computeWishDiff(local, syncedRemote);
  assert.equal(diff.added.length, 0);
  assert.deepEqual(diff.updated, [{ id: 'w-1', text: '수정된 소원', sealCol: '#2A623D', author: '' }]);
  assert.deepEqual(diff.removedIds, ['w-3']);
});

test('explainSupabaseError maps P0001 trigger errors to Korean messages', () => {
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'Please wait a few seconds before posting another wish' }),
    /5초/,
  );
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'Please wait a few seconds before posting another wish (3s)' }),
    /3초/,
  );
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'Please wait a moment before editing again' }),
    /2초/,
  );
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'Hourly wish limit reached. Please try again later' }),
    /30회/,
  );
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'Wish posting is temporarily locked' }),
    /잠겨/,
  );
  assert.match(
    explainSupabaseError({ code: 'P0001', message: 'User is banned from posting wishes' }),
    /제한/,
  );
  assert.match(
    explainSupabaseError({ code: '42501', message: 'permission denied for function xmas_is_banned_internal' }),
    /xmas_is_banned_internal/,
  );
  assert.match(
    explainSupabaseError({ code: '23514', message: 'check constraint failed' }),
    /supabase_schema_secure\.sql/,
  );
});

test('mergePlazaAndLocalWishes keeps unsynced local letters visible and deduplicates confirmed ones', () => {
  const remote = [
    { id: 'r-1', user_id: 'u-1', client_id: 'c-1', content: '광장 저장 완료', seal_color: '#223164', created_at: '2026-12-24T00:00:00Z' },
    { id: 'r-2', user_id: 'u-2', client_id: 'c-2', content: '다른 분의 서신', seal_color: '#2A623D', created_at: '2026-12-24T00:01:00Z' },
  ];
  const local = [
    { id: 'c-1', text: '광장 저장 완료', sealCol: '#223164' },
    { id: 'c-pending', text: '전송 대기 서신', sealCol: '#AE0001' },
  ];
  const merged = mergePlazaAndLocalWishes(remote, local, 'u-1', true);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'c-pending');
  assert.equal(merged[0].isPending, true);
  assert.equal(merged[0].isLocal, true);
  assert.equal(merged[1].id, 'r-1');
  assert.equal(merged[1].isPending, false);
  assert.equal(merged[2].id, 'r-2');
});

test('filterOutDeletedWishRows and mergePlazaAndLocalWishes suppress recently deleted rows', () => {
  const rows = [
    { id: 'db-1', user_id: 'u-1', client_id: 'cli-1', content: '삭제할 서신', seal_color: '#AE0001' },
    { id: 'db-2', user_id: 'u-2', client_id: 'cli-2', content: '남을 서신', seal_color: '#223164' },
  ];
  const suppressed = new Map([
    ['cli-1', 5000],
    ['old-id', 500],
  ]);
  const kept = filterOutDeletedWishRows(rows, suppressed, 1000);
  assert.deepEqual(kept.map((r) => r.id), ['db-2']);

  const merged = mergePlazaAndLocalWishes(
    rows,
    [{ id: 'cli-1', text: '삭제할 서신', sealCol: '#AE0001' }],
    'u-1',
    true,
    suppressed,
    1000,
  );
  assert.deepEqual(merged.map((m) => m.id), ['db-2']);

  const afterExpiry = filterOutDeletedWishRows(rows, suppressed, 6000);
  assert.equal(afterExpiry.length, 2);
});

test('mergePlazaAndLocalWishes returns reversed local wishes while offline', () => {
  const local = [
    { id: 'a', text: '첫번째', sealCol: '#AE0001' },
    { id: 'b', text: '두번째', sealCol: '#EEBA35' },
  ];
  const merged = mergePlazaAndLocalWishes([], local, null, false);
  assert.deepEqual(merged.map((m) => m.id), ['b', 'a']);
  assert.equal(merged.every((m) => m.isLocal && !m.isPending), true);
});

test('getFinaleDurationSeconds matches 308s standard and 328s hidden act 3', () => {
  assert.equal(getFinaleDurationSeconds(false), 308);
  assert.equal(getFinaleDurationSeconds(true), 328);
});

test('sanitizeWishNickname and isMissingNicknameColumnError behave accurately', () => {
  assert.equal(sanitizeWishNickname('  별빛\u200B요정123456789  '), '별빛요정12345678');
  assert.equal(isMissingNicknameColumnError({ code: '42703', message: 'column xmas_wishes.nickname does not exist' }), true);
  assert.equal(isMissingNicknameColumnError({ code: 'PGRST204', message: "Could not find the 'nickname' column of 'xmas_wishes' in the schema cache" }), true);
  assert.equal(isMissingNicknameColumnError({ code: '42501', message: 'permission denied for table xmas_wishes' }), false);
});

test('resolveWishDisplayAuthor and mergePlazaAndLocalWishes prioritize DB nickname, then live presence, then own nickname', () => {
  const presenceMap = new Map([
    ['u-2', '달빛순록'],
    ['u-1', '눈꽃마법사'],
  ]);
  assert.equal(resolveWishDisplayAuthor({ nickname: '겨울별', user_id: 'u-2', isMine: false }, { nicknameByUserId: presenceMap }), '겨울별');
  assert.equal(resolveWishDisplayAuthor({ nickname: '', user_id: 'u-2', isMine: false }, { nicknameByUserId: presenceMap }), '달빛순록');
  assert.equal(resolveWishDisplayAuthor({ nickname: '', user_id: 'u-99', isMine: true }, { nicknameByUserId: presenceMap, currentUserNickname: '별빛요정' }), '별빛요정');
  assert.equal(resolveWishDisplayAuthor({ nickname: '', user_id: 'u-99', isMine: false }, { nicknameByUserId: presenceMap }), '');

  const merged = mergePlazaAndLocalWishes(
    [
      { id: 'r-1', user_id: 'u-1', client_id: 'c-1', content: '내 서신', seal_color: '#EEBA35', nickname: '' },
      { id: 'r-2', user_id: 'u-2', client_id: 'c-2', content: '남의 서신', seal_color: '#AE0001', nickname: '' },
      { id: 'r-3', user_id: 'u-3', client_id: 'c-3', content: '저장된 닉네임', seal_color: '#223164', nickname: '산타클로스' },
    ],
    [{ id: 'c-pending', text: '대기 중', sealCol: '#2A623D' }],
    'u-1',
    true,
    undefined,
    Date.now(),
    { nicknameByUserId: presenceMap, currentUserNickname: '눈꽃마법사' },
  );
  assert.equal(merged.find((m) => m.id === 'c-pending')?.author, '눈꽃마법사');
  assert.equal(merged.find((m) => m.id === 'r-1')?.author, '눈꽃마법사');
  assert.equal(merged.find((m) => m.id === 'r-2')?.author, '달빛순록');
  assert.equal(merged.find((m) => m.id === 'r-3')?.author, '산타클로스');
});

test('sanitizeWishContent normalizes macOS/iOS NFD Hangul and classifies Safari network/auth errors', () => {
  const nfdText = '가'.repeat(30).normalize('NFD');
  assert.equal(sanitizeWishContent(nfdText), '가'.repeat(30).normalize('NFC'));
  assert.equal(Array.from(sanitizeWishContent(nfdText)).length, 30);

  assert.equal(isTransientSafariNetworkError(new TypeError('Load failed')), true);
  assert.equal(isTransientSafariNetworkError({ name: 'AbortError', message: 'The operation was aborted.' }), true);
  assert.equal(isTransientSafariNetworkError({ message: "Lock broken by another request with the 'steal' option." }), true);
  assert.equal(isTransientSafariNetworkError({ code: 'P0001', message: 'Wish posting is temporarily locked' }), false);

  assert.equal(isAuthSessionError({ code: 'PGRST301', message: 'JWT expired' }), true);
  assert.equal(isAuthSessionError({ status: 401, message: 'Unauthorized' }), true);
  assert.equal(isAuthSessionError({ message: 'Auth session missing!' }), true);
  assert.equal(isAuthSessionError({ code: '42501', message: 'permission denied' }), false);
  assert.match(explainSupabaseError({ message: "Lock broken by another request with the 'steal' option." }), /세션 동기화/);
});

test('explainSupabaseError surfaces sanitized fallback code and mergePlazaAndLocalWishes preserves duplicate-text pending wish with distinct client_id', () => {
  assert.match(
    explainSupabaseError({ code: '57014', message: 'statement canceled' }),
    /\(코드: 57014\)/,
  );
  assert.equal(
    explainSupabaseError({ message: 'unexpected error without code' }),
    '광장 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  );

  const merged = mergePlazaAndLocalWishes(
    [
      { id: 'r-1', user_id: 'u-1', client_id: 'c-1', content: '메리 크리스마스', seal_color: '#AE0001' },
      { id: 'r-legacy', user_id: 'u-1', client_id: null, content: '레거시 서신', seal_color: '#223164' },
    ],
    [
      { id: 'c-1', text: '메리 크리스마스', sealCol: '#AE0001' },
      { id: 'c-2', text: '메리 크리스마스', sealCol: '#EEBA35' },
      { id: 'c-legacy-dup', text: '레거시 서신', sealCol: '#223164' },
    ],
    'u-1',
    true,
  );
  assert.deepEqual(merged.map((m) => m.id), ['c-2', 'r-1', 'r-legacy']);
  assert.equal(merged[0].isPending, true);
});

// ===== wishTextLayout (dynamic sizing preserved 100% verbatim) =====
test('normalizePreservingWhitespace preserves consecutive spaces and explicit newlines', () => {
  const input = '따뜻한  겨울밤\r\n모든 이들에게   행복이\r가득하길\t✦';
  assert.equal(
    normalizePreservingWhitespace(input),
    '따뜻한  겨울밤\n모든 이들에게   행복이\n가득하길  ✦',
  );
});

test('wrapParagraphByWord wraps Korean strictly by 어절 without losing multi-spaces', () => {
  const measure = (s: string) => estimateWishTextWidth(s, 20, 0.5);
  const text = '따뜻한  겨울밤 모든 이들에게   행복이 가득하길';
  const lines = wrapParagraphByWord(text, 220, measure);

  for (const ln of lines) {
    assert.ok(measure(ln) <= 220.5, `Line exceeded width: "${ln}" (${measure(ln)})`);
  }
  assert.ok(lines[0].includes('따뜻한  겨울밤'), `Expected preserved double space in "${lines[0]}"`);
  const joined = lines.join(' ');
  assert.ok(joined.includes('모든'));
  assert.ok(joined.includes('이들에게'));
  assert.ok(joined.includes('행복이'));
  assert.ok(joined.includes('가득하길'));
});

test('wrapPreservingText keeps explicit newlines and blank lines intact', () => {
  const measure = (s: string) => estimateWishTextWidth(s, 18, 0);
  const text = '첫 번째 줄\n\n세 번째  줄';
  const lines = wrapPreservingText(text, 500, measure);
  assert.deepEqual(lines, ['첫 번째 줄', '', '세 번째  줄']);
});

test('wrapParagraphByWord falls back to code-point split for an oversized unspaced token', () => {
  const measure = (s: string) => estimateWishTextWidth(s, 20, 0);
  const unspaced = '가나다라마바사아자차카타파하';
  const lines = wrapParagraphByWord(unspaced, 100, measure);
  assert.ok(lines.length >= 3);
  assert.equal(lines.join(''), unspaced);
  for (const ln of lines) {
    assert.ok(measure(ln) <= 100.5);
  }
});

test('fitWishTextLayout shrinks font size to satisfy BOTH width and height constraints', () => {
  const text = '올 한 해\n모두의 마음속에\n따뜻한 빛이\n오래 머물기를\n진심으로 바랍니다';
  const layout = fitWishTextLayout({
    text,
    maxWidth: 260,
    maxHeight: 110,
    minFontSize: 12,
    maxFontSize: 40,
    fontStep: 0.5,
    maxLines: 5,
  });
  assert.equal(layout.lines.length, 5);
  assert.ok(layout.fontSize < 24, `Expected vertical shrink below 24px, got ${layout.fontSize}`);
  assert.ok(layout.fitsWidth, 'Expected width to fit');
  assert.ok(layout.fitsHeight, `Expected height (${layout.totalHeight}) to fit 110`);
  assert.equal(layout.text, text);
});

test('fitWishTextLayout balances a short 2-line single paragraph without breaking 어절', () => {
  const text = '올해는 우리 모두 건강하고 행복했으면 좋겠습니다';
  const layout = fitWishTextLayout({
    text,
    maxWidth: 320,
    maxHeight: 120,
    minFontSize: 14,
    maxFontSize: 28,
    fontStep: 1,
    balanceSingleParagraph: true,
  });
  assert.ok(layout.fitsWidth && layout.fitsHeight);
  if (layout.lines.length === 2) {
    assert.ok(Array.from(layout.lines[1].trim()).length > 2, `Should avoid orphan tail: "${layout.lines[1]}"`);
  }
});

// ===== adminDirectory =====
test('extractChoseong converts Hangul syllables while preserving ASCII and jamo', () => {
  assert.equal(extractChoseong('별빛마법사'), 'ㅂㅂㅁㅂㅅ');
  assert.equal(extractChoseong('산타 Santa 24'), 'ㅅㅌsanta24');
  assert.equal(extractChoseong('ㄱㄴ'), 'ㄱㄴ');
});

test('mergeParticipantDirectory merges live presence and wish authors cleanly', () => {
  const items = mergeParticipantDirectory(
    [
      { nickname: '별빛마법사', session: 's1', uid: '11111111-2222-4333-8444-555555555555' },
      { nickname: '눈꽃요정', session: 's2', uid: '' },
    ],
    [
      { nickname: '별빛마법사', user_id: '11111111-2222-4333-8444-555555555555' },
      { nickname: '눈꽃요정', user_id: '99999999-8888-4777-8666-555555555555' },
      { nickname: '달빛순록', user_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    ],
  );
  assert.equal(items.length, 3);
  assert.equal(items[0].online, true);
  assert.equal(items.find((i) => i.nickname === '눈꽃요정')?.uid, '99999999-8888-4777-8666-555555555555');
  assert.equal(items.find((i) => i.nickname === '달빛순록')?.online, false);
  assert.equal(formatShortUuid('11111111-2222-4333-8444-555555555555'), '11111111…5555');
});

test('filterParticipants matches choseong, full nickname, and UUID prefix', () => {
  const items = mergeParticipantDirectory([
    { nickname: '별빛마법사', session: 's1', uid: '11111111-2222-4333-8444-555555555555' },
    { nickname: '달빛순록', session: 's2', uid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    { nickname: '눈꽃요정', session: 's3', uid: '99999999-8888-4777-8666-555555555555' },
  ]);
  assert.deepEqual(filterParticipants(items, 'ㅂㅂ').map((i) => i.nickname), ['별빛마법사']);
  assert.deepEqual(filterParticipants(items, 'ㄷㅂㅅㄹ').map((i) => i.nickname), ['달빛순록']);
  assert.deepEqual(filterParticipants(items, '눈꽃').map((i) => i.nickname), ['눈꽃요정']);
  assert.deepEqual(filterParticipants(items, 'aaaa').map((i) => i.nickname), ['달빛순록']);
});

test('resolveTargetUuid accepts raw UUID, exact nickname, or unique choseong match', () => {
  const items = mergeParticipantDirectory([
    { nickname: '별빛마법사', session: 's1', uid: '11111111-2222-4333-8444-555555555555' },
    { nickname: '달빛순록', session: 's2', uid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
  ]);
  assert.equal(resolveTargetUuid('11111111-2222-4333-8444-555555555555', items).uid, '11111111-2222-4333-8444-555555555555');
  assert.equal(resolveTargetUuid('별빛마법사', items).uid, '11111111-2222-4333-8444-555555555555');
  assert.equal(resolveTargetUuid('ㅂㅂ', items).uid, '11111111-2222-4333-8444-555555555555');
  assert.equal(resolveTargetUuid('없는닉네임', items).uid, null);
});

// ===== lifecycle =====
test('createLifecycleScope removes listeners, clears timers/intervals, and runs cleanups on dispose', async () => {
  const scope = createLifecycleScope();
  const target = new EventTarget();
  let eventCount = 0;
  let cleaned = 0;
  let fired = false;
  let ticks = 0;

  scope.on(target, 'ping', () => {
    eventCount++;
  });
  scope.addCleanup(() => {
    cleaned++;
  });
  scope.setTimeout(() => {
    fired = true;
  }, 40);
  scope.setInterval(() => {
    ticks++;
  }, 25);

  assert.equal(scope.size(), 4);
  target.dispatchEvent(new Event('ping'));
  assert.equal(eventCount, 1);

  scope.dispose();
  assert.equal(scope.size(), 0);
  assert.equal(cleaned, 1);

  target.dispatchEvent(new Event('ping'));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(eventCount, 1);
  assert.equal(fired, false);
  assert.equal(ticks, 0);
});

test('debounce coalesces rapid calls and supports cancel', async () => {
  const calls: number[] = [];
  const fn = debounce((v: number) => calls.push(v), 25);
  fn(1);
  fn(2);
  fn(3);
  await new Promise((r) => setTimeout(r, 45));
  assert.deepEqual(calls, [3]);

  fn(4);
  fn.cancel();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls, [3]);
});

test('throttle invokes immediately and flushes trailing argument once', async () => {
  const calls: number[] = [];
  const fn = throttle((v: number) => calls.push(v), 35);
  fn(1);
  fn(2);
  fn(3);
  assert.deepEqual(calls, [1]);
  await new Promise((r) => setTimeout(r, 55));
  assert.deepEqual(calls, [1, 3]);
});

test('runChunked processes every item in bounded batches with yields', async () => {
  const seen: number[] = [];
  let yields = 0;
  await runChunked([1, 2, 3, 4, 5], 2, (item) => seen.push(item), async () => {
    yields++;
  });
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
  assert.equal(yields, 2);
});

test('scheduleIdleTask can be cancelled before execution', async () => {
  let ran = false;
  const cancel = scheduleIdleTask(() => {
    ran = true;
  }, 50);
  cancel();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(ran, false);
});
