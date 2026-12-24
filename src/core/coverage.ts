// Which layers of a face cannot be seen: opaque artwork above hides all of them.
// A new cover dropped on a panel lies over the old one, which stays in the
// project but never reaches the paper.
import { layerBounds } from './align';
import { parseColor } from './color';
import type { Rect } from './geometry';
import { findPanel, panelBleedRect } from './layout';
import { faceDieline, faceIds, faceLayers } from './faces';
import type { Gradient, Layer, Project } from './model';
import type { Dieline, Side } from './templates/types';

/** Gap (mm) between two covering layers that still counts as closed. */
const GAP = 0.3;

const solid = (color: string | null) => !!color && (parseColor(color)?.a ?? 0) >= 0.995;
const solidFill = (color: string | null, g: Gradient | null | undefined) => (g ? solid(g.from) && solid(g.to) : solid(color));

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** What is left of `r` once `cut` is taken away: up to four rectangles. */
function subtract(r: Rect, cut: Rect): Rect[] {
  const c = intersect(r, cut);
  if (!c) return [r];
  const right = r.x + r.w, bottom = r.y + r.h, cr = c.x + c.w, cb = c.y + c.h;
  return [
    { x: r.x, y: r.y, w: r.w, h: c.y - r.y },
    { x: r.x, y: cb, w: r.w, h: bottom - cb },
    { x: r.x, y: c.y, w: c.x - r.x, h: c.h },
    { x: cr, y: c.y, w: right - cr, h: c.h },
  ].filter((p) => p.w > 1e-6 && p.h > 1e-6);
}

/** Box of a layer within the trimmed piece and its clip; null when nothing of it is left. */
function shownRect(l: Layer, d: Dieline, side: Side, bleed: number): Rect | null {
  const r = intersect(layerBounds(l), { x: 0, y: 0, w: d.w, h: d.h });
  const panel = r && l.clip ? findPanel(d, side, l.clip.panelId) : undefined;
  return r && panel ? intersect(r, panelBleedRect(panel, bleed)) : r;
}

/** True when a layer hides everything under its box. `opaque` tells whether a picture has no transparency. */
function hides(l: Layer, opaque: (assetId: string) => boolean): boolean {
  if (!l.visible || l.opacity < 0.995 || (l.blend ?? 'normal') !== 'normal') return false;
  if (Math.abs(l.rotation / 90 - Math.round(l.rotation / 90)) > 1e-3) return false;
  if (l.type === 'fill') return solidFill(l.color, l.gradient);
  if (l.type === 'shape') return l.shape === 'rect' && l.cornerRadius === 0 && !!l.fill && solidFill(l.fill, l.gradient);
  return l.type === 'image' && !l.mask && opaque(l.assetId);
}

/** Ids of the layers of a face (bottom to top) that nobody will see on paper. */
export function coveredLayers(layers: Layer[], d: Dieline, side: Side, bleed: number, opaque: (assetId: string) => boolean): Set<string> {
  const covered = new Set<string>();
  const above: Rect[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.visible) continue;
    const shown = shownRect(l, d, side, bleed);
    let left = shown ? [shown] : [];
    for (const r of above) left = left.flatMap((p) => subtract(p, r));
    if (!left.length) covered.add(l.id);
    else if (shown && hides(l, opaque)) above.push({ x: shown.x - GAP, y: shown.y - GAP, w: shown.w + 2 * GAP, h: shown.h + 2 * GAP });
  }
  return covered;
}

/** Layers of the project that reach the paper (not hidden, nor under others), by id. */
export function printedLayers(project: Project, opaque: (assetId: string) => boolean): Set<string> {
  const out = new Set<string>();
  for (const piece of project.pieces) {
    for (const side of faceIds(piece)) {
      const layers = faceLayers(piece, side);
      const covered = coveredLayers(layers, faceDieline(piece, side), side, project.print.bleed, opaque);
      for (const l of layers) if (l.visible && !covered.has(l.id)) out.add(l.id);
    }
  }
  return out;
}
