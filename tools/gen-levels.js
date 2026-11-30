/**
 * 关卡生成与验证脚本（仅开发期使用，不参与小程序打包）
 *
 * 1) 左右对称的墙体，拼出看起来像「设计过的房间」，而不是随机散落的墙块；
 * 2) 从「箱子全部在目标点」的通关局面出发做反向拉箱（pull），初始局面一定可解；
 * 3) 用 BFS 求最短移动步数，作为该关的「最优步数」（par）。
 */

const fs = require('fs');

const DIRS = [
    { dr: -1, dc: 0 },
    { dr: 1, dc: 0 },
    { dr: 0, dc: -1 },
    { dr: 0, dc: 1 },
];

const idx = (r, c, w) => r * w + c;
const randInt = (n) => Math.floor(Math.random() * n);

function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = randInt(i + 1);
        const t = arr[i];
        arr[i] = arr[j];
        arr[j] = t;
    }
    return arr;
}

function parseMap(rows) {
    const w = Math.max.apply(null, rows.map((r) => r.length));
    const h = rows.length;
    const walls = new Array(w * h).fill(false);
    const goals = new Array(w * h).fill(false);
    const boxes = [];
    let player = -1;
    for (let r = 0; r < h; r += 1) {
        for (let c = 0; c < w; c += 1) {
            const ch = rows[r][c] || ' ';
            const i = idx(r, c, w);
            if (ch === '#') walls[i] = true;
            if (ch === '.' || ch === '*' || ch === '+') goals[i] = true;
            if (ch === '$' || ch === '*') boxes.push(i);
            if (ch === '@' || ch === '+') player = i;
        }
    }
    return { w, h, walls, goals, boxes, player };
}

function solve(map, limit = 1500000) {
    const { w, h, walls, goals } = map;
    const goalList = [];
    for (let i = 0; i < goals.length; i += 1) if (goals[i]) goalList.push(i);
    const goalStr = goalList.join(',');
    const start = map.boxes.slice().sort((a, b) => a - b);
    if (start.join(',') === goalStr) return 0;

    let frontier = [{ p: map.player, b: start, d: 0 }];
    const seen = new Set([map.player + '#' + start.join(',')]);
    let visited = 0;

    while (frontier.length && visited < limit) {
        const next = [];
        for (let f = 0; f < frontier.length; f += 1) {
            const node = frontier[f];
            visited += 1;
            const boxSet = new Set(node.b);
            const pr = Math.floor(node.p / w);
            const pc = node.p % w;
            for (let k = 0; k < 4; k += 1) {
                const nr = pr + DIRS[k].dr;
                const nc = pc + DIRS[k].dc;
                if (nr < 1 || nr >= h - 1 || nc < 1 || nc >= w - 1) continue;
                const ni = idx(nr, nc, w);
                if (walls[ni]) continue;
                let boxes = node.b;
                if (boxSet.has(ni)) {
                    const br = nr + DIRS[k].dr;
                    const bc = nc + DIRS[k].dc;
                    const bi = idx(br, bc, w);
                    if (walls[bi] || boxSet.has(bi)) continue;
                    boxes = node.b.map((x) => (x === ni ? bi : x)).sort((a, b) => a - b);
                }
                const nk = ni + '#' + boxes.join(',');
                if (seen.has(nk)) continue;
                seen.add(nk);
                if (boxes.join(',') === goalStr) return node.d + 1;
                next.push({ p: ni, b: boxes, d: node.d + 1 });
            }
        }
        frontier = next;
    }
    return -1;
}

function buildWalls(w, h) {
    const walls = new Array(w * h).fill(false);
    for (let r = 0; r < h; r += 1) {
        walls[idx(r, 0, w)] = true;
        walls[idx(r, w - 1, w)] = true;
    }
    for (let c = 0; c < w; c += 1) {
        walls[idx(0, c, w)] = true;
        walls[idx(h - 1, c, w)] = true;
    }
    const half = Math.floor(w / 2);
    const blobs = 1 + randInt(3);
    for (let b = 0; b < blobs; b += 1) {
        const bh = 1 + randInt(2);
        const bw = 1 + randInt(2);
        const r0 = 1 + randInt(Math.max(1, h - 1 - bh));
        const c0 = 1 + randInt(Math.max(1, half - bw));
        for (let r = r0; r < r0 + bh && r < h - 1; r += 1) {
            for (let c = c0; c < c0 + bw && c < half; c += 1) {
                walls[idx(r, c, w)] = true;
                walls[idx(r, w - 1 - c, w)] = true;
            }
        }
    }
    return walls;
}

function connectedFloors(w, h, walls) {
    const total = [];
    for (let r = 1; r < h - 1; r += 1) {
        for (let c = 1; c < w - 1; c += 1) if (!walls[idx(r, c, w)]) total.push(idx(r, c, w));
    }
    if (!total.length) return [];
    const seen = new Set([total[0]]);
    const queue = [total[0]];
    while (queue.length) {
        const cur = queue.shift();
        const r = Math.floor(cur / w);
        const c = cur % w;
        for (let k = 0; k < 4; k += 1) {
            const nr = r + DIRS[k].dr;
            const nc = c + DIRS[k].dc;
            if (nr < 1 || nr >= h - 1 || nc < 1 || nc >= w - 1) continue;
            const ni = idx(nr, nc, w);
            if (walls[ni] || seen.has(ni)) continue;
            seen.add(ni);
            queue.push(ni);
        }
    }
    return total.length === seen.size ? total : [];
}

function generateCandidate(w, h, boxCount, pullTarget) {
    const walls = buildWalls(w, h);
    const floors = connectedFloors(w, h, walls);
    if (floors.length < boxCount * 6 + 6) return null;

    const picked = shuffle(floors.slice()).slice(0, boxCount);
    const goals = new Array(w * h).fill(false);
    picked.forEach((i) => {
        goals[i] = true;
    });
    const boxPos = picked.map((i) => ({ r: Math.floor(i / w), c: i % w }));

    const freeCells = floors.filter((i) => picked.indexOf(i) === -1);
    if (!freeCells.length) return null;
    const ps = freeCells[randInt(freeCells.length)];
    let player = { r: Math.floor(ps / w), c: ps % w };

    const occMap = () => {
        const m = {};
        boxPos.forEach((b, i) => {
            m[idx(b.r, b.c, w)] = i;
        });
        return m;
    };
    const boxFree = (r, c) => {
        if (r < 1 || r >= h - 1 || c < 1 || c >= w - 1) return false;
        const i = idx(r, c, w);
        if (walls[i]) return false;
        return occMap()[i] === undefined;
    };

    let pulls = 0;
    let guard = 0;
    while (pulls < pullTarget && guard < pullTarget * 40) {
        guard += 1;
        // 先随机走几步，制造绕路的空间
        const walk = 1 + randInt(4);
        for (let s = 0; s < walk; s += 1) {
            const d = DIRS[randInt(4)];
            const nr = player.r + d.dr;
            const nc = player.c + d.dc;
            if (boxFree(nr, nc)) player = { r: nr, c: nc };
        }
        const map = occMap();
        const adj = shuffle(DIRS.slice());
        for (let a = 0; a < 4; a += 1) {
            const d = adj[a];
            const br = player.r + d.dr;
            const bc = player.c + d.dc;
            const bi = idx(br, bc, w);
            const boxIdx = map[bi];
            if (boxIdx === undefined) continue;
            const tr = br + d.dr;
            const tc = bc + d.dc;
            if (!boxFree(tr, tc)) continue;
            boxPos[boxIdx] = { r: tr, c: tc };
            player = { r: br, c: bc };
            pulls += 1;
            break;
        }
    }
    if (pulls < pullTarget) return null;

    const rows = [];
    for (let r = 0; r < h; r += 1) {
        let line = '';
        for (let c = 0; c < w; c += 1) {
            const i = idx(r, c, w);
            const hasBox = boxPos.some((b) => b.r === r && b.c === c);
            const hasPlayer = player.r === r && player.c === c;
            if (walls[i]) line += '#';
            else if (hasBox && goals[i]) line += '*';
            else if (hasBox) line += '$';
            else if (hasPlayer && goals[i]) line += '+';
            else if (hasPlayer) line += '@';
            else if (goals[i]) line += '.';
            else line += ' ';
        }
        rows.push(line);
    }
    return rows;
}

function trimRows(rows) {
    let minC = Infinity;
    let maxC = -1;
    let minR = Infinity;
    let maxR = -1;
    rows.forEach((row, r) => {
        for (let c = 0; c < row.length; c += 1) {
            if (row[c] !== ' ') {
                if (c < minC) minC = c;
                if (c > maxC) maxC = c;
                if (r < minR) minR = r;
                if (r > maxR) maxR = r;
            }
        }
    });
    if (maxR < 0) return null;
    const out = [];
    for (let r = minR; r <= maxR; r += 1) out.push(rows[r].slice(minC, maxC + 1));
    const w = Math.max.apply(null, out.map((x) => x.length));
    return out.map((x) => (x.length < w ? x + ' '.repeat(w - x.length) : x));
}

function quality(rows) {
    const map = parseMap(rows);
    if (!map.boxes.length) return false;
    let onGoal = 0;
    map.boxes.forEach((b) => {
        if (map.goals[b]) onGoal += 1;
    });
    if (onGoal !== 0) return false; // 起手不要有箱子已在目标点上

    let floor = 0;
    let wall = 0;
    for (let r = 0; r < map.h; r += 1) {
        for (let c = 0; c < map.w; c += 1) {
            if (map.walls[idx(r, c, map.w)]) wall += 1;
            else floor += 1;
        }
    }
    if (floor / (floor + wall) > 0.7) return false;
    if (map.w < 6 || map.h < 6 || map.w > 9 || map.h > 9) return false;

    const w = map.w;
    const wh = map.h;
    const wallAt = (r, c) => r < 0 || c < 0 || r >= wh || c >= w || map.walls[idx(r, c, w)];

    for (let r = 1; r < wh - 1; r += 1) {
        for (let c = 1; c < w - 1; c += 1) {
            const i = idx(r, c, w);
            const up = wallAt(r - 1, c);
            const down = wallAt(r + 1, c);
            const left = wallAt(r, c - 1);
            const right = wallAt(r, c + 1);
            if (map.goals[i] && (up || down) && (left || right)) return false;
            if (map.boxes.indexOf(i) !== -1 && !map.goals[i] && (up || down) && (left || right)) {
                return false;
            }
        }
    }
    return true;
}

const TARGETS = [2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 33, 36, 40];

const pool = [];
const seen = new Set();
for (let i = 0; i < 120000; i += 1) {
    const w = 6 + randInt(4);
    const h = 6 + randInt(4);
    const boxCount = 1 + randInt(4);
    const pullTarget = 4 + randInt(20);
    const raw = generateCandidate(w, h, boxCount, pullTarget);
    if (!raw) continue;
    const rows = trimRows(raw);
    if (!rows || !quality(rows)) continue;
    const sig = rows.join('\n');
    if (seen.has(sig)) continue;
    const map = parseMap(rows);
    if (map.boxes.length !== boxCount) continue;
    const par = solve(map);
    if (par < 2) continue;
    seen.add(sig);
    pool.push({ rows, par, boxes: boxCount, w: map.w, h: map.h });
}
console.log('候选池:', pool.length);
const dist = {};
pool.forEach((c) => {
    const bucket = Math.min(40, Math.floor(c.par / 5) * 5);
    dist[bucket] = (dist[bucket] || 0) + 1;
});
console.log('步数分布:', JSON.stringify(dist));

// 按目标步数逐级挑选，尽量让箱子数随难度增加
const chosen = [];
const used = new Set();
let lastBoxes = 1;
TARGETS.forEach((target) => {
    let best = null;
    let bestScore = Infinity;
    pool.forEach((c) => {
        if (used.has(c.rows.join('\n'))) return;
        const diff = Math.abs(c.par - target);
        if (diff > Math.max(3, target * 0.18)) return;
        // 靠后期希望箱子更多
        const boxPenalty = c.boxes < lastBoxes ? 6 : 0;
        const score = diff + boxPenalty + Math.abs(c.boxes - Math.min(4, 1 + Math.floor(target / 10)));
        if (score < bestScore) {
            bestScore = score;
            best = c;
        }
    });
    if (best) {
        chosen.push(best);
        used.add(best.rows.join('\n'));
        lastBoxes = best.boxes;
    } else {
        console.log('未命中目标步数:', target);
    }
});

console.log('选中:', chosen.length);
chosen.forEach((c, i) => {
    console.log('\n--- #' + (i + 1) + ' par=' + c.par + ' boxes=' + c.boxes + ' size=' + c.w + 'x' + c.h);
    c.rows.forEach((r) => console.log('|' + r + '|'));
});

fs.writeFileSync(
    require('path').join(__dirname, 'levels.json'),
    JSON.stringify(chosen, null, 2),
    'utf8'
);
