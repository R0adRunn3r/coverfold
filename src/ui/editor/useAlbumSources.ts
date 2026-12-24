// Where the album search finds pictures besides the edition chosen: the other
// editions of the album, and what the user pastes, drops or picks elsewhere.
import { useEffect, useRef, useState } from 'react';
import type { PixelSize } from '../../engine/imageSize';
import { getCoverSize, getEditionCovers, getEditions, type CoverImage, type Edition } from '../../engine/musicbrainz';
import { downloadBlob } from '../../engine/net';
import { COVER_SEARCH, draggedUrl, pickedUrl } from '../../engine/webPictures';

const AT_ONCE = 5;

/** Pixel sizes of the covers in `wanted`, read a few at a time; null when a file does not tell. */
export function useCoverSizes(wanted: CoverImage[]): ReadonlyMap<string, PixelSize | null> {
  const [sizes, setSizes] = useState<ReadonlyMap<string, PixelSize | null>>(() => new Map());
  const work = useRef({ asked: new Set<string>(), failed: new Set<string>(), queue: [] as CoverImage[], running: 0, ctl: new AbortController() });
  useEffect(() => {
    const w = work.current;
    w.ctl = new AbortController();
    return () => { w.ctl.abort(); w.asked.clear(); w.failed.clear(); w.queue = []; w.running = 0; };
  }, []);
  useEffect(() => {
    const w = work.current;
    const { signal } = w.ctl;
    const next = async (): Promise<void> => {
      const c = w.queue.shift();
      if (!c) { w.running--; return; }
      w.asked.add(c.id);
      let size: PixelSize | null = null;
      try {
        size = await getCoverSize(c, signal);
      } catch {
        // Busy servers get a second chance, after the others.
        if (!signal.aborted && !w.failed.has(c.id)) {
          w.failed.add(c.id);
          w.queue.push(c);
          return next();
        }
      }
      if (signal.aborted) return;
      setSizes((all) => new Map(all).set(c.id, size));
      return next();
    };
    w.queue = wanted.filter((c) => !c.own && !w.asked.has(c.id));
    for (; w.running < Math.min(AT_ONCE, w.queue.length); w.running++) void next();
  }, [wanted]);
  return sizes;
}

/** Editions read without asking; the rest wait for a click. */
const FIRST_EDITIONS = 40;

export interface EditionsState {
  status: 'off' | 'list' | 'covers' | 'done' | 'error';
  error: unknown;
  done: number;
  total: number;
  /** Editions not read yet. */
  left: number;
  covers: CoverImage[];
}
const OFF: EditionsState = { status: 'off', error: null, done: 0, total: 0, left: 0, covers: [] };

/** Covers of all the other editions of an album. */
export function useEditions() {
  const [state, setState] = useState(OFF);
  const job = useRef<{ ctl: AbortController; left: Edition[] } | null>(null);
  useEffect(() => () => job.current?.ctl.abort(), []);

  const read = async (count: number) => {
    const j = job.current;
    if (!j) return;
    const { signal } = j.ctl;
    const batch = j.left.splice(0, count);
    setState((s) => ({ ...s, status: 'covers', done: 0, total: batch.length, left: j.left.length }));
    const next = async (): Promise<void> => {
      const e = batch.shift();
      if (!e) return;
      // An edition that does not answer is no loss: there are others.
      const covers = await getEditionCovers(e, { signal }).catch(() => []);
      if (signal.aborted) return;
      setState((s) => ({ ...s, done: s.done + 1, covers: [...s.covers, ...covers] }));
      return next();
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    if (!signal.aborted) setState((s) => ({ ...s, status: 'done' }));
  };

  return {
    state,
    stop: () => { job.current?.ctl.abort(); job.current = null; setState(OFF); },
    /** `format`: editions on the same support come first ("CD"). */
    start: async (groupId: string, chosenId: string, format: string) => {
      job.current?.ctl.abort();
      const ctl = new AbortController();
      const j = { ctl, left: [] as Edition[] };
      job.current = j;
      setState({ ...OFF, status: 'list' });
      try {
        const all = (await getEditions(groupId, { signal: ctl.signal })).filter((e) => e.id !== chosenId);
        j.left = [...all.filter((e) => e.format === format), ...all.filter((e) => e.format !== format)];
      } catch (error) {
        if (!ctl.signal.aborted) setState({ ...OFF, status: 'error', error });
        return;
      }
      await read(FIRST_EDITIONS);
    },
    more: () => void read(Infinity),
  };
}

export type WebNote = { kind: 'loading' | 'unreadable' } | { kind: 'blocked'; url: string } | { kind: 'small'; size: PixelSize };

/** Below this it is most likely the thumbnail of a search page. */
const THUMBNAIL_PX = 600;
let count = 0;

/** Pictures pasted, dropped or picked on the cover search while the dialog is open. */
export function useWebPictures(active: boolean, onAdd: (c: CoverImage) => void) {
  const [pictures, setPictures] = useState<CoverImage[]>([]);
  const [note, setNote] = useState<WebNote | null>(null);
  const [dragging, setDragging] = useState(false);
  const popup = useRef<Window | null>(null);

  const add = async (blobs: Blob[]) => {
    setNote(null);
    for (const blob of blobs) {
      let size: PixelSize;
      try {
        const bmp = await createImageBitmap(blob);
        size = { w: bmp.width, h: bmp.height };
        bmp.close();
      } catch {
        setNote({ kind: 'unreadable' });
        continue;
      }
      const url = URL.createObjectURL(blob);
      const c: CoverImage = { id: `web-${++count}`, types: ['Web'], front: false, thumb: url, large: url, original: url, own: { blob, size } };
      setPictures((all) => [...all, c]);
      onAdd(c);
      if (Math.max(size.w, size.h) < THUMBNAIL_PX) setNote({ kind: 'small', size });
    }
  };
  const addUrl = async (url: string) => {
    setNote({ kind: 'loading' });
    try {
      await add([await downloadBlob(url, { service: new URL(url).hostname, attempts: 1 })]);
    } catch {
      // Most sites do not let another page read their pictures.
      setNote({ kind: 'blocked', url });
    }
  };

  const on = useRef({ add, addUrl, active });
  useEffect(() => { on.current = { add, addUrl, active }; });

  useEffect(() => {
    const isPicture = (f: File) => f.type.startsWith('image/');
    // In the capture phase, before the editor behind the dialog puts the picture on the panel.
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(isPicture);
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      if (on.current.active) void on.current.add(files);
    };
    const wanted = (e: DragEvent) => !!e.dataTransfer && ['Files', 'text/uri-list'].some((t) => e.dataTransfer!.types.includes(t));
    const over = (e: DragEvent) => { if (wanted(e)) { e.preventDefault(); setDragging(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!wanted(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDragging(false);
      if (!on.current.active) return;
      const files = [...e.dataTransfer!.files].filter(isPicture);
      const url = files.length ? null : draggedUrl((t) => e.dataTransfer!.getData(t));
      if (files.length) void on.current.add(files);
      else if (url) void on.current.addUrl(url);
    };
    const message = (e: MessageEvent) => {
      if (e.origin !== COVER_SEARCH || !popup.current || e.source !== popup.current) return;
      const url = pickedUrl(e.data);
      if (!url) return;
      popup.current.close();
      popup.current = null;
      if (on.current.active) void on.current.addUrl(url);
    };
    window.addEventListener('paste', paste, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('message', message);
    return () => {
      window.removeEventListener('paste', paste, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('message', message);
    };
  }, []);

  const made = useRef<CoverImage[]>([]);
  useEffect(() => { made.current = pictures; }, [pictures]);
  useEffect(() => () => { for (const c of made.current) URL.revokeObjectURL(c.thumb); }, []);

  return {
    pictures, note, dragging,
    /** Opens the cover search in a window that can answer (so not with "noopener"). */
    openCoverSearch: (url: string) => { popup.current = window.open(url, '_blank'); },
  };
}
