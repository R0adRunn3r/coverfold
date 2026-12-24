// Pictures with transparency. The networks see colour only, and what lies
// under transparent pixels is black: at the edges of a logo it would leak
// into the result as a dark line. So the colour of the edge is continued
// under the transparent part first.

/** Below this alpha a pixel's colour is too rough to trust. */
const VISIBLE = 8;

/** Continues the colour of the visible pixels into the transparent ones around them, `reach` pixels far. Alpha stays as it is. */
export function spreadColour(rgba: Uint8ClampedArray, w: number, h: number, reach: number): void {
  const known = new Uint8Array(w * h);
  for (let i = 0; i < known.length; i++) known[i] = rgba[i * 4 + 3] >= VISIBLE ? 1 : 0;
  const around = (i: number, use: (k: number) => void) => {
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) use(i + dy * w + dx);
    }
  };
  // One ring of pixels at a time, starting from those that touch a visible one.
  let ring: number[] = [];
  for (let i = 0; i < known.length; i++) {
    if (known[i]) continue;
    let edge = false;
    around(i, (k) => { if (known[k]) edge = true; });
    if (edge) ring.push(i);
  }
  for (let step = 0; step < reach && ring.length; step++) {
    for (const i of ring) {
      let r = 0, g = 0, b = 0, n = 0;
      around(i, (k) => { if (known[k] === 1) { r += rgba[k * 4]; g += rgba[k * 4 + 1]; b += rgba[k * 4 + 2]; n++; } });
      rgba[i * 4] = r / n;
      rgba[i * 4 + 1] = g / n;
      rgba[i * 4 + 2] = b / n;
    }
    for (const i of ring) known[i] = 1;
    const next = new Set<number>();
    for (const i of ring) around(i, (k) => { if (!known[k]) next.add(k); });
    ring = [...next];
  }
}
