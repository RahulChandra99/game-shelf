// Draws the Game Shelf icon (three glowing cases on a wooden shelf) and writes assets/icon.ico.
// The .ico holds PNG images at several sizes. Run: node scripts/make-icon.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---- minimal PNG encoder (RGBA) ----
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- drawing (designed on a 256 grid, supersampled for smooth edges) ----
function draw(size) {
  const ss = 4, S = size * ss, k = S / 256;
  const acc = new Float64Array(size * size * 4);
  const shapes = [
    // [x0, y0, x1, y1, radius, [r,g,b], glow]
    [52, 62, 100, 196, 9, [90, 169, 230], true],
    [108, 88, 156, 196, 9, [226, 80, 127], true],
    [164, 44, 212, 196, 9, [255, 138, 61], true],
    [24, 196, 232, 222, 6, [138, 90, 54], false],
  ];
  const inRound = (x, y, [x0, y0, x1, y1, r]) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let Y = 0; Y < S; Y++) {
    for (let X = 0; X < S; X++) {
      const x = X / k, y = Y / k;
      let px = null;
      for (const s of shapes) {
        if (!inRound(x, y, s)) continue;
        let [r, g, b] = s[5];
        if (s[6]) { // plastic sheen on the left, darker toward the bottom
          const t = (x - s[0]) / (s[2] - s[0]), v = (y - s[1]) / (s[3] - s[1]);
          const shine = Math.max(0, 0.35 - t) * 0.9, shade = 1 - v * 0.18;
          r = Math.min(255, r * shade + 255 * shine); g = Math.min(255, g * shade + 255 * shine); b = Math.min(255, b * shade + 255 * shine);
        } else { // wood: lighter top edge
          const v = (y - s[1]) / (s[3] - s[1]);
          const f = 1.25 - v * 0.55; r *= f; g *= f; b *= f;
        }
        px = [r, g, b, 255];
      }
      // warm LED glow under the shelf
      if (!px && y > 222 && y < 246 && x > 40 && x < 216) {
        const a = (1 - (y - 222) / 24) * 0.55;
        px = [255, 170, 110, 255 * a];
      }
      if (!px) continue;
      const i = ((Y / ss | 0) * size + (X / ss | 0)) * 4;
      const a = px[3] / 255;
      acc[i] += px[0] * a; acc[i + 1] += px[1] * a; acc[i + 2] += px[2] * a; acc[i + 3] += a;
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = acc[i * 4 + 3];
    if (a > 0) {
      out[i * 4] = Math.round(acc[i * 4] / a); out[i * 4 + 1] = Math.round(acc[i * 4 + 1] / a);
      out[i * 4 + 2] = Math.round(acc[i * 4 + 2] / a);
    }
    out[i * 4 + 3] = Math.round((a / (ss * ss)) * 255);
  }
  return png(size, out);
}

// ---- ICO container of PNGs ----
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(draw);
const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = Buffer.concat(sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(images[i].length, 8); e.writeUInt32LE(offset, 12);
  offset += images[i].length;
  return e;
}));
const outDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([header, dir, ...images]));
fs.writeFileSync(path.join(outDir, 'icon.png'), images[images.length - 1]);
console.log('wrote assets/icon.ico and assets/icon.png');
