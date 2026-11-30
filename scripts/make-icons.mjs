// 앱 아이콘(site/img/icon-192.png, icon-512.png)을 만든다. 그림 도구 없이 Node 만으로.
//   node scripts/make-icons.mjs
// 모양: 파란 바탕 + 흰 테두리 TV 화면(빨간 LIVE 점, 아래 뉴스 자막 띠) + 받침대. 가운데 80% 안에 있어 둥글게 잘려도(maskable) 보인다.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "img");
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
/** 0~1 좌표의 한 점 색 */
function color(x, y) {
  let c = mix([0, 113, 227], [10, 50, 130], y);                                     // 바탕
  if (inRound(x, y, 0.2, 0.26, 0.8, 0.68, 0.06)) c = [255, 255, 255];                // TV 테두리
  if (inRound(x, y, 0.235, 0.295, 0.765, 0.645, 0.035)) c = mix([24, 70, 160], [8, 28, 80], (y - 0.3) / 0.35);   // 화면
  if ((x - 0.3) ** 2 + (y - 0.36) ** 2 <= 0.028 ** 2) c = [255, 59, 48];              // LIVE 점
  if (inRound(x, y, 0.27, 0.53, 0.38, 0.6, 0.008)) c = [255, 59, 48];                  // 자막 띠(빨강)
  if (inRound(x, y, 0.38, 0.53, 0.73, 0.6, 0.008)) c = [255, 255, 255];                // 자막 띠(흰색)
  if (x > 0.44 && x < 0.56 && y > 0.68 && y < 0.74) c = [255, 255, 255];              // 받침대
  if (inRound(x, y, 0.33, 0.73, 0.67, 0.77, 0.02)) c = [255, 255, 255];
  return c;
}
function png(size) {
  const S = 4, raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = color((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r / S / S; raw[o + 1] = g / S / S; raw[o + 2] = b / S / S; raw[o + 3] = 255;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const v of buf) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
for (const size of [192, 512]) writeFileSync(join(out, `icon-${size}.png`), png(size));
console.log("icon-192.png, icon-512.png 만들었어요");
