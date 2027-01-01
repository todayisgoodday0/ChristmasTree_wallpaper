

export function hexToRgba(hex: string | null | undefined, alpha: number): string {
  if (!hex || hex[0] !== '#') return `rgba(255,251,235,${alpha})`;
  const clean =
    hex.length === 4
      ? `${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex.slice(1, 7);
  const num = parseInt(clean, 16);
  if (!Number.isFinite(num)) return `rgba(255,251,235,${alpha})`;
  return `rgba(${(num >> 16) & 255},${(num >> 8) & 255},${num & 255},${alpha})`;
}

export function mixHexRgb(hexA: number, hexB: number, t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  const ar = (hexA >> 16) & 255;
  const ag = (hexA >> 8) & 255;
  const ab = hexA & 255;
  const br = (hexB >> 16) & 255;
  const bg = (hexB >> 8) & 255;
  const bb = hexB & 255;
  return [
    Math.round(ar + (br - ar) * k),
    Math.round(ag + (bg - ag) * k),
    Math.round(ab + (bb - ab) * k),
  ];
}

export interface FinalePhaseInfo {
  key: 'act1' | 'act2' | 'act3' | 'seer' | 'act4' | 'breath' | 'act5' | 'act6' | 'curtain' | 'epilogue';
  label: string;
  jump: number;
}

export function resolveCurrentActNumber(
  elapsed: number,
  rtpUnlocked: boolean,
  hiddenShift: number,
): 1 | 2 | 3 | 4 | 5 | 6 {
  if (elapsed < 30.0) return 1;
  if (elapsed < 120.0) return 2;
  if (elapsed < (rtpUnlocked ? 214.0 + hiddenShift : 185.0)) return 3;
  if (elapsed < 255.0 + hiddenShift) return 4;
  if (elapsed < 290.0 + hiddenShift) return 5;
  return 6;
}

export function resolveFinalePhaseInfo(
  elapsed: number,
  rtpUnlocked: boolean,
  hiddenShift: number,
): FinalePhaseInfo {
  if (elapsed < 30.0) return { key: 'act1', label: '1막 · 점등', jump: 3 };
  if (elapsed < 120.0) return { key: 'act2', label: '2막 · 불꽃', jump: 30 };
  if (rtpUnlocked && elapsed >= 160.0 + hiddenShift && elapsed < 214.0 + hiddenShift) {
    return { key: 'seer', label: '열두 별', jump: 160 };
  }
  if (elapsed < (rtpUnlocked ? 160.0 + hiddenShift : 185.0)) {
    return { key: 'act3', label: '3막 · 소원', jump: 120 };
  }
  if (elapsed >= 253.8 + hiddenShift && elapsed < 255.0 + hiddenShift) {
    return { key: 'breath', label: '호흡 · 정적', jump: 255 };
  }
  if (elapsed < 255.0 + hiddenShift) return { key: 'act4', label: '4막 · 환호', jump: 185 };
  if (elapsed < 290.0 + hiddenShift) return { key: 'act5', label: '5막 · 절정', jump: 255 };
  if (rtpUnlocked && elapsed >= 300.2 + hiddenShift) {
    return { key: 'epilogue', label: '히든 에필로그 · All was well.', jump: 292 };
  }
  if (rtpUnlocked && elapsed >= 292.0 + hiddenShift) {
    return { key: 'curtain', label: '히든 커튼콜 · 열두 별', jump: 292 };
  }
  return { key: 'act6', label: '6막 · 온기', jump: 290 };
}

const RTP_SECRET_SALT = 'xmas-world-v60:';
const RTP_SECRET_HASH = '79b5d718c3d28dd2e31a59c18f6e9e3ab97300e503f01ae92e91c3f3ad7aef9a';

export function sha256PureJs(ascii: string): string {
  const rr = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bytes: number[] = [];
  for (let i = 0; i < ascii.length; i++) {
    const code = ascii.charCodeAt(i);
    if (code < 128) bytes.push(code);
    else if (code < 2048) bytes.push(192 | (code >> 6), 128 | (code & 63));
    else bytes.push(224 | (code >> 12), 128 | ((code >> 6) & 63), 128 | (code & 63));
  }
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  for (let i = 3; i >= 0; i--) bytes.push((hi >>> (i * 8)) & 255);
  for (let i = 3; i >= 0; i--) bytes.push((lo >>> (i * 8)) & 255);
  const w = new Array<number>(64);
  for (let o = 0; o < bytes.length; o += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        ((bytes[o + i * 4] << 24) |
          (bytes[o + i * 4 + 1] << 16) |
          (bytes[o + i * 4 + 2] << 8) |
          bytes[o + i * 4 + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h = [
      (h[0] + a) >>> 0,
      (h[1] + b) >>> 0,
      (h[2] + c) >>> 0,
      (h[3] + d) >>> 0,
      (h[4] + e) >>> 0,
      (h[5] + f) >>> 0,
      (h[6] + g) >>> 0,
      (h[7] + hh) >>> 0,
    ];
  }
  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export async function verifyRtpSecret(inputText: unknown): Promise<boolean> {
  const normalized = String(inputText ?? '').trim().toUpperCase();
  const payload = RTP_SECRET_SALT + normalized;
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof TextEncoder !== 'undefined') {
      const buf = new TextEncoder().encode(payload);
      const digest = await subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return hex === RTP_SECRET_HASH;
    }
  } catch {

  }
  return sha256PureJs(payload) === RTP_SECRET_HASH;
}

export interface CompactWishItem {
  text: string;
  sealCol: string;
  yOffset: number;
  phase: number;
}

export type DecodedWishTuple = [text: string, sealCol: string, yOffset: number, phase: number];

export interface WishCodecOptions {
  houseCols: readonly string[];
  normSealCol: (col: string) => string;
  clampWishText: (str: string) => string;
  maxWishes: number;
}

export async function encodeWishesCompact(
  list: readonly CompactWishItem[],
  opts: WishCodecOptions,
): Promise<string> {
  if (!list.length) return '';
  const packed = list
    .map((w) => {
      const cIdx = Math.max(0, opts.houseCols.indexOf(opts.normSealCol(w.sealCol)));
      const cleanTxt = opts.clampWishText(String(w.text).replace(/[\t\n\r]/g, ' '));
      return `${cleanTxt}\t${cIdx}\t${Math.round(w.yOffset)}\t${Math.round(w.phase * 10)}`;
    })
    .join('\n');

  const rawBytes = new TextEncoder().encode(packed);
  let outBytes = rawBytes;
  let prefix = 'r';
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      if (buf.byteLength < rawBytes.byteLength) {
        outBytes = new Uint8Array(buf);
        prefix = 'z';
      }
    } catch {

    }
  }
  let bin = '';
  for (let i = 0; i < outBytes.length; i++) bin += String.fromCharCode(outBytes[i]);
  return prefix + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeWishesCompact(
  rawStr: string,
  opts: WishCodecOptions,
): Promise<DecodedWishTuple[]> {
  try {
    const str = decodeURIComponent(String(rawStr || '')).slice(0, 2048);
    if (!str) return [];
    const prefix = str[0];
    let b64 = (prefix === 'z' || prefix === 'r' ? str.slice(1) : str)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    let bytes = new Uint8Array(bin.length);

    if (prefix === 'z' && typeof DecompressionStream !== 'undefined') {
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      bytes = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } else if (prefix === 'r') {
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) ^ ((i * 31 + 17) & 255);
      const arr = JSON.parse(new TextDecoder().decode(bytes));
      return Array.isArray(arr) ? arr.slice(0, opts.maxWishes) : [];
    }
    return new TextDecoder()
      .decode(bytes)
      .split('\n')
      .filter(Boolean)
      .slice(0, opts.maxWishes)
      .map((line) => {
        const [txt, cIdx, yOff, ph10] = line.split('\t');
        const safeY = Math.max(-155, Math.min(155, Number(yOff) || 0));
        return [
          opts.clampWishText(txt || ''),
          opts.houseCols[Number(cIdx)] || '#AE0001',
          safeY,
          (Number(ph10) || 0) / 10,
        ];
      });
  } catch {
    return [];
  }
}
