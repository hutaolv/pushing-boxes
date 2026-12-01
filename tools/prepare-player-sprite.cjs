/**
 * 把小人的原始图处理成游戏用的贴图（src/static/player.png）。
 *
 * 为什么要单独一步，而不是直接把图丢进游戏：
 *   1. 原图（AI 抠图或图生图的输出）四周常有大片空白，直接缩放会让角色偏小；
 *   2. 抠图边缘会留一圈背景色的「毛边」，缩到 20px 后特别明显；
 *   3. 图生图模型即使要求 transparent，也经常输出白底不透明图，游戏里会变成白色方块；
 *   4. 半身像的下半截是硬切边，放进格子像被刀削过，需要底部 alpha 渐隐。
 *
 * 处理流程：
 *   全不透明 → 从四边 flood fill 抠白底 → 裁到 alpha 包围盒 → 边缘腐蚀 1px 去毛边
 *   → （可选）底部渐隐 → 等比放进正方形画布并底部对齐
 *
 * 用法：
 *   node tools/prepare-player-sprite.cjs <原始图.png>
 *   node tools/prepare-player-sprite.cjs <原始图.png> --size=320 --fade=0.14
 *   node tools/prepare-player-sprite.cjs <全身图.png> --fade=0     # 有脚的全身像不要渐隐
 */
const path = require('path');
const fs = require('fs');
const Jimp = require('jimp');

const SRC = process.argv[2];
if (!SRC) {
    console.error('用法：node tools/prepare-player-sprite.cjs <原始图.png> [--size=160] [--fade=0.12] [--white=232]');
    process.exit(1);
}

const argOf = (name, def) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? Number(hit.split('=')[1]) : def;
};

// 输出正方形边长：小程序里最大格子约 50px，160 够 3 倍屏（150 物理像素）用，
// 再大只是白占包体（160 的成品约 27KB，256 会到 60KB）
const SIZE = argOf('size', 160);
// 底部渐隐高度占角色高度的比例。0 = 不渐隐（全身像用），
// 半身像建议 0.12：最下面 12% 从实心渐变到半透明，硬切边变成自然淡出
const FADE = argOf('fade', 0.12);
// 白底判定阈值：RGB 三通道都 >= 该值才算背景白。
// 232 能容忍白底的轻微噪点，又不会误吃角色里的米白衬衫（那是 240+ 但被深色描边围着）
const WHITE = argOf('white', 232);

const OUT = path.join(__dirname, '..', 'src', 'static', 'player.png');

Jimp.read(SRC)
    .then((img) => {
        const data = img.bitmap.data;

        // 0) 白底抠除：只在整张图完全不透明时才做。
        //    图生图服务即使传了 background=transparent，实际仍返回白底 PNG，
        //    不处理的话贴到棋盘上就是一个白方块。
        let fullyOpaque = true;
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] < 250) {
                fullyOpaque = false;
                break;
            }
        }
        if (fullyOpaque) {
            const bw = img.bitmap.width;
            const bh = img.bitmap.height;
            const visited = new Uint8Array(bw * bh);
            const queue = new Int32Array(bw * bh);
            let head = 0;
            let tail = 0;
            // 只从四边往里扩：角色内部的白色（衬衫、帽子高光）被深色描边隔断，不会被误删。
            // 用连通扩散而不是「全图刷白」，正是为了保住这些内部白色。
            const push = (x, y) => {
                const idx = y * bw + x;
                if (visited[idx]) return;
                const p = idx * 4;
                if (data[p] < WHITE || data[p + 1] < WHITE || data[p + 2] < WHITE) return;
                visited[idx] = 1;
                queue[tail] = idx;
                tail += 1;
            };
            for (let x = 0; x < bw; x += 1) {
                push(x, 0);
                push(x, bh - 1);
            }
            for (let y = 0; y < bh; y += 1) {
                push(0, y);
                push(bw - 1, y);
            }
            while (head < tail) {
                const idx = queue[head];
                head += 1;
                const x = idx % bw;
                const y = (idx / bw) | 0;
                data[idx * 4 + 3] = 0;
                if (x > 0) push(x - 1, y);
                if (x < bw - 1) push(x + 1, y);
                if (y > 0) push(x, y - 1);
                if (y < bh - 1) push(x, y + 1);
            }
            console.log(`检测到白底不透明图，已抠掉连通的白背景（${bw}×${bh}）`);
        }

        const { width, height } = img.bitmap;

        // 1) 找 alpha 包围盒：四周的透明留白必须去掉，否则等比缩放时角色会变小
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const a = img.bitmap.data[(y * width + x) * 4 + 3];
                if (a > 8) {
                    if (x < minX) minX = x;
                    if (y < minY) minY = y;
                    if (x > maxX) maxX = x;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < 0) {
            throw new Error('这张图全透明，没有可用的角色像素');
        }
        const boxW = maxX - minX + 1;
        const boxH = maxY - minY + 1;
        img.crop(minX, minY, boxW, boxH);
        console.log(`裁到有效区域 ${boxW}×${boxH}（原 ${width}×${height}）`);

        // 2) 去毛边：对 alpha 做一次 3×3 取最小值的腐蚀，边缘一圈半透明像素被吃掉。
        //    直接删掉 alpha < 阈值 的像素会留下锯齿，腐蚀能保住轮廓又去掉背景色残留。
        const w = img.bitmap.width;
        const h = img.bitmap.height;
        const alpha = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i += 1) alpha[i] = img.bitmap.data[i * 4 + 3];
        for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) {
                let min = alpha[y * w + x];
                for (let dy = -1; dy <= 1 && min > 0; dy += 1) {
                    for (let dx = -1; dx <= 1; dx += 1) {
                        const nx = x + dx;
                        const ny = y + dy;
                        // 画布外按全透明算，这样贴边的角色轮廓也会被削平一像素
                        const v = nx < 0 || ny < 0 || nx >= w || ny >= h ? 0 : alpha[ny * w + nx];
                        if (v < min) min = v;
                    }
                }
                img.bitmap.data[(y * w + x) * 4 + 3] = min;
            }
        }

        // 3) 底部渐隐（可选）：按行把 alpha 乘一个递减系数，越靠下越透明。
        //    半身像的下半身本来就被裁断，硬边会变成「浮空切口」，渐隐后像自然淡出。
        //    全身像有脚，必须关掉（--fade=0），否则靴子会被淡没，看着像悬空。
        if (FADE > 0) {
            const fadeRows = Math.max(1, Math.round(h * FADE));
            const fadeStart = h - fadeRows;
            for (let y = fadeStart; y < h; y += 1) {
                // t 从 0（渐隐区顶部）到 1（图片底边），系数从 1 递减到 0.15。
                // 留 0.15 而不是 0：完全透明会让底部彻底消失，角色像被截短了
                const t = (y - fadeStart) / fadeRows;
                const factor = 1 - t * 0.85;
                for (let x = 0; x < w; x += 1) {
                    const idx = (y * w + x) * 4 + 3;
                    img.bitmap.data[idx] = Math.round(img.bitmap.data[idx] * factor);
                }
            }
        }

        // 4) 等比缩放进正方形画布，底部对齐。
        //    角色宽高比约 0.6，强行拉满正方形会被横向压扁；底部对齐是为了让
        //    「脚」（或渐隐处）始终贴着格子下沿，不会因为留白而在格子里上下浮动。
        const scale = SIZE / h;
        const drawW = Math.max(1, Math.round(w * scale));
        img.resize(drawW, SIZE, Jimp.RESIZE_BICUBIC);

        const canvas = new Jimp(SIZE, SIZE, 0x00000000);
        const offsetX = Math.round((SIZE - drawW) / 2);
        canvas.composite(img, offsetX, 0);

        return canvas.writeAsync(OUT).then(() => ({ drawW, w, h }));
    })
    .then((info) => {
        const kb = Math.round(fs.statSync(OUT).size / 1024);
        console.log(`输出 ${OUT}  ${SIZE}×${SIZE}  ${kb}KB（角色实际宽 ${info.drawW}px，垂直拉满）`);
    })
    .catch((e) => {
        console.error('处理失败：', e.message);
        process.exit(1);
    });
