/**
 * 99 关生成器（紧凑型 Sokoban）
 *
 * 参考市面关卡集（Microban 一类）的形态：棋盘小、墙体密、目标点常藏在凹槽里，
 * 难度来自「先推哪个、从哪一侧推」，而不是靠堆箱子。
 *
 * 流程：
 *   1. 建房间骨架（厅堂 / 立柱 / 隔断房 / 内环 / 迷宫），地面必须连通；
 *   2. 布目标点（凹槽 / 直线 / 块状 / 散布），箱子先摆在目标点上；
 *   3. 反向拉箱若干步打散 —— 反向序列倒过来就是合法解法，保证每关可解；
 *   4. A*（走位距离 + 推箱，含角落死锁剪枝）求精确最优步数与最少推箱数；
 *   5. 按「推箱数 × 10 + 步数 + 箱子数 × 15」排序取 99 关，形成递增曲线。
 *
 * 用法：
 *   node tools/gen-99.js                 # 生成全部 99 关
 *   node tools/gen-99.js --dry           # 只出样本与统计，不写文件
 *   node tools/gen-99.js --tiers=6,7 --diag --scale=0.1
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
function argOf(name, fallback) {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? hit.split('=')[1] : fallback;
}
const SEED = Number(argOf('seed', 20261130));
const SCALE = Number(argOf('scale', 1));
const DRY = args.indexOf('--dry') >= 0;
const DIAG = args.indexOf('--diag') >= 0;
const ONLY = (argOf('tiers', '') || '')
    .split(',')
    .filter(Boolean)
    .map(Number);

// ---------------------------------------------------------------- 随机数
function makeRng(seed) {
    let a = seed | 0;
    const next = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
        next,
        int: (n) => Math.floor(next() * n),
        range: (x, y) => x + Math.floor(next() * (y - x + 1)),
        pick: (list) => list[Math.floor(next() * list.length)],
        chance: (p) => next() < p,
        shuffle(list) {
            const arr = list.slice();
            for (let i = arr.length - 1; i > 0; i -= 1) {
                const j = Math.floor(next() * (i + 1));
                const t = arr[i];
                arr[i] = arr[j];
                arr[j] = t;
            }
            return arr;
        },
    };
}

// ---------------------------------------------------------------- 地图基础
const DIRS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
];

function blankRoom(w, h) {
    const grid = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
        for (let x = 1; x < w - 1; x += 1) grid[y * w + x] = 1;
    }
    return grid;
}

function setWall(grid, w, h, x, y) {
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) grid[y * w + x] = 0;
}

function addRect(grid, w, h, x0, y0, rw, rh) {
    for (let y = y0; y < y0 + rh; y += 1) {
        for (let x = x0; x < x0 + rw; x += 1) setWall(grid, w, h, x, y);
    }
}

function floorCells(grid) {
    const out = [];
    for (let i = 0; i < grid.length; i += 1) if (grid[i] === 1) out.push(i);
    return out;
}

function reachable(grid, w, h, blocked, start) {
    const seen = new Uint8Array(grid.length);
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        const cx = cur % w;
        const cy = (cur / w) | 0;
        for (let d = 0; d < 4; d += 1) {
            const nx = cx + DIRS[d][0];
            const ny = cy + DIRS[d][1];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (seen[ni] || grid[ni] !== 1 || blocked.has(ni)) continue;
            seen[ni] = 1;
            queue.push(ni);
        }
    }
    return { seen, queue };
}

function connected(grid, w, h) {
    const cells = floorCells(grid);
    if (!cells.length) return false;
    return reachable(grid, w, h, new Set(), cells[0]).queue.length === cells.length;
}

function degree(grid, w, h, cell) {
    const x = cell % w;
    const y = (cell / w) | 0;
    let n = 0;
    for (let d = 0; d < 4; d += 1) {
        const nx = x + DIRS[d][0];
        const ny = y + DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (grid[ny * w + nx] === 1) n += 1;
    }
    return n;
}

// ---------------------------------------------------------------- 房间骨架
function styleHall(rng, w, h) {
    const grid = blankRoom(w, h);
    const area = (w - 2) * (h - 2);
    const count = Math.max(2, Math.round(area / 14));
    for (let i = 0; i < count; i += 1) {
        const bw = rng.range(1, 3);
        const bh = rng.range(1, 3);
        addRect(grid, w, h, rng.range(2, w - 2 - bw), rng.range(2, h - 2 - bh), bw, bh);
    }
    return grid;
}

function stylePillars(rng, w, h) {
    const grid = blankRoom(w, h);
    const stepX = rng.chance(0.5) ? 3 : 4;
    const stepY = rng.chance(0.5) ? 3 : 4;
    const size = rng.chance(0.4) ? 2 : 1;
    const offsetX = rng.range(1, stepX - 1);
    const offsetY = rng.range(1, stepY - 1);
    for (let y = offsetY; y < h - 2; y += stepY) {
        for (let x = offsetX; x < w - 2; x += stepX) {
            if (rng.chance(0.9)) addRect(grid, w, h, x, y, size, size);
        }
    }
    return grid;
}

function styleRooms(rng, w, h) {
    const grid = blankRoom(w, h);
    const splitX = rng.range(3, w - 4);
    const doorsX = new Set();
    const dx = rng.chance(0.55) ? 2 : 1;
    while (doorsX.size < dx) doorsX.add(rng.range(1, h - 2));
    for (let y = 1; y < h - 1; y += 1) if (!doorsX.has(y)) setWall(grid, w, h, splitX, y);

    if (rng.chance(0.8)) {
        const splitY = rng.range(3, h - 4);
        const doorsY = new Set();
        const dy = rng.chance(0.5) ? 2 : 1;
        while (doorsY.size < dy) doorsY.add(rng.range(1, w - 2));
        for (let x = 1; x < w - 1; x += 1) if (!doorsY.has(x)) setWall(grid, w, h, x, splitY);
    }
    if (rng.chance(0.6)) {
        addRect(grid, w, h, rng.range(2, w - 3), rng.range(2, h - 3), 2, 2);
    }
    return grid;
}

function styleRing(rng, w, h) {
    const grid = blankRoom(w, h);
    const x0 = rng.range(2, 3);
    const y0 = rng.range(2, 3);
    const x1 = w - 1 - rng.range(2, 3);
    const y1 = h - 1 - rng.range(2, 3);
    if (x1 - x0 < 3 || y1 - y0 < 3) return null;
    const gaps = new Set();
    const gapCount = rng.chance(0.4) ? 2 : 1;
    for (let i = 0; i < gapCount; i += 1) {
        const side = rng.int(4);
        if (side === 0) gaps.add(y0 * w + rng.range(x0 + 1, x1 - 1));
        if (side === 1) gaps.add(y1 * w + rng.range(x0 + 1, x1 - 1));
        if (side === 2) gaps.add(rng.range(y0 + 1, y1 - 1) * w + x0);
        if (side === 3) gaps.add(rng.range(y0 + 1, y1 - 1) * w + x1);
    }
    for (let x = x0; x <= x1; x += 1) {
        if (!gaps.has(y0 * w + x)) setWall(grid, w, h, x, y0);
        if (!gaps.has(y1 * w + x)) setWall(grid, w, h, x, y1);
    }
    for (let y = y0; y <= y1; y += 1) {
        if (!gaps.has(y * w + x0)) setWall(grid, w, h, x0, y);
        if (!gaps.has(y * w + x1)) setWall(grid, w, h, x1, y);
    }
    return grid;
}

function styleMaze(rng, w, h) {
    const grid = styleRooms(rng, w, h);
    const extra = rng.range(2, 4);
    for (let i = 0; i < extra; i += 1) {
        const bw = rng.range(1, 2);
        const bh = rng.range(1, 2);
        addRect(grid, w, h, rng.range(1, w - 2 - bw), rng.range(1, h - 2 - bh), bw, bh);
    }
    return grid;
}

const STYLES = {
    hall: styleHall,
    pillars: stylePillars,
    rooms: styleRooms,
    ring: styleRing,
    maze: styleMaze,
};

// 反复试到连通为止，避免大尺寸时直接报废
function buildGrid(rng, styleName, w, h) {
    for (let i = 0; i < 12; i += 1) {
        const grid = STYLES[styleName](rng, w, h);
        if (grid && connected(grid, w, h)) return grid;
    }
    return null;
}

// ---------------------------------------------------------------- 目标点
function pickGoals(rng, grid, w, h, count, pattern) {
    const cells = floorCells(grid);
    const usable = cells.filter((i) => {
        const x = i % w;
        const y = (i / w) | 0;
        return x > 0 && y > 0 && x < w - 1 && y < h - 1;
    });
    if (usable.length < count) return null;

    const usableSet = new Set(usable);
    const pickScatter = (minGap) => {
        const pool = rng.shuffle(usable);
        const out = [];
        for (let i = 0; i < pool.length && out.length < count; i += 1) {
            const cell = pool[i];
            const x = cell % w;
            const y = (cell / w) | 0;
            let ok = true;
            for (let j = 0; j < out.length; j += 1) {
                const ox = out[j] % w;
                const oy = (out[j] / w) | 0;
                if (Math.abs(ox - x) + Math.abs(oy - y) < minGap) {
                    ok = false;
                    break;
                }
            }
            if (ok) out.push(cell);
        }
        return out.length === count ? out : null;
    };

    if (pattern === 'niche') {
        // 凹槽优先：可走邻居越少越像仓库角落，箱子只能沿一个方向推进去
        const ranked = usable
            .map((cell) => ({ cell, d: degree(grid, w, h, cell) }))
            .filter((x) => x.d <= 2)
            .sort((a, b) => a.d - b.d);
        if (ranked.length >= count) {
            const pool = rng.shuffle(ranked.slice(0, Math.max(count * 5, 14)));
            const out = [];
            for (let i = 0; i < pool.length && out.length < count; i += 1) {
                const cell = pool[i].cell;
                const x = cell % w;
                const y = (cell / w) | 0;
                let ok = true;
                for (let j = 0; j < out.length; j += 1) {
                    const ox = out[j] % w;
                    const oy = (out[j] / w) | 0;
                    if (Math.abs(ox - x) + Math.abs(oy - y) < 2) {
                        ok = false;
                        break;
                    }
                }
                if (ok) out.push(cell);
            }
            if (out.length === count) return out;
        }
        return pickScatter(2);
    }

    if (pattern === 'line') {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const horizontal = rng.chance(0.5);
            const start = rng.pick(usable);
            const sx = start % w;
            const sy = (start / w) | 0;
            const out = [];
            for (let i = 0; i < count; i += 1) {
                const cell = (horizontal ? sy : sy + i) * w + (horizontal ? sx + i : sx);
                if (!usableSet.has(cell)) break;
                out.push(cell);
            }
            if (out.length === count) return out;
        }
        return pickScatter(2);
    }

    if (pattern === 'cluster') {
        const shapes = count === 4
            ? [
                  [[0, 0], [1, 0], [0, 1], [1, 1]],
                  [[0, 0], [1, 0], [2, 0], [1, 1]],
                  [[0, 0], [0, 1], [0, 2], [1, 1]],
              ]
            : [
                  [[0, 0], [1, 0]],
                  [[0, 0], [0, 1]],
              ];
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const shape = rng.pick(shapes);
            const start = rng.pick(usable);
            const sx = start % w;
            const sy = (start / w) | 0;
            const out = [];
            let ok = true;
            for (let i = 0; i < shape.length; i += 1) {
                const cell = (sy + shape[i][1]) * w + (sx + shape[i][0]);
                if (!usableSet.has(cell)) {
                    ok = false;
                    break;
                }
                out.push(cell);
            }
            if (ok) return out;
        }
        return pickScatter(2);
    }

    return pickScatter(2);
}

// ---------------------------------------------------------------- 反向拉箱
/**
 * 从「所有箱子都在目标点上」的已完成状态出发，反向把箱子拉散。
 *
 * 反向操作 = 玩家站在箱子前面把箱子往自己这边拉一格，这在一局正常游戏里是非法的，
 * 但把整个反向序列倒过来读，就是一条合法解法 —— 这样能保证生成出来的关卡一定有解，
 * 不用先生成再反复试解。
 *
 * @param {number} pulls 计划拉多少步（越多越难）
 * @returns {{boxes:number[], player:number}|null} 拉不动或拉得太少时返回 null 丢弃本次
 */
function pullApart(rng, grid, w, h, goals, pulls) {
    // 箱子从目标点出发，pulled 记录每个箱子被拉了几次（用于限流，避免单个箱子被拉穿）
    const boxes = goals.map((g) => ({ cell: g, goal: g, pulled: 0 }));
    const boxCells = new Set(goals);
    const free = floorCells(grid).filter((i) => !boxCells.has(i));
    if (!free.length) return null;

    let player = rng.pick(free);
    let done = 0;
    let lastBox = -1;
    let lastDir = -1;
    // 方向取反的查表：0/1 上下互反，2/3 左右互反，用来抑制「拉出去又拉回来」的空转
    const opposite = [1, 0, 3, 2];

    while (done < pulls) {
        // 每步都重算玩家可达区域：箱子位置变了，能站的位置也跟着变
        const { seen } = reachable(grid, w, h, boxCells, player);
        const moves = [];
        boxes.forEach((box, bi) => {
            const bx = box.cell % w;
            const by = (box.cell / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const dx = DIRS[d][0];
                const dy = DIRS[d][1];
                // 逆向推箱：箱子退到 stand，玩家退到 target
                const sx = bx - dx;
                const sy = by - dy;
                if (sx <= 0 || sy <= 0 || sx >= w - 1 || sy >= h - 1) continue;
                const stand = sy * w + sx;
                if (grid[stand] !== 1 || boxCells.has(stand) || !seen[stand]) continue;
                const tx = bx - dx * 2;
                const ty = by - dy * 2;
                if (tx <= 0 || ty <= 0 || tx >= w - 1 || ty >= h - 1) continue;
                const target = ty * w + tx;
                if (grid[target] !== 1 || boxCells.has(target)) continue;
                moves.push({ bi, d, stand, target });
            }
        });
        if (!moves.length) break;

        // 加权随机：每一步的权重决定「往哪个方向拉」，不是纯 random，
        // 否则箱子容易在目标点附近打转，生成出来的关卡看着乱但推两下就通关。
        const perBoxCap = Math.max(2, Math.round((pulls / boxes.length) * 1.6));
        let total = 0;
        const weights = moves.map((m) => {
            const box = boxes[m.bi];
            const gx = box.goal % w;
            const gy = (box.goal / w) | 0;
            const dist = Math.abs((box.cell % w) - gx) + Math.abs(((box.cell / w) | 0) - gy);
            const nd =
                Math.abs((m.stand % w) - gx) + Math.abs(((m.stand / w) | 0) - gy);
            // 关键：优先把箱子拉离目标点，箱子离得越远，最少推箱数就越高
            let weight = nd > dist ? 3.4 : 0.5;
            if (box.cell === box.goal) weight += 2;
            weight += rng.next() * 1.1;
            // 同一个箱子刚被拉过：反向拉回去大幅降权，同方向小幅降权，减少来回振荡
            if (m.bi === lastBox && m.d === opposite[lastDir]) weight *= 0.08;
            else if (m.bi === lastBox && m.d === lastDir) weight *= 0.6;
            // 超过单箱上限后降权，让箱子分散开而不是全堆在一处
            if (box.pulled >= perBoxCap) weight *= 0.3;
            total += weight;
            return weight;
        });

        let roll = rng.next() * total;
        let chosen = moves[0];
        for (let i = 0; i < moves.length; i += 1) {
            roll -= weights[i];
            if (roll <= 0) {
                chosen = moves[i];
                break;
            }
        }

        const box = boxes[chosen.bi];
        boxCells.delete(box.cell);
        box.cell = chosen.stand;
        box.pulled += 1;
        boxCells.add(box.cell);
        player = chosen.target;
        lastBox = chosen.bi;
        lastDir = chosen.d;
        done += 1;
    }

    // 拉得不够（不足计划 70%）说明这个布局太挤，直接丢弃，不要勉强凑数
    if (done < Math.ceil(pulls * 0.7)) return null;

    // 至少要有 2 个箱子离开目标点，否则开局就是接近完成的状态，太简单
    const offGoal = boxes.filter((b) => b.cell !== b.goal).length;
    if (offGoal < Math.min(2, boxes.length)) return null;

    return {
        boxes: boxes.map((b) => b.cell).sort((a, b) => a - b),
        player,
    };
}

// ---------------------------------------------------------------- 求解（A*）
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

/**
 * 死角判定：不在目标点上、且上下左右里有相邻两边是墙 → 箱子再也推不出来。
 * 只判最直观的墙角型，A* 里做剪枝用；更复杂的连锁死锁不处理（会由 nodeLimit 兜住）。
 */
function isDeadCorner(grid, w, h, cell, goalSet) {
    if (goalSet.has(cell)) return false;
    const x = cell % w;
    const y = (cell / w) | 0;
    const up = grid[(y - 1) * w + x] !== 1;
    const down = grid[(y + 1) * w + x] !== 1;
    const left = grid[y * w + x - 1] !== 1;
    const right = grid[y * w + x + 1] !== 1;
    return (up && left) || (up && right) || (down && left) || (down && right);
}

/**
 * A* 求精确最优解，返回 { par: 最少移动步数, pushes: 最少推箱次数 }。
 *
 * 状态 = 玩家位置 + 箱子集合（箱子排序后拼 key，消除顺序差异）。
 * cost 用「移动步数」而不是推箱次数，因为游戏里 par 统计的是走格数；
 * 启发式是每个箱子到最近目标点的曼哈顿距离之和 —— 这一步至少要走这么多格，
 * 所以可采纳（admissible），A* 求出来的就是真正的最优。
 *
 * @param {number} nodeLimit 展开节点上限，超过就放弃本题（返回 null），避免生成时卡死
 */
function solveOptimal(grid, w, h, goals, boxes, player, nodeLimit) {
    const goalList = goals.slice().sort((a, b) => a - b);
    const goalKey = goalList.join(',');
    const goalSet = new Set(goalList);
    const startBoxes = boxes.slice().sort((a, b) => a - b);
    // 起始就已完成：反向拉箱没拉动，这种局面没有意义，直接给 0 让上层丢弃
    if (startBoxes.join(',') === goalKey) return { par: 0, pushes: 0 };

    const goalX = goalList.map((g) => g % w);
    const goalY = goalList.map((g) => (g / w) | 0);
    const heuristic = (list) => {
        let sum = 0;
        for (let i = 0; i < list.length; i += 1) {
            const bx = list[i] % w;
            const by = (list[i] / w) | 0;
            let best = 1e9;
            for (let j = 0; j < goalList.length; j += 1) {
                const d = Math.abs(bx - goalX[j]) + Math.abs(by - goalY[j]);
                if (d < best) best = d;
            }
            sum += best;
        }
        return sum;
    };

    const heap = new MinHeap();
    const seen = new Map();
    heap.push({
        f: heuristic(startBoxes),
        cost: 0,
        pushes: 0,
        player,
        boxes: startBoxes,
    });
    seen.set(player + '#' + startBoxes.join(','), 0);

    const walk = new Int32Array(grid.length);
    let pops = 0;

    while (heap.size) {
        const node = heap.pop();
        const key = node.player + '#' + node.boxes.join(',');
        if (node.cost > (seen.get(key) ?? Infinity)) continue;
        pops += 1;
        if (pops > nodeLimit) return null;

        if (node.boxes.join(',') === goalKey) {
            return { par: node.cost, pushes: node.pushes };
        }

        const boxSet = new Set(node.boxes);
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
                if (walk[ni] >= 0 || grid[ni] !== 1 || boxSet.has(ni)) continue;
                walk[ni] = walk[cur] + 1;
                queue.push(ni);
            }
        }

        // 先把玩家可达区域用 BFS 算一遍（walk = 从玩家出发走多少步到该格），
        // 这样枚举「推哪个箱子」时只看两个条件：站得到箱子后面、箱子前面是空地。
        for (let bi = 0; bi < node.boxes.length; bi += 1) {
            const box = node.boxes[bi];
            const bx = box % w;
            const by = (box / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const dx = DIRS[d][0];
                const dy = DIRS[d][1];
                const sx = bx - dx;
                const sy = by - dy;
                if (sx <= 0 || sy <= 0 || sx >= w - 1 || sy >= h - 1) continue;
                const stand = sy * w + sx;
                if (walk[stand] < 0) continue;
                const tx = bx + dx;
                const ty = by + dy;
                if (tx <= 0 || ty <= 0 || tx >= w - 1 || ty >= h - 1) continue;
                const target = ty * w + tx;
                if (grid[target] !== 1 || boxSet.has(target)) continue;
                // 推进死角的状态直接剪掉：这种局面永远不可能通关
                if (isDeadCorner(grid, w, h, target, goalSet)) continue;

                const next = node.boxes.slice();
                next[bi] = target;
                next.sort((a, b) => a - b);
                const nk = box + '#' + next.join(',');
                // 代价 = 走过去推的步数 + 推这一下，和游戏内「每格算 1 步」的口径一致
                const cost = node.cost + walk[stand] + 1;
                const prev = seen.get(nk);
                if (prev !== undefined && prev <= cost) continue;
                seen.set(nk, cost);
                heap.push({
                    f: cost + heuristic(next),
                    cost,
                    pushes: node.pushes + 1,
                    player: box,
                    boxes: next,
                });
            }
        }
    }
    // 搜到上限还没解出来：这是「超时」，不是「无解」，上层按难处理丢弃
    return null;
}

// ---------------------------------------------------------------- 生成候选
// 难度档（tier）：每一档限定棋盘尺寸、箱子数、拉箱步数、推箱下限和可用的骨架/目标样式。
// 生成时按 quota 从各档攒够候选池，再由 select-levels.js 按曲线挑 99 关。
const TIERS = [
    {
        quota: 46,
        size: [[7, 6], [7, 7], [8, 6]],
        boxes: [1, 1],
        pulls: [2, 5],
        minPushes: 1,
        minDist: 1,
        maxPar: 22,
        styles: ['hall'],
        goals: ['line', 'scatter', 'niche'],
    },
    {
        quota: 58,
        size: [[7, 7], [8, 7], [8, 8]],
        boxes: [1, 2],
        pulls: [4, 9],
        minPushes: 3,
        minDist: 3,
        maxPar: 34,
        styles: ['hall', 'pillars'],
        goals: ['line', 'scatter', 'niche'],
    },
    {
        quota: 70,
        size: [[8, 7], [8, 8], [9, 8]],
        boxes: [2, 2],
        pulls: [7, 13],
        minPushes: 5,
        minDist: 5,
        maxPar: 48,
        styles: ['hall', 'pillars', 'rooms'],
        goals: ['line', 'scatter', 'niche', 'cluster'],
    },
    {
        quota: 74,
        size: [[8, 8], [9, 8], [9, 9]],
        boxes: [2, 3],
        pulls: [11, 20],
        minPushes: 7,
        minDist: 7,
        maxPar: 66,
        styles: ['pillars', 'rooms', 'ring'],
        goals: ['line', 'scatter', 'niche', 'cluster'],
    },
    {
        quota: 76,
        size: [[9, 8], [9, 9], [10, 9]],
        boxes: [3, 3],
        pulls: [16, 28],
        minPushes: 10,
        minDist: 10,
        maxPar: 85,
        styles: ['rooms', 'ring', 'maze'],
        goals: ['scatter', 'niche', 'cluster'],
    },
    {
        quota: 80,
        size: [[9, 9], [10, 9], [10, 10]],
        boxes: [3, 4],
        pulls: [24, 40],
        minPushes: 14,
        minDist: 15,
        maxPar: 110,
        styles: ['rooms', 'ring', 'maze'],
        goals: ['scatter', 'niche', 'cluster'],
    },
    {
        quota: 96,
        size: [[10, 9], [10, 10], [11, 10], [11, 11]],
        boxes: [4, 5],
        pulls: [34, 56],
        minPushes: 20,
        minDist: 22,
        maxPar: 140,
        styles: ['rooms', 'ring', 'maze'],
        goals: ['scatter', 'niche', 'cluster'],
    },
];

const STATS = { grid: 0, goals: 0, pulls: 0, short: 0, unsolved: 0, lowPush: 0, badPar: 0, ok: 0 };

function renderMap(grid, w, h, goals, boxes, player) {
    const goalSet = new Set(goals);
    const boxSet = new Set(boxes);
    const rows = [];
    for (let y = 0; y < h; y += 1) {
        let line = '';
        for (let x = 0; x < w; x += 1) {
            const i = y * w + x;
            if (grid[i] !== 1) line += '#';
            else if (i === player) line += goalSet.has(i) ? '+' : '@';
            else if (boxSet.has(i)) line += goalSet.has(i) ? '*' : '$';
            else if (goalSet.has(i)) line += '.';
            else line += ' ';
        }
        rows.push(line);
    }
    return rows;
}

function pickPlayerStart(rng, grid, w, h, boxes, from, goals) {
    const { queue } = reachable(grid, w, h, new Set(boxes), from);
    if (!queue.length) return from;
    let best = from;
    let bestScore = -1;
    queue.forEach((cell) => {
        let min = 1e9;
        goals.forEach((g) => {
            const d = Math.abs((g % w) - (cell % w)) + Math.abs(((g / w) | 0) - ((cell / w) | 0));
            if (d < min) min = d;
        });
        const score = min + rng.next() * 0.01;
        if (score > bestScore) {
            bestScore = score;
            best = cell;
        }
    });
    return best;
}

/**
 * 生成一个候选关卡：骨架 → 目标点 → 反向拉箱 → 下界预筛 → A* 求解 → 各项门槛检查。
 * 任何一步不合格就返回 null，由主循环换随机序列重试（生成靠"多试几次"而不是靠调参）。
 */
function buildCandidate(rng, tier) {
    const size = rng.pick(tier.size);
    const w = size[0];
    const h = size[1];
    const style = rng.pick(tier.styles);
    const grid = buildGrid(rng, style, w, h);
    if (!grid) {
        STATS.grid += 1;
        return null;
    }

    const floors = floorCells(grid);
    if (floors.length < 20) {
        STATS.grid += 1;
        return null;
    }

    const boxCount = rng.range(tier.boxes[0], tier.boxes[1]);
    const pattern = rng.pick(tier.goals);
    const goals = pickGoals(rng, grid, w, h, boxCount, pattern);
    if (!goals) {
        STATS.goals += 1;
        return null;
    }

    const pulls = rng.range(tier.pulls[0], tier.pulls[1]);
    const pulled = pullApart(rng, grid, w, h, goals, pulls);
    if (!pulled) {
        STATS.pulls += 1;
        return null;
    }

    // 曼哈顿距离和是推箱次数的下界：先按这个筛，保证后期关卡真的“推得多”
    let distSum = 0;
    pulled.boxes.forEach((b) => {
        let best = 1e9;
        goals.forEach((g) => {
            const d = Math.abs((b % w) - (g % w)) + Math.abs(((b / w) | 0) - ((g / w) | 0));
            if (d < best) best = d;
        });
        distSum += best;
    });
    if (distSum < tier.minDist) {
        STATS.short += 1;
        return null;
    }

    // 玩家起点：尽量离所有箱子都远，避免开局一伸手就完成一个箱子
    const start = pickPlayerStart(rng, grid, w, h, pulled.boxes, pulled.player, goals);
    // nodeLimit 给得比较宽松（32 万次展开），求解失败的候选直接丢弃
    const solved = solveOptimal(grid, w, h, goals, pulled.boxes, start, 320000);
    if (!solved || solved.par < 2) {
        STATS.unsolved += 1;
        return null;
    }
    // 推箱次数不够 = 难度不够，即使步数达标也不要
    if (solved.pushes < tier.minPushes) {
        STATS.lowPush += 1;
        return null;
    }
    // par 过长会拖垮对局页的格子尺寸和玩家耐心，按档位上限截掉
    if (solved.par > tier.maxPar) {
        STATS.badPar += 1;
        return null;
    }
    STATS.ok += 1;

    return {
        w,
        h,
        style,
        rows: renderMap(grid, w, h, goals, pulled.boxes, start),
        par: solved.par,
        pushes: solved.pushes,
        boxes: boxCount,
        goals,
        player: start,
        boxPos: pulled.boxes,
    };
}

/**
 * 去重指纹：抹掉玩家和箱子，只留「墙 + 目标点」的地形。
 * 同一张地形配不同箱子摆法算同一关，避免候选池里出现大量换汤不换药的题。
 */
function fingerprint(candidate) {
    return candidate.rows.join('\n').replace(/[@+]/g, ' ').replace(/\$/g, ' ');
}

// ---------------------------------------------------------------- 主流程
const rng = makeRng(SEED);
const pool = [];
const seenPrints = new Set();
let attempts = 0;
const startedAt = Date.now();

TIERS.forEach((tier, ti) => {
    if (ONLY.length && ONLY.indexOf(ti + 1) < 0) return;
    // SCALE 用于调试（--scale=0.1 只生成一成的候选，快速验证改动）
    const quota = Math.max(1, Math.round(tier.quota * SCALE));
    let got = 0;
    let tierAttempts = 0;
    // 每档最多尝试 quota*80 次：难度越高越难生成，但也要防止死循环
    const cap = quota * 80;

    while (got < quota && tierAttempts < cap) {
        tierAttempts += 1;
        attempts += 1;
        const candidate = buildCandidate(rng, tier);
        if (!candidate) continue;
        const fp = fingerprint(candidate);
        if (seenPrints.has(fp)) continue;
        seenPrints.add(fp);
        // score 是给选关脚本用的粗难度排序，公式改动要同步 select-levels.js 的注释
        candidate.score = candidate.pushes * 10 + candidate.par + candidate.boxes * 20;
        candidate.tier = ti + 1;
        pool.push(candidate);
        got += 1;
        if (got % 10 === 0) {
            console.log(
                '档 ' + (ti + 1) + ' ' + got + '/' + quota +
                ' 累计 ' + pool.length +
                ' 尝试 ' + attempts +
                ' 用时 ' + ((Date.now() - startedAt) / 1000).toFixed(0) + 's'
            );
        }
    }
    console.log(
        '档 ' + (ti + 1) + ' 结束 ' + got + '/' + quota +
        '（尝试 ' + tierAttempts + '，用时 ' + ((Date.now() - startedAt) / 1000).toFixed(0) + 's）'
    );
    if (DIAG) {
        console.log('   ' + JSON.stringify(STATS));
        Object.keys(STATS).forEach((k) => {
            STATS[k] = 0;
        });
    }
});

// 候选池落盘：只保留选关需要的字段（rows/par/pushes/boxes/score/tier/style），
// 仓库里不提交 pool.json（已 gitignore），随用随生成。
fs.writeFileSync(
    path.join(__dirname, 'pool.json'),
    JSON.stringify(
        pool.map((c) => ({
            rows: c.rows,
            par: c.par,
            pushes: c.pushes,
            boxes: c.boxes,
            score: c.score,
            tier: c.tier,
            style: c.style,
        }))
    ),
    'utf8'
);

console.log('候选池 ' + pool.length + '，尝试 ' + attempts + '，用时 ' + ((Date.now() - startedAt) / 1000).toFixed(0) + 's');
if (pool.length < 99 && !DRY) {
    console.log('候选不足，未写入文件');
    process.exit(1);
}

if (DRY) {
    const bucket = {};
    pool.forEach((c) => {
        const k = c.boxes + '箱/推' + Math.floor(c.pushes / 5) * 5;
        bucket[k] = (bucket[k] || 0) + 1;
    });
    console.log('分布 ' + JSON.stringify(bucket));
    pool.slice().sort((a, b) => b.score - a.score).slice(0, 2).forEach((c, i) => {
        console.log('\n--- 最难 ' + (i + 1) + ' par=' + c.par + ' push=' + c.pushes + ' box=' + c.boxes + ' ' + c.w + 'x' + c.h + ' ' + c.style);
        console.log(c.rows.join('\n'));
    });
    pool.slice().sort((a, b) => a.score - b.score).slice(0, 3).forEach((c, i) => {
        console.log('\n--- 最易 ' + (i + 1) + ' par=' + c.par + ' push=' + c.pushes + ' box=' + c.boxes + ' ' + c.w + 'x' + c.h + ' ' + c.style);
        console.log(c.rows.join('\n'));
    });
    process.exit(0);
}

// ---------------------------------------------------------------- 交给选关脚本
if (pool.length < 99 && !DRY) {
    console.log('候选不足，未生成关卡');
    process.exit(1);
}

if (DRY) {
    const bucket = {};
    pool.forEach((c) => {
        const k = c.boxes + '箱/推' + Math.floor(c.pushes / 5) * 5;
        bucket[k] = (bucket[k] || 0) + 1;
    });
    console.log('分布 ' + JSON.stringify(bucket));
    process.exit(0);
}

// pool.json 已写好，选关与写回 level-data 由 select-levels.js 完成
require('./select-levels.js');
