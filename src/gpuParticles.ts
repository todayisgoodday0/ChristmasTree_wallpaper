

export const PARTICLE_STRIDE = 8;

export interface RgbNormalized {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface AdaptiveDprOptions {
  width: number;
  height: number;
  deviceDpr: number;
  maxCap: number;
  maxPixelBudget: number;
}

export function computeAdaptiveDpr(opts: AdaptiveDprOptions): number {
  const w = Math.max(1, opts.width);
  const h = Math.max(1, opts.height);
  const rawDpr = Math.max(1, opts.deviceDpr || 1);
  const cap = Math.max(1, opts.maxCap || 2);
  const budget = Math.max(250_000, opts.maxPixelBudget || 2_400_000);
  const budgetDpr = Math.sqrt(budget / (w * h));
  const clamped = Math.min(rawDpr, cap, Math.max(1, budgetDpr));
  return Math.round(clamped * 100) / 100;
}

export function decideAutoQuality(
  current: 'high' | 'balanced' | 'low',
  slowRatio: number,
  fastRatio: number,
  isMobile: boolean,
): 'high' | 'balanced' | 'low' {
  if (slowRatio > 0.42) {
    if (current === 'high') return 'balanced';
    return 'low';
  }
  if (fastRatio > 0.80) {
    if (current === 'low') return 'balanced';
    if (current === 'balanced' && !isMobile) return 'high';
  }
  return current;
}

const colorParseCache = new Map<string, RgbNormalized>();

export function parseCssColor(input: string | number | undefined | null): RgbNormalized {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return {
      r: ((input >> 16) & 255) / 255,
      g: ((input >> 8) & 255) / 255,
      b: (input & 255) / 255,
      a: 1,
    };
  }
  const key = typeof input === 'string' ? input : '#ffffff';
  const cached = colorParseCache.get(key);
  if (cached) return cached;

  let out: RgbNormalized = { r: 1, g: 1, b: 1, a: 1 };
  const s = key.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      out = {
        r: parseInt(hex[0] + hex[0], 16) / 255,
        g: parseInt(hex[1] + hex[1], 16) / 255,
        b: parseInt(hex[2] + hex[2], 16) / 255,
        a: 1,
      };
    } else if (hex.length === 6 || hex.length === 8) {
      out = {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
  } else if (s.startsWith('rgb')) {
    const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (m) {
      out = {
        r: Math.min(1, Math.max(0, Number(m[1]) / 255)),
        g: Math.min(1, Math.max(0, Number(m[2]) / 255)),
        b: Math.min(1, Math.max(0, Number(m[3]) / 255)),
        a: m[4] !== undefined ? Math.min(1, Math.max(0, Number(m[4]))) : 1,
      };
    }
  } else if (s.startsWith('hsl')) {
    const m = s.match(/hsla?\(\s*(-?[\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i);
    if (m) {
      const hDeg = ((Number(m[1]) % 360) + 360) % 360;
      const sat = Math.min(1, Math.max(0, Number(m[2]) / 100));
      const lit = Math.min(1, Math.max(0, Number(m[3]) / 100));
      const c = (1 - Math.abs(2 * lit - 1)) * sat;
      const x = c * (1 - Math.abs(((hDeg / 60) % 2) - 1));
      const mOff = lit - c / 2;
      let r1 = 0, g1 = 0, b1 = 0;
      if (hDeg < 60) { r1 = c; g1 = x; }
      else if (hDeg < 120) { r1 = x; g1 = c; }
      else if (hDeg < 180) { g1 = c; b1 = x; }
      else if (hDeg < 240) { g1 = x; b1 = c; }
      else if (hDeg < 300) { r1 = x; b1 = c; }
      else { r1 = c; b1 = x; }
      let a = 1;
      if (m[4] !== undefined) {
        a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
        a = Math.min(1, Math.max(0, a));
      }
      out = {
        r: Math.min(1, Math.max(0, r1 + mOff)),
        g: Math.min(1, Math.max(0, g1 + mOff)),
        b: Math.min(1, Math.max(0, b1 + mOff)),
        a,
      };
    }
  }

  if (colorParseCache.size > 512) {
    const firstKey = colorParseCache.keys().next().value;
    if (firstKey !== undefined) colorParseCache.delete(firstKey);
  }
  colorParseCache.set(key, out);
  return out;
}

export function isSoftwareWebGlRenderer(rendererName: string): boolean {
  return /swiftshader|llvmpipe|software|microsoft basic render/i.test(rendererName || '');
}

export class ParticleBatchBuffer {
  data: Float32Array;
  count: number;
  capacity: number;

  constructor(initialCapacity = 1024) {
    this.capacity = Math.max(64, initialCapacity);
    this.data = new Float32Array(this.capacity * PARTICLE_STRIDE);
    this.count = 0;
  }

  reset(): void {
    this.count = 0;
  }

  push(
    x: number,
    y: number,
    size: number,
    r: number,
    g: number,
    b: number,
    a: number,
    mode: number,
  ): void {
    if (this.count >= this.capacity) {
      const nextCap = this.capacity * 2;
      const next = new Float32Array(nextCap * PARTICLE_STRIDE);
      next.set(this.data);
      this.data = next;
      this.capacity = nextCap;
    }
    const i = this.count * PARTICLE_STRIDE;
    this.data[i] = x;
    this.data[i + 1] = y;
    this.data[i + 2] = size;
    this.data[i + 3] = r;
    this.data[i + 4] = g;
    this.data[i + 5] = b;
    this.data[i + 6] = a;
    this.data[i + 7] = mode;
    this.count++;
  }

  subarray(): Float32Array {
    return this.data.subarray(0, this.count * PARTICLE_STRIDE);
  }
}

const VERT_SRC = `
  attribute vec2 aPos;
  attribute float aSize;
  attribute vec4 aColor;
  attribute float aMode;

  uniform vec2 uResolution;
  uniform float uDpr;

  varying vec4 vColor;
  varying float vMode;

  void main() {
    vec2 ndc = (aPos / max(uResolution, vec2(1.0))) * 2.0 - 1.0;
    gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
    gl_PointSize = max(1.0, aSize * uDpr);
    vColor = aColor;
    vMode = aMode;
  }
`;

const FRAG_SRC = `
  precision mediump float;
  varying vec4 vColor;
  varying float vMode;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;
    float d = sqrt(d2);

    if (vMode < 0.5) {
      // Mode 0: Crisp lit 3D dot with smooth AA edge & delicate top-left sheen
      float edge = smoothstep(1.0, 0.72, d);
      float sheen = smoothstep(0.55, 0.0, length(p + vec2(0.24, 0.24))) * 0.10;
      vec3 col = mix(vColor.rgb, vec3(1.0), sheen);
      float alpha = vColor.a * edge;
      gl_FragColor = vec4(col * alpha, alpha);
    } else if (vMode < 1.5) {
      // Mode 1: Soft radial glow orb (matches Canvas 2D getGlowSprite)
      float core = exp(-d2 * 5.2);
      float halo = pow(max(0.0, 1.0 - d), 1.9);
      vec3 col = mix(vColor.rgb, vec3(1.0), core * 0.72);
      float alpha = vColor.a * halo;
      gl_FragColor = vec4(col * alpha, alpha);
    } else {
      // Mode 2: 4-point cross-star sparkle (matches Canvas 2D getStarSprite)
      float ax = abs(p.x);
      float ay = abs(p.y);
      float crossH = exp(-ay * 9.5) * max(0.0, 1.0 - ax);
      float crossV = exp(-ax * 9.5) * max(0.0, 1.0 - ay);
      float core = exp(-d2 * 6.5);
      float mask = clamp(max(core, (crossH + crossV) * 0.85), 0.0, 1.0) * (1.0 - smoothstep(0.88, 1.0, d));
      vec3 col = mix(vColor.rgb, vec3(1.0), core * 0.82);
      float alpha = vColor.a * mask;
      gl_FragColor = vec4(col * alpha, alpha);
    }
  }
`;

export interface GpuParticleRenderer {
  readonly isActive: boolean;
  readonly isSoftware: boolean;
  readonly rendererName: string;
  readonly canvas: HTMLCanvasElement;
  readonly batch: ParticleBatchBuffer;
  resize(width: number, height: number, dpr: number): void;
  beginFrame(): void;
  drawBatch(additive?: boolean): void;
  clearAndDraw(targetCtx: CanvasRenderingContext2D, width: number, height: number, additive?: boolean): boolean;
  dispose(): void;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export function createGpuParticleRenderer(options?: { allowSoftware?: boolean }): GpuParticleRenderer {
  const canvas = document.createElement('canvas');
  const batch = new ParticleBatchBuffer(4096);
  let width = 1;
  let height = 1;
  let dpr = 1;
  let active = false;
  let isSoftware = false;
  let rendererName = 'none';
  let gl: WebGLRenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let vbo: WebGLBuffer | null = null;
  let uResLoc: WebGLUniformLocation | null = null;
  let uDprLoc: WebGLUniformLocation | null = null;
  let aPos = -1;
  let aSize = -1;
  let aColor = -1;
  let aMode = -1;

  const init = () => {
    try {
      const attrs: WebGLContextAttributes = {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      };
      gl = (canvas.getContext('webgl2', attrs) || canvas.getContext('webgl', attrs)) as WebGLRenderingContext | null;
      if (!gl) return;

      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        rendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      } else {
        rendererName = String(gl.getParameter(gl.RENDERER) || '');
      }
      isSoftware = isSoftwareWebGlRenderer(rendererName);
      if (isSoftware && !options?.allowSoftware) {
        active = false;
        return;
      }

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (!vs || !fs) return;
      program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

      gl.useProgram(program);
      aPos = gl.getAttribLocation(program, 'aPos');
      aSize = gl.getAttribLocation(program, 'aSize');
      aColor = gl.getAttribLocation(program, 'aColor');
      aMode = gl.getAttribLocation(program, 'aMode');
      uResLoc = gl.getUniformLocation(program, 'uResolution');
      uDprLoc = gl.getUniformLocation(program, 'uDpr');

      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);

      const byteStride = PARTICLE_STRIDE * 4;
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, byteStride, 0);
      gl.enableVertexAttribArray(aSize);
      gl.vertexAttribPointer(aSize, 1, gl.FLOAT, false, byteStride, 8);
      gl.enableVertexAttribArray(aColor);
      gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, byteStride, 12);
      gl.enableVertexAttribArray(aMode);
      gl.vertexAttribPointer(aMode, 1, gl.FLOAT, false, byteStride, 28);

      gl.enable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      active = true;
    } catch {
      active = false;
    }
  };

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    active = false;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    init();
  });

  init();

  return {
    get isActive() {
      return active;
    },
    get isSoftware() {
      return isSoftware;
    },
    get rendererName() {
      return rendererName;
    },
    canvas,
    batch,
    resize(nextW: number, nextH: number, nextDpr: number) {
      width = Math.max(1, nextW);
      height = Math.max(1, nextH);
      dpr = Math.max(1, nextDpr || 1);
      const pw = Math.round(width * dpr);
      const ph = Math.round(height * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      if (gl && active) {
        gl.viewport(0, 0, pw, ph);
      }
    },
    beginFrame() {
      batch.reset();
    },
    drawBatch(additive = false) {
      if (!active || !gl || !program || !vbo || batch.count === 0) return;
      gl.useProgram(program);
      gl.uniform2f(uResLoc, width, height);
      gl.uniform1f(uDprLoc, dpr);
      if (additive) {
        gl.blendFunc(gl.ONE, gl.ONE);
      } else {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, batch.subarray(), gl.STREAM_DRAW);
      gl.drawArrays(gl.POINTS, 0, batch.count);
    },
    clearAndDraw(targetCtx: CanvasRenderingContext2D, targetW: number, targetH: number, additive = false): boolean {
      if (!active || !gl || batch.count === 0) {
        batch.reset();
        return false;
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawBatch(additive);
      const prevComp = targetCtx.globalCompositeOperation;
      const prevAlpha = targetCtx.globalAlpha;
      targetCtx.globalAlpha = 1;
      if (additive) targetCtx.globalCompositeOperation = 'lighter';
      targetCtx.drawImage(canvas, 0, 0, targetW, targetH);
      targetCtx.globalCompositeOperation = prevComp;
      targetCtx.globalAlpha = prevAlpha;
      batch.reset();
      return true;
    },
    dispose() {
      active = false;
      if (gl) {
        if (vbo) gl.deleteBuffer(vbo);
        if (program) gl.deleteProgram(program);
      }
      gl = null;
      vbo = null;
      program = null;
    },
  };
}
