// Lossless pictures for the PDF: RGB rows with PNG row filters (each row says
// how it was predicted from its neighbours), then zlib. The pixels are the
// same as storing them plain, in a much smaller file.
import { zlibSync } from 'fflate';

const NONE = 0, SUB = 1, UP = 2, PAETH = 4;

/** Picks the filter that leaves the smallest numbers, looking at some values of the row (not a multiple of 3: all channels count). */
function bestFilter(cur: Uint8Array, prev: Uint8Array, n: number): number {
  let none = 0, sub = 0, up = 0, paeth = 0;
  const small = (v: number) => { const b = v & 255; return b < 128 ? b : 256 - b; };
  for (let i = 3; i < n; i += 7) {
    const x = cur[i], a = cur[i - 3], b = prev[i], c = prev[i - 3];
    none += small(x);
    sub += small(x - a);
    up += small(x - b);
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    paeth += small(x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c));
  }
  const best = Math.min(none, sub, up, paeth);
  return best === none ? NONE : best === up ? UP : best === sub ? SUB : PAETH;
}

/** Filters rows one after the other; feed it the picture from top to bottom. */
export class RowFilter {
  private prev: Uint8Array;
  private cur: Uint8Array;

  constructor(private readonly width: number) {
    this.prev = new Uint8Array(width * 3);
    this.cur = new Uint8Array(width * 3);
  }

  /** `rgba`: whole rows. Returns, for each, the filter's number and the filtered RGB values. */
  rows(rgba: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
    const n = this.width * 3, h = rgba.length / (this.width * 4);
    const out = new Uint8Array(h * (n + 1));
    for (let y = 0, s = 0, o = 0; y < h; y++) {
      const { cur, prev } = this;
      for (let i = 0; i < n; i += 3, s += 4) {
        cur[i] = rgba[s];
        cur[i + 1] = rgba[s + 1];
        cur[i + 2] = rgba[s + 2];
      }
      const f = bestFilter(cur, prev, n);
      out[o++] = f;
      if (f === NONE) out.set(cur, o);
      else if (f === UP) for (let i = 0; i < n; i++) out[o + i] = cur[i] - prev[i];
      else if (f === SUB) {
        for (let i = 0; i < 3; i++) out[o + i] = cur[i];
        for (let i = 3; i < n; i++) out[o + i] = cur[i] - cur[i - 3];
      } else {
        for (let i = 0; i < 3; i++) out[o + i] = cur[i] - prev[i];
        for (let i = 3; i < n; i++) {
          const a = cur[i - 3], b = prev[i], c = prev[i - 3];
          // |p - a|, |p - b| and |p - c| for p = a + b - c.
          let pa = b - c, pb = a - c, pc = pa + pb;
          if (pa < 0) pa = -pa;
          if (pb < 0) pb = -pb;
          if (pc < 0) pc = -pc;
          out[o + i] = cur[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
      }
      o += n;
      this.cur = prev;
      this.prev = cur;
    }
    return out;
  }
}

/** zlib over pieces given one at a time: the browser's own compressor when it has one, else in JavaScript. */
export async function deflate(pieces: Iterable<Uint8Array<ArrayBuffer>>): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const stream = new CompressionStream('deflate');
    const done = new Response(stream.readable).arrayBuffer();
    const writer = stream.writable.getWriter();
    for (const p of pieces) await writer.write(p);
    await writer.close();
    return new Uint8Array(await done);
  }
  const all = [...pieces];
  const whole = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { whole.set(p, at); at += p.length; }
  return zlibSync(whole, { level: 6 });
}

/** The canvas as filtered, compressed RGB. Read in bands, so no second copy of the picture is held. */
export function encodeLossless(ctx: OffscreenCanvasRenderingContext2D, width: number, height: number): Promise<Uint8Array> {
  const filter = new RowFilter(width);
  const band = Math.max(1, Math.floor(2_000_000 / width));
  return deflate((function* () {
    for (let y = 0; y < height; y += band) yield filter.rows(ctx.getImageData(0, y, width, Math.min(band, height - y)).data);
  })());
}
