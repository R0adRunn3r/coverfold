// Pixel size of a picture read from the first bytes of its file, so that a
// scan of tens of MB can be judged without downloading it.

export interface PixelSize { w: number; h: number }

const ascii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

function jpegSize(b: Uint8Array): PixelSize | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // padding
    // The frame header; C4, C8 and CC share the range but are other things.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    }
    // Segments are skipped whole: the thumbnail inside the EXIF one has a frame header too.
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

function webpSize(b: Uint8Array): PixelSize | null {
  if (b.length < 30) return null;
  const u16 = (at: number) => b[at] | (b[at + 1] << 8);
  if (ascii(b, 12, 'VP8X')) return { w: 1 + (u16(24) | (b[26] << 16)), h: 1 + (u16(27) | (b[29] << 16)) };
  if (ascii(b, 12, 'VP8 ')) return { w: u16(26) & 0x3fff, h: u16(28) & 0x3fff };
  if (ascii(b, 12, 'VP8L')) return { w: 1 + (u16(21) & 0x3fff), h: 1 + (((b[22] >> 6) | (b[23] << 2) | (b[24] << 10)) & 0x3fff) };
  return null;
}

/** Null when the bytes stop before the size, or the format is another one. */
export function imageSize(b: Uint8Array): PixelSize | null {
  let s: PixelSize | null = null;
  if (b[0] === 0xff && b[1] === 0xd8) s = jpegSize(b);
  else if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 'PNG')) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    s = { w: v.getUint32(16), h: v.getUint32(20) };
  } else if (b.length >= 10 && ascii(b, 0, 'GIF8')) s = { w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) };
  else if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) s = webpSize(b);
  return s && s.w > 0 && s.h > 0 ? s : null;
}
