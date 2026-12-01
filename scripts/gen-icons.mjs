// Generates the PWA icons as PNGs with no dependencies (zlib + a tiny PNG encoder).
// Run: npm run icons   -> writes into public/
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
// Palette from docs/ART_STYLE.md
const C = {
  zenith: hex(0x6c9be0), mid: hex(0xc5b9e8), horizon: hex(0xfbd1b7), snow: hex(0xf7f8fc), shade: hex(0x94a3e8),
  pine: hex(0x4e8c87), jacket: hex(0xee6c5b), board: hex(0xf2b84b), trail: hex(0xc5d1f5),
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Scene in unit coords (0..1, y down). Returns [r, g, b].
function scene(x, y) {
  const t = Math.min(1, Math.max(0, y / 0.6));
  let c = t < 0.55 ? mix(C.zenith, C.mid, t / 0.55) : mix(C.mid, C.horizon, (t - 0.55) / 0.45);
  // distant ridge
  const ridge = 0.5 - 0.08 * Math.sin(x * 7.0) - 0.05 * Math.sin(x * 13 + 1);
  if (y > ridge) c = mix(C.shade, C.snow, 0.35);
  // main slope running down to the right
  const slope = 0.42 + 0.38 * x;
  if (y > slope) c = C.snow;
  // pines on the ridge line
  for (const [px, s] of [[0.14, 0.09], [0.24, 0.12], [0.86, 0.1]]) {
    const top = 0.42 + 0.38 * px - s * 1.7;
    const base = 0.42 + 0.38 * px + 0.01;
    if (y > top && y < base) {
      const half = ((y - top) / (base - top)) * s * 0.55;
      if (Math.abs(x - px) < half) c = C.pine;
    }
  }
  // carve trail: S-curve on the slope behind the rider
  const tx = 0.5 + 0.1 * Math.sin((y - 0.66) * 16);
  if (y > 0.7 && y > slope + 0.02 && Math.abs(x - tx) < 0.013) c = C.trail;
  // rider: board + body
  const rx = 0.5, ry = 0.66;
  const bx = (x - rx) * Math.cos(0.4) + (y - ry) * Math.sin(0.4);
  const by = -(x - rx) * Math.sin(0.4) + (y - ry) * Math.cos(0.4);
  if (Math.abs(bx) < 0.11 && Math.abs(by - 0.045) < 0.014) c = C.board;
  if (Math.hypot(x - rx, y - (ry - 0.035)) < 0.05) c = C.jacket;
  if (Math.hypot(x - (rx + 0.01), y - (ry - 0.105)) < 0.028) c = C.snow;
  return c;
}

function render(size, zoom = 1) {
  const ss = 4;
  const px = new Uint8Array(size * size * 3);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((i + (sx + 0.5) / ss) / size - 0.5) / zoom + 0.5;
          const v = ((j + (sy + 0.5) / ss) / size - 0.5) / zoom + 0.5;
          const c = scene(u, v);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const o = (j * size + i) * 3;
      const n = ss * ss;
      px[o] = r / n; px[o + 1] = g / n; px[o + 2] = b / n;
    }
  }
  return px;
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgb) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, y * size * 3, size * 3).copy(raw, y * (size * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB (no alpha: iOS fills transparency with black)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
const out = [
  ['public/icons/icon-192.png', 192, 1],
  ['public/icons/icon-512.png', 512, 1],
  ['public/icons/icon-maskable-512.png', 512, 0.8], // content inside the maskable safe zone
  ['public/apple-touch-icon.png', 180, 1],
  ['public/favicon.png', 64, 1],
];
for (const [file, size, zoom] of out) {
  writeFileSync(file, png(size, render(size, zoom)));
  console.log('wrote', file);
}
