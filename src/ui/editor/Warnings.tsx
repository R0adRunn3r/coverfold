// The warnings button of the editor's top bar and its list. One line per
// problem, with the places it shows in; each can be ignored for this project.
import { useEffect, useState } from 'react';
import { isMultiPage, pageNumber } from '../../core/faces';
import type { Project } from '../../core/model';
import type { Issue, IssueGroup } from '../../core/preflight';
import { getTemplate } from '../../core/templates/catalog';
import { Icon } from '../components';
import { editor, useEditor } from '../editorInstance';
import { useT } from '../hooks';
import { openEnhance } from './enhance';
import { useIssues } from './useIssues';

type T = ReturnType<typeof useT>;

function placeName(project: Project, i: Issue, t: T): string {
  const piece = project.pieces.find((p) => p.id === i.pieceId);
  if (!piece) return '';
  const name = t(getTemplate(piece.templateId).nameKey);
  if (isMultiPage(piece)) return `${name}, ${t('panel.pageN', { n: pageNumber(i.side) }).toLowerCase()}`;
  return i.side === 'inside' ? `${name}, ${t('side.inside').toLowerCase()}` : name;
}

function goTo(i: Issue): void {
  editor.selectPiece(i.pieceId);
  editor.setSide(i.side);
  if (i.layerId) editor.select([i.layerId]);
}

function Row({ group, project, onClose, onPrint, onIgnore }: { group: IssueGroup; project: Project; onClose: () => void; onPrint: () => void; onIgnore: () => void }) {
  const t = useT();
  const { lead, places } = group;
  return (
    <li className="rounded-md px-2 py-2" data-testid="issue">
      <button className="flex w-full items-start gap-2 rounded text-left hover:underline" onClick={() => { goTo(lead); onClose(); }}>
        <span className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${lead.severity === 'error' ? 'bg-danger' : 'bg-warn'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1 leading-relaxed">{t(`preflight.${lead.kind}`, lead.values ?? {})}</span>
      </button>
      {lead.layerName && <div className="truncate pl-4 text-muted" title={lead.layerName}>{lead.layerName}</div>}
      <div className="mt-1 flex items-start gap-2 pl-4">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {places.map((p) => (
            <button key={`${p.pieceId}${p.side}`} className="rounded border border-line px-1.5 py-0.5 text-left text-[11px] hover:border-accent hover:text-accent" onClick={() => { goTo(p); onClose(); }}>
              {placeName(project, p, t)}
            </button>
          ))}
        </div>
        {lead.assetId && (
          <button className="btn btn-sm shrink-0 py-0.5" onClick={() => { onClose(); openEnhance(lead.assetId!); }} title={t('ai.open')} data-testid="issue-enhance">
            <Icon name="sparkle" size={13} />{t('ai.short')}
          </button>
        )}
        {lead.kind === 'insideIgnored' && (
          <button className="btn btn-sm shrink-0 py-0.5" onClick={() => { onClose(); onPrint(); }} data-testid="issue-duplex">{t('print.duplex')}</button>
        )}
        <button className="btn btn-ghost btn-sm shrink-0 py-0.5 text-muted" onClick={onIgnore} title={t('preflight.ignoreHint')} data-testid="issue-ignore">{t('preflight.ignore')}</button>
      </div>
    </li>
  );
}

export function WarningsButton({ onPrint }: { onPrint: () => void }) {
  const t = useT();
  const project = useEditor((s) => s.project);
  const { shown, ignored } = useIssues();
  const [open, setOpen] = useState(false);
  const any = shown.length + ignored.length > 0;
  // Nothing left to list: closed for good, or it would pop up again by itself with the next warning.
  if (open && !any) setOpen(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!project) return null;
  const close = () => setOpen(false);
  // Marks of warnings that are gone are dropped: if one comes back, it shows again.
  const kept = ignored.flatMap((g) => g.keys);
  return (
    <div className="relative">
      <button className={`btn btn-sm ${shown.length ? 'border-warn/40 bg-warn-soft text-warn' : 'text-ok'}`} onClick={() => setOpen(any && !open)} data-testid="issues" aria-expanded={open}
        title={shown.length ? undefined : t('preflight.none')} aria-label={shown.length ? undefined : t('preflight.none')}>
        <Icon name={shown.length ? 'alert' : 'check'} size={14} />
        {shown.length ? t('editor.warnings', { count: shown.length }) : <span className="hidden xl:inline">{t('preflight.none')}</span>}
      </button>
      {open && <div className="fixed inset-0 z-30" onClick={close} aria-hidden="true" />}
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 w-96 rounded-lg border border-line bg-panel text-xs shadow-lg" data-testid="issues-list">
          {shown.length > 0
            ? (
              <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto p-1">
                {shown.map((g) => (
                  <Row key={g.id} group={g} project={project} onClose={close} onPrint={onPrint} onIgnore={() => editor.setIgnoredIssues([...kept, ...g.keys])} />
                ))}
              </ul>
            )
            : <p className="px-3 py-2 text-muted">{t('preflight.none')}</p>}
          {ignored.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-muted" data-testid="issues-ignored">
              <span>{t('preflight.ignored', { count: ignored.length })}</span>
              <button className="btn btn-ghost btn-sm -mr-1" onClick={() => editor.setIgnoredIssues([])} data-testid="issues-restore">{t('preflight.restore')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
