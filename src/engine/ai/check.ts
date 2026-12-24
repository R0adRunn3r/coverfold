// A graphics card or a browser that computes a model wrongly raises no error:
// the result is just black, noise or the wrong part of the picture. So every
// tile is compared with the part of the picture it was made from, coarsely.
// Enlarging keeps the average colour of each part of a tile; a fault does not.

import type { Tile, TileData } from './tiles';

/** Cells per side of the grid laid over a tile. */
const GRID = 5;
/** Average colours this far from the picture's (levels, 0 to 255) are wrong whatever they show. Real results stay within a few levels. */
const DRIFT_LIMIT = 80;
/**
 * Where the picture has light and dark parts (cells spread over MIN_SPREAD
 * levels), those of the result must follow them at least this closely
 * (correlation, -1 to 1). Correct tiles are at 0.9 and more.
 */
const MIN_CORRELATION = 0.75;
const MIN_SPREAD = 16;
/** Slivers at the edge of a picture have too few pixels for the comparison above: a correct one can fail it. */
const MIN_SIDE = 16;

/** True when a network output holds values that are not numbers. */
export function hasBadValues(y: TileData, samples = 4096): boolean {
  const step = Math.max(1, Math.floor(y.length / samples));
  if (y instanceof Uint16Array) {
    // Half floats: infinity and NaN have every bit of the exponent set.
    for (let i = 0; i < y.length; i += step) if ((y[i] & 0x7c00) === 0x7c00) return true;
    return false;
  }
  for (let i = 0; i < y.length; i += step) if (!Number.isFinite(y[i])) return true;
  return false;
}

/**
 * True when a tile of the result cannot be the picture it was made from.
 * `src` is RGBA, `sw` wide; `out` is `ow` wide and `scale` times larger.
 */
export function tileIsWrong(src: Uint8ClampedArray, sw: number, t: Tile, out: Uint8ClampedArray, ow: number, scale: number): boolean {
  const a: number[] = [], b: number[] = [];
  let drift = 0;
  const step = scale >= 4 ? 2 : 1;
  const mean = (p: Uint8ClampedArray, pw: number, x0: number, x1: number, y0: number, y1: number, by: number): [number, number, number] => {
    let r = 0, g = 0, bl = 0, n = 0;
    for (let y = y0; y < y1; y += by) for (let x = x0; x < x1; x += by, n++) {
      const i = (y * pw + x) * 4;
      r += p[i];
      g += p[i + 1];
      bl += p[i + 2];
    }
    return [r / n, g / n, bl / n];
  };
  for (let gy = 0; gy < GRID; gy++) {
    const y0 = t.y + Math.floor((gy * t.h) / GRID), y1 = t.y + Math.floor(((gy + 1) * t.h) / GRID);
    if (y1 <= y0) continue;
    for (let gx = 0; gx < GRID; gx++) {
      const x0 = t.x + Math.floor((gx * t.w) / GRID), x1 = t.x + Math.floor(((gx + 1) * t.w) / GRID);
      if (x1 <= x0) continue;
      const p = mean(src, sw, x0, x1, y0, y1, 1);
      const q = mean(out, ow, x0 * scale, x1 * scale, y0 * scale, y1 * scale, step);
      drift += (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2])) / 3;
      a.push((p[0] + p[1] + p[2]) / 3);
      b.push((q[0] + q[1] + q[2]) / 3);
    }
  }
  const n = a.length;
  if (!n) return false;
  if (drift / n > DRIFT_LIMIT) return true;
  if (Math.min(t.w, t.h) < MIN_SIDE) return false;
  const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
  let va = 0, vb = 0, ab = 0;
  for (let i = 0; i < n; i++) {
    va += (a[i] - ma) ** 2;
    vb += (b[i] - mb) ** 2;
    ab += (a[i] - ma) * (b[i] - mb);
  }
  if (Math.sqrt(va / n) < MIN_SPREAD) return false;
  return vb === 0 || ab / Math.sqrt(va * vb) < MIN_CORRELATION;
}
