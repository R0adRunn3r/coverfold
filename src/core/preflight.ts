import { layerBounds } from './align';
import { coveredLayers } from './coverage';
import type { Rect } from './geometry';
import { facePanels, panelSafeRect } from './layout';
import type { Layer, Project, TextLayer } from './model';
import { faceDieline, faceIds, faceLayers, isMultiPage, pageNumber } from './faces';
import { getTemplate } from './templates/catalog';
import type { Side } from './templates/types';
import { effectiveDpi } from './units';
import { qrProblem } from './qrLayer';
import { croppedPixels } from './crop';
import { holderOf, holderPanel, pocketFits, pocketSize, projectPocket } from './discHolder';

export type IssueKind = 'veryLowDpi' | 'lowDpi' | 'textOutsideSafe' | 'textOnFold' | 'insideIgnored'
  | 'qrEmpty' | 'qrTooLong' | 'qrLogoBig' | 'qrSmall' | 'qrContrast' | 'qrOnFold' | 'pocketTooBig';

export interface Issue {
  kind: IssueKind;
  severity: 'warning' | 'error';
  pieceId: string;
  side: Side;
  layerId?: string;
  /** Name of the layer it is about (file name, first words of a text). */
  layerName?: string;
  /** The picture, for resolution warnings. */
  assetId?: string;
  /** Extra values for the message (e.g. dpi). */
  values?: Record<string, string | number>;
}

/** What only the browser knows about the artwork. Without it the checks fall back to the layer boxes. */
export interface ArtworkFacts {
  /** Whether a picture has no transparent parts; false while not known. */
  opaque?: (assetId: string) => boolean;
  /** Where the letters of a text really are (sheet mm); null when it shows none. */
  letters?: (l: TextLayer) => Rect | null;
}

export const LOW_DPI = 200;
export const VERY_LOW_DPI = 120;

/** Effective print resolution of an image layer at its current size. */
export const layerDpi = (l: Layer): number | null => {
  if (l.type !== 'image') return null;
  const px = croppedPixels(l);
  return Math.min(effectiveDpi(px.w, l.w), effectiveDpi(px.h, l.h));
};

/** A blur at least as wide as the picture's own pixels hides them: its resolution no longer matters. */
const blurHidesPixels = (l: Layer, dpi: number) => l.type === 'image' && (l.adjust.blur ?? 0) >= 25.4 / dpi;

/** Non-blocking checks on what will be printed. */
export function preflight(project: Project, facts: ArtworkFacts = {}): Issue[] {
  const issues: Issue[] = [];
  const pocket = projectPocket(project);
  const opaque = facts.opaque ?? (() => false);
  for (const piece of project.pieces) {
    const faces = faceIds(piece);
    // The project's pocket has to go inside the panel it is glued on.
    const panel = pocket && holderOf(piece) === 'pocket' ? holderPanel(piece) : null;
    if (pocket && panel && !pocketFits(pocketSize(pocket), panel)) {
      const size = pocketSize(pocket);
      issues.push({ kind: 'pocketTooBig', severity: 'warning', pieceId: piece.id, side: 'inside', values: { w: size.w, h: size.h, pw: panel.rect.w, ph: panel.rect.h } });
    }
    // Faces that only print on the back of the sheet (inside, or inner booklet pages).
    const backFaces = isMultiPage(piece)
      ? faces.filter((f) => { const n = pageNumber(f)!; return n !== 1 && n !== faces.length; })
      : getTemplate(piece.templateId).sides.filter((f) => f === 'inside');
    const hidden = backFaces.find((f) => faceLayers(piece, f).some((l) => l.visible));
    if (project.print.duplex === 'none' && hidden) {
      issues.push({ kind: 'insideIgnored', severity: 'warning', pieceId: piece.id, side: hidden });
    }
    for (const side of faces) {
      const d = faceDieline(piece, side);
      const panels = facePanels(d, side);
      const layers = faceLayers(piece, side);
      const covered = coveredLayers(layers, d, side, project.print.bleed, opaque);
      for (const l of layers) {
        // What is hidden or lies under other artwork does not reach the paper.
        if (!l.visible || covered.has(l.id)) continue;
        const add = (kind: IssueKind, severity: Issue['severity'], more: Partial<Issue> = {}) =>
          issues.push({ kind, severity, pieceId: piece.id, side, layerId: l.id, layerName: l.name, ...more });
        const dpi = layerDpi(l);
        if (l.type === 'image' && dpi !== null && dpi < LOW_DPI && !blurHidesPixels(l, dpi)) {
          const more = { assetId: l.assetId, values: { dpi: Math.round(dpi) } };
          if (dpi < VERY_LOW_DPI) add('veryLowDpi', 'error', more);
          else add('lowDpi', 'warning', more);
        }
        if (l.type === 'qr') {
          const problem = qrProblem(l);
          if (problem) add(`qr${problem[0].toUpperCase()}${problem.slice(1)}` as IssueKind, problem === 'empty' || problem === 'tooLong' ? 'error' : 'warning');
        }
        if (!(l.type === 'text' && l.text.trim()) && l.type !== 'qr') continue;
        // The letters, not the box around them: a wide box with a short title is fine.
        const b = l.type === 'text' && facts.letters ? facts.letters(l) : layerBounds(l);
        if (!b) continue;
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        const home = panels.find((p) => cx >= p.rect.x && cx <= p.rect.x + p.rect.w && cy >= p.rect.y && cy <= p.rect.y + p.rect.h);
        if (!home || home.shape === 'disc') continue;
        const s = panelSafeRect(home);
        const eps = 0.05;
        const outside = b.x < s.x - eps || b.y < s.y - eps || b.x + b.w > s.x + s.w + eps || b.y + b.h > s.y + s.h + eps;
        const crossesFold = d.folds.some((f) => (f.x1 === f.x2 ? f.x1 > b.x + eps && f.x1 < b.x + b.w - eps && b.y < Math.max(f.y1, f.y2) && b.y + b.h > Math.min(f.y1, f.y2)
          : f.y1 > b.y + eps && f.y1 < b.y + b.h - eps && b.x < Math.max(f.x1, f.x2) && b.x + b.w > Math.min(f.x1, f.x2)));
        if (crossesFold) add(l.type === 'qr' ? 'qrOnFold' : 'textOnFold', 'warning');
        else if (outside && l.type === 'text') add('textOutsideSafe', 'warning');
      }
    }
  }
  return issues;
}

/** One line of the warnings list: a problem to solve once, with the places it shows in. */
export interface IssueGroup {
  id: string;
  /** The worst issue of the group (lowest resolution). */
  lead: Issue;
  /** One issue per place, in piece order. */
  places: Issue[];
  /** Marks saved in the project when the user ignores it. */
  keys: string[];
}

/**
 * Identifies a warning the user chose to ignore. A picture is ignored
 * wherever it is used, but comes back if it drops from low to very low.
 */
export const issueKey = (i: Issue): string => [i.kind, i.assetId ?? i.layerId ?? i.pieceId].join('|');

const groupId = (i: Issue) => (i.assetId ? `dpi|${i.assetId}` : i.kind === 'insideIgnored' ? i.kind : issueKey(i));

/**
 * The list as shown: a picture used in five places is one problem, solved
 * once. Serious ones first. `ignored` are the keys saved in the project.
 */
export function groupIssues(issues: Issue[], ignored: readonly string[] = []): { shown: IssueGroup[]; ignored: IssueGroup[] } {
  const skip = new Set(ignored);
  const collect = (list: Issue[]) => {
    const groups = new Map<string, IssueGroup>();
    for (const i of list) {
      const id = groupId(i);
      const g = groups.get(id);
      if (!g) {
        groups.set(id, { id, lead: i, places: [i], keys: [issueKey(i)] });
        continue;
      }
      if (!g.places.some((p) => p.pieceId === i.pieceId && p.side === i.side)) g.places.push(i);
      if (!g.keys.includes(issueKey(i))) g.keys.push(issueKey(i));
      if (Number(i.values?.dpi) < Number(g.lead.values?.dpi)) g.lead = i;
    }
    return [...groups.values()].sort((a, b) => Number(b.lead.severity === 'error') - Number(a.lead.severity === 'error'));
  };
  return {
    shown: collect(issues.filter((i) => !skip.has(issueKey(i)))),
    ignored: collect(issues.filter((i) => skip.has(issueKey(i)))),
  };
}
