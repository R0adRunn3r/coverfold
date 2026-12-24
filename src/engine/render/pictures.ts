// Pictures on the page, for the export: each one is scaled once, straight onto
// the pixels of the page (core of it in resample.ts), and put down as it is.
// The canvas only clips, colours and blends it. Done in strips, so a big page
// at a high resolution never holds a second copy of a picture.
import type { Extension } from '../../core/layout';
import type { Rect } from '../../core/geometry';
import type { DrawableImage, PicturePainter } from './draw';
import { finish, finishReach } from './finish';
import { resample, tapsFor, type Axis, type Beyond, type Region, type Scratch } from './resample';

/** Rows of the page made at a time: fewer when the picture is reduced, since each reads more of it. */
const STRIP = 384;
/** Largest upright copy made for a picture turned by an odd angle (pixels). */
const UPRIGHT_MAX_PX = 36_000_000;

interface Placed {
  /** Page columns and rows; for a picture on its side the columns read its height. */
  cols: Axis;
  rows: Axis;
  onSide: boolean;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Reads parts of a picture, turned on its side when asked. */
class Reader {
  private readonly canvas = new OffscreenCanvas(1, 1);
  private readonly ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;

  /**
   * Columns x0 to x1 and rows y0 to y1 (both included) of the picture as it
   * stands on the page, halved when `half`: the browser averages 2 x 2 pixels
   * exactly, and the filter then has a quarter of the work.
   */
  read(img: DrawableImage, onSide: boolean, half: boolean, x0: number, x1: number, y0: number, y1: number): Region {
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const cw = onSide ? h : w, ch = onSide ? w : h, k = half ? 2 : 1;
    if (this.canvas.width < cw || this.canvas.height < ch) {
      this.canvas.width = Math.max(this.canvas.width, cw);
      this.canvas.height = Math.max(this.canvas.height, ch);
    }
    this.ctx.imageSmoothingEnabled = half;
    this.ctx.imageSmoothingQuality = 'low';
    this.ctx.clearRect(0, 0, cw, ch);
    this.ctx.drawImage(img, (onSide ? y0 : x0) * k, (onSide ? x0 : y0) * k, cw * k, ch * k, 0, 0, cw, ch);
    const data = this.ctx.getImageData(0, 0, cw, ch).data;
    if (!onSide) return { data, x: x0, y: y0, w, h };
    const turned = new Uint8ClampedArray(data.length);
    const from = new Uint32Array(data.buffer, data.byteOffset, w * h), to = new Uint32Array(turned.buffer);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) to[y * w + x] = from[x * h + y];
    return { data: turned, x: x0, y: y0, w, h };
  }

  free(): void {
    this.canvas.width = this.canvas.height = 1;
  }
}

/** The same direction over a picture half the size (an odd last row or column is left out). */
const halved = (a: Axis): Axis => ({ ...a, from: a.from / 2, step: a.step / 2, lo: a.lo / 2, hi: a.hi / 2, size: Math.max(1, a.size >> 1) });

/** The picture's directions on the page; null when it is turned by an odd angle. */
function place(m: DOMMatrix, img: DrawableImage, src: Rect, w: number, h: number, ext: Extension, beyond: Beyond): Placed | null {
  const size = Math.hypot(m.a, m.b) + Math.hypot(m.c, m.d);
  const zero = (v: number) => Math.abs(v) < size * 1e-7;
  const onSide = zero(m.a) && zero(m.d);
  if (!onSide && !(zero(m.b) && zero(m.c))) return null;
  const across: Axis = { from: 0, step: 0, lo: src.x, hi: src.x + src.w, size: img.width, beyond };
  const down: Axis = { from: 0, step: 0, lo: src.y, hi: src.y + src.h, size: img.height, beyond };
  const kx = src.w / w, ky = src.h / h; // source pixels per mm
  // Page position = scale * mm + shift, solved for the picture's own position.
  const along = (axis: Axis, scale: number, shift: number, k: number, lo: number): Axis => ({ ...axis, from: lo - (shift / scale) * k, step: k / scale });
  const cols = onSide ? along(down, m.c, m.e, ky, src.y) : along(across, m.a, m.e, kx, src.x);
  const rows = onSide ? along(across, m.b, m.f, kx, src.x) : along(down, m.d, m.f, ky, src.y);
  // Pixels whose centre falls on the picture (bleed included): two pictures that meet leave no seam.
  const span = (scale: number, shift: number, a: number, b: number) => {
    const p = scale * a + shift, q = scale * b + shift;
    return [Math.ceil(Math.min(p, q) - 0.5), Math.ceil(Math.max(p, q) - 0.5)];
  };
  const [x0, x1] = onSide ? span(m.c, m.e, -ext.top, h + ext.bottom) : span(m.a, m.e, -ext.left, w + ext.right);
  const [y0, y1] = onSide ? span(m.b, m.f, -ext.left, w + ext.right) : span(m.d, m.f, -ext.top, h + ext.bottom);
  return { cols, rows, onSide, x0, x1, y0, y1 };
}

export class PagePictures {
  private readonly reader = new Reader();
  private readonly scratch: Scratch = {};

  /** Strips of the placed picture, top to bottom, ready to be put on the page. */
  private *strips(img: DrawableImage, p: Placed): Generator<{ pixels: ImageData; y: number }> {
    const factor = 1 / Math.max(Math.abs(p.cols.step), Math.abs(p.rows.step));
    const margin = finishReach(factor);
    const width = p.x1 - p.x0;
    const half = factor <= 0.5;
    const cols = half ? halved(p.cols) : p.cols, rows = half ? halved(p.rows) : p.rows;
    const tx = tapsFor(cols, p.x0 - margin, p.x1 + margin);
    const strip = Math.max(32, Math.round(STRIP / Math.max(1, Math.abs(rows.step))));
    for (let y = p.y0; y < p.y1; y += strip) {
      const end = Math.min(p.y1, y + strip);
      const ty = tapsFor(rows, y - margin, end + margin);
      const part = this.reader.read(img, p.onSide, half, tx.first, tx.last, ty.first, ty.last);
      const scaled = resample(part, tx, ty, factor > 1, this.scratch);
      const data = margin ? finish(scaled, part, tx, ty, margin, factor) : scaled;
      yield { pixels: new ImageData(data, width, end - y), y };
    }
  }

  /**
   * Draws the `src` pixels of a picture over (0,0,w,h) of the current
   * transform, plus bleed. Returns null when done, or the picture to draw
   * with the canvas instead: one turned by an odd angle, already at its size.
   */
  readonly draw: PicturePainter = (ctx, img, src, w, h, ext, beyond) => {
    const m = ctx.getTransform();
    const p = place(m, img, src, w, h, ext, beyond);
    if (!p) return this.upright(img, src, w * Math.hypot(m.a, m.b), h * Math.hypot(m.c, m.d));
    p.x0 = Math.max(0, p.x0);
    p.y0 = Math.max(0, p.y0);
    p.x1 = Math.min(ctx.canvas.width, p.x1);
    p.y1 = Math.min(ctx.canvas.height, p.y1);
    if (p.x1 <= p.x0 || p.y1 <= p.y0) return null;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (const s of this.strips(img, p)) {
      const c = new OffscreenCanvas(s.pixels.width, s.pixels.height);
      c.getContext('2d')!.putImageData(s.pixels, 0, 0);
      ctx.drawImage(c, p.x0, s.y);
      c.width = c.height = 1;
    }
    ctx.restore();
    return null;
  };

  private upright(img: DrawableImage, src: Rect, pw: number, ph: number): { img: DrawableImage; src: Rect } {
    const k = Math.min(1, Math.sqrt(UPRIGHT_MAX_PX / (pw * ph)));
    const w = Math.max(1, Math.round(pw * k)), h = Math.max(1, Math.round(ph * k));
    const out = new OffscreenCanvas(w, h);
    const g = out.getContext('2d')!;
    const axis = (lo: number, len: number, to: number, size: number): Axis => ({ from: lo, step: len / to, lo, hi: lo + len, size, beyond: 'stretch' });
    const p: Placed = { cols: axis(src.x, src.w, w, img.width), rows: axis(src.y, src.h, h, img.height), onSide: false, x0: 0, y0: 0, x1: w, y1: h };
    for (const s of this.strips(img, p)) g.putImageData(s.pixels, 0, s.y);
    return { img: out, src: { x: 0, y: 0, w, h } };
  }

  free(): void {
    this.reader.free();
    this.scratch.mid = undefined;
  }
}
