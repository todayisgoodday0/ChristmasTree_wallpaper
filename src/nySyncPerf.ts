

export interface NtpSample {
  clientSendMs: number;
  serverMs: number;
  clientRecvMs: number;
}

export interface ClockSyncState {
  offsetMs: number;
  rttMs: number;
  sampleCount: number;
}

export function estimateNtpSampleOffset(s: NtpSample): { offsetMs: number; rttMs: number } {
  const rttMs = Math.max(0, s.clientRecvMs - s.clientSendMs);
  const midpoint = s.clientSendMs + rttMs * 0.5;
  return { offsetMs: s.serverMs - midpoint, rttMs };
}

export function computeMedianOffset(samples: NtpSample[]): ClockSyncState {
  if (samples.length === 0) return { offsetMs: 0, rttMs: 0, sampleCount: 0 };
  const evaluated = samples
    .map(estimateNtpSampleOffset)
    .sort((a, b) => a.rttMs - b.rttMs);

  const best = evaluated.slice(0, Math.max(1, Math.ceil(evaluated.length / 2)));
  const offsets = best.map(x => x.offsetMs).sort((a, b) => a - b);
  const mid = Math.floor(offsets.length / 2);
  const medianOffset = offsets.length % 2 === 1
    ? offsets[mid]
    : (offsets[mid - 1] + offsets[mid]) * 0.5;
  const avgRtt = best.reduce((acc, x) => acc + x.rttMs, 0) / best.length;
  return {
    offsetMs: Math.round(medianOffset),
    rttMs: Math.round(avgRtt),
    sampleCount: samples.length,
  };
}

export function getSyncedNowMs(sync: ClockSyncState, localNowMs = Date.now()): number {
  return localNowMs + sync.offsetMs;
}

export interface BatchCoalescer<T> {
  push: (item: T) => void;
  flushNow: () => void;
  dispose: () => void;
}

export function createBatchCoalescer<T>(
  onFlush: (items: T[]) => void,
  intervalMs = 100
): BatchCoalescer<T> {
  let queue: T[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flushNow = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) return;
    const batch = queue;
    queue = [];
    onFlush(batch);
  };

  const push = (item: T) => {
    queue.push(item);
    if (timer === null) {
      timer = setTimeout(flushNow, intervalMs);
    }
  };

  const dispose = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    queue = [];
  };

  return { push, flushNow, dispose };
}

export type PerfTier = 'high' | 'mid' | 'low';

export function decideDroneBudget(avgFps: number, isMobile: boolean): { tier: PerfTier; droneCount: number; maxBurstMul: number } {
  if (isMobile) {
    if (avgFps < 34) return { tier: 'low', droneCount: 280, maxBurstMul: 0.55 };
    if (avgFps < 48) return { tier: 'mid', droneCount: 400, maxBurstMul: 0.72 };
    return { tier: 'mid', droneCount: 520, maxBurstMul: 0.85 };
  }
  if (avgFps < 36) return { tier: 'low', droneCount: 420, maxBurstMul: 0.62 };
  if (avgFps < 50) return { tier: 'mid', droneCount: 720, maxBurstMul: 0.80 };
  return { tier: 'high', droneCount: 1120, maxBurstMul: 1.0 };
}

export function sampleBeatEnergy(
  elapsedSec: number,
  act: number,
  fftBins?: Uint8Array | null
): number {
  if (fftBins && fftBins.length > 4) {
    let sum = 0;
    const end = Math.min(fftBins.length, 24);
    for (let i = 0; i < end; i++) sum += fftBins[i];
    const norm = sum / (end * 255);
    return Math.min(1, Math.max(0, norm * 1.45));
  }

  const bpm = act === 1 ? 68 : act === 2 ? 88 : act === 3 ? 102 : act === 4 ? 116 : act === 5 ? 110 : act === 6 ? 124 : 62;
  const beatPhase = (elapsedSec * (bpm / 60)) % 1;
  return Math.pow(Math.max(0, 1 - beatPhase * 2.2), 2);
}

export interface WishPriorityInput {
  id: string;
  text: string;
  author: string;
  createdAt: number;
}

export function sortWishesForTrail<T extends WishPriorityInput>(wishes: T[]): T[] {
  return wishes
    .filter(w => w && w.text && w.text.trim().length > 0)
    .slice()
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
