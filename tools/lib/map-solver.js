/**
 * 推箱子地图工具与求解器（离线生成关卡数据用，不进小程序包）
 *
 * 两条路径：
 *   solve(map, { weight: 1 })  —— 标准 A*，代价是移动步数，结果保证最优
 *   solve(map, { weight: 4 })  —— 加权 A*，更贪心，只保证「能通」，用来给大关卡找一个参考解
 *
 * 为什么需要加权那条：后半段关卡动辄 20~30 个箱子，移动步数最优的状态空间是
 * 「玩家位置 × 箱子组合」，穷举不动。这些关卡算不出精确最优，但总要有个能对照的步数，
 * 否则玩家只看到 BEST 是空的。加权 A* 找得到一条真实可行的解，就把它记为参考步数。
 */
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
 * 把整数矩阵转成字符画。
 * 只做「去掉四周纯空白的行列」，其余格子原样保留，保证地图与站点一致。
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

// 四个方向：DIRS[d] = [dr, dc]，行加 dr、列加 dc（写反等于把地图转置，会算不出任何推法）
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
            // '~'（地图外）和 '#' 都不可通行
            if (ch !== '#' && ch !== '~') walkable[i] = 1;
            if (ch === '.' || ch === '*' || ch === '+') goals.push(i);
            if (ch === '$' || ch === '*') boxes.push(i);
            if (ch === '@' || ch === '+') player = i;
        }
    }
    return { w, h, walkable, goals, boxes, player };
}

/**
 * 死格：两面都是墙的角落，箱子推进去就再也出不来（目标点本身不算）。
 * 这是保守剪枝，只会砍掉确定无用的展开，不会误杀可行解。
 */
function buildDeadCell(walkable, w, h, goalSet) {
    const dead = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
        for (let x = 1; x < w - 1; x += 1) {
            const i = y * w + x;
            if (!walkable[i] || goalSet.has(i)) continue;
            const up = !walkable[i - w];
            const down = !walkable[i + w];
            const left = !walkable[i - 1];
            const right = !walkable[i + 1];
            if ((up || down) && (left || right)) dead[i] = 1;
        }
    }
    return dead;
}

/** 玩家从 from 走到 to 的逐步 [dr, dc]；走不到返回 null */
function walkPath(w, h, walkable, boxSet, from, to) {
    const prev = new Int32Array(w * h).fill(-1);
    const seen = new Uint8Array(w * h);
    seen[from] = 1;
    const queue = [from];
    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        if (cur === to) break;
        const cx = cur % w;
        const cy = (cur / w) | 0;
        for (let d = 0; d < 4; d += 1) {
            const nx = cx + DIRS[d][1];
            const ny = cy + DIRS[d][0];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (seen[ni] || !walkable[ni] || boxSet.has(ni)) continue;
            seen[ni] = 1;
            prev[ni] = cur;
            queue.push(ni);
        }
    }
    if (from !== to && !seen[to]) return null;
    const cells = [];
    let cur = to;
    while (cur !== from) {
        cells.push(cur);
        cur = prev[cur];
    }
    cells.reverse();
    const moves = [];
    let at = from;
    for (let i = 0; i < cells.length; i += 1) {
        const c = cells[i];
        moves.push([((c / w) | 0) - ((at / w) | 0), (c % w) - (at % w)]);
        at = c;
    }
    return moves;
}

/**
 * A* 求解。状态 = 玩家位置 + 箱子集合，代价 = 移动步数。
 *
 * 胜利条件写成「每个目标点上都压着箱子」，而不是「箱子集合等于目标集合」：
 * 有些关卡箱子多于目标点，多出来的箱子只是障碍。
 * 启发式取「每个目标点到最近箱子的曼哈顿距离之和」，是可采纳下界，weight = 1 时结果最优。
 *
 * @param {object} map parseMap 的结果
 * @param {object} opts
 * @param {number} [opts.nodeLimit] 最多弹出多少状态
 * @param {number} [opts.weight] 1 = 最优；> 1 = 贪心（只保证有解）
 * @param {number} [opts.timeMs] 时间预算，超时也算失败，防止个别关卡拖死整批导入
 * @returns {{par:number,pushes:number,moves:number[][],optimal:boolean}|{failed:true,pops:number,reason?:string}}
 */
function solve(map, opts) {
    const { w, h, walkable, goals } = map;
    const options = opts || {};
    const nodeLimit = options.nodeLimit || 200000;
    const W = options.weight || 1;
    const timeMs = options.timeMs || 3000;
    const startedAt = Date.now();

    const sortedGoals = goals.slice().sort((a, b) => a - b);
    const goalSet = new Set(sortedGoals);
    const gx = sortedGoals.map((g) => g % w);
    const gy = sortedGoals.map((g) => (g / w) | 0);
    const dead = buildDeadCell(walkable, w, h, goalSet);

    const heuristic = (list) => {
        let sum = 0;
        for (let j = 0; j < sortedGoals.length; j += 1) {
            let best = 1e9;
            for (let i = 0; i < list.length; i += 1) {
                const d =
                    Math.abs((list[i] % w) - gx[j]) + Math.abs(((list[i] / w) | 0) - gy[j]);
                if (d < best) best = d;
            }
            sum += best === 1e9 ? 0 : best;
        }
        return sum;
    };

    const won = (list) => {
        for (let j = 0; j < sortedGoals.length; j += 1) {
            if (!list.includes(sortedGoals[j])) return false;
        }
        return true;
    };

    const startBoxes = map.boxes.slice().sort((a, b) => a - b);
    if (won(startBoxes)) return { par: 0, pushes: 0, moves: [], optimal: W === 1 };

    /** 把 A* 的父链还原成一步步走法，方便校验脚本用真实引擎回放 */
    const rebuild = (node) => {
        const pushes = [];
        let cur = node;
        while (cur && cur.boxFrom !== undefined) {
            pushes.push({ from: cur.boxFrom, dir: cur.dir });
            cur = cur.parent;
        }
        pushes.reverse();

        const boxes = map.boxes.slice();
        let player = map.player;
        const moves = [];
        for (let i = 0; i < pushes.length; i += 1) {
            const { from, dir } = pushes[i];
            const dr = DIRS[dir][0];
            const dc = DIRS[dir][1];
            const stand = from - dr * w - dc;
            const walk = walkPath(w, h, walkable, new Set(boxes), player, stand);
            if (!walk) return null;
            for (let k = 0; k < walk.length; k += 1) moves.push(walk[k]);
            moves.push([dr, dc]);
            const idx = boxes.indexOf(from);
            boxes[idx] = from + dr * w + dc;
            player = from;
        }
        return moves;
    };

    const heap = new MinHeap();
    const seen = new Map();
    heap.push({
        f: W * heuristic(startBoxes),
        cost: 0,
        pushes: 0,
        player: map.player,
        boxes: startBoxes,
        parent: null,
    });
    seen.set(map.player + '#' + startBoxes.join(','), 0);

    const walk = new Int32Array(w * h);
    let pops = 0;

    while (heap.size) {
        const node = heap.pop();
        const key = node.player + '#' + node.boxes.join(',');
        if (node.cost > (seen.get(key) ?? Infinity)) continue;
        pops += 1;
        if (pops > nodeLimit) return { failed: true, pops };
        if ((pops & 1023) === 0 && Date.now() - startedAt > timeMs) {
            return { failed: true, pops, reason: 'TIMEOUT' };
        }

        if (won(node.boxes)) {
            const moves = rebuild(node);
            if (!moves) return { failed: true, pops, reason: 'REBUILD' };
            return { par: node.cost, pushes: node.pushes, moves, optimal: W === 1 };
        }

        const boxSet = new Set(node.boxes);
        // 玩家可达区域：同一箱子布局下，走位距离就是额外代价
        walk.fill(-1);
        walk[node.player] = 0;
        const queue = [node.player];
        for (let head = 0; head < queue.length; head += 1) {
            const cur = queue[head];
            const cx = cur % w;
            const cy = (cur / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const nx = cx + DIRS[d][1];
                const ny = cy + DIRS[d][0];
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
                const dr = DIRS[d][0];
                const dc = DIRS[d][1];
                const stand = (by - dr) * w + (bx - dc);
                const tx = bx + dc;
                const ty = by + dr;
                if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
                const target = ty * w + tx;
                if (walk[stand] < 0) continue;
                if (!walkable[target] || boxSet.has(target)) continue;
                if (dead[target]) continue;

                const next = node.boxes.slice();
                next[bi] = target;
                next.sort((a, b) => a - b);
                const nk = box + '#' + next.join(',');
                const cost = node.cost + walk[stand] + 1;
                const prev = seen.get(nk);
                if (prev !== undefined && prev <= cost) continue;
                seen.set(nk, cost);
                heap.push({
                    f: cost + W * heuristic(next),
                    cost,
                    pushes: node.pushes + 1,
                    player: box,
                    boxes: next,
                    parent: node,
                    boxFrom: box,
                    dir: d,
                });
            }
        }
    }
    return { failed: true, pops, reason: 'EXHAUSTED' };
}

module.exports = { SYMBOL, toCharMap, countOf, parseMap, solve };
