/**
 * Rebuilds an image from the parts that draw it. Text, comments, EXIF, XMP, colour profiles, unknown parts and
 * anything after the end are left out, so a saved or exported image has no place to carry a credential as text.
 * Of a JPEG's EXIF only the rotation is written again, as a number, so that a photo still stands the right way up.
 * What is drawn in the pixels, or inside compressed image data, stays as it is.
 */

/** A file that is not what it says it is. */
const MALFORMED = new Error("malformed image");

function check(ok: boolean): void {
  if (!ok) throw MALFORMED;
}

/** The bytes from `at`, all of them there. */
function take(bytes: Uint8Array, at: number, length: number): Uint8Array {
  check(length >= 0 && at + length <= bytes.length);
  return bytes.subarray(at, at + length);
}

function join(parts: readonly ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const codes = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number) => be16(b, at) * 0x10000 + be16(b, at + 2);
const le32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + b[at + 3] * 0x1000000;
const beBytes = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const leBytes = (n: number) => beBytes(n).reverse();

// ---- PNG ----

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The chunks that draw a picture, and whether a length is one they can have. */
const PNG_CHUNKS: Record<string, (length: number) => boolean> = {
  IHDR: (n) => n === 13,
  PLTE: (n) => n > 0 && n <= 768 && n % 3 === 0,
  IDAT: () => true,
  IEND: (n) => n === 0,
  tRNS: (n) => n <= 256,
  gAMA: (n) => n === 4,
  cHRM: (n) => n === 32,
  sRGB: (n) => n === 1,
  sBIT: (n) => n <= 4,
  bKGD: (n) => n <= 6,
  pHYs: (n) => n === 9,
  cICP: (n) => n === 4,
  acTL: (n) => n === 8,
  fcTL: (n) => n === 26,
  fdAT: (n) => n >= 4,
};
const PNG_REPEATED = new Set(["IDAT", "fcTL", "fdAT"]);

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function png(bytes: Uint8Array): Uint8Array {
  const out: ArrayLike<number>[] = [PNG_SIGNATURE];
  const seen = new Set<string>();
  for (let at = 8; ; ) {
    const length = be32(take(bytes, at, 4), 0);
    const typed = take(bytes, at + 4, 4 + length);
    const type = ascii(typed.subarray(0, 4));
    take(bytes, at + 8 + length, 4);
    at += 12 + length;
    check(seen.size > 0 || type === "IHDR");
    if (!Object.hasOwn(PNG_CHUNKS, type)) {
      // A part without which the picture cannot be drawn has a capital first letter.
      check(type[0] >= "a");
      continue;
    }
    check(PNG_CHUNKS[type](length) && (PNG_REPEATED.has(type) || !seen.has(type)));
    // Width and height.
    if (type === "IHDR") check(be32(typed, 4) > 0 && be32(typed, 8) > 0);
    seen.add(type);
    out.push(beBytes(length), typed, beBytes(crc32(typed)));
    if (type === "IEND") break;
  }
  check(seen.has("IDAT"));
  return join(out);
}

// ---- JPEG ----

const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Whether the data of a table or header segment is used up by what it declares. */
function jpegSegment(marker: number, data: Uint8Array): boolean {
  const n = data.length;
  if (marker === 0xdb) {
    let at = 0;
    while (at < n && data[at] >> 4 <= 1 && (data[at] & 15) <= 3) at += 1 + 64 * ((data[at] >> 4) + 1);
    return at === n && n > 0;
  }
  if (marker === 0xc4) {
    let at = 0;
    while (at + 17 <= n && data[at] >> 4 <= 1 && (data[at] & 15) <= 3) at += 17 + data.subarray(at + 1, at + 17).reduce((sum, count) => sum + count, 0);
    return at === n && n > 0;
  }
  if (marker === 0xda) return n === 4 + 2 * data[0];
  if (marker === 0xdd || marker === 0xdc) return n === 2;
  if (marker === 0xcc) return n % 2 === 0;
  return isFrame(marker) && n === 6 + 3 * data[5];
}

/** The rotation an EXIF segment asks for, 1 to 8, or null when it has none or is broken. */
function exifOrientation(data: Uint8Array): number | null {
  if (data.length < 14 || ascii(data.subarray(0, 6)) !== "Exif\0\0") return null;
  const tiff = data.subarray(6);
  const order = ascii(tiff.subarray(0, 2));
  if (order !== "II" && order !== "MM") return null;
  const u16 = (at: number) => (order === "MM" ? be16(tiff, at) : tiff[at] | (tiff[at + 1] << 8));
  const u32 = (at: number) => (order === "MM" ? be32(tiff, at) : le32(tiff, at));
  if (u16(2) !== 42) return null;
  const directory = u32(4);
  if (directory < 8 || directory + 2 > tiff.length) return null;
  const end = directory + 2 + 12 * u16(directory);
  // A whole directory ends with the place of the next one, in four bytes.
  if (end + 4 > tiff.length) return null;
  for (let at = directory + 2; at < end; at += 12) {
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    // A single short number.
    return u16(at + 2) === 3 && u32(at + 4) === 1 && value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

/** An EXIF segment made here, with the orientation as its only tag. */
const orientationOnly = (value: number) => [...codes("Exif\0\0MM\0*"), ...beBytes(8), 0, 1, 0x01, 0x12, 0, 3, ...beBytes(1), 0, value, 0, 0, ...beBytes(0)];

function jpeg(bytes: Uint8Array): Uint8Array {
  const out: ArrayLike<number>[] = [[0xff, 0xd8]];
  const segment = (marker: number, data: ArrayLike<number>) => out.push([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff], data);
  let frame = false;
  let scan = false;
  let turned = false;
  for (let at = 2; ; ) {
    check(bytes[at] === 0xff);
    while (bytes[at] === 0xff) at++;
    const marker = take(bytes, at, 1)[0];
    at++;
    if (marker === 0xd9) break;
    const length = be16(take(bytes, at, 2), 0);
    const data = take(bytes, at + 2, length - 2);
    at += length;
    if (marker >= 0xe0 && marker <= 0xef) {
      // Of the application segments only what colours and rotation depend on, cut to their fixed fields: no thumbnail.
      if (marker === 0xe0 && data.length >= 14 && ascii(data.subarray(0, 5)) === "JFIF\0") segment(marker, [...data.subarray(0, 12), 0, 0]);
      if (marker === 0xee && data.length >= 12 && ascii(data.subarray(0, 5)) === "Adobe") segment(marker, data.subarray(0, 12));
      const orientation = marker === 0xe1 && !turned ? exifOrientation(data) : null;
      if (orientation !== null) {
        segment(marker, orientationOnly(orientation));
        turned = true;
      }
      continue;
    }
    if (marker === 0xfe) continue;
    check(jpegSegment(marker, data));
    // Height and width.
    if (isFrame(marker)) check(be16(data, 1) > 0 && be16(data, 3) > 0);
    segment(marker, data);
    frame ||= isFrame(marker);
    if (marker !== 0xda) continue;
    scan = true;
    // The coded picture goes on until a marker that is neither a stuffed byte nor a restart.
    let end = at;
    for (;;) {
      end = bytes.indexOf(0xff, end);
      check(end >= 0 && end + 1 < bytes.length);
      const next = bytes[end + 1];
      if (next !== 0 && (next < 0xd0 || next > 0xd7)) break;
      end += 2;
    }
    out.push(bytes.subarray(at, end));
    at = end;
  }
  check(frame && scan);
  out.push([0xff, 0xd9]);
  return join(out);
}

// ---- GIF ----

function gif(bytes: Uint8Array): Uint8Array {
  const screen = take(bytes, 0, 13);
  /** Four bytes: a width and a height, neither zero. */
  const sized = (at: Uint8Array) => check((at[0] | at[1]) > 0 && (at[2] | at[3]) > 0);
  sized(screen.subarray(6));
  const out: ArrayLike<number>[] = [screen];
  let at = 13;
  const next = (length: number) => {
    const found = take(bytes, at, length);
    at += length;
    return found;
  };
  const table = (flags: number) => {
    if (flags & 0x80) out.push(next(3 * (2 << (flags & 7))));
  };
  /** The data blocks from here, and all their bytes with the lengths and the zero that ends them. */
  const blocks = () => {
    const start = at;
    const found: Uint8Array[] = [];
    for (let length = next(1)[0]; length; length = next(1)[0]) found.push(next(length));
    return { found, all: bytes.subarray(start, at) };
  };
  table(screen[10]);
  let pictures = 0;
  for (;;) {
    const kind = next(1)[0];
    if (kind === 0x3b) break;
    if (kind === 0x2c) {
      const descriptor = next(9);
      sized(descriptor.subarray(4));
      out.push([kind], descriptor);
      table(descriptor[8]);
      out.push(next(1), blocks().all);
      pictures++;
      continue;
    }
    check(kind === 0x21);
    const label = next(1)[0];
    const { found, all } = blocks();
    if (label === 0xf9) {
      check(found.length === 1 && found[0].length === 4);
      out.push([kind, label], all);
    }
    // Of the application blocks only how often an animation plays.
    if (label === 0xff && found[0]?.length === 11 && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(ascii(found[0]))) {
      const loop = found.find((b, i) => i > 0 && b.length === 3 && b[0] === 1);
      if (loop) out.push([kind, label, 11], found[0], [3], loop, [0]);
    }
  }
  check(pictures > 0);
  out.push([0x3b]);
  return join(out);
}

// ---- WebP ----

/** The chunks in `bytes` that draw a picture. */
function webpChunks(bytes: Uint8Array, inFrame: boolean): { parts: ArrayLike<number>[]; picture: boolean } {
  const parts: ArrayLike<number>[] = [];
  let picture = false;
  for (let at = 0; at < bytes.length; ) {
    const head = take(bytes, at, 8);
    const type = ascii(head.subarray(0, 4));
    const length = le32(head, 4);
    let data: Uint8Array = take(bytes, at + 8, length);
    at += 8 + length + (length & 1);
    // A lossy picture names its width and height after a start code, in 14 bits each. The other sizes in WebP cannot be zero.
    if (type === "VP8 " && length >= 10) check(((data[6] | (data[7] << 8)) & 0x3fff) > 0 && ((data[8] | (data[9] << 8)) & 0x3fff) > 0);
    if (type === "VP8 " || type === "VP8L") picture = true;
    else if (type === "VP8X" && !inFrame) {
      check(length === 10);
      // Without the flags for a colour profile, EXIF and XMP, and with the reserved bytes empty.
      data = join([[data[0] & 0x12, 0, 0, 0], data.subarray(4)]);
    } else if (type === "ANIM" && !inFrame) check(length === 6);
    else if (type === "ANMF" && !inFrame) {
      const header = take(data, 0, 16);
      const frame = webpChunks(data.subarray(16), true);
      check(frame.picture);
      data = join([header, ...frame.parts]);
      picture = true;
    } else if (type !== "ALPH") continue;
    parts.push(head.subarray(0, 4), leBytes(data.length), data);
    if (data.length & 1) parts.push([0]);
  }
  return { parts, picture };
}

function webp(bytes: Uint8Array): Uint8Array {
  const size = le32(take(bytes, 4, 4), 0);
  const { parts, picture } = webpChunks(take(bytes, 12, size - 4), false);
  check(picture);
  const body = join([codes("WEBP"), ...parts]);
  return join([codes("RIFF"), leBytes(body.length), body]);
}

/** The image without what does not draw it, or null when it is of another kind or broken. */
export function rebuildImage(bytes: Uint8Array): Uint8Array | null {
  const starts = (signature: readonly number[], at = 0) => signature.every((b, i) => bytes[at + i] === b);
  try {
    if (starts(PNG_SIGNATURE)) return png(bytes);
    if (starts([0xff, 0xd8, 0xff])) return jpeg(bytes);
    if (starts(codes("GIF87a")) || starts(codes("GIF89a"))) return gif(bytes);
    if (starts(codes("RIFF")) && starts(codes("WEBP"), 8)) return webp(bytes);
  } catch (e) {
    if (e !== MALFORMED) throw e;
  }
  return null;
}
