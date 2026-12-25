// JPEG cleaning, audio measurements, checksums and zip files. Pure functions, tested with node.

/**
 * Removes everything hidden in a photo: location, time, serial numbers, thumbnails and attached second images.
 * The picture itself is copied bit for bit, still in the camera's own direction.
 */
export function cleanJpeg(input) {
  const b = new Uint8Array(input);
  const bad = () => new Error("That picture could not be read. Take it again, or choose a JPEG.");
  if (b[0] !== 0xff || b[1] !== 0xd8) throw bad();
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const keep = [b.subarray(0, 2)];
  const out = { width: 0, height: 0, orientation: 1, focal35: null, exposure: null, iso: null };
  let at = 2, done = false;
  while (!done) {
    if (at + 4 > b.length || b[at] !== 0xff) throw bad();
    const kind = b[at + 1];
    if (kind === 0xff) { at += 1; continue; }
    const size = view.getUint16(at + 2), end = at + 2 + size;
    if (size < 2 || end > b.length) throw bad();
    const has = (s) => [...s].every((c, i) => b[at + 4 + i] === c.charCodeAt(0));
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      out.height = view.getUint16(at + 5);
      out.width = view.getUint16(at + 7);
    }
    if (kind === 0xe1 && has("Exif\0\0")) Object.assign(out, readExif(b.slice(at + 10, end)));
    // Keep what is needed to show the picture: JFIF, the color profile and Adobe's color flag.
    const app = kind >= 0xe0 && kind <= 0xef;
    const wanted = !app ? kind !== 0xfe : kind === 0xe0 && has("JFIF\0") || kind === 0xe2 && has("ICC_PROFILE\0") || kind === 0xee && has("Adobe");
    if (wanted) keep.push(b.subarray(at, end));
    at = end;
    if (kind === 0xda) {
      // Picture data runs to the next real marker. Anything after the end marker is dropped.
      const from = at;
      while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && b[at + 1] !== 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at += 1;
      if (at + 1 >= b.length) throw bad();
      keep.push(b.subarray(from, at));
      if (b[at + 1] === 0xd9) { keep.push(b.subarray(at, at + 2)); done = true; }
    }
  }
  if (!out.width || !out.height) throw bad();
  const bytes = new Uint8Array(keep.reduce((n, p) => n + p.length, 0));
  let to = 0;
  for (const p of keep) { bytes.set(p, to); to += p.length; }
  const { orientation, ...rest } = out;
  return { ...rest, bytes, upright: { 1: 0, 3: 180, 6: 90, 8: 270 }[orientation] ?? 0 };
}

function readExif(tiff) {
  const out = {};
  try {
    const v = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const le = v.getUint16(0) === 0x4949;
    const read = (offset, use) => {
      const n = v.getUint16(offset, le);
      for (let i = 0; i < n; i += 1) {
        const e = offset + 2 + i * 12, type = v.getUint16(e + 2, le);
        const value = () => {
          if (type === 3) return v.getUint16(e + 8, le);
          if (type === 5) { const p = v.getUint32(e + 8, le); return v.getUint32(p, le) / v.getUint32(p + 4, le); }
          return v.getUint32(e + 8, le);
        };
        use(v.getUint16(e, le), value);
      }
    };
    let sub = 0;
    read(v.getUint32(4, le), (tag, value) => {
      if (tag === 0x0112) out.orientation = value();
      if (tag === 0x8769) sub = value();
    });
    if (sub) read(sub, (tag, value) => {
      if (tag === 0xa405) out.focal35 = value() || null;
      if (tag === 0x829a) out.exposure = value() || null;
      if (tag === 0x8827) out.iso = value() || null;
    });
  } catch { /* A photo without readable camera notes is still a photo. */ }
  return out;
}

/** Laplacian variance of RGBA pixels, for comparing photos within one set. */
export function sharpnessOf(rgba, width, height) {
  const g = new Float32Array(width * height);
  for (let i = 0; i < g.length; i += 1) g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  let sum = 0, square = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x, v = g[i - 1] + g[i + 1] + g[i - width] + g[i + width] - 4 * g[i];
      sum += v;
      square += v * v;
    }
  }
  const n = (width - 2) * (height - 2);
  return square / n - (sum / n) ** 2;
}

/** Levels of a WAV made by encodeWav. */
export function measureWav(buffer) {
  const v = new DataView(buffer), count = Math.floor(v.getUint32(40, true) / 3);
  let peak = 0, square = 0, run = 0, clipped = false;
  for (let i = 0; i < count; i += 1) {
    const at = 44 + i * 3;
    const s = (v.getUint8(at) | v.getUint8(at + 1) << 8 | v.getInt8(at + 2) << 16) / 8388607, a = Math.abs(s);
    if (a > peak) peak = a;
    square += s * s;
    run = a >= 0.999 ? run + 1 : 0;
    if (run >= 3) clipped = true;
  }
  const db = (x) => Math.round(Math.max(-120, 20 * Math.log10(Math.max(x, 1e-9))) * 100) / 100;
  return { count, peak_dbfs: db(peak), rms_dbfs: db(Math.sqrt(square / Math.max(1, count))), clipped };
}

export async function sha256(buffer) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
export function crc32(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i += 1) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** An uncompressed zip, as pieces for a Blob. Photos and recordings would not get smaller anyway. */
export class Zip {
  constructor() { this.parts = []; this.index = []; this.size = 0; }

  add(name, buffer) {
    const bytes = new Uint8Array(buffer), path = new TextEncoder().encode(name), crc = crc32(bytes);
    const common = (v, at) => {
      v.setUint16(at, 20, true); v.setUint16(at + 2, 0x0800, true); v.setUint16(at + 4, 0, true);
      v.setUint16(at + 6, 0, true); v.setUint16(at + 8, 0x5c21, true); // A fixed date. The real one is in the manifest.
      v.setUint32(at + 10, crc, true); v.setUint32(at + 14, bytes.length, true); v.setUint32(at + 18, bytes.length, true);
      v.setUint16(at + 22, path.length, true);
    };
    const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true); common(head, 4);
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); common(entry, 6); entry.setUint32(42, this.size, true);
    this.parts.push(head.buffer, path, new Blob([bytes]));
    this.index.push(entry.buffer, path);
    this.size += 30 + path.length + bytes.length;
  }

  blob() {
    const length = this.index.reduce((n, p) => n + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.index.length / 2, true); end.setUint16(10, this.index.length / 2, true);
    end.setUint32(12, length, true); end.setUint32(16, this.size, true);
    return new Blob([...this.parts, ...this.index, end.buffer], { type: "application/zip" });
  }
}
