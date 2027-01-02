// Rasterize the original PC Scout mark at each required size. Opaque RGB also works for iOS.
import { crc32, deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(type, bytes) {
  const body = Buffer.concat([Buffer.from(type), bytes]);
  return Buffer.concat([u32(bytes.length), body, u32(crc32(body))]);
}

const segments = [
  [8,13,8,8], [8,8,13,8], [21,8,26,8], [26,8,26,13],
  [8,21,8,26], [8,26,13,26], [21,26,26,26], [26,26,26,21],
  [12,17,15,20], [15,20,22,13],
].map(([x, y, u, v]) => ({ x, y, dx: u - x, dy: v - y, len: (u-x)**2 + (v-y)**2 }));

export function icon(size, scale = 0.94) {
  const pixels = Buffer.alloc(size * (size * 3 + 1));
  const unit = size * scale / 34;
  let i = 0;
  for (let y = 0; y < size; y++) {
    i++; // each row uses PNG filter 0
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5 - size / 2) / unit + 17;
      const py = (y + 0.5 - size / 2) / unit + 17;
      let dist2 = Infinity;
      if (px >= 6 && px <= 28 && py >= 6 && py <= 28) {
        for (const s of segments) {
          const a = px - s.x;
          const b = py - s.y;
          const t = Math.max(0, Math.min(1, (a*s.dx + b*s.dy) / s.len));
          dist2 = Math.min(dist2, (a - t*s.dx)**2 + (b - t*s.dy)**2);
        }
      }
      const weight = Math.min(1, Math.max(0, 0.5 + unit * (1.15 - Math.sqrt(dist2))));
      pixels[i++] = 52 + 203 * weight;
      pixels[i++] = 75 + 180 * weight;
      pixels[i++] = 222 + 33 * weight;
    }
  }
  const header = Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

export function webIcons() {
  for (const n of [180,192,512]) writeFileSync(new URL('../customer/public/icon-' + n + '.png', import.meta.url), icon(n));
}
