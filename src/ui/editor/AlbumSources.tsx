// The two sections under an edition's covers: scans from the other editions of
// the album, largest first, and pictures from the rest of the web.
import { useMemo, useState } from 'react';
import { coverKind, type CoverKind } from '../../core/albumTargets';
import type { PixelSize } from '../../engine/imageSize';
import type { CoverImage } from '../../engine/musicbrainz';
import { COVER_SEARCH, coverSearchUrl, pictureSearches } from '../../engine/webPictures';
import { currentLang } from '../../i18n';
import { Icon, Segmented, Spinner } from '../components';
import { useT } from '../hooks';
import { useCoverSizes, type EditionsState, type WebNote } from './useAlbumSources';

type RenderCard = (c: CoverImage, size: PixelSize | null | undefined) => React.ReactNode;
export const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2';

const KINDS: { kind: CoverKind; label: string }[] = [
  { kind: 'front', label: 'Front' }, { kind: 'back', label: 'Back' }, { kind: 'medium', label: 'Medium' }, { kind: 'tray', label: 'Tray' }, { kind: 'other', label: 'Other' },
];
const PAGE = 12;

/** The kinds there are, the covers of the one picked, and those whose size is worth reading. */
function byKind(covers: CoverImage[], picked: CoverKind, shown: number) {
  const kinds = KINDS.filter((k) => covers.some((c) => coverKind(c) === k.kind));
  const kind = kinds.some((k) => k.kind === picked) ? picked : kinds[0]?.kind ?? 'front';
  const list = covers.filter((c) => coverKind(c) === kind);
  // Booklet pages can be hundreds: they keep their order, and only those shown are measured.
  return { kinds, kind, list, wanted: kind === 'other' ? list.slice(0, shown) : list };
}

export function EditionsSection({ state, card, rank, onMore, onRetry, describe }: {
  state: EditionsState; card: RenderCard; /** Larger is better. */ rank: (c: CoverImage, size: PixelSize) => number; onMore: () => void; onRetry: () => void; describe: (e: unknown) => string;
}) {
  const t = useT();
  const [picked, setKind] = useState<CoverKind>('front');
  const [shown, setShown] = useState(PAGE);
  const { covers } = state;
  const { kinds, kind, list, wanted } = useMemo(() => byKind(covers, picked, shown), [covers, picked, shown]);
  const ranked = kind !== 'other';
  const sizes = useCoverSizes(wanted);
  const score = (c: CoverImage) => { const s = sizes.get(c.id); return s ? rank(c, s) : 0; };
  const sorted = ranked ? [...list].sort((a, b) => score(b) - score(a)) : list;
  if (state.status === 'off') return null;
  const busy = state.status === 'list' || state.status === 'covers';
  return (
    <section className="space-y-2" data-testid="album-editions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="label">{t('album.editions')}</div>
        {kinds.length > 1 && (
          <Segmented value={kind} onChange={(k) => { setKind(k); setShown(PAGE); }} ariaLabel={t('album.editionsKind')} data-testid="album-editions-kind"
            options={kinds.map((k) => ({ value: k.kind, label: t(`album.type.${k.label}`) }))} />
        )}
      </div>
      {state.status === 'error' && (
        <div className="flex items-start gap-2 rounded-md bg-warn-soft p-2 text-xs text-warn">
          <span className="min-w-0 flex-1 leading-relaxed">{describe(state.error)}</span>
          <button className="btn btn-sm shrink-0" onClick={onRetry}>{t('album.retry')}</button>
        </div>
      )}
      {sorted.length > 0 && <p className="text-[11px] leading-relaxed text-muted">{t(ranked ? 'album.editionsHint' : 'album.editionsHintOther')}</p>}
      {busy && (
        <p className="flex items-center gap-2 text-xs text-muted" role="status">
          <Spinner size={12} />{state.status === 'list' ? t('album.editionsList') : t('album.editionsLoading', { done: state.done, total: state.total })}
        </p>
      )}
      {state.status === 'done' && !covers.length && <p className="text-xs text-muted">{t('album.editionsNone')}</p>}
      {sorted.length > 0 && <div className={CARD_GRID}>{sorted.slice(0, shown).map((c) => card(c, sizes.get(c.id)))}</div>}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {sorted.length > shown && <button className="btn btn-sm" onClick={() => setShown(shown + PAGE)} data-testid="album-editions-show">{t('album.showMore', { count: sorted.length - shown })}</button>}
        {state.status === 'done' && state.left > 0 && <button className="btn btn-sm" onClick={onMore} data-testid="album-editions-more">{t('album.editionsMore', { count: state.left })}</button>}
      </div>
    </section>
  );
}

export function WebSection({ artist, album, pictures, note, dragging, openCoverSearch, card }: {
  artist: string; album: string; pictures: CoverImage[]; note: WebNote | null; dragging: boolean; openCoverSearch: (url: string) => void; card: RenderCard;
}) {
  const t = useT();
  const words = [artist, album].filter(Boolean).join(' ');
  const site = new URL(COVER_SEARCH).hostname;
  return (
    <section className="space-y-2" data-testid="album-web">
      <div className="label">{t('album.web')}</div>
      <div className={`space-y-2 rounded-lg border-2 border-dashed p-3 ${dragging ? 'border-accent bg-accent-soft' : 'border-line'}`}>
        <p className="text-xs leading-relaxed text-muted">{t('album.webHint')}</p>
        <div className="flex flex-wrap gap-2">
          {pictureSearches(`${words} cover`).map((s) => (words
            ? <a key={s.name} className="btn btn-sm" href={s.url} target="_blank" rel="noopener noreferrer" title={t('album.webSearchHint')}><Icon name="search" size={13} />{t('album.webSearch', { name: s.name })}</a>
            : <button key={s.name} className="btn btn-sm" disabled><Icon name="search" size={13} />{t('album.webSearch', { name: s.name })}</button>))}
          <button className="btn btn-sm" disabled={!words} title={t('album.webPickHint')} data-testid="album-cover-search"
            onClick={() => openCoverSearch(coverSearchUrl({ artist, album, country: currentLang() === 'it' ? 'it' : 'us', agent: `Coverfold/${__APP_VERSION__}`, hint: t('album.webPickText') }))}>
            <Icon name="search" size={13} />{site}
          </button>
        </div>
        {note && (
          <p className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed ${note.kind === 'loading' ? 'text-muted' : 'text-warn'}`} role="status" data-testid="album-web-note">
            {note.kind === 'loading' && <Spinner size={12} />}
            {t(`album.webNote.${note.kind}`, note.kind === 'small' ? { ...note.size } : {})}
            {note.kind === 'blocked' && <a className="underline" href={note.url} target="_blank" rel="noopener noreferrer">{t('album.webOpen')}</a>}
          </p>
        )}
      </div>
      {pictures.length > 0 && <div className={CARD_GRID}>{pictures.map((c) => card(c, c.own?.size))}</div>}
    </section>
  );
}
