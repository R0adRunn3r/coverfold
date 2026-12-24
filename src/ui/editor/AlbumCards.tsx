// The cards of the album search: one picture each, with its size and the menu
// that says where it goes.
import { useState } from 'react';
import type { PanelChoice } from '../../core/albumTargets';
import { isMultiPage } from '../../core/faces';
import { panelBleedRect } from '../../core/layout';
import type { Project } from '../../core/model';
import { getTemplate } from '../../core/templates/catalog';
import { effectiveDpi } from '../../core/units';
import type { PixelSize } from '../../engine/imageSize';
import type { CoverImage } from '../../engine/musicbrainz';
import { Icon, Spinner } from '../components';
import { useT } from '../hooks';

export type T = ReturnType<typeof useT>;
/** Where a cover goes: not imported, only into the image library, or onto a panel (its key). */
export type Dest = 'skip' | 'library' | string;

/** Cover Art Archive types in the user's language ("Back, Spine" -> "Retro, Dorso"). */
export const typeLabel = (t: T, c: CoverImage) => (c.types.length ? c.types : ['Other']).map((x) => t(`album.type.${x}`, { defaultValue: x })).join(', ');

export interface Group { label: string; items: { key: string; label: string; rank: number }[] }

/** Order inside a face: the front first, then pages by number, the back last. */
function panelRank(c: PanelChoice, i: number): number {
  const p = c.panel;
  if (p.id === 'front' || p.labelKey === 'panel.cover') return -1000;
  if (p.id === 'back' || p.labelKey === 'panel.backCover') return 1000;
  const page = /page(\d+)$/.exec(p.labelKey);
  return page ? Number(page[1]) : i;
}

/** Panels as <optgroup>s: one per piece face, or one per piece for stapled booklets. */
export function panelGroups(t: T, project: Project, choices: PanelChoice[]): Group[] {
  const names = project.pieces.map((p) => t(getTemplate(p.templateId).nameKey));
  const pieceName = (i: number) => (names.filter((n) => n === names[i]).length > 1 ? `${names[i]} ${names.slice(0, i + 1).filter((n) => n === names[i]).length}` : names[i]);
  const groups = new Map<string, Group>();
  for (const c of choices) {
    const piece = project.pieces[c.pieceIndex];
    const multi = isMultiPage(piece);
    const id = multi ? c.pieceId : `${c.pieceId}|${c.side}`;
    const face = multi ? '' : t(`side.${c.side}`);
    const label = project.pieces.length > 1 ? [pieceName(c.pieceIndex), face].filter(Boolean).join(', ') : face || pieceName(c.pieceIndex);
    if (!groups.has(id)) groups.set(id, { label, items: [] });
    const g = groups.get(id)!;
    g.items.push({ key: c.key, label: t(c.panel.labelKey, c.panel.labelVars ?? {}), rank: panelRank(c, g.items.length) });
  }
  for (const g of groups.values()) g.items.sort((a, b) => a.rank - b.rank);
  return [...groups.values()];
}

/** The group (piece and face) of a panel, shown under a menu: the menu itself only shows "Back". */
const groupOf = (groups: Group[], key: string) => groups.find((g) => g.items.some((i) => i.key === key))?.label ?? '';

/** A panel named the way the select shows it, with its piece and face. */
export function choiceName(groups: Group[], key: string): string {
  for (const g of groups) {
    const item = g.items.find((i) => i.key === key);
    if (item) return groups.length > 1 || g.label ? `${g.label}, ${item.label}` : item.label;
  }
  return key;
}

export function PanelSelect({ value, onChange, groups, ariaLabel, extra, disabled, testId }: {
  value: string; onChange: (v: string) => void; groups: Group[]; ariaLabel: string;
  extra?: { value: string; label: string }[]; disabled?: boolean; testId?: string;
}) {
  const where = groupOf(groups, value);
  return (
    <div className="min-w-0">
      <select className="field py-1 text-xs" value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} disabled={disabled} data-testid={testId}
        title={where ? choiceName(groups, value) : undefined}>
        {extra?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
          </optgroup>
        ))}
      </select>
      {groups.length > 1 && (
        <p className={`mt-0.5 truncate px-0.5 text-[10px] leading-tight text-muted ${disabled ? 'opacity-50' : ''}`} title={where}>{where || '\u00a0'}</p>
      )}
    </div>
  );
}

/** Print resolution of a picture that fills a panel and its bleed. */
export function panelDpi(s: PixelSize, c: PanelChoice, bleed: number): number {
  const r = panelBleedRect(c.panel, bleed);
  return Math.round(Math.min(effectiveDpi(s.w, r.w), effectiveDpi(s.h, r.h)));
}

/** "2023 XE CD": enough to tell editions apart. */
const editionLabel = (t: T, c: CoverImage) => [c.edition!.date.slice(0, 4), c.edition!.country, c.edition!.format].filter(Boolean).join(', ') || t('album.editionUnknown');

/** A cover: click the picture to include it or not; the menu says where it goes. */
export function CoverCard({ cover, size, dpi, dest, onToggle, onDest, groups, lazy }: {
  cover: CoverImage; size: PixelSize | null | undefined; dpi: number | null; dest: Dest;
  onToggle: () => void; onDest: (d: Dest) => void; groups: Group[]; lazy: boolean;
}) {
  const t = useT();
  const [state, setState] = useState<'load' | 'ok' | 'err'>('load');
  const label = cover.edition ? editionLabel(t, cover) : typeLabel(t, cover);
  const pixels = size ? `${size.w} × ${size.h}${dpi !== null ? `, ${dpi} DPI` : ' px'}` : '';
  const on = dest !== 'skip';
  return (
    <div className={`overflow-hidden rounded-md border-2 ${on ? 'border-accent' : 'border-line'}`} data-testid="album-cover">
      <button type="button" className="relative block aspect-square w-full bg-subtle" onClick={onToggle} aria-pressed={on}
        title={[label, pixels, t(on ? 'album.coverExclude' : 'album.coverInclude')].filter(Boolean).join('\n')}>
        {state === 'load' && <span className="absolute inset-0 flex items-center justify-center text-muted"><Spinner /></span>}
        {state === 'err' && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 pb-9 text-center text-[11px] leading-tight text-muted">
            <Icon name="image" size={20} />{t('album.noPreview')}
          </span>
        )}
        <img src={cover.thumb} alt={label} loading={lazy ? 'lazy' : 'eager'} onLoad={() => setState('ok')} onError={() => setState('err')}
          className={`h-full w-full object-cover transition-opacity ${state === 'ok' ? '' : 'invisible'} ${on || cover.edition ? '' : 'opacity-40'}`} />
        <span className={`absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 ${on ? 'border-accent bg-accent text-white' : 'border-white/90 bg-black/30'}`} aria-hidden="true">
          {on && <Icon name="check" size={12} />}
        </span>
        <span className="absolute inset-x-0 bottom-0 bg-black/65 px-1.5 py-0.5 text-left text-[11px] leading-snug text-white">
          <span className="block truncate">{label}</span>
          <span className="block truncate tabular-nums opacity-85" data-testid="album-cover-size">{pixels || '\u00a0'}</span>
        </span>
      </button>
      <div className="border-t border-line p-1">
        <PanelSelect value={dest} onChange={onDest} groups={groups} ariaLabel={t('album.coverWhere', { type: label })} testId="album-cover-dest"
          extra={[{ value: 'skip', label: t('album.skip') }, { value: 'library', label: t('album.libraryOnly') }]} />
      </div>
    </div>
  );
}
