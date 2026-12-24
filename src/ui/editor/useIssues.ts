// The warnings of the open project, kept up to date with what only the browser
// knows: which pictures have transparency and how wide the letters are.
import { useMemo, useSyncExternalStore } from 'react';
import { printedLayers } from '../../core/coverage';
import { allLayers } from '../../core/faces';
import { groupIssues, preflight, type ArtworkFacts, type IssueGroup } from '../../core/preflight';
import { assetOpaque, opaqueVersion, watchOpaque } from '../../engine/assets';
import { lettersBounds } from '../../engine/render/textLayout';
import { useEditor } from '../editorInstance';

let ctx: CanvasRenderingContext2D | null = null;

const facts: ArtworkFacts = {
  opaque: assetOpaque,
  letters: (l) => lettersBounds((ctx ??= document.createElement('canvas').getContext('2d')!), l),
};

const NONE: ReadonlySet<string> = new Set();

/** Layers that reach the paper: hidden ones and those under other artwork are left out. */
export function usePrintedLayers(): ReadonlySet<string> {
  const project = useEditor((s) => s.project);
  const version = useSyncExternalStore(watchOpaque, opaqueVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as in useIssues
  return useMemo(() => (project ? printedLayers(project, assetOpaque) : NONE), [project, version]);
}

/** Pictures whose low resolution is worth marking: seen on paper, and not ignored in the warnings. */
export function useMarkedPictures(printed: ReadonlySet<string>): ReadonlySet<string> {
  const project = useEditor((s) => s.project);
  return useMemo(() => {
    const out = new Set<string>();
    if (!project) return out;
    for (const p of project.pieces) for (const l of allLayers(p)) if (l.type === 'image' && printed.has(l.id)) out.add(l.assetId);
    for (const g of groupIssues(preflight(project, facts), project.ignoredIssues).ignored) if (g.lead.assetId) out.delete(g.lead.assetId);
    return out;
  }, [project, printed]);
}

export function useIssues(): { shown: IssueGroup[]; ignored: IssueGroup[] } {
  const project = useEditor((s) => s.project);
  const version = useSyncExternalStore(watchOpaque, opaqueVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `version`: a picture placed a moment ago has now been looked at
  return useMemo(() => (project ? groupIssues(preflight(project, facts), project.ignoredIssues) : { shown: [], ignored: [] }), [project, version]);
}
