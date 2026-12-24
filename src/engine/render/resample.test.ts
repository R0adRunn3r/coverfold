import { describe, expect, it } from 'vitest';
import { finish, finishReach } from './finish';
import { resample, sourceAt, tapsFor, type Axis, type Region } from './resample';

type Colour = [number, number, number, number];

function picture(w: number, h: number, at: (x: number, y: number) => Colour): Region {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(at(x, y), (y * w + x) * 4);
  return { data, x: 0, y: 0, w, h };
}

const axis = (size: number, to: number, more: Partial<Axis> = {}): Axis => ({ from: 0, step: size / to, lo: 0, hi: size, size, beyond: 'mirror', ...more });

function scale(src: Region, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  return resample(src, tapsFor(axis(src.w, w), 0, w), tapsFor(axis(src.h, h), 0, h), w > src.w);
}

/** A square picture enlarged and sharpened, as the export does. */
function enlarge(src: Region, n: number): Uint8ClampedArray<ArrayBuffer> {
  const factor = n / src.w, reach = finishReach(factor);
  const t = tapsFor(axis(src.w, n), -reach, n + reach);
  return finish(resample(src, t, t, true), src, t, t, reach, factor);
}

const noise = (x: number, y: number): Colour => {
  const v = Math.imul(x * 7919 + y * 104729 + 1, 2654435761) >>> 0;
  return [v & 255, (v >> 8) & 255, (v >> 16) & 255, 255];
};
const lettering = (x: number): Colour => (x % 12 < 5 ? [240, 230, 20, 255] : [30, 40, 90, 255]);

describe('scaling pictures for print', () => {
  it('copies the pixels when the size is the same', () => {
    const src = picture(23, 17, noise);
    expect(scale(src, 23, 17)).toEqual(src.data);
  });

  it('keeps a flat colour flat, larger or smaller', () => {
    const src = picture(40, 30, () => [12, 200, 77, 255]);
    for (const [w, h] of [[171, 128], [17, 13]]) {
      const out = scale(src, w, h);
      for (let i = 0; i < out.length; i += 4) expect([...out.subarray(i, i + 4)]).toEqual([12, 200, 77, 255]);
    }
  });

  it('adds no light or dark line next to an edge', () => {
    const src = picture(48, 48, lettering);
    for (const factor of [1.3, 2, 3.7, 6]) {
      const n = Math.round(48 * factor);
      const out = enlarge(src, n);
      expect(out.length).toBe(n * n * 4);
      // Beyond the picture's own colours by 3 levels at most: too little to see.
      const [lo, hi] = [[30, 40, 20], [240, 230, 90]];
      let past = 0;
      for (let i = 0; i < out.length; i++) if (i % 4 < 3) past = Math.max(past, lo[i % 4] - out[i], out[i] - hi[i % 4]);
      expect(past).toBeLessThanOrEqual(3);
    }
  });

  it('makes the edges of an enlarged picture steeper', () => {
    const src = picture(24, 24, lettering);
    const n = 96;
    const soft = scale(src, n, n), sharp = enlarge(src, n);
    const steepest = (d: Uint8ClampedArray) => {
      let most = 0;
      for (let x = 1; x < n; x++) most = Math.max(most, Math.abs(d[(48 * n + x) * 4] - d[(48 * n + x - 1) * 4]));
      return most;
    };
    expect(steepest(sharp)).toBeGreaterThan(steepest(soft));
  });

  it('gives the same rows in strips as in one go, from the source rows it asks for', () => {
    const src = picture(37, 41, noise);
    for (const h of [150, 19]) {
      const tx = tapsFor(axis(37, 90), 0, 90);
      const whole = resample(src, tx, tapsFor(axis(41, h), 0, h), h > 41);
      const scratch = {};
      for (let y = 0; y < h; y += 11) {
        const end = Math.min(h, y + 11), ty = tapsFor(axis(41, h), y, end);
        const part: Region = { data: src.data.slice(ty.first * 37 * 4, (ty.last + 1) * 37 * 4), x: 0, y: ty.first, w: 37, h: ty.last - ty.first + 1 };
        expect(resample(part, tx, ty, h > 41, scratch)).toEqual(whole.slice(y * 90 * 4, end * 90 * 4));
      }
    }
  });

  it('mirrors a picture with a negative step', () => {
    const src = picture(20, 20, noise);
    const ty = tapsFor(axis(20, 50), 0, 50);
    const plain = resample(src, tapsFor(axis(20, 50), 0, 50), ty, true);
    const flipped = resample(src, tapsFor(axis(20, 50, { from: 20, step: -0.4 }), 0, 50), ty, true);
    let most = 0;
    for (let y = 0; y < 50; y++) for (let x = 0; x < 50; x++) for (let c = 0; c < 3; c++) {
      most = Math.max(most, Math.abs(flipped[(y * 50 + x) * 4 + c] - plain[(y * 50 + 49 - x) * 4 + c]));
    }
    expect(most).toBeLessThanOrEqual(1);
  });

  it('continues past the edge with the mirror image or with the last pixels', () => {
    const mirror = axis(100, 200, { lo: 10, hi: 60, from: 10 }), stretch: Axis = { ...mirror, beyond: 'stretch' };
    expect(sourceAt(mirror, 0)).toBe(10.25);
    expect(sourceAt(mirror, -1)).toBe(10.25);
    expect(sourceAt(mirror, -11)).toBe(sourceAt(mirror, 10));
    expect(sourceAt(mirror, 100)).toBe(sourceAt(mirror, 99));
    expect(sourceAt(stretch, -40)).toBe(10.5);
    expect(sourceAt(stretch, 140)).toBe(59.5);
  });

  it('gives a transparent edge no dark fringe', () => {
    const src = picture(30, 30, (x) => (x < 15 ? [250, 250, 250, 255] : [0, 0, 0, 0]));
    const out = enlarge(src, 120);
    let partly = 0;
    for (let i = 0; i < out.length; i += 4) {
      if (out[i + 3] > 0) expect(out[i]).toBeGreaterThanOrEqual(248);
      if (out[i + 3] > 0 && out[i + 3] < 255) partly++;
    }
    expect(partly).toBeGreaterThan(0);
  });
});
