/**
 * 从 gallery.selfboot.cn 的推箱子关卡集导入关卡（严格使用原站地图，不做改造）
 *
 * 数据来源：https://gallery.selfboot.cn/zh/games/sokoban/more
 * 原始数据文件：src/app/[lang]/games/sokoban/more/more.json（自 selfboot/ai_gallery 仓库镜像）
 *   本地快照：tools/data/sokoban-more.json（565 关，顺序即原站展示顺序）
 *
 * 原站单元格编码：
 *   0 空(地图外)  1 墙  2 地板  3 目标点  4 箱子  5 箱子在目标点  6 玩家  7 玩家站在目标点
 * 这里按项目自己的字符画格式落盘：
 *   ~ 地图外(不可通行、不绘制)   # 墙   空格 地板   . 目标点   $ 箱子   * 箱子在目标点   @ 玩家   + 玩家在目标点
 *
 * 原站分页随窗口宽度/高度动态计算（itemsPerRow × rowsPerPage），56 页 × 10 关 ≈ 560 关，
 * 所以这里按「每页 10 关」切分，与用户看到的翻页结果一致。
 *
 * 用法：
 *   node tools/import-classic.js              # 导入第 1-3 页（30 关）并写回 level-data.js
 *   node tools/import-classic.js --pages=1,2  # 指定页
 *   node tools/import-classic.js --dry        # 只打印统计，不写文件
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const DATA_FILE = path.join(HERE, 'data', 'sokoban-more.json');
const OUT_FILE = path.join(HERE, '..', 'src', 'utils', 'level-data.js');

// 与原站一致的每页关数（56 页 × 10 关 ≈ 565 关）
const PER_PAGE = 10;

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? hit.slice(name.length + 3) : fallback;
};
const PAGES = argOf('pages', '1,2,3')
    .split(',')
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v > 0);
const DRY = args.includes('--dry');
// A* 展开上限：单关超过这个规模就放弃求精确解（记录为未解，par 用下界估算）
const NODE_LIMIT = Number(argOf('limit', '1200000'));

/* ------------------------------------------------------------------ 地图转换 */

const SYMBOL = {
    0: '~',
    1: '#',
    2: ' ',
    3: '.',
    4: '$',
    5: '*',
    6: '@',
    7: '+',
};

/**
 * 把原站的整数矩阵转成字符画。
 * 只做「去掉纯空白的边框行列」这一件事，其余格子原样保留（保证地图与站点一致），
 * 地图外的 0 用 '~' 表示，渲染时留空、逻辑上当墙，这样不规则形状也能原样还原。
 */
function toCharMap(matrix) {
    const rows = matrix.length;
    const cols = matrix[0].length;
    const isEmptyRow = (r) => matrix[r].every((v) => v === 0);
    const isEmptyCol = (c) => matrix.every((row) => row[c] === 0);

    let top = 0;
    let bottom = rows - 1;
    let left = 0;
    let right = cols - 1;
    while (top < bottom && isEmptyRow(top)) top += 1;
    while (bottom > top && isEmptyRow(bottom)) bottom -= 1;
    while (left < right && isEmptyCol(left)) left += 1;
    while (right > left && isEmptyCol(right)) right -= 1;

    const lines = [];
    for (let r = top; r <= bottom; r += 1) {
        let line = '';
        for (let c = left; c <= right; c += 1) {
            line += SYMBOL[matrix[r][c]] || '~';
        }
        lines.push(line);
    }
    return lines;
}

function countOf(lines, chars) {
    let n = 0;
    lines.forEach((line) => {
        for (const ch of line) if (chars.indexOf(ch) >= 0) n += 1;
    });
    return n;
}

/* ------------------------------------------------------------------ A* 求解 */

const DIRS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
];

class MinHeap {
    constructor() {
        this.items = [];
    }
    get size() {
        return this.items.length;
    }
    push(node) {
        const a = this.items;
        a.push(node);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (a[p].f <= a[i].f) break;
            const t = a[p];
            a[p] = a[i];
            a[i] = t;
            i = p;
        }
    }
    pop() {
        const a = this.items;
        const top = a[0];
        const last = a.pop();
        if (a.length) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = i * 2 + 1;
                const r = l + 1;
                let m = i;
                if (l < a.length && a[l].f < a[m].f) m = l;
                if (r < a.length && a[r].f < a[m].f) m = r;
                if (m === i) break;
                const t = a[m];
                a[m] = a[i];
                a[i] = t;
                i = m;
            }
        }
        return top;
    }
}

function parseMap(lines) {
    const h = lines.length;
    const w = Math.max(...lines.map((l) => l.length));
    const walkable = new Uint8Array(w * h);
    const goals = [];
    const boxes = [];
    let player = -1;
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const ch = lines[y][x] || '~';
            const i = y * w + x;
            // '~' 和 '#' 都不可通行；其余（地板/目标/箱子/玩家）都算可走地面
            if (ch !== '#' && ch !== '~') walkable[i] = 1;
            if (ch === '.' || ch === '*' || ch === '+') goals.push(i);
            if (ch === '$' || ch === '*') boxes.push(i);
            if (ch === '@' || ch === '+') player = i;
        }
    }
    return { w, h, walkable, goals, boxes, player };
}

/**
 * A* 求最优解：状态 = 玩家位置 + 箱子集合，代价 = 移动步数（走一格 1 步）。
 *
 * 注意原站有「箱子数 > 目标点」的关卡（多出来的箱子只是障碍，不要求都归位），
 * 所以胜利条件写成「每个目标点上都压着箱子」，而不是「箱子集合等于目标集合」。
 * 启发式取「每个目标点到最近箱子的距离之和」：每个目标至少要被推这么多下，
 * 因此它是可采纳下界，A* 结果仍是最优。
 */
function solve(map, nodeLimit) {
    const { w, h, walkable, goals } = map;
    const sortedGoals = goals.slice().sort((a, b) => a - b);
    const goalSet = new Set(sortedGoals);
    const gx = sortedGoals.map((g) => g % w);
    const gy = sortedGoals.map((g) => (g / w) | 0);

    const heuristic = (list) => {
        let sum = 0;
        for (let j = 0; j < sortedGoals.length; j += 1) {
            let best = 1e9;
            for (let i = 0; i < list.length; i += 1) {
                const d =
                    Math.abs((list[i] % w) - gx[j]) + Math.abs(((list[i] / w) | 0) - gy[j]);
                if (d < best) best = d;
            }
            sum += best;
        }
        return sum;
    };

    // 胜利条件：每个目标点上都压着箱子（原站允许箱子比目标点多）
    const won = (list) => {
        for (let j = 0; j < sortedGoals.length; j += 1) {
            if (!list.includes(sortedGoals[j])) return false;
        }
        return true;
    };

    const startBoxes = map.boxes.slice().sort((a, b) => a - b);
    if (won(startBoxes)) return { par: 0, pushes: 0 };

    const heap = new MinHeap();
    const seen = new Map();
    heap.push({ f: heuristic(startBoxes), cost: 0, pushes: 0, player: map.player, boxes: startBoxes });
    seen.set(map.player + '#' + startBoxes.join(','), 0);

    const walk = new Int32Array(w * h);
    let pops = 0;

    while (heap.size) {
        const node = heap.pop();
        const key = node.player + '#' + node.boxes.join(',');
        if (node.cost > (seen.get(key) ?? Infinity)) continue;
        pops += 1;
        if (pops > nodeLimit) return { failed: true, pops };

        if (won(node.boxes)) return { par: node.cost, pushes: node.pushes };

        const boxSet = new Set(node.boxes);
        // BFS 求玩家可达区域与步数：同一箱子状态下，走位距离就是额外代价
        walk.fill(-1);
        walk[node.player] = 0;
        const queue = [node.player];
        for (let head = 0; head < queue.length; head += 1) {
            const cur = queue[head];
            const cx = cur % w;
            const cy = (cur / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const nx = cx + DIRS[d][0];
                const ny = cy + DIRS[d][1];
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                const ni = ny * w + nx;
                if (walk[ni] >= 0 || !walkable[ni] || boxSet.has(ni)) continue;
                walk[ni] = walk[cur] + 1;
                queue.push(ni);
            }
        }

        for (let bi = 0; bi < node.boxes.length; bi += 1) {
            const box = node.boxes[bi];
            const bx = box % w;
            const by = (box / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const dx = DIRS[d][0];
                const dy = DIRS[d][1];
                const sx = bx - dx;
                const sy = by - dy;
                if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
                const stand = sy * w + sx;
                const tx = bx + dx;
                const ty = by + dy;
                if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
                const target = ty * w + tx;
                if (walk[stand] < 0) continue;
                if (!walkable[target] || boxSet.has(target)) continue;

                const next = node.boxes.slice();
                next[bi] = target;
                next.sort((a, b) => a - b);
                const nk = box + '#' + next.join(',');
                const cost = node.cost + walk[stand] + 1;
                const prev = seen.get(nk);
                if (prev !== undefined && prev <= cost) continue;
                seen.set(nk, cost);
                heap.push({ f: cost + heuristic(next), cost, pushes: node.pushes + 1, player: box, boxes: next });
            }
        }
    }
    return { failed: true, pops };
}

/** 求不出来时的下界估算：每个目标到最近箱子的距离和，日常够用作「参考步数」 */
function lowerBound(lines) {
    const map = parseMap(lines);
    const w = map.w;
    let sum = 0;
    map.goals.forEach((g) => {
        let best = 1e9;
        map.boxes.forEach((b) => {
            const d = Math.abs((b % w) - (g % w)) + Math.abs(((b / w) | 0) - ((g / w) | 0));
            if (d < best) best = d;
        });
        sum += best;
    });
    return sum;
}

/* ------------------------------------------------------------------ 关卡命名 */

// 原站只有地图没有关卡名，这里按「地图形态 + 箱子数」起中文名，序号与地图一一对应。
// 顺序必须与 tools/data/sokoban-more.json 的前 30 关一致，新增页时往后追加即可。
const NAMES = [
    '一字长蛇',
    '上下两层',
    '错位推演',
    '双门小院',
    '斜角仓库',
    '长廊对位',
    '三箱纵队',
    '上下两室',
    '折线通道',
    '双箱贴墙',
    '四箱同堂',
    '四箱对角',
    '四箱入库',
    '上下双仓',
    '窄口双箱',
    '上下分流',
    '两箱守门',
    '横贯长厅',
    '四方围合',
    '双排对位',
    '横向长廊',
    '一字横陈',
    '四箱分层',
    '内院四角',
    '竖井长道',
    '并列双仓',
    '偏门入仓',
    '中庭三箱',
    '长巷回推',
    '两段递推',
];

/* ------------------------------------------------------------------ 主流程 */

const all = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
const picked = [];
PAGES.forEach((page) => {
    const start = (page - 1) * PER_PAGE;
    for (let i = start; i < Math.min(start + PER_PAGE, all.length); i += 1) {
        picked.push({ index: i, page, matrix: all[i] });
    }
});

console.log('导入页 ' + PAGES.join(',') + '，共 ' + picked.length + ' 关');

const levels = picked.map((item, i) => {
    const lines = toCharMap(item.matrix);
    const boxes = countOf(lines, '$*');
    const goals = countOf(lines, '.+*');
    const started = Date.now();
    const result = solve(parseMap(lines), NODE_LIMIT);
    const ms = Date.now() - started;
    const solved = !result.failed;
    const par = solved ? result.par : Math.max(1, Math.ceil(lowerBound(lines) * 1.3) + 4);
    const pushes = solved ? result.pushes : Math.max(1, boxes);
    console.log(
        '#' + (i + 1) +
        ' 原站 ' + (item.index + 1) +
        ' ' + lines[0].length + 'x' + lines.length +
        ' 箱' + boxes + '/目标' + goals +
        (solved ? ' par=' + par + ' push=' + pushes : ' 求解超时，par 用下界估算=' + par) +
        ' ' + ms + 'ms'
    );
    return {
        id: i + 1,
        name: NAMES[i] || '经典 ' + (i + 1),
        chapter: Math.floor(i / PER_PAGE) + 1,
        par,
        pushes,
        boxes,
        map: lines,
        sourceIndex: item.index + 1,
    };
});

// 章节名按页划分，与站点翻页一一对应
const CHAPTERS = PAGES.map((page, i) => ({
    id: i + 1,
    name: ['第一辑', '第二辑', '第三辑', '第四辑', '第五辑', '第六辑'][i] || '第 ' + (i + 1) + ' 辑',
    from: i * PER_PAGE + 1,
    // 章节区间：每页一辑，最后一辑的 to 取实际关卡数（页内不足 10 关时也不会超出）
    to: i === PAGES.length - 1 ? levels.length : (i + 1) * PER_PAGE,
}));

if (!DRY) writeFile(levels, CHAPTERS);
else console.log('dry run，未写入文件');

function writeFile(list, chapters) {
    const head = `/**
 * 关卡数据：严格取自 gallery.selfboot.cn 的推箱子关卡集（more.json），顺序与原站一致。
 *
 * 来源：https://gallery.selfboot.cn/zh/games/sokoban/more
 *       数据镜像 tools/data/sokoban-more.json，本文件由 tools/import-classic.js 生成。
 *
 * map 字符含义：
 *   ~  地图外（不可通行、不绘制）   #  墙壁        (空格) 地板
 *   .  目标点      $  箱子      *  箱子已在目标点
 *   @  玩家        +  玩家站在目标点
 *
 * par    最优移动步数（每走一格算 1 步），由 A* 求解；求解超时的关卡用下界估算，见 import 脚本日志
 * pushes 最优解中的推箱次数
 * boxes  箱子数量（原站存在箱子多于目标点的关卡，多出的箱子只是障碍）
 *
 * 修改关卡请改 tools/data/sokoban-more.json 后重跑 tools/import-classic.js，不要手改本文件。
 */
`;
    const chapterLines = chapters
        .map((c) => `    { id: ${c.id}, name: '${c.name}', from: ${c.from}, to: ${c.to} }`)
        .join(',\n');
    const body = list
        .map((lv) => {
            const mapLines = lv.map.map((l) => `            '${l}'`).join(',\n');
            return `    {
        id: ${lv.id},
        name: '${lv.name}',
        chapter: ${lv.chapter},
        par: ${lv.par},
        pushes: ${lv.pushes},
        boxes: ${lv.boxes},
        map: [
${mapLines},
        ],
    },`;
        })
        .join('\n');

    const text = `${head}const CHAPTERS = [
${chapterLines},
];

// 关卡表：顺序即游戏顺序，数组下标 + 1 就是关卡号（id 必须与下标对齐）
const LEVELS = [
${body}
];

// 关卡总数：各处（进度、称号、HUD）都以它为准，不要再写死数字
const LEVEL_COUNT = LEVELS.length;

/**
 * 按关卡号取关卡。
 * 找不到时退化成第 1 关而不是抛错：分享链接/手改 URL 传了越界值时，
 * 至少还能进游戏，不至于白屏。
 */
function getLevel(id) {
    const index = Number(id);
    for (let i = 0; i < LEVELS.length; i += 1) {
        if (LEVELS[i].id === index) {
            return LEVELS[i];
        }
    }
    return LEVELS[0];
}

/** 按章节 id 取章节信息，对局页 HUD 用它显示章节名；找不到同样退回第 1 章 */
function getChapter(chapterId) {
    const index = Number(chapterId);
    for (let i = 0; i < CHAPTERS.length; i += 1) {
        if (CHAPTERS[i].id === index) {
            return CHAPTERS[i];
        }
    }
    return CHAPTERS[0];
}

export { CHAPTERS, LEVELS, LEVEL_COUNT, getLevel, getChapter };
`;
    fs.writeFileSync(OUT_FILE, text, 'utf8');
    console.log('已写入 ' + OUT_FILE + '（' + list.length + ' 关）');
}
