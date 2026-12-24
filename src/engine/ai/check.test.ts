import { describe, expect, it } from 'vitest';
import { hasBadValues, tileIsWrong } from './check';
import { spreadColour } from './alpha';
import { floatToHalf } from './ncnn';

const W = 300, H = 220;
const tile = { x: 96, y: 0, w: 192, h: 192 };

/** Soft shapes and some texture, so that the parts differ. */
function picture(): Uint8ClampedArray {
  const p = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    p.set([128 + 100 * Math.sin(x / 23) * Math.cos(y / 31) + ((x * 7 + y * 13) % 9), 60 + (150 * x) / W + ((x + y) % 5), 40 + (180 * y) / H, 255], (y * W + x) * 4);
  }
  return p;
}

/** Each output pixel from `at(x, y)`, in input pixels. */
function result(src: Uint8ClampedArray, scale: number, at = (x: number, y: number) => [x, y]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * scale * H * scale * 4);
  for (let y = 0; y < H * scale; y++) for (let x = 0; x < W * scale; x++) {
    const [sx, sy] = at(Math.floor(x / scale), Math.floor(y / scale));
    const s = (Math.min(H - 1, Math.floor(sy)) * W + Math.min(W - 1, Math.floor(sx))) * 4;
    out.set(src.subarray(s, s + 4), (y * W * scale + x) * 4);
  }
  return out;
}

describe('the check on the tiles of a model', () => {
  const src = picture();
  const wrong = (out: Uint8ClampedArray, t = tile) => tileIsWrong(src, W, t, out, W * 4, 4);
  const good = result(src, 4);

  it('lets correct tiles through, cut ones and slivers included', () => {
    for (const t of [tile, { x: 288, y: 192, w: 12, h: 28 }, { x: 288, y: 0, w: 4, h: 4 }]) expect(wrong(good, t)).toBe(false);
    const flatter = good.map((v, i) => (i % 4 === 3 ? v : v * 0.7 + 45));
    expect(wrong(flatter)).toBe(false);
  });

  it('stops black, noise and the wrong part of the picture', () => {
    expect(wrong(new Uint8ClampedArray(good.length))).toBe(true);
    let seed = 7;
    expect(wrong(good.map(() => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16; }))).toBe(true);
    expect(wrong(result(src, 4, (x, y) => [x - tile.x, y]))).toBe(true);
    expect(wrong(result(src, 4, (x, y) => [((x - tile.x) * W) / tile.w, (y * H) / tile.h]))).toBe(true);
  });

  it('finds values that are not numbers, in both precisions', () => {
    expect(hasBadValues(new Float32Array([0, 0.5, 1]))).toBe(false);
    expect(hasBadValues(new Float32Array([0, NaN, 1]))).toBe(true);
    expect(hasBadValues(Uint16Array.from([0, 0.5, 1], floatToHalf))).toBe(false);
    expect(hasBadValues(new Uint16Array([0x3c00, 0x7e00]))).toBe(true);
  });
});

describe('colour under transparency', () => {
  it('continues the colour of the edge and leaves the visible pixels alone', () => {
    const w = 40, h = 30, p = new Uint8ClampedArray(w * h * 4);
    for (let y = 10; y < 20; y++) for (let x = 15; x < 25; x++) p.set([250, 220, 10, x === 15 ? 128 : 255], (y * w + x) * 4);
    const before = p.slice();
    spreadColour(p, w, h, 5);
    for (let i = 0; i < p.length; i += 4) {
      expect(p[i + 3]).toBe(before[i + 3]);
      if (before[i + 3]) expect([...p.subarray(i, i + 3)]).toEqual([250, 220, 10]);
    }
    expect([...p.subarray((15 * w + 10) * 4, (15 * w + 10) * 4 + 3)]).toEqual([250, 220, 10]);
    expect([...p.subarray((15 * w + 9) * 4, (15 * w + 9) * 4 + 3)]).toEqual([0, 0, 0]);
  });
});
