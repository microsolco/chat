// Disegna le icone PNG (fumetto con lucchetto) senza dipendenze.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const roundRect = (x, y, cx, cy, w, h, r) => {
  const dx = Math.max(Math.abs(x - cx) - (w / 2 - r), 0);
  const dy = Math.max(Math.abs(y - cy) - (h / 2 - r), 0);
  return Math.hypot(dx, dy) <= r;
};

function color(x, y) {
  const lock = roundRect(x, y, 0.5, 0.505, 0.22, 0.17, 0.03);
  const d = Math.hypot(x - 0.5, y - 0.42);
  const shackle = y <= 0.43 && d <= 0.085 && d >= 0.05;
  const bubble = roundRect(x, y, 0.5, 0.46, 0.68, 0.52, 0.2) || (y > 0.64 && y < 0.82 && x > 0.28 && x < 0.28 + (0.82 - y));
  const bg = [Math.round(10 + 40 * (1 - y)), Math.round(110 + 80 * (1 - y)), 255];
  if (lock || shackle) return bg;
  return bubble ? [255, 255, 255] : bg;
}

function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      for (let s = 0; s < 9; s++) {
        const c = color((px + ((s % 3) + 0.5) / 3) / size, (py + (Math.floor(s / 3) + 0.5) / 3) / size);
        c.forEach((v, i) => (sum[i] += v));
      }
      sum.forEach((v, i) => (raw[py * (size * 3 + 1) + 1 + px * 3 + i] = Math.round(v / 9)));
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 192, 512]) {
  writeFileSync(new URL(`../public/icons/icon-${size}.png`, import.meta.url), png(size));
}
