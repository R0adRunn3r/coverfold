// Scaling pictures for print. Browsers scale differently and softly (Firefox
// drops detail when it reduces), so the export does it itself: a Lanczos-3
// filter straight onto the pixels of the page. When enlarging, the values go
// through a mild S-curve and back, which makes edges steeper and the filter's
// own halos smaller; finish.ts then sharpens. Pure functions on pixel arrays.

const LOBES = 3;

function lanczos(x: number): number {
  if (x === 0) return 1;
  if (x <= -LOBES || x >= LOBES) return 0;
  const p = Math.PI * x;
  return (LOBES * Math.sin(p) * Math.sin(p / LOBES)) / (p * p);
}

/** What lies beyond the edges of the part shown: its mirror image, or its last pixels repeated. */
export type Beyond = 'mirror' | 'stretch';

/**
 * One direction of a picture on the page. Output pixel i shows the picture at
 * `from + (i + 0.5) * step`, in source pixels (a negative step mirrors it);
 * `lo` to `hi` is the part shown, `size` the whole picture.
 */
export interface Axis { from: number; step: number; lo: number; hi: number; size: number; beyond: Beyond }

/** Where output pixel i looks in the source, brought back within the part shown. */
export function sourceAt(a: Axis, i: number): number {
  const p = a.from + (i + 0.5) * a.step;
  if (p >= a.lo && p <= a.hi) return p;
  const span = a.hi - a.lo;
  if (a.beyond === 'stretch') return Math.max(a.lo + Math.min(0.5, span / 2), Math.min(a.hi - Math.min(0.5, span / 2), p));
  const t = (((p - a.lo) % (2 * span)) + 2 * span) % (2 * span);
  return a.lo + (t <= span ? t : 2 * span - t);
}

/** Filter weights for output pixels i0 to i1 of an axis. */
export interface Taps {
  count: number;
  size: number;
  /** First source pixel each output pixel reads (may lie outside the picture: its edge repeats). */
  start: Int32Array;
  /** Source pixel just before each position, and how far past its centre the position is (0 to 1). */
  near: Int32Array;
  past: Float32Array;
  weights: Float32Array;
  /** First and last source pixel read, within the picture. */
  first: number;
  last: number;
}

export function tapsFor(a: Axis, i0: number, i1: number): Taps {
  const ratio = Math.abs(a.step);
  // Reducing: the filter widens so that it also removes what the new size cannot show.
  const stretch = Math.max(1, ratio);
  // Enlarging, each position reads the six source pixels around it; reducing, as many as the wider filter covers.
  const size = ratio > 1 ? Math.ceil(LOBES * stretch) * 2 + 1 : 2 * LOBES;
  const count = i1 - i0;
  const start = new Int32Array(count), near = new Int32Array(count), past = new Float32Array(count);
  const weights = new Float32Array(count * size);
  let first = Infinity, last = -Infinity;
  for (let i = 0; i < count; i++) {
    const centre = sourceAt(a, i0 + i) - 0.5;
    near[i] = Math.floor(centre);
    past[i] = centre - near[i];
    const s = ratio > 1 ? near[i] - (size >> 1) : near[i] - LOBES + 1;
    start[i] = s;
    let sum = 0;
    for (let k = 0; k < size; k++) {
      const w = lanczos((s + k - centre) / stretch);
      weights[i * size + k] = w;
      sum += w;
    }
    for (let k = 0; k < size; k++) weights[i * size + k] /= sum;
    first = Math.min(first, s);
    last = Math.max(last, s + size - 1);
  }
  const inside = (v: number) => Math.max(0, Math.min(a.size - 1, v));
  return { count, size, start, near, past, weights, first: inside(first), last: inside(last) };
}

/** Part of a picture: `data` is RGBA, its top-left pixel is (x, y) of the picture as it stands on the page. */
export interface Region { data: Uint8ClampedArray; x: number; y: number; w: number; h: number }

/** Strength of the S-curve: near 0 it would be plain Lanczos. */
const CURVE = 4;
const low = 1 / (1 + Math.exp(CURVE / 2)), span = 1 - 2 * low;
/** 0..255 to 0..1 through the inverse S-curve. */
const CURVED = Float32Array.from({ length: 256 }, (_, v) => 0.5 - Math.log(1 / ((v / 255) * span + low) - 1) / CURVE);
const STEPS = 4096;
/** And back: 0..1 (in STEPS) to 0..255. */
const STRAIGHT = Float32Array.from({ length: STEPS + 1 }, (_, i) => (255 * (1 / (1 + Math.exp(CURVE * (0.5 - i / STEPS))) - low)) / span);
/** The values as they are, for reducing. */
const PLAIN = Float32Array.from({ length: 256 }, (_, v) => v / 255), LINE = STRAIGHT.map((_, i) => (255 * i) / STEPS);

const step = (v: number): number => (v <= 0 ? 0 : v >= 1 ? STEPS : (v * STEPS + 0.5) | 0);

export function isOpaque(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/** Buffers reused from one strip to the next, so a big page does not leave copies waiting to be freed. */
export interface Scratch { mid?: Float32Array }

/**
 * The output pixels of `tx` by `ty`, as RGBA. `src` holds at least the source
 * pixels both read. Colour is weighted by alpha inside, so transparent edges
 * get no dark fringe.
 */
export function resample(src: Region, tx: Taps, ty: Taps, enlarging: boolean, scratch: Scratch = {}): Uint8ClampedArray<ArrayBuffer> {
  const opaque = isOpaque(src.data);
  const rows = ty.last - ty.first + 1;
  const need = rows * tx.count * (opaque ? 3 : 4);
  const mid = scratch.mid && scratch.mid.length >= need ? scratch.mid : (scratch.mid = new Float32Array(need));
  const out = new Uint8ClampedArray(tx.count * ty.count * 4);
  const into = enlarging ? CURVED : PLAIN, back = enlarging ? STRAIGHT : LINE;
  (opaque ? across3 : across4)(src, tx, ty.first, rows, into, mid);
  (opaque ? down3 : down4)(mid, tx.count, ty, back, out);
  return out;
}

/** Offsets into a row of the region for every tap, with the picture's edges repeated. */
function offsets(t: Taps, origin: number, step: number): Int32Array {
  const at = new Int32Array(t.count * t.size);
  for (let i = 0; i < t.count; i++) for (let k = 0; k < t.size; k++) at[i * t.size + k] = (Math.max(t.first, Math.min(t.last, t.start[i] + k)) - origin) * step;
  return at;
}

// Both passes are written out per channel: a loop per value costs seconds on a whole page.

function across3(src: Region, t: Taps, first: number, rows: number, into: Float32Array, mid: Float32Array): void {
  const { data } = src, { size, weights, count } = t, at = offsets(t, src.x, 4);
  for (let y = 0; y < rows; y++) {
    const row = (first + y - src.y) * src.w * 4;
    let d = y * count * 3;
    for (let i = 0, w0 = 0; i < count; i++, w0 += size, d += 3) {
      let r = 0, g = 0, b = 0;
      for (let k = w0; k < w0 + size; k++) {
        const p = row + at[k], w = weights[k];
        r += into[data[p]] * w;
        g += into[data[p + 1]] * w;
        b += into[data[p + 2]] * w;
      }
      mid[d] = r;
      mid[d + 1] = g;
      mid[d + 2] = b;
    }
  }
}

function down3(mid: Float32Array, width: number, t: Taps, back: Float32Array, out: Uint8ClampedArray): void {
  const { size, weights, count } = t, stride = width * 3, at = offsets(t, t.first, stride);
  for (let y = 0, o = 0; y < count; y++) {
    const w0 = y * size;
    if (size === 6) { // enlarging, the usual case: much faster without the inner loop
      const p0 = at[w0], p1 = at[w0 + 1], p2 = at[w0 + 2], p3 = at[w0 + 3], p4 = at[w0 + 4], p5 = at[w0 + 5];
      const a0 = weights[w0], a1 = weights[w0 + 1], a2 = weights[w0 + 2], a3 = weights[w0 + 3], a4 = weights[w0 + 4], a5 = weights[w0 + 5];
      for (let x = 0; x < stride; x += 3, o += 4) {
        for (let c = 0; c < 3; c++) {
          const i = x + c;
          out[o + c] = back[step(mid[p0 + i] * a0 + mid[p1 + i] * a1 + mid[p2 + i] * a2 + mid[p3 + i] * a3 + mid[p4 + i] * a4 + mid[p5 + i] * a5)];
        }
        out[o + 3] = 255;
      }
      continue;
    }
    for (let x = 0; x < stride; x += 3, o += 4) {
      let r = 0, g = 0, b = 0;
      for (let k = w0; k < w0 + size; k++) {
        const p = at[k] + x, w = weights[k];
        r += mid[p] * w;
        g += mid[p + 1] * w;
        b += mid[p + 2] * w;
      }
      out[o] = back[step(r)];
      out[o + 1] = back[step(g)];
      out[o + 2] = back[step(b)];
      out[o + 3] = 255;
    }
  }
}

function across4(src: Region, t: Taps, first: number, rows: number, into: Float32Array, mid: Float32Array): void {
  const { data } = src, { size, weights, count } = t, at = offsets(t, src.x, 4);
  for (let y = 0; y < rows; y++) {
    const row = (first + y - src.y) * src.w * 4;
    let d = y * count * 4;
    for (let i = 0, w0 = 0; i < count; i++, w0 += size, d += 4) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = w0; k < w0 + size; k++) {
        const p = row + at[k], w = data[p + 3] * weights[k];
        r += into[data[p]] * w;
        g += into[data[p + 1]] * w;
        b += into[data[p + 2]] * w;
        a += w;
      }
      mid[d] = r;
      mid[d + 1] = g;
      mid[d + 2] = b;
      mid[d + 3] = a;
    }
  }
}

function down4(mid: Float32Array, width: number, t: Taps, back: Float32Array, out: Uint8ClampedArray): void {
  const { size, weights, count } = t, stride = width * 4, at = offsets(t, t.first, stride);
  for (let y = 0, o = 0; y < count; y++) {
    const w0 = y * size;
    for (let x = 0; x < stride; x += 4, o += 4) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = w0; k < w0 + size; k++) {
        const p = at[k] + x, w = weights[k];
        r += mid[p] * w;
        g += mid[p + 1] * w;
        b += mid[p + 2] * w;
        a += mid[p + 3] * w;
      }
      if (a <= 0.5) continue; // stays transparent
      out[o] = back[step(r / a)];
      out[o + 1] = back[step(g / a)];
      out[o + 2] = back[step(b / a)];
      out[o + 3] = a;
    }
  }
}
