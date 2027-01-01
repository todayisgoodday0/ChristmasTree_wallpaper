

export const CHOSEONG_LIST: readonly string[] = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
  'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

export interface DirectoryPresenceEntry {
  nickname?: string;
  session?: string;
  uid?: string;
}

export interface DirectoryWishEntry {
  nickname?: string;
  user_id?: string;
  uid?: string;
}

export interface ParticipantDirectoryItem {
  nickname: string;
  uid: string;
  session: string;
  online: boolean;
  source: 'presence' | 'wish';
  choseong: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHOSEONG_QUERY_RE = /^[ㄱ-ㅎ\s]+$/;

export function extractChoseong(text: string): string {
  const input = String(text ?? '');
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = Math.floor((code - 0xac00) / 588);
      out += CHOSEONG_LIST[idx] ?? '';
    } else if (code >= 0x3131 && code <= 0x314e) {
      out += input[i];
    } else if (!/\s/.test(input[i])) {
      out += input[i].toLowerCase();
    }
  }
  return out;
}

export function isChoseongQuery(query: string): boolean {
  const q = String(query ?? '').trim();
  return q.length > 0 && CHOSEONG_QUERY_RE.test(q);
}

export function formatShortUuid(uid: string): string {
  const s = String(uid ?? '').trim();
  if (!s) return '미연결';
  if (s.length <= 13) return s;
  return `${s.slice(0, 8)}…${s.slice(-4)}`;
}

export function mergeParticipantDirectory(
  presence: DirectoryPresenceEntry[] = [],
  wishes: DirectoryWishEntry[] = [],
): ParticipantDirectoryItem[] {
  const byKey = new Map<string, ParticipantDirectoryItem>();
  const wishUidByNick = new Map<string, string>();

  for (const w of wishes) {
    const nick = String(w?.nickname ?? '').trim();
    const uid = String(w?.user_id ?? w?.uid ?? '').trim();
    if (nick && uid && !wishUidByNick.has(nick.toLowerCase())) {
      wishUidByNick.set(nick.toLowerCase(), uid);
    }
  }

  for (const p of presence) {
    const nickname = String(p?.nickname ?? '').trim() || '익명 손님';
    const rawUid = String(p?.uid ?? '').trim();
    const uid = rawUid || wishUidByNick.get(nickname.toLowerCase()) || '';
    const session = String(p?.session ?? '').trim();
    const key = uid ? `u:${uid.toLowerCase()}` : `p:${nickname.toLowerCase()}:${session}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        nickname,
        uid,
        session,
        online: true,
        source: 'presence',
        choseong: extractChoseong(nickname),
      });
    }
  }

  for (const w of wishes) {
    const nickname = String(w?.nickname ?? '').trim() || '익명 손님';
    const uid = String(w?.user_id ?? w?.uid ?? '').trim();
    if (!uid) continue;
    const key = `u:${uid.toLowerCase()}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        nickname,
        uid,
        session: '',
        online: false,
        source: 'wish',
        choseong: extractChoseong(nickname),
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (Boolean(a.uid) !== Boolean(b.uid)) return a.uid ? -1 : 1;
    return a.nickname.localeCompare(b.nickname, 'ko');
  });
}

export function filterParticipants(
  items: ParticipantDirectoryItem[],
  query: string,
): ParticipantDirectoryItem[] {
  const q = String(query ?? '').trim();
  if (!q) return items;
  const qLower = q.toLowerCase();
  const qCompact = qLower.replace(/\s+/g, '');
  const qCho = isChoseongQuery(q) ? q.replace(/\s+/g, '') : '';

  return items.filter((item) => {
    if (qCho && item.choseong.includes(qCho)) return true;
    const nickNorm = item.nickname.toLowerCase().replace(/\s+/g, '');
    if (nickNorm.includes(qCompact)) return true;
    if (item.uid && item.uid.toLowerCase().includes(qLower)) return true;
    if (item.choseong.includes(extractChoseong(q))) return true;
    return false;
  });
}

export function resolveTargetUuid(
  input: string,
  items: ParticipantDirectoryItem[],
): { uid: string | null; reason?: string; matched?: ParticipantDirectoryItem } {
  const raw = String(input ?? '').trim();
  if (!raw) return { uid: null, reason: '대상 UUID 또는 닉네임/초성을 입력하세요.' };
  if (UUID_RE.test(raw)) return { uid: raw };

  const rawLower = raw.toLowerCase();
  const exact = items.filter((it) => it.uid && it.nickname.trim().toLowerCase() === rawLower);
  if (exact.length === 1) return { uid: exact[0].uid, matched: exact[0] };

  const filtered = filterParticipants(items, raw).filter((it) => Boolean(it.uid));
  if (filtered.length === 1) return { uid: filtered[0].uid, matched: filtered[0] };
  if (filtered.length > 1) {
    return {
      uid: null,
      reason: `동일 검색 결과 ${filtered.length}명 — 목록에서 대상을 선택하세요.`,
    };
  }
  return { uid: null, reason: '일치하는 접속자/작성자 UUID를 찾지 못했습니다.' };
}

export type Disposer = () => void;

export interface LifecycleScope {
  on<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (ev: WindowEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  on<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    listener: (ev: DocumentEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  on(
    target: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): Disposer;
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout> | null | undefined): void;
  setInterval(fn: () => void, ms: number): ReturnType<typeof setInterval>;
  clearInterval(id: ReturnType<typeof setInterval> | null | undefined): void;
  requestAnimationFrame(fn: FrameRequestCallback): number;
  cancelAnimationFrame(id: number | null | undefined): void;
  addCleanup(fn: Disposer): Disposer;
  dispose(): void;
  size(): number;
}

export function createLifecycleScope(): LifecycleScope {
  const cleanups = new Set<Disposer>();
  const timeouts = new Set<ReturnType<typeof setTimeout>>();
  const intervals = new Set<ReturnType<typeof setInterval>>();
  const rafIds = new Set<number>();

  const addCleanup = (fn: Disposer): Disposer => {
    cleanups.add(fn);
    return () => {
      if (cleanups.delete(fn)) fn();
    };
  };

  const on = (
    target: EventTarget | null | undefined,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): Disposer => {
    if (!target || typeof target.addEventListener !== 'function') return () => {};
    target.addEventListener(type, listener, options);
    return addCleanup(() => {
      try {
        target.removeEventListener(type, listener, options);
      } catch {

      }
    });
  };

  const trackedSetTimeout = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = globalThis.setTimeout(() => {
      timeouts.delete(id);
      fn();
    }, ms);
    timeouts.add(id);
    return id;
  };

  const trackedClearTimeout = (id: ReturnType<typeof setTimeout> | null | undefined): void => {
    if (id == null) return;
    timeouts.delete(id);
    globalThis.clearTimeout(id);
  };

  const trackedSetInterval = (fn: () => void, ms: number): ReturnType<typeof setInterval> => {
    const id = globalThis.setInterval(fn, ms);
    intervals.add(id);
    return id;
  };

  const trackedClearInterval = (id: ReturnType<typeof setInterval> | null | undefined): void => {
    if (id == null) return;
    intervals.delete(id);
    globalThis.clearInterval(id);
  };

  const trackedRaf = (fn: FrameRequestCallback): number => {
    const rafFn =
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame.bind(globalThis)
        : (cb: FrameRequestCallback) => Number(globalThis.setTimeout(() => cb(Date.now()), 16));
    const id = rafFn((ts) => {
      rafIds.delete(id);
      fn(ts);
    });
    rafIds.add(id);
    return id;
  };

  const trackedCancelRaf = (id: number | null | undefined): void => {
    if (id == null) return;
    rafIds.delete(id);
    if (typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(id);
    } else {
      globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
    }
  };

  const dispose = (): void => {
    for (const fn of [...cleanups]) {
      cleanups.delete(fn);
      try {
        fn();
      } catch {

      }
    }
    for (const id of [...timeouts]) {
      timeouts.delete(id);
      globalThis.clearTimeout(id);
    }
    for (const id of [...intervals]) {
      intervals.delete(id);
      globalThis.clearInterval(id);
    }
    for (const id of [...rafIds]) {
      trackedCancelRaf(id);
    }
  };

  return {
    on: on as LifecycleScope['on'],
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    requestAnimationFrame: trackedRaf,
    cancelAnimationFrame: trackedCancelRaf,
    addCleanup,
    dispose,
    size: () => cleanups.size + timeouts.size + intervals.size + rafIds.size,
  };
}

export function scheduleIdleTask(fn: () => void, timeoutMs: number = 1200): Disposer {
  const g = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  let cancelled = false;
  let idleId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    if (cancelled) return;
    cancelled = true;
    fn();
  };

  if (typeof g.requestIdleCallback === 'function') {
    idleId = g.requestIdleCallback(run, { timeout: Math.max(100, timeoutMs) });
    return () => {
      cancelled = true;
      if (idleId != null && typeof g.cancelIdleCallback === 'function') {
        g.cancelIdleCallback(idleId);
      }
    };
  }

  timerId = globalThis.setTimeout(run, Math.min(320, Math.max(16, timeoutMs)));
  return () => {
    cancelled = true;
    if (timerId != null) globalThis.clearTimeout(timerId);
  };
}

export function debounce<T extends (...args: never[]) => void>(
  fn: T,
  waitMs: number,
): ((...args: Parameters<T>) => void) & { cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wrapped = (...args: Parameters<T>) => {
    if (timer != null) globalThis.clearTimeout(timer);
    timer = globalThis.setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };
  wrapped.cancel = () => {
    if (timer != null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
  };
  return wrapped;
}

export function throttle<T extends (...args: never[]) => void>(
  fn: T,
  intervalMs: number,
): ((...args: Parameters<T>) => void) & { cancel: () => void } {
  let lastRun = 0;
  let trailingTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: Parameters<T> | null = null;

  const wrapped = (...args: Parameters<T>) => {
    const now = Date.now();
    const elapsed = now - lastRun;
    if (elapsed >= intervalMs) {
      lastRun = now;
      if (trailingTimer != null) {
        globalThis.clearTimeout(trailingTimer);
        trailingTimer = null;
        pendingArgs = null;
      }
      fn(...args);
      return;
    }
    pendingArgs = args;
    if (trailingTimer == null) {
      trailingTimer = globalThis.setTimeout(() => {
        trailingTimer = null;
        lastRun = Date.now();
        const a = pendingArgs;
        pendingArgs = null;
        if (a) fn(...a);
      }, intervalMs - elapsed);
    }
  };
  wrapped.cancel = () => {
    if (trailingTimer != null) {
      globalThis.clearTimeout(trailingTimer);
      trailingTimer = null;
    }
    pendingArgs = null;
  };
  return wrapped;
}

export async function runChunked<T>(
  items: readonly T[],
  chunkSize: number,
  worker: (item: T, index: number) => void,
  yieldFn: () => Promise<void> = () => new Promise((resolve) => globalThis.setTimeout(resolve, 0)),
): Promise<void> {
  const step = Math.max(1, Math.floor(chunkSize));
  for (let i = 0; i < items.length; i += step) {
    const end = Math.min(items.length, i + step);
    for (let j = i; j < end; j++) {
      worker(items[j], j);
    }
    if (end < items.length) {
      await yieldFn();
    }
  }
}
