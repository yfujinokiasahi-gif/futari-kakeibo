import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min = 0, max = 1) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function blendPixel(buf, idx, r, g, b, alpha) {
  if (alpha <= 0) return;
  const a = clamp(alpha);
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + r * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = 255;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.5 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const v = (py + 0.5) / size;
      const idx = (py * size + px) * 4;

      // Base warm botanical slate #1B3B36 -> subtle vertical gradient to #152E2A
      const bgR = Math.round(27 - v * 6);
      const bgG = Math.round(59 - v * 11);
      const bgB = Math.round(54 - v * 10);
      rgba[idx] = bgR;
      rgba[idx + 1] = bgG;
      rgba[idx + 2] = bgB;
      rgba[idx + 3] = 255;

      // Subtle inner cream frame line
      const borderDist = Math.min(u, 1 - u, v, 1 - v);
      if (borderDist > 0.06 && borderDist < 0.072) {
        blendPixel(rgba, idx, 247, 245, 240, 0.12);
      }

      // Left ring (Husband Teal/Mist #D9EFF3) centered at (0.41, 0.44)
      const d1 = Math.hypot(u - 0.41, v - 0.44);
      const ring1 =
        smoothstep(0.145 - aa, 0.145 + aa, d1) *
        (1 - smoothstep(0.205 - aa, 0.205 + aa, d1));
      blendPixel(rgba, idx, 217, 239, 243, ring1);

      // Right ring (Wife Terracotta/Warm Coral #F0B6A2) centered at (0.59, 0.44)
      const d2 = Math.hypot(u - 0.59, v - 0.44);
      const ring2 =
        smoothstep(0.145 - aa, 0.145 + aa, d2) *
        (1 - smoothstep(0.205 - aa, 0.205 + aa, d2));
      blendPixel(rgba, idx, 240, 182, 162, ring2);

      // Center binding dot (#F7F5F0)
      const dc = Math.hypot(u - 0.5, v - 0.44);
      const dot = 1 - smoothstep(0.036 - aa, 0.036 + aa, dc);
      blendPixel(rgba, idx, 247, 245, 240, dot);

      // Bottom ledger bar (#F7F5F0) rounded capsule from u=0.28..0.72 at v=0.74
      const clampedU = clamp(u, 0.3, 0.7);
      const barDist = Math.hypot(u - clampedU, v - 0.74);
      const bar = 1 - smoothstep(0.026 - aa, 0.026 + aa, barDist);
      blendPixel(rgba, idx, 247, 245, 240, bar * 0.9);
    }
  }
  return encodePng(size, size, rgba);
}

const publicDir = path.resolve('public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), renderIcon(192));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), renderIcon(512));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), renderIcon(180));
console.log('Generated PNG PWA icons in public/');
