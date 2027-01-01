

export const VALID_SEAL_COLORS = ['#AE0001', '#2A623D', '#223164', '#EEBA35'] as const;
export type SealColor = (typeof VALID_SEAL_COLORS)[number];

export const MAX_WISH_LENGTH = 45;
export const MAX_NICKNAME_LENGTH = 12;
export const CLIENT_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,120}$/;

const LEGACY_SEAL_MAP: Record<string, SealColor> = {
  '#AE0001': '#AE0001',
  '#FF2A55': '#AE0001',
  '#2A623D': '#2A623D',
  '#1A472A': '#2A623D',
  '#10B981': '#2A623D',
  '#00FFA3': '#2A623D',
  '#15803D': '#2A623D',
  '#223164': '#223164',
  '#222F5B': '#223164',
  '#00D4FF': '#223164',
  '#0F1D4A': '#223164',
  '#EEBA35': '#EEBA35',
  '#ECB939': '#EEBA35',
  '#FFD25F': '#EEBA35',
  '#FFD700': '#EEBA35',
};

export interface WishRecord {
  id: string;
  text: string;
  sealCol: string;
  author?: string;
  nickname?: string;
}

export interface WishSyncDiff {
  added: Array<WishRecord & { sealCol: SealColor; author: string }>;
  updated: Array<WishRecord & { sealCol: SealColor; author: string }>;
  removedIds: string[];
}

export interface SupabaseLikeError {
  code?: string | number;
  status?: string | number;
  message?: string;
}

export function sanitizeWishContent(input: unknown, maxLen: number = MAX_WISH_LENGTH): string {
  const raw = String(input ?? '')
    .normalize('NFC')
    .replace(/[\x01-\x1F\x7F]/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\s\u00A0\u3000]+/g, ' ')
    .trim();
  return Array.from(raw).slice(0, maxLen).join('');
}

export function sanitizeWishNickname(input: unknown, maxLen: number = MAX_NICKNAME_LENGTH): string {
  return sanitizeWishContent(input, maxLen);
}

export function isTransientSafariNetworkError(err: SupabaseLikeError | string | unknown): boolean {
  const obj = typeof err === 'object' && err !== null ? (err as SupabaseLikeError) : null;
  const message = String(obj?.message ?? err ?? '');
  const name = String((obj as { name?: string } | null)?.name ?? '');
  if (name === 'AbortError' || name === 'NavigatorLockAcquireTimeoutError') return true;
  return /(Load failed|Failed to fetch|NetworkError|Lock broken|NavigatorLock|timed?\s*out|응답 시간 초과|network connection was lost|The request timed out)/i.test(message);
}

export function isAuthSessionError(err: SupabaseLikeError | string | unknown): boolean {
  const obj = typeof err === 'object' && err !== null ? (err as SupabaseLikeError) : null;
  const code = String(obj?.code ?? obj?.status ?? '');
  const message = String(obj?.message ?? err ?? '');
  if (code === '401' || code === 'PGRST301' || code === 'PGRST303') return true;
  return /(jwt expired|invalid.*jwt|auth session missing|not authenticated|bad jwt|session_not_found)/i.test(message);
}

export function isMissingNicknameColumnError(err: SupabaseLikeError | string | unknown): boolean {
  const obj = typeof err === 'object' && err !== null ? (err as SupabaseLikeError) : null;
  const code = String(obj?.code ?? '');
  const message = String(obj?.message ?? err ?? '');
  if (!/nickname/i.test(message)) return false;
  return code === '42703' || code === 'PGRST204' || /(does not exist|schema cache|unknown column|could not find)/i.test(message);
}

export function normalizeSealColor(color: unknown): SealColor {
  const key = String(color ?? '').trim().toUpperCase();
  return LEGACY_SEAL_MAP[key] ?? '#AE0001';
}

export function isValidClientId(id: unknown): id is string {
  return typeof id === 'string' && CLIENT_ID_PATTERN.test(id.trim());
}

export function computeWishDiff(
  localWishes: WishRecord[],
  syncedRemote: ReadonlyMap<string, WishRecord>,
): WishSyncDiff {
  const current = new Map<string, WishRecord & { sealCol: SealColor; author: string }>();
  for (const w of localWishes) {
    if (!w || !isValidClientId(w.id)) continue;
    const id = w.id.trim();
    const text = sanitizeWishContent(w.text);
    if (!text) continue;
    current.set(id, {
      id,
      text,
      sealCol: normalizeSealColor(w.sealCol),
      author: sanitizeWishNickname(w.nickname || w.author || ''),
    });
  }

  const added: Array<WishRecord & { sealCol: SealColor; author: string }> = [];
  const updated: Array<WishRecord & { sealCol: SealColor; author: string }> = [];
  const removedIds: string[] = [];

  for (const w of current.values()) {
    const prev = syncedRemote.get(w.id);
    if (!prev) {
      added.push(w);
    } else if (
      sanitizeWishContent(prev.text) !== w.text ||
      normalizeSealColor(prev.sealCol) !== w.sealCol
    ) {
      updated.push(w);
    }
  }

  for (const id of syncedRemote.keys()) {
    if (!current.has(id)) {
      removedIds.push(id);
    }
  }

  return { added, updated, removedIds };
}

export function explainSupabaseError(err: SupabaseLikeError | string | unknown): string {
  const obj = typeof err === 'object' && err !== null ? (err as SupabaseLikeError) : null;
  const message = String(obj?.message ?? err ?? '알 수 없는 오류');
  const code = String(obj?.code ?? obj?.status ?? '');

  if (/wait a few seconds before posting/i.test(message)) {
    const secMatch = message.match(/\((\d+)s\)/i);
    if (secMatch) {
      return `잠시 후 다시 시도해 주세요. (${secMatch[1]}초 후 작성 가능 · 참여자별 5초 간격)`;
    }
    return '잠시 후 다시 시도해 주세요. (서신 연속 작성은 참여자별 5초 간격이 필요합니다.)';
  }
  if (/wait a moment before editing/i.test(message)) {
    return '잠시 후 수정해 주세요. (서신 수정은 2초 간격이 필요합니다.)';
  }
  if (/hourly wish limit/i.test(message)) {
    return '시간당 서신 작성 상한(30회)에 도달했습니다. 잠시 후 다시 시도해 주세요.';
  }
  if (/maximum 10 wishes/i.test(message)) {
    return '광장에는 1인당 최대 10개의 서신만 등록할 수 있습니다.';
  }
  if (/temporarily locked/i.test(message)) {
    return '현재 관리자에 의해 광장 서신 작성이 잠시 잠겨 있습니다.';
  }
  if (/banned from (posting|editing)/i.test(message)) {
    return '현재 서신 작성 및 수정 권한이 제한되어 있습니다.';
  }
  if (/between 1 and 45 characters/i.test(message)) {
    return '서신은 공백·제어 문자를 제외하고 1~45자로 입력해 주세요.';
  }
  if (/immutable wish metadata/i.test(message)) {
    return '서신 기본 정보는 변경할 수 없습니다. 새로고침 후 다시 시도해 주세요.';
  }
  if (/Lock broken|NavigatorLock|AbortError/i.test(message)) {
    return '브라우저 세션 동기화가 잠시 지연되었습니다. 다시 전송해 주세요.';
  }
  if (/Failed to fetch|NetworkError|Load failed|network connection was lost|timed?\s*out|응답 시간 초과/i.test(message)) {
    return '네트워크 응답이 지연되었어요. 잠시 후 다시 시도해 주세요.';
  }
  if (/Invalid API key|invalid.*jwt|401|403/i.test(message) || code === '401' || code === '403') {
    return 'Publishable Key 및 인증 설정을 확인하세요.';
  }
  if (/anonymous|signups not allowed/i.test(message)) {
    return 'Authentication > Anonymous Sign-Ins를 활성화하세요.';
  }
  if (code === '42P01' || /relation .* does not exist/i.test(message)) {
    return 'SQL 파일을 Supabase SQL Editor에서 실행하세요.';
  }
  if (code === '42501' || /permission denied|row-level security/i.test(message)) {
    if (/xmas_is_banned_internal/i.test(message)) {
      return 'DB RLS 정책의 함수 권한 오류(xmas_is_banned_internal)입니다. 최신 SQL(xmas_am_i_banned 패치)을 실행해 주세요.';
    }
    return 'RLS 정책 및 authenticated 권한을 확인하세요.';
  }
  if (code === '23514' || code === '22001' || /check constraint|value too long/i.test(message)) {
    return '서신 글자 수 제한(DB CHECK 제약)이 초과되었습니다. supabase_schema_secure.sql을 확인해 주세요.';
  }
  if (code === 'PGRST116') {
    return '고정 공용 방 레코드가 있는지 확인하세요.';
  }
  const safeCode = code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24);
  return safeCode
    ? `광장 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요. (코드: ${safeCode})`
    : '광장 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
}

export interface RemoteWishRow {
  id: string;
  user_id?: string | null;
  client_id?: string | null;
  content?: string | null;
  seal_color?: string | null;
  nickname?: string | null;
  author_name?: string | null;
  author?: string | null;
  created_at?: string | null;
}

export interface MergedFeedWish {
  id: string;
  client_id?: string | null;
  userId?: string | null;
  text: string;
  sealCol: SealColor;
  author: string;
  createdAt: string | null;
  isMine: boolean;
  isLocal: boolean;
  isPending: boolean;
}

export interface AuthorResolveOptions {
  nicknameByUserId?: ReadonlyMap<string, string> | Record<string, string> | null;
  currentUserNickname?: string | null;
}

function lookupNickname(
  mapOrObj: AuthorResolveOptions['nicknameByUserId'],
  userId: string | null | undefined,
): string {
  if (!mapOrObj || !userId) return '';
  const key = String(userId);
  if (mapOrObj instanceof Map) {
    return sanitizeWishNickname(mapOrObj.get(key) ?? '');
  }
  return sanitizeWishNickname((mapOrObj as Record<string, string>)[key] ?? '');
}

export function resolveWishDisplayAuthor(
  wish: {
    nickname?: string | null;
    author_name?: string | null;
    author?: string | null;
    user_id?: string | null;
    userId?: string | null;
    isMine?: boolean;
  },
  opts?: AuthorResolveOptions,
): string {
  const direct = sanitizeWishNickname(wish?.nickname || wish?.author_name || wish?.author || '');
  if (direct) return direct;
  const uid = wish?.user_id ?? wish?.userId ?? null;
  const live = lookupNickname(opts?.nicknameByUserId, uid);
  if (live) return live;
  if (wish?.isMine) {
    const mine = sanitizeWishNickname(opts?.currentUserNickname ?? '');
    if (mine) return mine;
  }
  return '';
}

export function filterOutDeletedWishRows<T extends RemoteWishRow>(
  rows: T[],
  suppressedKeys?: ReadonlySet<string> | ReadonlyMap<string, number>,
  nowMs: number = Date.now(),
): T[] {
  if (!suppressedKeys || suppressedKeys.size === 0) return Array.isArray(rows) ? rows : [];
  const isSuppressed = (key: string | null | undefined): boolean => {
    if (!key) return false;
    const k = String(key);
    if (suppressedKeys instanceof Map) {
      const exp = suppressedKeys.get(k);
      return typeof exp === 'number' && exp > nowMs;
    }
    return (suppressedKeys as ReadonlySet<string>).has(k);
  };
  return (rows || []).filter((w) => {
    if (!w) return false;
    if (isSuppressed(w.id)) return false;
    if (w.client_id && isSuppressed(w.client_id)) return false;
    return true;
  });
}

export function mergePlazaAndLocalWishes(
  remoteRows: RemoteWishRow[],
  localWishes: WishRecord[],
  currentUserId: string | null | undefined,
  onlineConnected: boolean,
  suppressedKeys?: ReadonlySet<string> | ReadonlyMap<string, number>,
  nowMs: number = Date.now(),
  authorOpts?: AuthorResolveOptions,
): MergedFeedWish[] {
  const myNick = sanitizeWishNickname(authorOpts?.currentUserNickname ?? '');
  if (!onlineConnected) {
    return [...localWishes]
      .reverse()
      .filter((w) => w && sanitizeWishContent(w.text))
      .map((w) => ({
        id: w.id,
        client_id: w.id,
        text: sanitizeWishContent(w.text),
        sealCol: normalizeSealColor(w.sealCol),
        author: sanitizeWishNickname(w.nickname || w.author || myNick),
        createdAt: null,
        isMine: true,
        isLocal: true,
        isPending: false,
      }));
  }

  const visibleRemote = filterOutDeletedWishRows(remoteRows, suppressedKeys, nowMs);
  const remoteItems: MergedFeedWish[] = [];
  const seenClientIds = new Set<string>();
  const seenMineTextNoClientId = new Set<string>();

  for (const w of visibleRemote) {
    if (!w) continue;
    const text = sanitizeWishContent(w.content);
    if (!text) continue;
    const isMine = Boolean(currentUserId && w.user_id === currentUserId);
    if (w.client_id) seenClientIds.add(String(w.client_id));
    else if (isMine) seenMineTextNoClientId.add(text.toLowerCase());
    remoteItems.push({
      id: String(w.id),
      client_id: w.client_id ?? null,
      userId: w.user_id ?? null,
      text,
      sealCol: normalizeSealColor(w.seal_color),
      author: resolveWishDisplayAuthor({ ...w, isMine }, authorOpts),
      createdAt: w.created_at ?? null,
      isMine,
      isLocal: false,
      isPending: false,
    });
  }

  const isIdSuppressed = (id: string): boolean => {
    if (!suppressedKeys || suppressedKeys.size === 0) return false;
    if (suppressedKeys instanceof Map) {
      const exp = suppressedKeys.get(id);
      return typeof exp === 'number' && exp > nowMs;
    }
    return (suppressedKeys as ReadonlySet<string>).has(id);
  };

  const pendingItems: MergedFeedWish[] = [];
  for (const w of [...(localWishes || [])].reverse()) {
    if (!w || !w.id) continue;
    if (isIdSuppressed(w.id)) continue;
    const text = sanitizeWishContent(w.text);
    if (!text) continue;
    if (seenClientIds.has(w.id) || seenMineTextNoClientId.has(text.toLowerCase())) continue;
    pendingItems.push({
      id: w.id,
      client_id: w.id,
      text,
      sealCol: normalizeSealColor(w.sealCol),
      author: sanitizeWishNickname(w.nickname || w.author || myNick),
      createdAt: null,
      isMine: true,
      isLocal: true,
      isPending: true,
    });
  }

  return [...pendingItems, ...remoteItems];
}

export function getFinaleDurationSeconds(rtpUnlocked: boolean): number {
  return rtpUnlocked ? 328 : 308;
}

export interface WishTextLayoutOptions {
  text: string;
  maxWidth: number;
  maxHeight: number;
  minFontSize: number;
  maxFontSize: number;
  fontStep?: number;
  maxLines?: number;
  balanceSingleParagraph?: boolean;
  lineHeightFn?: (fontSize: number) => number;
  letterSpacingFn?: (fontSize: number) => number;
  measureText?: (line: string, fontSize: number, letterSpacing: number) => number;
}

export interface WishTextLayoutResult {
  lines: string[];
  text: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  maxLineWidth: number;
  totalHeight: number;
  fitsWidth: boolean;
  fitsHeight: boolean;
}

const DEFAULT_LINE_HEIGHT_FN = (sz: number): number =>
  sz >= 32 ? 1.28 : sz >= 24 ? 1.36 : 1.44;

const DEFAULT_LETTER_SPACING_FN = (sz: number): number =>
  sz >= 32 ? sz * 0.05 : sz >= 22 ? sz * 0.03 : sz * 0.012;

export function normalizePreservingWhitespace(raw: string): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g, '');
}

export function estimateWishTextWidth(
  line: string,
  fontSize: number,
  letterSpacing = 0,
): number {
  const chars = Array.from(String(line ?? ''));
  if (chars.length === 0) return 0;
  let w = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const code = ch.codePointAt(0) ?? 0;
    if (ch === ' ') w += fontSize * 0.34;
    else if (code >= 0xac00 && code <= 0xd7a3) w += fontSize * 0.96;
    else if (code >= 0x1100 && code <= 0x11ff) w += fontSize * 0.72;
    else if (code >= 0x3130 && code <= 0x318f) w += fontSize * 0.88;
    else if (code >= 0x3000 && code <= 0x9fff) w += fontSize * 0.96;
    else if (code > 0x1f000) w += fontSize * 1.05;
    else if (/[.,!?;:'"()[\]·~]/.test(ch)) w += fontSize * 0.32;
    else if (/[A-Z]/.test(ch)) w += fontSize * 0.68;
    else w += fontSize * 0.56;
  }
  return w + Math.max(0, chars.length - 1) * letterSpacing;
}

function splitLongTokenByCodePoint(
  token: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const chars = Array.from(token);
  if (chars.length <= 1) return [token];
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = cur + ch;
    if (cur && measure(next) > maxWidth) {
      out.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function tokenizePreservingSpaces(paragraph: string): Array<{ text: string; isSpace: boolean }> {
  const tokens: Array<{ text: string; isSpace: boolean }> = [];
  let i = 0;
  while (i < paragraph.length) {
    const isSpace = paragraph[i] === ' ';
    let j = i + 1;
    while (j < paragraph.length && (paragraph[j] === ' ') === isSpace) {
      j++;
    }
    tokens.push({ text: paragraph.slice(i, j), isSpace });
    i = j;
  }
  return tokens;
}

export function wrapParagraphByWord(
  paragraph: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  if (paragraph.length === 0) return [''];
  if (measure(paragraph) <= maxWidth) return [paragraph];

  const tokens = tokenizePreservingSpaces(paragraph);
  const lines: string[] = [];
  let cur = '';
  let pendingSpace = '';

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.isSpace) {
      if (!cur && lines.length === 0) {
        cur = tok.text;
      } else {
        pendingSpace += tok.text;
      }
      continue;
    }

    const candidate = cur + pendingSpace + tok.text;
    if (cur && measure(candidate) > maxWidth) {
      lines.push(cur);
      pendingSpace = '';
      if (measure(tok.text) <= maxWidth) {
        cur = tok.text;
      } else {
        const chunks = splitLongTokenByCodePoint(tok.text, maxWidth, measure);
        for (let k = 0; k < chunks.length - 1; k++) lines.push(chunks[k]);
        cur = chunks[chunks.length - 1];
      }
    } else if (!cur && measure(candidate) > maxWidth) {
      pendingSpace = '';
      const chunks = splitLongTokenByCodePoint(tok.text, maxWidth, measure);
      for (let k = 0; k < chunks.length - 1; k++) lines.push(chunks[k]);
      cur = chunks[chunks.length - 1];
    } else {
      cur = candidate;
      pendingSpace = '';
    }
  }

  if (pendingSpace) {
    if (measure(cur + pendingSpace) <= maxWidth) cur += pendingSpace;
  }
  lines.push(cur);
  return lines;
}

export function wrapPreservingText(
  rawText: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const normalized = normalizePreservingWhitespace(rawText);
  const paragraphs = normalized.split('\n');
  const lines: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const wrapped = wrapParagraphByWord(paragraphs[i], maxWidth, measure);
    for (let j = 0; j < wrapped.length; j++) lines.push(wrapped[j]);
  }
  return lines.length > 0 ? lines : [''];
}

function rebalanceTwoLines(
  paragraph: string,
  maxWidth: number,
  measure: (s: string) => number,
): [string, string] | null {
  const breakPositions: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < paragraph.length) {
    if (paragraph[i] === ' ') {
      let j = i + 1;
      while (j < paragraph.length && paragraph[j] === ' ') j++;
      if (i > 0 && j < paragraph.length) breakPositions.push({ start: i, end: j });
      i = j;
    } else {
      i++;
    }
  }
  if (breakPositions.length === 0) return null;

  let best: [string, string] | null = null;
  let bestScore = Infinity;
  for (let k = 0; k < breakPositions.length; k++) {
    const bp = breakPositions[k];
    const l1 = paragraph.slice(0, bp.start);
    const l2 = paragraph.slice(bp.end);
    const w1 = measure(l1);
    const w2 = measure(l2);
    if (w1 > maxWidth || w2 > maxWidth) continue;
    const len1 = Array.from(l1.trim()).length;
    const len2 = Array.from(l2.trim()).length;
    let score = Math.abs(w1 - w2);
    if (len1 <= 2 || len2 <= 2) score += 120;
    if (score < bestScore) {
      bestScore = score;
      best = [l1, l2];
    }
  }
  return best;
}

export function fitWishTextLayout(options: WishTextLayoutOptions): WishTextLayoutResult {
  const normalized = normalizePreservingWhitespace(options.text);
  const maxWidth = Math.max(40, options.maxWidth);
  const maxHeight = Math.max(16, options.maxHeight);
  const minFont = Math.max(8, options.minFontSize);
  const maxFont = Math.max(minFont, options.maxFontSize);
  const step = Math.max(0.25, options.fontStep ?? 0.5);
  const maxLines = Math.max(1, options.maxLines ?? 6);
  const lineHeightFn = options.lineHeightFn ?? DEFAULT_LINE_HEIGHT_FN;
  const letterSpacingFn = options.letterSpacingFn ?? DEFAULT_LETTER_SPACING_FN;
  const measureFn = options.measureText ?? estimateWishTextWidth;
  const isSingleParagraph = !normalized.includes('\n');
  const balance = options.balanceSingleParagraph !== false && isSingleParagraph;

  const evaluate = (fontSize: number): WishTextLayoutResult => {
    const lineHeight = Number(lineHeightFn(fontSize).toFixed(3));
    const letterSpacing = Number(letterSpacingFn(fontSize).toFixed(3));
    const measure = (s: string) => measureFn(s, fontSize, letterSpacing);

    let lines = wrapPreservingText(normalized, maxWidth, measure);
    if (balance && lines.length === 2) {
      const balanced = rebalanceTwoLines(normalized, maxWidth, measure);
      if (balanced) lines = balanced;
    }

    const maxLineWidth = lines.reduce((acc, ln) => Math.max(acc, measure(ln)), 0);
    const totalHeight = lines.length * fontSize * lineHeight;
    const fitsWidth = maxLineWidth <= maxWidth + 0.5;
    const fitsHeight = totalHeight <= maxHeight + 0.5 && lines.length <= maxLines;

    return {
      lines,
      text: lines.join('\n'),
      fontSize: Number(fontSize.toFixed(2)),
      lineHeight,
      letterSpacing,
      maxLineWidth,
      totalHeight,
      fitsWidth,
      fitsHeight,
    };
  };

  let lastResult = evaluate(minFont);
  for (let sz = maxFont; sz >= minFont - 0.001; sz -= step) {
    const clamped = Math.max(minFont, sz);
    const res = evaluate(clamped);
    lastResult = res;
    if (res.fitsWidth && res.fitsHeight) {
      return res;
    }
    if (clamped === minFont) break;
  }

  return lastResult;
}
