/**
 * 绘制原语
 * ------------------------------------------------------------------
 * 小程序里这些东西是 WXSS（圆角、渐变、阴影、贴图），小游戏全部要手动画。
 * 这里只放「和业务无关的画笔」，场景文件负责摆位置。
 *
 * 坐标系：调用方传进来的都是设计稿单位（750 宽），缩放由 ctx 的变换矩阵负责，
 * 所以这里的数字可以直接照抄小程序里的 rpx 值。
 */
import { C, W } from './theme.js';

/** 圆角矩形路径。小游戏环境的 ctx 不一定有 roundRect，自己拼弧线最稳 */
function roundPath(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
}

/** 填充圆角矩形 */
function fillRound(ctx, x, y, w, h, r, color) {
    roundPath(ctx, x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
}

/** 描边圆角矩形 */
function strokeRound(ctx, x, y, w, h, r, color, width) {
    roundPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 2;
    ctx.stroke();
}

/** 线性渐变。stops: [[offset, color], ...] */
function gradient(ctx, x0, y0, x1, y1, stops) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([offset, color]) => g.addColorStop(offset, color));
    return g;
}

/**
 * CSS 里大量用到「固定像素」的量：圆角 5px、内描边 3px、噪点 1px、外发光 9px。
 * 这些值在小程序里不随格子大小变化，而 canvas 用的是设计稿单位，
 * 所以必须按当前屏幕换算一次（750 / cssW），否则大屏上圆角会跟着格子一起放大。
 */
let pxScale = 2;

function setPxScale(v) {
    pxScale = Number(v) > 0 ? v : 2;
}

/** 把 CSS 像素换成设计稿单位 */
function px(v) {
    return v * pxScale;
}

/**
 * 按 CSS 的角度写渐变。CSS 的 0deg 指向上、90deg 指向右，
 * canvas 只能给起止点，所以按角度算出渐变线两端。
 */
function gradientByAngle(ctx, x, y, w, h, deg, stops) {
    const rad = (deg * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const len = Math.abs(w * dx) + Math.abs(h * dy);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const g = ctx.createLinearGradient(
        cx - (dx * len) / 2,
        cy - (dy * len) / 2,
        cx + (dx * len) / 2,
        cy + (dy * len) / 2
    );
    stops.forEach(([offset, color]) => g.addColorStop(offset, color));
    return g;
}

/** 设置字体。size 是设计稿单位。mono 为真时用等宽，对应小程序的 .mono */
function setFont(ctx, size, weight, mono) {
    const family = mono
        ? 'Menlo, Consolas, "Courier New", monospace'
        : 'sans-serif';
    ctx.font = (weight || W.regular) + ' ' + size + 'px ' + family;
}

/**
 * 画一行文字。
 * @param {object} opts { size, weight, color, align, baseline, maxWidth, mono, spacing }
 *   spacing 是字距（设计稿单位），只有少数基础库支持 ctx.letterSpacing，
 *   不支持时静默退化成正常字距——首页大标题靠它还原 CSS 的 letter-spacing: 6rpx。
 */
function text(ctx, str, x, y, opts) {
    const o = opts || {};
    setFont(ctx, o.size || 28, o.weight, o.mono);
    ctx.fillStyle = o.color || C.text;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.baseline || 'middle';
    const supportSpacing = 'letterSpacing' in ctx;
    if (o.spacing && supportSpacing) {
        ctx.letterSpacing = o.spacing + 'px';
    }
    if (o.maxWidth) {
        ctx.fillText(str, x, y, o.maxWidth);
    } else {
        ctx.fillText(str, x, y);
    }
    if (o.spacing && supportSpacing) {
        ctx.letterSpacing = '0px';
    }
    // 还原对齐方式，避免影响后续绘制
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
}

/**
 * 宽度缓存。
 * measureText 在手机上并不便宜，而滚动时每帧都要把整页重新量一遍：
 * 首页每帧 282 次、称号墙 916 次，全是同一批字符串重复量。
 * 键里带字号/字重/mono，换个字体就是另一条记录；同一台设备上字体不会变，
 * 所以缓存跨帧复用是安全的。
 */
const measureCache = new Map();
const MEASURE_CACHE_MAX = 1500;

/**
 * 量文字宽度（用于居中排版、按钮定宽、紧跟文字定位）。
 * mono 必须和真正绘制时的 mono 一致：等宽字体和 sans-serif 的数字宽度差很多，
 * 量一种字体、画另一种字体，后面紧跟着的文字就会压上去或者离太远
 * —— HUD 里「#001 方寸」贴在一起就是这么来的。
 */
function measure(ctx, str, size, weight, mono) {
    const key = (size || 28) + '|' + (weight || W.regular) + '|' + (mono ? 'm' : 's') + '|' + str;
    const hit = measureCache.get(key);
    if (hit !== undefined) {
        return hit;
    }
    setFont(ctx, size, weight, mono);
    const width = ctx.measureText(str).width;
    // 满了直接清空：这个缓存只是省重复测量，没有任何状态依赖，清掉重建不会出错
    if (measureCache.size > MEASURE_CACHE_MAX) {
        measureCache.clear();
    }
    measureCache.set(key, width);
    return width;
}

// 中文禁则用的两组字符：
// OPENERS 不能出现在行尾（否则下一行从「最优」的"最"开始，引号孤零零挂在上一行）
// CLOSERS 不能出现在行首（逗号句号单独起一行很难看）
const NO_LINE_END = '「『（《【“‘';
const NO_LINE_START = '」』）》】”’、，。！？；：';

/**
 * 断行结果缓存：同一段文案 + 同一宽度，换行位置永远一样，
 * 没必要每次滚动都逐字试宽（称号墙一帧 900 多次 measureText 主要来自这里）。
 * 数组按只读约定复用，调用方（wrapText / 各场景）只 forEach，不就地修改。
 */
const wrapCache = new Map();
const WRAP_CACHE_MAX = 400;

/**
 * 按宽度把一段文字切成多行。
 * 中文没有空格，只能逐字试宽；英文单词不特殊处理——
 * 本项目要断行的只有中文说明文案，逐字已足够。
 * 额外做了两条最基础的禁则，避免引号/标点被拆到不合语法的那一侧。
 */
function wrapLines(ctx, str, maxWidth, size, weight) {
    const fontSize = size || 24;
    const key = fontSize + '|' + (weight || W.regular) + '|' + maxWidth + '|' + str;
    const cached = wrapCache.get(key);
    if (cached) {
        return cached;
    }
    setFont(ctx, fontSize, weight);
    const lines = [];
    let line = '';
    for (let i = 0; i < str.length; i += 1) {
        const ch = str[i];
        const test = line + ch;
        if (ctx.measureText(test).width > maxWidth && line) {
            // 收尾标点宁可让这一行略宽，也不让它另起一行
            if (NO_LINE_START.indexOf(ch) >= 0) {
                line = test;
                continue;
            }
            // 开引号/开括号不能留行尾：把它挪到下一行开头一起走
            let carry = '';
            while (line.length > 1 && NO_LINE_END.indexOf(line[line.length - 1]) >= 0) {
                carry = line[line.length - 1] + carry;
                line = line.slice(0, -1);
            }
            lines.push(line);
            line = carry + ch;
        } else {
            line = test;
        }
    }
    if (line) {
        lines.push(line);
    }
    if (wrapCache.size > WRAP_CACHE_MAX) {
        wrapCache.clear();
    }
    wrapCache.set(key, lines);
    return lines;
}

/**
 * 一段横向砖带（首页标题下那 176×30 的压条）。
 * 小程序里它是 .tile-wall 贴图拉满一条，砖缝是连续的；
 * 直接拿 brickTile 平铺会在砖块之间留下间隔，看起来像三块分开的砖。
 */
function brickStrip(ctx, x, y, w, h) {
    if (wallImage) {
        // 和棋盘同一张位图按格子平铺：首页装饰带、棋盘砖墙、图例三处必须是同一种砖
        const n = Math.ceil(w / h);
        for (let i = 0; i < n; i += 1) {
            const dx = x + i * h;
            const dw = Math.min(h, x + w - dx);
            if (dw <= 0.5) {
                break;
            }
            ctx.drawImage(wallImage, 0, 0, (dw / h) * 64, 64, dx, y, dw, h);
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.fillRect(x, y, w, Math.max(0.6, px(1)));
        ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
        ctx.fillRect(x, y + h - Math.max(0.6, px(1)), w, Math.max(0.6, px(1)));
        return;
    }

    ctx.fillStyle = C.wall;
    ctx.fillRect(x, y, w, h);
    const half = h / 2;
    const lw = Math.max(1, h * 0.07);
    ctx.strokeStyle = C.wallLine;
    ctx.lineWidth = lw;
    ctx.beginPath();
    // 中间一道横缝
    ctx.moveTo(x, y + half);
    ctx.lineTo(x + w, y + half);
    // 竖缝：上下两行错开半块，才像砌墙
    const step = Math.max(14, h * 1.7);
    for (let i = step; i < w - 1; i += step) {
        ctx.moveTo(x + i, y);
        ctx.lineTo(x + i, y + half);
    }
    for (let i = step / 2; i < w - 1; i += step) {
        ctx.moveTo(x + i, y + half);
        ctx.lineTo(x + i, y + h);
    }
    ctx.stroke();
    // 顶部高光
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + w, y + 0.5);
    ctx.stroke();
}

/**
 * 多行文字。小程序靠 WXSS 自动换行，canvas 必须自己断行。
 * @returns {number} 这段文字占的总高度，方便调用方接着往下排
 */
function wrapText(ctx, str, x, y, maxWidth, opts) {
    const o = opts || {};
    const size = o.size || 24;
    const lh = o.lineHeight || size * 1.6;
    const lines = wrapLines(ctx, str, maxWidth, size, o.weight);
    setFont(ctx, size, o.weight);
    ctx.fillStyle = o.color || C.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    lines.forEach((item, i) => {
        // 居中排版：单行文字在 maxWidth 里居中，多行也逐行对齐
        const dx = o.align === 'center'
            ? x + (maxWidth - ctx.measureText(item).width) / 2
            : x;
        ctx.fillText(item, dx, y + i * lh + lh / 2);
    });
    return lines.length * lh;
}

/**
 * 通用按钮：底、边框、文字，可选禁用态。
 * 只负责画，点击区域由场景自己登记（app.hit）。
 * @param {object} opts { label, sub, disabled, primary, danger, size }
 */
function button(ctx, x, y, w, h, opts) {
    const o = opts || {};
    const disabled = Boolean(o.disabled);
    const primary = o.primary !== false && !disabled;

    // 主按钮用暖金渐变 + 深色底边，和游戏里「木箱/黄铜」的调子一致
    if (primary) {
        ctx.fillStyle = gradient(ctx, x, y, x, y + h, [
            [0, '#e0ad57'],
            [1, '#c98f36'],
        ]);
        roundPath(ctx, x, y, w, h, o.radius || 16);
        ctx.fill();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
        roundPath(ctx, x, y + h - 8, w, 8, 8);
        ctx.fill();
    } else {
        fillRound(ctx, x, y, w, h, o.radius || 16, disabled ? '#232629' : C.panel);
        strokeRound(
            ctx,
            x,
            y,
            w,
            h,
            o.radius || 16,
            disabled ? '#2c3034' : C.line,
            2
        );
    }

    const color = disabled
        ? C.faint
        : primary
          ? '#201a10'
          : o.danger
            ? C.danger
            : C.text;
    if (o.sub) {
        text(ctx, o.label, x + w / 2, y + h / 2 - 14, {
            size: o.size || 34,
            weight: W.bold,
            color,
            align: 'center',
        });
        text(ctx, o.sub, x + w / 2, y + h / 2 + 20, {
            size: 22,
            color: primary ? 'rgba(32, 26, 16, 0.72)' : C.muted,
            align: 'center',
        });
    } else {
        text(ctx, o.label, x + w / 2, y + h / 2 + 2, {
            size: o.size || 34,
            weight: W.bold,
            color,
            align: 'center',
        });
    }
}

/**
 * 砖墙。
 * 小程序的 .tile-wall 是一张 64×64 的 PNG 平铺（base64 内嵌在 App.vue 里），
 * 手绘复刻的错缝位置、砖缝粗细、砖块高光都对不齐，一眼就能看出两个版本。
 * 所以这里直接画同一张图：图片由构建脚本从 App.vue 里解出来放到 images/tile-wall.png。
 * 图片没加载好（首帧/加载失败）才退回手绘，保证不会出现空白墙。
 */
let wallImage = null;

function setWallImage(img) {
    wallImage = img;
}

/**
 * 墙贴图是否已就绪。
 * 静态棋盘层会因为这张图晚到而需要重烘一次（见 play.js 的 ensureBoardLayer），
 * 所以缓存键里要带上这个状态，不能只看关卡和格子大小。
 */
function wallImageReady() {
    return Boolean(wallImage);
}

function brickTile(ctx, x, y, s) {
    if (wallImage) {
        ctx.drawImage(wallImage, x, y, s, s);
        // .tile-wall 的 box-shadow：inset 0 1px 0 高光 + inset 0 -1px 0 暗边
        ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
        ctx.fillRect(x, y, s, Math.max(0.6, px(1)));
        ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
        ctx.fillRect(x, y + s - Math.max(0.6, px(1)), s, Math.max(0.6, px(1)));
        return;
    }

    ctx.fillStyle = C.wall;
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = C.wallLine;
    ctx.lineWidth = Math.max(0.6, s * 0.06);
    ctx.beginPath();
    // 上下两行，横向错缝
    ctx.moveTo(x, y + s / 2);
    ctx.lineTo(x + s, y + s / 2);
    ctx.moveTo(x + s / 2, y);
    ctx.lineTo(x + s / 2, y + s / 2);
    ctx.moveTo(x + s * 0.25, y + s / 2);
    ctx.lineTo(x + s * 0.25, y + s);
    ctx.moveTo(x + s * 0.75, y + s / 2);
    ctx.lineTo(x + s * 0.75, y + s);
    ctx.stroke();
    // 顶部一道高光，砖块才有厚度
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + s, y + 0.5);
    ctx.stroke();
}

/**
 * 青灰石板地，逐条对齐 .floor / .floor-face：
 * 底层 #17191c → inset 1px 的 158deg 渐变 → 四个固定位置的噪点 → 内高光/内暗边。
 * 噪点位置是写死的百分比（CSS 的 radial-gradient），不能用 Math.random，
 * 否则每帧重绘会闪；也不随格子缩放，直径固定 2~3 CSS px。
 */
function floorTile(ctx, x, y, s) {
    ctx.fillStyle = '#17191c';
    ctx.fillRect(x, y, s, s);

    const inset = px(1);
    const fw = s - inset * 2;
    const r = px(5);
    const fx = x + inset;
    const fy = y + inset;

    fillRound(
        ctx,
        fx,
        fy,
        fw,
        fw,
        r,
        gradientByAngle(ctx, fx, fy, fw, fw, 158, [
            [0, C.floorHi],
            [1, C.floorLo],
        ])
    );

    ctx.save();
    roundPath(ctx, fx, fy, fw, fw, r);
    ctx.clip();

    const dots = [
        [0.24, 0.28, 'rgba(255, 255, 255, 0.16)', 1],
        [0.62, 0.68, 'rgba(0, 0, 0, 0.20)', 1.5],
        [0.82, 0.22, 'rgba(255, 255, 255, 0.10)', 1],
        [0.38, 0.82, 'rgba(255, 255, 255, 0.08)', 1],
    ];
    dots.forEach(([dx, dy, color, rad]) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(fx + fw * dx, fy + fw * dy, Math.max(0.7, px(rad)), 0, Math.PI * 2);
        ctx.fill();
    });

    // box-shadow: inset 0 1px 0 高光 / inset 0 -2px 0 暗边
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(fx, fy, fw, px(1));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
    ctx.fillRect(fx, fy + fw - px(2), fw, px(2));
    ctx.restore();
}

/**
 * 目标点：对应 .goal —— 四周内缩 12%、圆角 6px、半透明白底、
 * inset 0 0 0 3px 白环、外面一圈 9px 的冷色微光。
 */
function goalRing(ctx, x, y, s) {
    const pad = s * 0.12;
    const w = s - pad * 2;
    const r = px(6);

    ctx.save();
    ctx.shadowColor = 'rgba(198, 232, 255, 0.45)';
    ctx.shadowBlur = px(9);
    fillRound(ctx, x + pad, y + pad, w, w, r, 'rgba(238, 247, 252, 0.14)');
    ctx.restore();

    // 白环：canvas 的描边以路径为中线，画粗一倍再把外侧裁掉，得到「向内 3px」的效果
    ctx.save();
    roundPath(ctx, x + pad, y + pad, w, w, r);
    ctx.clip();
    strokeRound(ctx, x + pad, y + pad, w, w, r, 'rgba(250, 252, 255, 0.95)', px(3) * 2);
    ctx.restore();
}

/**
 * 木箱，逐条对齐 .tile-crate：
 *   四周外扩 4%、圆角 5px、152deg 三段渐变、inset 0 0 0 3px 橙色内描边、
 *   一条 rotate(-38deg) 的束带（高 12.5%，两端各探出 20% 被裁掉），
 *   外面还有 1px 深色描边 + 3px/7px 投影。推到目标点换金色一套。
 */
function crate(ctx, x, y, s, onGoal) {
    const pad = s * 0.04;
    const w = s - pad * 2;
    const r = px(5);
    const bx = x + pad;
    const by = y + pad;

    // 主体 + 外阴影（canvas 只有一个 shadow，1px 深描边并入投影近似）
    ctx.save();
    if (onGoal) {
        ctx.shadowColor = 'rgba(240, 196, 111, 0.55)';
        ctx.shadowBlur = px(14);
        ctx.shadowOffsetY = 0;
    } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
        ctx.shadowBlur = px(7);
        ctx.shadowOffsetY = px(3);
    }
    fillRound(
        ctx,
        bx,
        by,
        w,
        w,
        r,
        gradientByAngle(
            ctx,
            bx,
            by,
            w,
            w,
            152,
            onGoal
                ? [[0, '#f0dc9e'], [0.52, '#dcb968'], [1, '#c69e42']]
                : [[0, '#e6c894'], [0.52, '#d3a761'], [1, '#bd8b48']]
        )
    );
    ctx.restore();

    // 束带：overflow:hidden 后整体旋转
    ctx.save();
    roundPath(ctx, bx, by, w, w, r);
    ctx.clip();
    ctx.translate(bx + w / 2, by + w / 2);
    ctx.rotate((-38 * Math.PI) / 180);
    ctx.fillStyle = onGoal ? 'rgba(238, 194, 108, 0.95)' : 'rgba(199, 113, 40, 0.95)';
    ctx.fillRect(-w * 0.7, -w * 0.0625, w * 1.4, w * 0.125);
    ctx.restore();

    // inset 0 0 0 3px 内描边
    ctx.save();
    roundPath(ctx, bx, by, w, w, r);
    ctx.clip();
    strokeRound(ctx, bx, by, w, w, r, onGoal ? '#f0c46f' : '#d8802f', px(3) * 2);
    ctx.restore();
}

/**
 * 小人贴图。
 * 小程序里是 <image src="/static/player.png" mode="aspectFit">，小游戏得自己 drawImage。
 * 图片加载是异步的（首帧通常还没好），所以保留矢量画法兜底：
 * 加载完成前先画矢量小人，加载成功后无缝换成贴图，不会出现空白格。
 */
let playerImage = null;

/** 贴图就绪后由 main.js 调一次 */
function setPlayerImage(img) {
    playerImage = img;
}

/**
 * 小人：优先贴图；没有贴图时画「黄安全帽 + 脸 + 深色工装」的矢量版。
 */
function player(ctx, x, y, s) {
    if (playerImage) {
        // .w-sprite 是 left/top 0 + 宽高 100%，也就是正好撑满一格，不留内边距
        ctx.drawImage(playerImage, x, y, s, s);
        return;
    }

    const cx = x + s / 2;
    const bob = s * 0.02;
    // 地面投影
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, y + s * 0.92, s * 0.26, s * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();

    // 身体
    const bodyW = s * 0.46;
    const bodyH = s * 0.42;
    fillRound(ctx, cx - bodyW / 2, y + s * 0.44, bodyW, bodyH, s * 0.08, '#4d6b86');
    // 头盔
    ctx.fillStyle = '#f2c14e';
    ctx.beginPath();
    ctx.arc(cx, y + s * 0.4 - bob, s * 0.2, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    // 帽檐
    fillRound(ctx, cx - s * 0.24, y + s * 0.38 - bob, s * 0.48, s * 0.06, s * 0.03, '#d9a432');
    // 脸
    if (s >= 16) {
        fillRound(ctx, cx - s * 0.15, y + s * 0.3 - bob, s * 0.3, s * 0.16, s * 0.06, '#f0d3b0');
        // 眼睛：小格子就不画，避免变成脏点
        ctx.fillStyle = '#2a2320';
        ctx.fillRect(cx - s * 0.08, y + s * 0.35 - bob, Math.max(1, s * 0.04), Math.max(1, s * 0.04));
        ctx.fillRect(cx + s * 0.04, y + s * 0.35 - bob, Math.max(1, s * 0.04), Math.max(1, s * 0.04));
    }
}

/** 小锁：选关页的未解锁角标，纯矢量，不依赖字体里的 emoji */
function lockIcon(ctx, cx, cy, size, color) {
    const w = size * 0.72;
    const h = size * 0.58;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, size * 0.12);
    ctx.beginPath();
    ctx.arc(cx, cy - h * 0.35, w * 0.3, Math.PI, 0);
    ctx.stroke();
    fillRound(ctx, cx - w / 2, cy - h * 0.1, w, h, size * 0.1, color);
}

/** 进度条：底 + 已达成部分 */
function progressBar(ctx, x, y, w, h, percent, color) {
    fillRound(ctx, x, y, w, h, h / 2, 'rgba(255,255,255,0.10)');
    const p = Math.max(0, Math.min(100, percent)) / 100;
    if (p > 0) {
        fillRound(ctx, x, y, Math.max(h, w * p), h, h / 2, color || C.gold);
    }
}

export {
    roundPath,
    fillRound,
    strokeRound,
    gradient,
    gradientByAngle,
    setPxScale,
    px,
    setFont,
    text,
    measure,
    wrapLines,
    wrapText,
    button,
    brickTile,
    brickStrip,
    floorTile,
    goalRing,
    crate,
    player,
    setPlayerImage,
    setWallImage,
    wallImageReady,
    lockIcon,
    progressBar,
};
