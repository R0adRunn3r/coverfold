import { afterEach, describe, expect, it, vi } from 'vitest';
import { imageSize } from './imageSize';
import { archiveFile, getCovers, getCoverSize, type CoverImage } from './musicbrainz';
import { coverSearchUrl, draggedUrl, pickedUrl, pictureSearches } from './webPictures';

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const frame = (marker: number, w: number, h: number) => [0xff, marker, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0];

describe('picture size from the first bytes', () => {
  it('reads JPEG, skipping the thumbnail in the EXIF segment and the Huffman tables', () => {
    const thumbnail = [0xff, 0xd8, ...frame(0xc0, 160, 120)];
    const exif = [0xff, 0xe1, 0, thumbnail.length + 2, ...thumbnail];
    const huffman = [0xff, 0xc4, 0, 4, 1, 2];
    expect(imageSize(bytes([0xff, 0xd8], exif, huffman, [0xff], frame(0xc2, 3600, 3552)))).toEqual({ w: 3600, h: 3552 });
    expect(imageSize(bytes([0xff, 0xd8], exif))).toBeNull();
  });

  it('reads PNG, GIF and the three kinds of WebP', () => {
    expect(imageSize(bytes([0x89], 'PNG\r\n\x1a\n', [0, 0, 0, 13], 'IHDR', [0, 0, 11, 184, 0, 0, 1, 0]))).toEqual({ w: 3000, h: 256 });
    expect(imageSize(bytes('GIF89a', [0x2c, 1, 0x90, 1]))).toEqual({ w: 300, h: 400 });
    const riff = (kind: string, body: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', kind, [0, 0, 0, 0], body, Array(12).fill(0));
    expect(imageSize(riff('VP8X', [0, 0, 0, 0, 0xb7, 0x0b, 0, 0xff, 0, 0]))).toEqual({ w: 3000, h: 256 });
    expect(imageSize(riff('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 0x2c, 1, 0x90, 1]))).toEqual({ w: 300, h: 400 });
    // 14 bits each: width - 1 = 299, height - 1 = 399.
    const bits = 299 | (399 << 14);
    expect(imageSize(riff('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]))).toEqual({ w: 300, h: 400 });
    expect(imageSize(bytes('<html>not a picture</html>'))).toBeNull();
    expect(imageSize(new Uint8Array())).toBeNull();
  });
});

describe('covers in the archive', () => {
  afterEach(() => vi.unstubAllGlobals());
  const id = 'b84ee12a-09ef-421b-82de-0441a926375b';
  const list = { images: [
    { id: 11, types: ['Front'], front: true, image: `http://coverartarchive.org/release/${id}/11.png`, thumbnails: { 500: `http://coverartarchive.org/release/${id}/11-500.jpg`, 1200: `http://coverartarchive.org/release/${id}/11-1200.jpg` } },
    { id: 12, types: ['Booklet'], front: false, image: `http://coverartarchive.org/release/${id}/12.pdf`, thumbnails: { 500: `http://coverartarchive.org/release/${id}/12-500.jpg`, 1200: `http://coverartarchive.org/release/${id}/12-1200.jpg` } },
  ] };

  it('are read from archive.org, and PDF booklets as pictures', async () => {
    const fetcher = vi.fn(async () => Response.json(list));
    vi.stubGlobal('fetch', fetcher);
    const [front, booklet] = await getCovers(id);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(front.original).toBe(`https://archive.org/download/mbid-${id}/mbid-${id}-11.png`);
    expect(front.thumb).toBe(`https://archive.org/download/mbid-${id}/mbid-${id}-11_thumb500.jpg`);
    expect(booklet.original).toBe(`https://archive.org/download/mbid-${id}/mbid-${id}-12_thumb1200.jpg`);
    expect(archiveFile('http://example.org/a.jpg')).toBe('https://example.org/a.jpg');
  });

  it('fall back on coverartarchive.org, which knows when there are none', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(new URL(url).hostname);
      return url.includes('archive.org/download') ? new Response('', { status: 503 }) : new Response('', { status: 404 });
    });
    expect(await getCovers(id)).toEqual([]);
    expect(asked).toEqual(['archive.org', 'coverartarchive.org']);
  });

  it('are measured from their first bytes, asking for more only when needed', async () => {
    const cover = { id: '1', original: 'https://archive.org/x.jpg' } as CoverImage;
    const profile = Array(3).fill([0xff, 0xe2, 0xff, 0xff, ...Array(65533).fill(0)]).flat();
    const file = bytes([0xff, 0xd8], profile, frame(0xc0, 4000, 3900), Array(100).fill(0));
    const ranges: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      const range = (init.headers as Record<string, string>).Range;
      ranges.push(range);
      return new Response(file.slice(0, Number(range.split('-')[1]) + 1), { status: 206 });
    });
    expect(await getCoverSize(cover)).toEqual({ w: 4000, h: 3900 });
    expect(ranges).toEqual(['bytes=0-65535', 'bytes=0-786431']);
    // A server that ignores the range sends everything: only the start is read.
    vi.stubGlobal('fetch', async () => new Response(bytes([0xff, 0xd8], frame(0xc0, 500, 400), Array(200_000).fill(0))));
    expect(await getCoverSize(cover)).toEqual({ w: 500, h: 400 });
  });
});

describe('pictures from the web', () => {
  it('opens searches with the words escaped', () => {
    for (const s of pictureSearches('AC/DC & "Back in Black" cover')) {
      expect(new URL(s.url).searchParams.get('q')).toBe('AC/DC & "Back in Black" cover');
    }
    const u = new URL(coverSearchUrl({ artist: 'Björk', album: 'A & B', country: 'it', agent: 'x/1', hint: 'Pick one' }));
    expect(Object.fromEntries(u.searchParams)).toEqual({ artist: 'Björk', album: 'A & B', country: 'it', 'remote.port': 'browser', 'remote.agent': 'x/1', 'remote.text': 'Pick one' });
  });

  it('takes only a picked picture from the messages of the cover search', () => {
    const pick = { type: 'pick', bigCoverUrl: 'https://img.example/3000.jpg' };
    expect(pickedUrl(JSON.stringify(pick))).toBe(pick.bigCoverUrl);
    expect(pickedUrl(pick)).toBe(pick.bigCoverUrl);
    for (const other of ['', 'hello', '{"type":"pick"}', { ...pick, type: 'ready' }, { ...pick, bigCoverUrl: 'javascript:alert(1)' }, null, 3]) expect(pickedUrl(other)).toBeNull();
  });

  it('finds the address of a dragged picture, not of the page it links to', () => {
    const get = (html: string, uri: string) => (type: string) => (type === 'text/html' ? html : uri);
    expect(draggedUrl(get('<a href="https://a.b/page"><img alt="x" src="https://a.b/i.jpg?a=1&amp;b=2"></a>', 'https://a.b/page'))).toBe('https://a.b/i.jpg?a=1&b=2');
    expect(draggedUrl(get('', '# note\r\nhttps://a.b/i.jpg'))).toBe('https://a.b/i.jpg');
    expect(draggedUrl(get('<img src="data:image/png;base64,AA">', ''))).toBeNull();
  });
});
