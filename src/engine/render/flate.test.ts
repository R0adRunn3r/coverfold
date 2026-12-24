import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { deflate, RowFilter } from './flate';

/** Undoes PNG row filters as a PDF reader does. */
function unfilter(rows: Uint8Array, width: number): Uint8Array {
  const n = width * 3, h = rows.length / (n + 1);
  const out = new Uint8Array(h * n);
  for (let y = 0; y < h; y++) {
    const f = rows[y * (n + 1)];
    for (let i = 0; i < n; i++) {
      const a = i >= 3 ? out[y * n + i - 3] : 0, b = y ? out[(y - 1) * n + i] : 0, c = i >= 3 && y ? out[(y - 1) * n + i - 3] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const guess = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * n + i] = rows[y * (n + 1) + 1 + i] + guess;
    }
  }
  return out;
}

const W = 61, H = 40;
const pictures: Record<string, (x: number, y: number) => [number, number, number]> = {
  flat: () => [200, 30, 90],
  gradient: (x, y) => [x * 4, y * 6, (x + y) * 2],
  noise: (x, y) => { const v = Math.imul(x * 7919 + y * 104729 + 1, 2654435761) >>> 0; return [v & 255, (v >> 8) & 255, (v >> 16) & 255]; },
  bars: (x) => (x % 7 < 3 ? [255, 255, 255] : [0, 0, 0]),
  lines: (_, y) => (y % 5 < 2 ? [250, 10, 10] : [10, 10, 250]),
};

describe('lossless pictures', () => {
  for (const [name, at] of Object.entries(pictures)) {
    it(`gives back every pixel: ${name}`, async () => {
      const rgba = new Uint8ClampedArray(W * H * 4), rgb = new Uint8Array(W * H * 3);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = at(x, y);
        rgba.set([...c, 255], (y * W + x) * 4);
        rgb.set(c, (y * W + x) * 3);
      }
      // In bands of uneven height, as the export reads the page.
      const f = new RowFilter(W);
      const bytes = await deflate([rgba.subarray(0, W * 4 * 7), rgba.subarray(W * 4 * 7, W * 4 * 8), rgba.subarray(W * 4 * 8)].map((b) => f.rows(b)));
      expect(unfilter(unzlibSync(bytes), W)).toEqual(rgb);
    });
  }
});
