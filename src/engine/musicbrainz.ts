// Album data from MusicBrainz and covers from the Cover Art Archive: the app
// goes online only when the user searches. Both allow CORS; they are busy
// public servers, so 502/503 is retried (net.ts). The covers are read straight
// from archive.org, which holds them: coverartarchive.org only leads there, and
// often takes ten seconds to do it.
import { imageSize, type PixelSize } from './imageSize';
import { downloadBlob, fetchRetry, HttpError, sleep, within, type Progress, type RetryInfo } from './net';

const MB = 'https://musicbrainz.org/ws/2';
const CAA = 'https://coverartarchive.org';
const FILES = 'https://archive.org/download';

export interface NetOptions {
  signal?: AbortSignal;
  onRetry?: (info: RetryInfo) => void;
}

// MusicBrainz allows one request per second: calls queue up, 1.1 s apart.
const MB_GAP = 1100;
let lastCall = 0;
let queue: Promise<void> = Promise.resolve();
function mbTurn(signal?: AbortSignal): Promise<void> {
  const turn = queue.then(async () => {
    const wait = lastCall + MB_GAP - Date.now();
    if (wait > 0) await sleep(wait, signal);
    lastCall = Date.now();
  });
  queue = turn.catch(() => {});
  return turn;
}

async function mbFetch(path: string, o: NetOptions): Promise<unknown> {
  const r = await fetchRetry(`${MB}${path}`, { headers: { Accept: 'application/json' } }, {
    service: 'MusicBrainz', signal: o.signal, onRetry: o.onRetry, before: () => mbTurn(o.signal),
  });
  if (!r.ok) throw new HttpError(r.status, 'MusicBrainz');
  return r.json();
}

/** Lucene query value: quoted, with quotes and backslashes escaped. */
const quote = (s: string) => `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

interface MbArtistCredit { name: string; joinphrase?: string }
const creditName = (c?: MbArtistCredit[]) => (c ?? []).map((a) => a.name + (a.joinphrase ?? '')).join('');

export interface ReleaseHit {
  id: string;
  title: string;
  artist: string;
  date: string;
  country: string;
  format: string;
  tracks: number;
  disambiguation: string;
}

interface MbRelease {
  id: string; title: string; date?: string; country?: string; disambiguation?: string; 'track-count'?: number;
  'artist-credit'?: MbArtistCredit[];
  'release-group'?: { id: string };
  'cover-art-archive'?: { artwork?: boolean };
  media?: { format?: string; position?: number; title?: string; tracks?: { position: number; number?: string; title: string; length?: number | null }[] }[];
}

const formatOf = (r: MbRelease) => [...new Set((r.media ?? []).map((m) => m.format).filter(Boolean))].join(' + ');

export async function searchReleases(artist: string, album: string, o: NetOptions = {}): Promise<ReleaseHit[]> {
  const parts = [album.trim() && `release:${quote(album.trim())}`, artist.trim() && `artist:${quote(artist.trim())}`].filter(Boolean);
  if (!parts.length) return [];
  const j = (await mbFetch(`/release/?query=${encodeURIComponent(parts.join(' AND '))}&fmt=json&limit=20`, o)) as { releases?: MbRelease[] };
  return (j.releases ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    artist: creditName(r['artist-credit']),
    date: r.date ?? '',
    country: r.country ?? '',
    format: formatOf(r),
    tracks: r['track-count'] ?? 0,
    disambiguation: r.disambiguation ?? '',
  }));
}

export interface Track { disc: number; n: string; title: string; ms: number | null }
export interface ReleaseDetail { id: string; groupId: string | null; title: string; artist: string; date: string; discs: number; tracks: Track[] }

export async function getRelease(id: string, o: NetOptions = {}): Promise<ReleaseDetail> {
  const r = (await mbFetch(`/release/${encodeURIComponent(id)}?inc=recordings+artist-credits+release-groups&fmt=json`, o)) as MbRelease;
  const media = r.media ?? [];
  return {
    id: r.id,
    groupId: r['release-group']?.id ?? null,
    title: r.title,
    artist: creditName(r['artist-credit']),
    date: r.date ?? '',
    discs: media.length,
    tracks: media.flatMap((m, i) => (m.tracks ?? []).map((t) => ({ disc: m.position ?? i + 1, n: t.number ?? String(t.position), title: t.title, ms: t.length ?? null }))),
  };
}

/** Another edition of an album, with covers in the archive. */
export interface Edition { id: string; date: string; country: string; format: string }

/** Editions of the album (its release group) that have covers. */
export async function getEditions(groupId: string, o: NetOptions = {}): Promise<Edition[]> {
  const out: Edition[] = [];
  const page = 100;
  for (let offset = 0; offset < 3 * page; offset += page) {
    const j = (await mbFetch(`/release?release-group=${encodeURIComponent(groupId)}&inc=media&limit=${page}&offset=${offset}&fmt=json`, o)) as { releases?: MbRelease[]; 'release-count'?: number };
    for (const r of j.releases ?? []) {
      if (r['cover-art-archive']?.artwork) out.push({ id: r.id, date: r.date ?? '', country: r.country ?? '', format: formatOf(r) });
    }
    if (offset + page >= (j['release-count'] ?? 0)) break;
  }
  return out;
}

export interface CoverImage {
  id: string;
  types: string[];
  front: boolean;
  thumb: string;
  large: string;
  original: string;
  /** The edition it comes from, when it is not the one chosen. */
  edition?: Edition;
  /** A picture the user brought in: nothing to download. */
  own?: { blob: Blob; size: PixelSize };
}

interface CaaImage { id: string | number; types: string[]; front: boolean; image: string; thumbnails: Record<string, string> }

/** ".../release/ID/123-500.jpg" on coverartarchive.org is "mbid-ID/mbid-ID-123_thumb500.jpg" on archive.org. */
export function archiveFile(url: string): string {
  const m = /coverartarchive\.org\/release\/([0-9a-f-]+)\/(\d+)(?:-(\d+))?(\.\w+)$/i.exec(url);
  return m ? `${FILES}/mbid-${m[1]}/mbid-${m[1]}-${m[2]}${m[3] ? `_thumb${m[3]}` : ''}${m[4]}` : url.replace(/^http:/, 'https:');
}

const toCover = (i: CaaImage): CoverImage => {
  const large = i.thumbnails['1200'] ?? i.thumbnails.large ?? i.image;
  return {
    id: String(i.id),
    types: i.types,
    front: i.front,
    thumb: archiveFile(i.thumbnails['500'] ?? i.thumbnails.large ?? i.image),
    large: archiveFile(large),
    // Some booklets are PDF files, which cannot go on a panel: their picture can.
    original: archiveFile(/\.pdf$/i.test(i.image) ? large : i.image),
  };
};

const listUrl = (id: string) => `${FILES}/mbid-${encodeURIComponent(id)}/index.json`;

/** Empty when the archive has none. */
export async function getCovers(id: string, o: NetOptions = {}): Promise<CoverImage[]> {
  try {
    const quick = await within(6000, o.signal, async (signal) => {
      const r = await fetch(listUrl(id), { signal });
      return r.ok ? ((await r.json()) as { images: CaaImage[] }) : null;
    });
    if (quick) return quick.images.map(toCover);
  } catch {
    o.signal?.throwIfAborted();
  }
  // Only coverartarchive.org tells "no covers" (404) from "try again".
  const r = await fetchRetry(`${CAA}/release/${encodeURIComponent(id)}`, {}, { service: 'Cover Art Archive', signal: o.signal, onRetry: o.onRetry });
  if (r.status === 404) return [];
  if (!r.ok) throw new HttpError(r.status, 'Cover Art Archive');
  return ((await r.json()) as { images: CaaImage[] }).images.map(toCover);
}

/** Covers of another edition; it has some, so there is no need to ask who knows. */
export async function getEditionCovers(e: Edition, o: NetOptions = {}): Promise<CoverImage[]> {
  const r = await fetchRetry(listUrl(e.id), {}, { service: 'Cover Art Archive', signal: o.signal, attempts: 3, baseMs: 800 });
  if (!r.ok) throw new HttpError(r.status, 'Cover Art Archive');
  return ((await r.json()) as { images: CaaImage[] }).images.map((i) => ({ ...toCover(i), edition: e }));
}

/** The first `max` bytes of an answer (servers may ignore the range and send everything). */
async function firstBytes(r: Response, max: number): Promise<Uint8Array> {
  const out = new Uint8Array(max);
  let n = 0;
  const reader = r.body!.getReader();
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, max - n);
    out.set(part, n);
    n += part.length;
  }
  void reader.cancel().catch(() => {});
  return out.subarray(0, n);
}

/** Pixels of the original file, from its first bytes; null when they do not tell. Throws when the server does not answer. */
export async function getCoverSize(c: CoverImage, signal?: AbortSignal): Promise<PixelSize | null> {
  if (c.own) return c.own.size;
  // Colour profiles and embedded thumbnails can push the size further into the file.
  for (const max of [64 * 1024, 768 * 1024]) {
    const bytes = await within(20_000, signal, async (s) => {
      const r = await fetch(c.original, { headers: { Range: `bytes=0-${max - 1}` }, signal: s });
      if (!r.ok || !r.body) throw new HttpError(r.status, 'Cover Art Archive');
      return firstBytes(r, max);
    });
    const size = imageSize(bytes);
    if (size || bytes.length < max) return size;
  }
  return null;
}

export interface DownloadOptions extends NetOptions {
  onProgress?: (p: Progress) => void;
  /** Called when the original fails and the 1200 px version is tried instead. */
  onFallback?: () => void;
}

/** The original file (best for print), or the 1200 px version when the original keeps failing or stalls. */
export async function downloadCover(c: CoverImage, o: DownloadOptions = {}): Promise<{ blob: Blob; reduced: boolean }> {
  if (c.own) return { blob: c.own.blob, reduced: false };
  const urls = c.large !== c.original ? [c.original, c.large] : [c.original];
  let last: unknown = null;
  for (const [i, url] of urls.entries()) {
    if (i > 0) o.onFallback?.();
    try {
      const blob = await downloadBlob(url, { service: 'Cover Art Archive', signal: o.signal, onRetry: o.onRetry, onProgress: o.onProgress, attempts: 3 });
      return { blob, reduced: i > 0 };
    } catch (e) {
      if (o.signal?.aborted) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error('download failed');
}

const mmss = (ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** One "1. Title  3:41" line per track, with disc headings when there are several discs. */
export function tracklistText(d: ReleaseDetail, discLabel: (n: number) => string): string {
  const lines: string[] = [];
  let disc = 0;
  for (const t of d.tracks) {
    if (d.discs > 1 && t.disc !== disc) {
      disc = t.disc;
      if (lines.length) lines.push('');
      lines.push(discLabel(disc));
    }
    lines.push(`${t.n}. ${t.title}${t.ms ? `  ${mmss(t.ms)}` : ''}`);
  }
  return lines.join('\n');
}
