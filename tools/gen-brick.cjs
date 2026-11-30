/**
 * 生成经典推箱子红砖墙贴图（64x64 PNG，base64），供 WXSS background-image 使用。
 * 图案 = 两行砖，错缝排列（上下行竖缝错开半块），每个格子平铺一次 → 相邻墙块自动连续。
 */
const fs = require('fs');
const zlib = require('zlib');

const SIZE = 64;
const MORTAR = [104, 35, 21];
const pixels = Buffer.alloc(SIZE * SIZE * 4);

function put(x, y, r, g, b) {
    const i = (y * SIZE + x) * 4;
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
}

function brick(x0, y0, w, h, dim) {
    const k = dim || 0;
    for (let y = y0; y < y0 + h; y += 1) {
        const t = (y - y0) / (h - 1);
        // 竖向渐变：上亮下暗
        let r = Math.round(196 - 58 * t) - k;
        let g = Math.round(76 - 30 * t) - k;
        let b = Math.round(52 - 18 * t) - Math.round(k * 0.6);
        for (let x = x0; x < x0 + w; x += 1) {
            let rr = r;
            let gg = g;
            let bb = b;
            if (y - y0 <= 1) {
                rr = Math.min(255, rr + 13);
                gg = Math.min(255, gg + 9);
                bb = Math.min(255, bb + 7);
            }
            if (y0 + h - 1 - y <= 1) {
                rr = Math.round(rr * 0.86);
                gg = Math.round(gg * 0.86);
                bb = Math.round(bb * 0.86);
            }
            // 轻微噪点，避免大面积死板
            const noise = ((x * 7 + y * 13) % 5) - 2;
            put(x, y, Math.max(0, Math.min(255, rr + noise)), Math.max(0, Math.min(255, gg + noise)), Math.max(0, Math.min(255, bb + noise)));
        }
    }
}

for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
        put(x, y, MORTAR[0], MORTAR[1], MORTAR[2]);
    }
}
// 上行：一整块砖
brick(1, 1, 62, 30, 0);
// 下行：两块半砖，竖缝居中 → 错缝
brick(1, 33, 30, 30, 6);
brick(33, 33, 30, 30, 6);

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crcTable = [];
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        crcTable[n] = c >>> 0;
    }
    let crc = 0xffffffff;
    for (let i = 0; i < body.length; i += 1) {
        crc = crcTable[(crc ^ body[i]) & 0xff] ^ (crc >>> 8);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc, 0);
    return Buffer.concat([len, body, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y += 1) {
    raw[y * (SIZE * 4 + 1)] = 0;
    pixels.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
]);

fs.writeFileSync(require('path').join(__dirname, 'brick-tile.png'), png);
const b64 = png.toString('base64');
fs.writeFileSync(require('path').join(__dirname, 'brick-tile.txt'), b64);
console.log('png bytes', png.length, 'base64 chars', b64.length);
