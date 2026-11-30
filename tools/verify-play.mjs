// 端到端校验：用 A* 求出最优解，把每一步喂给真实游戏引擎，确认能通关且步数等于 par
//
//   node tools/verify-play.mjs          # 抽查 15 关
//   node tools/verify-play.mjs all      # 全量 99 关
//
// 源码是 ESM，这里复制成临时 .mjs 再 import，跑完自动清理。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_TMP = path.join(HERE, '.verify-engine.mjs');
const LEVELS_TMP = path.join(HERE, '.verify-levels.mjs');

fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'game-engine.js'), ENGINE_TMP);
fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'level-data.js'), LEVELS_TMP);

const { createGame } = await import('file://' + ENGINE_TMP.replace(/\\/g, '/'));
const { LEVELS } = await import('file://' + LEVELS_TMP.replace(/\\/g, '/'));

const DIRS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
];

class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(n) {
        const a = this.a; a.push(n);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (a[p].f <= a[i].f) break;
            const t = a[p]; a[p] = a[i]; a[i] = t; i = p;
        }
    }
    pop() {
        const a = this.a; const top = a[0]; const last = a.pop();
        if (a.length) {
            a[0] = last; let i = 0;
            for (;;) {
                const l = i * 2 + 1, r = l + 1; let m = i;
                if (l < a.length && a[l].f < a[m].f) m = l;
                if (r < a.length && a[r].f < a[m].f) m = r;
                if (m === i) break;
                const t = a[m]; a[m] = a[i]; a[i] = t; i = m;
            }
        }
        return top;
    }
}

function parse(level) {
    const h = level.map.length;
    const w = level.map[0].length;
    const grid = new Uint8Array(w * h);
    const goals = [];
    const boxes = [];
    let player = -1;
    level.map.forEach((row, y) => {
        for (let x = 0; x < w; x += 1) {
            const ch = row[x];
            const i = y * w + x;
            // '~' 是地图外空白，和 '#' 一样不可通行（原站关卡是不规则形状）
            if (ch !== '#' && ch !== '~') grid[i] = 1;
            if (ch === '.' || ch === '*' || ch === '+') goals.push(i);
            if (ch === '$' || ch === '*') boxes.push(i);
            if (ch === '@' || ch === '+') player = i;
        }
    });
    return { w, h, grid, goals, boxes, player };
}

function solvePath(map, limit = 900000) {
    const { w, h, grid } = map;
    const goals = map.goals.slice().sort((a, b) => a - b);
    const goalKey = goals.join(',');
    const goalSet = new Set(goals);
    const startBoxes = map.boxes.slice().sort((a, b) => a - b);
    const gx = goals.map((g) => g % w);
    const gy = goals.map((g) => (g / w) | 0);
    const heur = (list) => list.reduce((sum, b) => {
        let best = 1e9;
        for (let j = 0; j < goals.length; j += 1) {
            const d = Math.abs((b % w) - gx[j]) + Math.abs(((b / w) | 0) - gy[j]);
            if (d < best) best = d;
        }
        return sum + best;
    }, 0);
    const dead = (cell) => {
        if (goalSet.has(cell)) return false;
        const x = cell % w, y = (cell / w) | 0;
        const up = grid[(y - 1) * w + x] !== 1, down = grid[(y + 1) * w + x] !== 1;
        const left = grid[y * w + x - 1] !== 1, right = grid[y * w + x + 1] !== 1;
        return (up && left) || (up && right) || (down && left) || (down && right);
    };
    const heap = new Heap();
    const seen = new Map();
    const start = { cost: 0, player: map.player, boxes: startBoxes, parent: null, push: null };
    heap.push({ f: heur(startBoxes), node: start });
    seen.set(map.player + '#' + startBoxes.join(','), 0);
    let pops = 0;
    while (heap.size) {
        const { node } = heap.pop();
        const key = node.player + '#' + node.boxes.join(',');
        if (node.cost > (seen.get(key) ?? Infinity)) continue;
        pops += 1;
        if (pops > limit) return null;
        if (node.boxes.join(',') === goalKey) {
            const pushes = [];
            let cur = node;
            while (cur && cur.push) {
                pushes.push(cur.push);
                cur = cur.parent;
            }
            return pushes.reverse();
        }
        const boxSet = new Set(node.boxes);
        const walk = new Int32Array(grid.length).fill(-1);
        walk[node.player] = 0;
        const q = [node.player];
        for (let head = 0; head < q.length; head += 1) {
            const c = q[head], cx = c % w, cy = (c / w) | 0;
            for (const [dx, dy] of DIRS) {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                const ni = ny * w + nx;
                if (walk[ni] >= 0 || grid[ni] !== 1 || boxSet.has(ni)) continue;
                walk[ni] = walk[c] + 1;
                q.push(ni);
            }
        }
        for (let bi = 0; bi < node.boxes.length; bi += 1) {
            const box = node.boxes[bi], bx = box % w, by = (box / w) | 0;
            for (let d = 0; d < 4; d += 1) {
                const [dx, dy] = DIRS[d];
                const sx = bx - dx, sy = by - dy;
                if (sx <= 0 || sy <= 0 || sx >= w - 1 || sy >= h - 1) continue;
                const stand = sy * w + sx;
                if (walk[stand] < 0) continue;
                const tx = bx + dx, ty = by + dy;
                if (tx <= 0 || ty <= 0 || tx >= w - 1 || ty >= h - 1) continue;
                const target = ty * w + tx;
                if (grid[target] !== 1 || boxSet.has(target) || dead(target)) continue;
                const next = node.boxes.slice();
                next[bi] = target;
                next.sort((a, b) => a - b);
                const nk = box + '#' + next.join(',');
                const cost = node.cost + walk[stand] + 1;
                const prev = seen.get(nk);
                if (prev !== undefined && prev <= cost) continue;
                seen.set(nk, cost);
                const child = {
                    cost, player: box, boxes: next, parent: node,
                    push: { stand, dir: d, boxFrom: box },
                };
                heap.push({ f: cost + heur(next), node: child });
            }
        }
    }
    return null;
}

// 从玩家位置走到目标格（避开箱子）的最短方向序列
function walkPath(grid, w, h, boxes, from, to) {
    const prev = new Map();
    const seen = new Set([from]);
    const q = [from];
    for (let head = 0; head < q.length; head += 1) {
        const c = q[head];
        if (c === to) break;
        const cx = c % w, cy = (c / w) | 0;
        for (let d = 0; d < 4; d += 1) {
            const [dx, dy] = DIRS[d];
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (seen.has(ni) || grid[ni] !== 1 || boxes.has(ni)) continue;
            seen.add(ni);
            prev.set(ni, { from: c, d });
            q.push(ni);
        }
    }
    if (!seen.has(to)) return null;
    const dirs = [];
    let cur = to;
    while (cur !== from) {
        const step = prev.get(cur);
        dirs.push(step.d);
        cur = step.from;
    }
    return dirs.reverse();
}

function replay(level) {
    const map = parse(level);
    const pushes = solvePath(map);
    if (!pushes) return { ok: false, reason: '无解' };

    const game = createGame(level);
    let state = game.getState();
    if (process.env.DBG) {
        console.log('pushes', JSON.stringify(pushes), 'w', map.w, 'start', state.player);
    }
    for (const push of pushes) {
        const boxSet = new Set(state.boxes.map((b) => b.row * map.w + b.col));
        const from = state.player.row * map.w + state.player.col;
        const dirs = walkPath(map.grid, map.w, map.h, boxSet, from, push.stand);
        if (!dirs) return { ok: false, reason: '走不到推箱位' };
        if (process.env.DBG) console.log('push', JSON.stringify(push), 'from', from, 'dirs', JSON.stringify(dirs));
        for (const d of dirs) {
            // DIRS 在本脚本里按 (dc, dr) 使用，传给引擎要换成 (dr, dc)
            const r = game.move(DIRS[d][1], DIRS[d][0]);
            if (!r.ok) return { ok: false, reason: '走路被拒绝' };
        }
        // 用几何关系反推方向，避免存错索引
        const dr = ((push.boxFrom / map.w) | 0) - ((push.stand / map.w) | 0);
        const dc = (push.boxFrom % map.w) - (push.stand % map.w);
        const r = game.move(dr, dc);
        if (!r.ok) return { ok: false, reason: '推箱被拒绝' };
        state = game.getState();
    }
    if (!game.isWin()) return { ok: false, reason: '未通关' };
    if (state.steps !== level.par) {
        return { ok: false, reason: '步数 ' + state.steps + ' ≠ par ' + level.par };
    }
    return { ok: true, steps: state.steps };
}

const sample = process.argv[2] === 'all'
    ? LEVELS
    : LEVELS.filter((l) => [1, 2, 5, 9, 15, 25, 35, 45, 55, 65, 75, 85, 90, 95, 99].includes(l.id));

let bad = 0;
sample.forEach((level) => {
    const t = Date.now();
    const res = replay(level);
    if (!res.ok) {
        bad += 1;
        console.log('FAIL #' + level.id, level.name, res.reason);
    } else {
        console.log('OK #' + String(level.id).padStart(2, '0'), level.name, res.steps + ' 步', (Date.now() - t) + 'ms');
    }
});
fs.unlinkSync(ENGINE_TMP);
fs.unlinkSync(LEVELS_TMP);
console.log(bad === 0 ? '全部通过' : bad + ' 关失败');
