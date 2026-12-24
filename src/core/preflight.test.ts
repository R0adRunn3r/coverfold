import { describe, expect, it } from 'vitest';
import { defaultAlbumPlan } from './albumTargets';
import { coveredLayers, printedLayers } from './coverage';
import { allLayers } from './faces';
import { KITS, kitPieces } from './kits';
import { makeFillLayer, makeImageLayer, makePiece, makeProject, makeShapeLayer, makeTextLayer, type Layer } from './model';
import { groupIssues, preflight, VERY_LOW_DPI, type ArtworkFacts } from './preflight';
import { createEditor } from './store';
import { buildDieline } from './templates/catalog';

const seen: ArtworkFacts = { opaque: () => true };
const COVERS = [{ front: true, types: ['Front'] }, { front: false, types: ['Back'] }, { front: false, types: ['Medium'] }];

/** An editor on a new project of a kit, and a way to dress it with a set of covers as the album import does. */
function dressed(kitId: string) {
  const kit = KITS.find((k) => k.id === kitId)!;
  const e = createEditor();
  e.load(makeProject('t', kit.id, kitPieces(kit.pieces.filter((k) => k.selected))));
  const project = () => e.store.getState().project!;
  const dress = (set: string, px = 600) => defaultAlbumPlan(project(), null, COVERS).covers.forEach((c, i) => {
    if (c) e.placeImage({ id: `${set}${i}`, name: `${set}${i}.jpg`, width: px, height: px }, c.panel.id, undefined, { pieceId: c.pieceId, side: c.side });
  });
  return { e, project, dress };
}

describe('warnings while trying artwork', () => {
  it('a new project has none', () => {
    for (const kit of KITS) expect(preflight(dressed(kit.id).project(), seen)).toEqual([]);
  });

  it('do not pile up when covers are replaced by dropping others on them', () => {
    for (const kit of KITS) {
      const { project, dress } = dressed(kit.id);
      dress('first');
      const one = preflight(project(), seen).length;
      expect(one).toBeGreaterThan(0);
      for (const set of ['second', 'third', 'fourth']) {
        dress(set);
        const now = preflight(project(), seen);
        expect(now).toHaveLength(one);
        expect(now.every((i) => i.assetId!.startsWith(set))).toBe(true);
      }
      dress('sharp', 3000);
      expect(preflight(project(), seen)).toEqual([]);
      const p = project(), printed = printedLayers(p, () => true);
      const seenNow = p.pieces.flatMap(allLayers).filter((l) => l.type === 'image' && printed.has(l.id));
      expect(seenNow.length).toBeGreaterThan(0);
      expect(seenNow.every((l) => l.type === 'image' && l.assetId.startsWith('sharp'))).toBe(true);
    }
  });

  it('come back when the picture on top goes away', () => {
    const { e, project, dress } = dressed('jewel');
    dress('low');
    const before = preflight(project(), seen);
    dress('sharp', 3000);
    expect(preflight(project(), seen)).toEqual([]);
    for (const id of ['sharp0', 'sharp1', 'sharp2']) e.removeAsset(id);
    expect(preflight(project(), seen)).toEqual(before);
  });

  it('stay when what lies above may be transparent', () => {
    const { project, dress } = dressed('jewel');
    dress('low');
    const n = preflight(project()).length;
    dress('logo', 3000);
    expect(preflight(project())).toHaveLength(n);
  });
});

describe('covered layers', () => {
  const d = buildDieline('jewel.booklet4', {});
  const front = d.panels.find((p) => p.id === 'front')!, back = d.panels.find((p) => p.id === 'back')!;
  const box = (p: typeof front) => ({ x: p.rect.x, y: p.rect.y, w: p.rect.w, h: p.rect.h });
  const picture = (id: string, b = box(front)): Layer => ({ ...makeImageLayer(id, id, 1000, 1000, b), id });
  const hiddenBy = (...above: Layer[]) => coveredLayers([picture('below'), ...above], d, 'outside', 3, () => true).has('below');

  it('needs opaque artwork over all of it', () => {
    expect(hiddenBy(picture('a'))).toBe(true);
    expect(hiddenBy(picture('a', box(back)))).toBe(false);
    expect(hiddenBy(picture('a', { ...box(front), w: front.rect.w - 5 }))).toBe(false);
    expect(hiddenBy(makeFillLayer('#123456', box(front)))).toBe(true);
    expect(hiddenBy(makeFillLayer('rgba(0,0,0,0.5)', box(front)))).toBe(false);
    expect(hiddenBy({ ...makeFillLayer('#000', box(front)), gradient: { kind: 'linear', from: '#000', to: 'rgba(0,0,0,0)', angle: 0 } })).toBe(false);
    expect(hiddenBy({ ...makeShapeLayer('rect', box(front)), shape: 'rect' } as Layer)).toBe(true);
    expect(hiddenBy(makeShapeLayer('ellipse', box(front)))).toBe(false);
  });

  it('is not fooled by hidden, faded, blended, masked or slanted layers', () => {
    const top = picture('a');
    expect(hiddenBy({ ...top, visible: false })).toBe(false);
    expect(hiddenBy({ ...top, opacity: 0.9 })).toBe(false);
    expect(hiddenBy({ ...top, blend: 'multiply' })).toBe(false);
    expect(hiddenBy({ ...top, mask: { shape: 'ellipse', radius: 0 } } as Layer)).toBe(false);
    expect(hiddenBy({ ...top, rotation: 10 })).toBe(false);
    expect(hiddenBy({ ...top, rotation: 180 })).toBe(true);
  });

  it('adds up several layers side by side', () => {
    const f = front.rect;
    const left = picture('l', { x: f.x, y: f.y, w: f.w / 2, h: f.h }), right = picture('r', { x: f.x + f.w / 2, y: f.y, w: f.w / 2, h: f.h });
    expect(hiddenBy(left)).toBe(false);
    expect(hiddenBy(left, right)).toBe(true);
  });

  it('counts only the part inside the clip', () => {
    // A wide picture clipped to the front panel does not hide the back one.
    const wide: Layer = { ...picture('w', { x: -10, y: -10, w: d.w + 20, h: d.h + 20 }), clip: { panelId: 'front' } };
    expect(hiddenBy(wide)).toBe(true);
    expect(coveredLayers([picture('b', box(back)), wide], d, 'outside', 3, () => true).size).toBe(0);
  });
});

describe('text checks', () => {
  const text = () => {
    const project = makeProject('t', 'jewel', [makePiece('jewel.booklet1')]);
    project.pieces[0].layers.outside.push(makeTextLayer('Short', { x: 0, y: 20, w: 120, h: 10 }));
    return project;
  };

  it('look at the letters when known, not at the box', () => {
    expect(preflight(text()).map((i) => i.kind)).toEqual(['textOutsideSafe']);
    expect(preflight(text(), { letters: () => ({ x: 50, y: 21, w: 20, h: 6 }) })).toEqual([]);
    expect(preflight(text(), { letters: () => null })).toEqual([]);
    // A word longer than its box is found too.
    expect(preflight(text(), { letters: () => ({ x: 0, y: 21, w: 119, h: 6 }) }).map((i) => i.kind)).toEqual(['textOutsideSafe']);
  });
});

describe('low resolution', () => {
  it('does not matter under a blur that hides the pixels', () => {
    const project = makeProject('t', 'jewel', [makePiece('jewel.booklet1')]);
    const l = makeImageLayer('a', 'a', 600, 600, { x: 0, y: 0, w: 120, h: 120 });
    project.pieces[0].layers.outside.push(l);
    expect(preflight(project)).toHaveLength(1);
    l.adjust.blur = 0.05;
    expect(preflight(project)).toHaveLength(1);
    l.adjust.blur = 1;
    expect(preflight(project)).toEqual([]);
  });
});

describe('the list', () => {
  const same = () => {
    const project = makeProject('t', 'jewel', [makePiece('jewel.booklet1'), makePiece('jewel.tray'), makePiece('disc.label')]);
    // One picture on three pieces, the last one at half the size.
    project.pieces.forEach((p, i) => p.layers.outside.push(makeImageLayer('a', 'a.jpg', 600, 600, { x: 10, y: 10, w: i === 2 ? 50 : 100, h: i === 2 ? 50 : 100 })));
    return project;
  };

  it('shows a picture once, at its worst, with every place', () => {
    const project = same();
    project.pieces[1].layers.outside[0].w = project.pieces[1].layers.outside[0].h = 115;
    const { shown } = groupIssues(preflight(project));
    expect(shown).toHaveLength(1);
    expect(shown[0].lead.values!.dpi).toBe(133);
    expect(shown[0].places.map((p) => p.pieceId)).toEqual([project.pieces[0].id, project.pieces[1].id]);
  });

  it('puts serious ones first and keeps one line for all the unprinted insides', () => {
    const project = makeProject('t', 'digipak', [makePiece('digipak.4p'), makePiece('jewel.booklet4')]);
    for (const p of project.pieces) p.layers.inside.push(makeFillLayer('#123', { x: 0, y: 0, w: 50, h: 50 }));
    project.pieces[1].layers.outside.push(makeImageLayer('a', 'a', 100, 100, { x: 0, y: 0, w: 100, h: 100 }));
    const { shown } = groupIssues(preflight(project));
    expect(shown.map((g) => g.lead.kind)).toEqual(['veryLowDpi', 'insideIgnored']);
    expect(shown[1].places).toHaveLength(2);
  });

  it('leaves out what the user ignores, until it gets worse', () => {
    const e = createEditor();
    e.load(same());
    const list = () => groupIssues(preflight(e.store.getState().project!), e.store.getState().project!.ignoredIssues);
    e.setIgnoredIssues(list().shown.flatMap((g) => g.keys));
    expect(list().shown).toEqual([]);
    expect(list().ignored).toHaveLength(1);
    // Enlarged on paper until it drops below the serious limit.
    const p = e.store.getState().project!.pieces[0];
    e.updateLayer(p.layers.outside[0].id, { w: 200, h: 200 });
    expect(list().shown.map((g) => g.lead.kind)).toEqual(['veryLowDpi']);
    expect(Number(list().shown[0].lead.values!.dpi)).toBeLessThan(VERY_LOW_DPI);
    e.setIgnoredIssues([]);
    expect(list().ignored).toEqual([]);
  });

  it('ignoring is one undo step and survives later edits', () => {
    const e = createEditor();
    e.load(same());
    e.setIgnoredIssues(['lowDpi|a']);
    e.rename('other');
    expect(e.store.getState().project!.ignoredIssues).toEqual(['lowDpi|a']);
    e.undo();
    expect(e.store.getState().project!.ignoredIssues).toEqual(['lowDpi|a']);
    e.undo();
    expect(e.store.getState().project!.ignoredIssues).toBeUndefined();
  });
});
