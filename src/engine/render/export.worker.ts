import * as Comlink from 'comlink';
import { composePdf } from '../../core/export/composePdf';
import { woffToSfnt } from '../../core/export/woff';
import { layerAssetIds, type Project } from '../../core/model';
import { allLayers, faceLayers } from '../../core/faces';
import { buildPrintPlan, type PrintStrings } from '../../core/printPlan';
import { loadOriginal } from '../assets';
import { loadFontForPdf, loadFonts } from '../fonts';
import { PagePictures } from './pictures';
import { renderFace } from './renderFace';

export type ProgressFn = (done: number, total: number) => void;

function usedFonts(project: Project): Set<string> {
  const out = new Set<string>();
  for (const p of project.pieces) for (const l of allLayers(p)) if (l.type === 'text') out.add(l.fontFamily);
  return out;
}

async function exportProject(project: Project, strings: PrintStrings, onProgress?: ProgressFn): Promise<Uint8Array> {
  await loadFonts(usedFonts(project));
  const plan = buildPrintPlan(project, strings);
  const pieces = new Map(plan.pieces.map((p) => [p.id, p]));
  const cache = new Map<string, ImageBitmap>();
  const pictures = new PagePictures();
  const s = project.print;
  const bytes = await composePdf(plan, {
    title: project.name,
    onProgress,
    loadFont: (f) => loadFontForPdf(f.family, f.weight, f.italic, woffToSfnt),
    renderFace: async (img) => {
      const piece = pieces.get(img.face.pieceId)!;
      for (const l of faceLayers(piece, img.face.side)) {
        if (!l.visible) continue;
        for (const id of layerAssetIds(l)) {
          if (cache.has(id)) continue;
          const bmp = await loadOriginal(id);
          if (bmp) cache.set(id, bmp);
        }
      }
      return renderFace(
        { piece, side: img.face.side, bleed: s.bleed, dpi: s.dpi, quarter: img.quarter, format: s.format, jpegQuality: s.jpegQuality, vectorText: s.vectorText !== false },
        (id) => cache.get(id) ?? null,
        s.enhanceSmall !== false ? pictures.draw : undefined,
      );
    },
  });
  for (const b of cache.values()) b.close();
  pictures.free();
  return bytes;
}

const api = {
  async exportPdf(project: Project, strings: PrintStrings, onProgress?: ProgressFn): Promise<Uint8Array> {
    const bytes = await exportProject(project, strings, onProgress);
    return Comlink.transfer(bytes, [bytes.buffer as ArrayBuffer]);
  },
};

export type ExportWorkerApi = typeof api;

Comlink.expose(api);
