// Pictures from the rest of the web. The app does not search other sites: it
// opens them for the user, who copies a picture and pastes it, or picks one on
// covers.musichoarders.xyz, a cover search made to hand the choice back to the
// page that opened it.

/** Google and Bing picture searches, large pictures only. */
export function pictureSearches(query: string): { name: string; url: string }[] {
  const q = encodeURIComponent(query);
  return [
    { name: 'Google', url: `https://www.google.com/search?q=${q}&udm=2&tbs=isz:lt,islt:4mp` },
    { name: 'Bing', url: `https://www.bing.com/images/search?q=${q}&qft=+filterui:imagesize-custom_2000_2000` },
  ];
}

export const COVER_SEARCH = 'https://covers.musichoarders.xyz';

export function coverSearchUrl(o: { artist: string; album: string; country: string; agent: string; hint: string }): string {
  const p = new URLSearchParams();
  if (o.artist) p.set('artist', o.artist);
  if (o.album) p.set('album', o.album);
  p.set('country', o.country);
  p.set('remote.port', 'browser');
  p.set('remote.agent', o.agent);
  p.set('remote.text', o.hint);
  return `${COVER_SEARCH}/?${p}`;
}

/** Address of the picture chosen on the cover search, from the message its window sends; null for anything else. */
export function pickedUrl(data: unknown): string | null {
  let d = data;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  if (typeof d !== 'object' || d === null) return null;
  const { type, bigCoverUrl } = d as { type?: unknown; bigCoverUrl?: unknown };
  return type === 'pick' && typeof bigCoverUrl === 'string' && /^https:\/\//.test(bigCoverUrl) ? bigCoverUrl : null;
}

/** Address of a picture dragged from another page. */
export function draggedUrl(get: (type: string) => string): string | null {
  const src = /<img[^>]+src="(https?:[^"]+)"/i.exec(get('text/html'))?.[1]?.replace(/&amp;/g, '&');
  const uri = get('text/uri-list').split(/\r?\n/).find((l) => /^https?:/.test(l));
  return src ?? uri ?? null;
}
