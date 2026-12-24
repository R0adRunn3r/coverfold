// Sharpening of an enlarged picture: an unsharp mask on luminance whose radius
// follows the enlargement, since that is how wide a soft edge gets. It fades
// out as a value nears the darkest or the lightest source pixel around it and
// never passes them, so no light or dark outline appears along lettering.
// Differences of a few levels (JPEG noise) are left alone.
import { isOpaque, type Region, type Taps } from './resample';

/** Radius in source pixels, amount, and the difference (levels) below which it fades out. */
const RADIUS = 0.5, AMOUNT = 1.5, NOISE = 6;
/** Share of the local range, at both ends, where the sharpening fades out. */
const SOFT_END = 0.3;
/** Full strength from this enlargement on; none at the picture's own size. */
const FULL_FROM = 1.4;

/** Pixels the sharpening reads around each one. */
export const finishReach = (factor: number): number => (factor > 1 ? Math.max(1, Math.ceil(2.5 * RADIUS * factor)) : 0);

function gaussian(sigma: number, r: number): Float32Array {
  const k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  return k.map((v) => v / sum);
}

/** Darkest and lightest of each channel over 3 x 3 source pixels; fully transparent ones do not count. */
function extremes(src: Region): { darkest: Uint8Array; lightest: Uint8Array } {
  const { data, w, h } = src, n = w * h * 3, row = w * 3;
  const darkest = new Uint8Array(n), lightest = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i += 3, p += 4) {
    const seen = data[p + 3] > 0;
    for (let c = 0; c < 3; c++) {
      darkest[i + c] = seen ? data[p + c] : 255;
      lightest[i + c] = seen ? data[p + c] : 0;
    }
  }
  const lo = new Uint8Array(n), hi = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < row; x++, i++) {
    const l = x < 3 ? i : i - 3, r = x >= row - 3 ? i : i + 3;
    lo[i] = Math.min(darkest[i], darkest[l], darkest[r]);
    hi[i] = Math.max(lightest[i], lightest[l], lightest[r]);
  }
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < row; x++, i++) {
    const u = y ? i - row : i, d = y < h - 1 ? i + row : i;
    darkest[i] = Math.min(lo[i], lo[u], lo[d]);
    lightest[i] = Math.max(hi[i], hi[u], hi[d]);
  }
  return { darkest, lightest };
}

/** Rows of `v` (w by h) blurred by `k` both ways, for the pixels inside a margin of k's half width. */
function blur(v: Float32Array, w: number, h: number, k: Float32Array): Float32Array {
  const r = k.length >> 1, ow = w - 2 * r, oh = h - 2 * r;
  const mid = new Float32Array(ow * h), out = new Float32Array(ow * oh);
  for (let y = 0; y < h; y++) {
    const from = y * w + r, to = y * ow;
    for (let x = 0; x < ow; x++) {
      let s = v[from + x] * k[r];
      for (let j = 1; j <= r; j++) s += (v[from + x - j] + v[from + x + j]) * k[r + j];
      mid[to + x] = s;
    }
  }
  for (let y = 0; y < oh; y++) {
    const c = (y + r) * ow, to = y * ow;
    for (let x = 0; x < ow; x++) out[to + x] = mid[c + x] * k[r];
    for (let j = 1; j <= r; j++) {
      const u = c - j * ow, d = c + j * ow, f = k[r + j];
      for (let x = 0; x < ow; x++) out[to + x] += (mid[u + x] + mid[d + x]) * f;
    }
  }
  return out;
}

/** The luminance around each pixel; with transparency, of the visible pixels only. */
function surroundings(data: Uint8ClampedArray, w: number, h: number, k: Float32Array): Float32Array {
  const light = new Float32Array(w * h);
  for (let i = 0, p = 0; i < light.length; i++, p += 4) light[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  if (isOpaque(data)) return blur(light, w, h, k);
  const alpha = Float32Array.from(light, (_, i) => data[i * 4 + 3] / 255);
  const soft = blur(light.map((v, i) => v * alpha[i]), w, h, k), seen = blur(alpha, w, h, k);
  return soft.map((v, i) => (seen[i] > 0 ? v / seen[i] : 0));
}

/**
 * `data` is the RGBA result of `resample` on `src`, `tx` and `ty`, enlarged
 * `factor` times, with `reach` pixels to spare on each side: they are read and
 * cut off the result.
 */
export function finish(data: Uint8ClampedArray<ArrayBuffer>, src: Region, tx: Taps, ty: Taps, reach: number, factor: number): Uint8ClampedArray<ArrayBuffer> {
  const w = tx.count, h = ty.count, ow = w - 2 * reach, oh = h - 2 * reach;
  const soft = surroundings(data, w, h, gaussian(RADIUS * factor, reach));
  const amount = AMOUNT * Math.min(1, (factor - 1) / (FULL_FROM - 1));
  const { darkest, lightest } = extremes(src);
  const inX = (v: number) => (Math.max(tx.first, Math.min(tx.last, v)) - src.x) * 3;
  const inY = (v: number) => (Math.max(ty.first, Math.min(ty.last, v)) - src.y) * src.w * 3;
  const row = src.w * 3, loRow = new Float32Array(row), hiRow = new Float32Array(row);
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0, o = 0; y < oh; y++) {
    // The source's range on this row of the result, then between its columns.
    const ny = ty.near[y + reach], fy = ty.past[y + reach], u = inY(ny), d = inY(ny + 1);
    for (let i = 0; i < row; i++) {
      loRow[i] = darkest[u + i] + (darkest[d + i] - darkest[u + i]) * fy;
      hiRow[i] = lightest[u + i] + (lightest[d + i] - lightest[u + i]) * fy;
    }
    for (let x = 0; x < ow; x++, o += 4) {
      const s = ((y + reach) * w + x + reach) * 4;
      if (data[s + 3] === 0) continue;
      out[o + 3] = data[s + 3];
      const diff = 0.299 * data[s] + 0.587 * data[s + 1] + 0.114 * data[s + 2] - soft[y * ow + x];
      if (diff < 1 && diff > -1) { // flat here: nothing to sharpen
        out[o] = data[s];
        out[o + 1] = data[s + 1];
        out[o + 2] = data[s + 2];
        continue;
      }
      const add = (amount * diff * diff * diff) / (diff * diff + NOISE * NOISE);
      const n = tx.near[x + reach], fx = tx.past[x + reach], p = inX(n), q = inX(n + 1);
      for (let c = 0; c < 3; c++) {
        const lo = loRow[p + c] + (loRow[q + c] - loRow[p + c]) * fx, hi = hiRow[p + c] + (hiRow[q + c] - hiRow[p + c]) * fx;
        let v = data[s + c];
        const room = add > 0 ? hi - v : v - lo, end = SOFT_END * (hi - lo);
        if (room >= end) v += add;
        else if (room > 0) v += (add * room) / end;
        out[o + c] = v < lo ? lo : v > hi ? hi : v;
      }
    }
  }
  return out;
}
