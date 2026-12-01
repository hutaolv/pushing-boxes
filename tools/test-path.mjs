// 点击寻路自测：验证 game-engine 的 findPath / undoSteps 在全部关卡上行为正确。
//
//   node tools/test-path.mjs              # 两份数据都测
//   node tools/test-path.mjs prod         # 只测生产版
//   node tools/test-path.mjs test         # 只测测试版
//   node tools/test-path.mjs prod 40      # 每关抽样 40 个落点（默认 25）
//
// 验证方式是「引擎 vs 独立参考实现」交叉对照：
//   参考 BFS 直接在字符画上算最短步数，不引用引擎任何代码 —— 两边同时错的可能性很低。
//   逐格 move 走一遍还额外确认了三点：真的能走到、步数等于 BFS 距离、全程不推箱。
//
// 为什么抽检而不是全格枚举：665 关 × 600 格 × BFS 要跑几千万步，十几秒能过但没必要；
// 抽样用固定种子的线性同余，每次跑的点位完全一样，出问题可复现。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_TMP = path.join(HERE, '.test-path-engine.mjs');

const arg = (process.argv[2] || 'all').toLowerCase();
const profiles = arg === 'all' ? ['prod', 'test'] : [arg];
if (profiles.some((p) => p !== 'prod' && p !== 'test')) {
    console.error('第一个参数只接受 prod / test / all，收到：' + arg);
    process.exit(1);
}
const SAMPLES = Math.max(1, Number(process.argv[3]) || 25);

// 引擎是 ESM 源码，复制成 .mjs 才能 import（仓库本身不是 type: module）
fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'game-engine.js'), ENGINE_TMP);
const { createGame } = await import('file://' + ENGINE_TMP.replace(/\\/g, '/') + '?t=' + Date.now());

/** 固定种子的伪随机：只用来挑样本点位，保证每次跑同一批格子 */
function createRandom(seed) {
    let state = seed >>> 0;
    return () => {
        // 线性同余（数值取自 Numerical Recipes），质量够抽样用
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
    };
}

/**
 * 独立参考实现：在字符画上做 BFS，返回最短步数，-1 表示走不到。
 * 刻意不引用引擎的 isWall / boxAt，避免「用被测代码验证被测代码」。
 * @param {{map:string[]}} level 关卡
 * @param {{row:number,col:number}} from 起点
 * @param {{row:number,col:number}} to 终点
 */
function referenceDistance(level, from, to) {
    const rows = level.map;
    const height = rows.length;
    let width = 0;
    rows.forEach((row) => {
        width = Math.max(width, row.length);
    });
    const at = (r, c) => (rows[r] && rows[r][c]) || '~';
    // 墙和地图外不可走；箱子同样不可走（点击移动不推箱）
    const blocked = (r, c) => {
        const ch = at(r, c);
        return ch === '#' || ch === '~' || ch === '$' || ch === '*';
    };
    if (blocked(to.row, to.col)) {
        return -1;
    }
    const key = (r, c) => r * width + c;
    const dist = new Map();
    dist.set(key(from.row, from.col), 0);
    const queue = [[from.row, from.col]];
    let head = 0;
    const dirs = [
        [-1, 0],
        [0, -1],
        [0, 1],
        [1, 0],
    ];
    while (head < queue.length) {
        const [r, c] = queue[head];
        head += 1;
        const d = dist.get(key(r, c));
        if (r === to.row && c === to.col) {
            return d;
        }
        for (const [dr, dc] of dirs) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr < 0 || nr >= height || nc < 0 || nc >= width || blocked(nr, nc)) {
                continue;
            }
            const k = key(nr, nc);
            if (dist.has(k)) {
                continue;
            }
            dist.set(k, d + 1);
            queue.push([nr, nc]);
        }
    }
    return -1;
}

let hasProblem = false;

for (const profile of profiles) {
    const src = path.join(HERE, '..', 'src', 'utils', 'level-data.' + profile + '.js');
    if (!fs.existsSync(src)) {
        console.error('缺少 ' + src + '，请先运行：node tools/import-classic.js --profile=' + profile);
        hasProblem = true;
        continue;
    }
    // 关卡数据同样是 ESM，复制成 .mjs 后 import（避免 node 按 CommonJS 试探解析）。
    // 副本落在 tools/ 下，production 数据里的 `from './level-config.js'` 会失效，
    // 所以复制时把它改写成相对 tools/ 的路径——不改的话会 ERR_MODULE_NOT_FOUND。
    const dataTmp = path.join(HERE, '.test-path-levels-' + profile + '.mjs');
    const dataCode = fs
        .readFileSync(src, 'utf8')
        .replace("from './level-config.js'", "from '../src/utils/level-config.js'");
    fs.writeFileSync(dataTmp, dataCode);
    const data = await import('file://' + dataTmp.replace(/\\/g, '/') + '?t=' + Date.now());

    let levelOk = 0;
    let samples = 0;
    const problems = [];

    data.LEVELS.forEach((level) => {
        const game = createGame(level);
        const start = game.getState().player;
        // 每关用关卡号当种子，跑多少次点位都一样
        const random = createRandom(level.id * 7919);

        // 先收集所有可站格：非墙、非地图外、当前无箱子
        const standable = [];
        for (let r = 0; r < game.height; r += 1) {
            for (let c = 0; c < game.width; c += 1) {
                if (game.isWall(r, c) || game.isVoid(r, c) || game.boxAt(r, c)) {
                    continue;
                }
                standable.push({ row: r, col: c });
            }
        }

        // 抽样：均匀铺开而不是纯随机，避免全挤在同一片区域
        const picked = [];
        const take = Math.min(SAMPLES, standable.length);
        for (let i = 0; i < take; i += 1) {
            const index = Math.floor((i + random() * 0.6) * (standable.length / take));
            const cell = standable[Math.min(standable.length - 1, index)];
            if (cell && !picked.some((p) => p.row === cell.row && p.col === cell.col)) {
                picked.push(cell);
            }
        }

        let bad = 0;
        picked.forEach((target) => {
            samples += 1;
            const expect = referenceDistance(level, start, target);
            const path = game.findPath(target.row, target.col);

            if (expect < 0) {
                // 参考实现判定走不到，引擎也必须返回 null
                if (path !== null) {
                    problems.push(`#${level.id} (${target.row},${target.col}) 参考不可达，引擎却给了 ${path.length} 步路径`);
                    bad += 1;
                }
                return;
            }
            if (path === null) {
                problems.push(`#${level.id} (${target.row},${target.col}) 参考可达 ${expect} 步，引擎返回 null`);
                bad += 1;
                return;
            }
            if (path.length !== expect) {
                problems.push(`#${level.id} (${target.row},${target.col}) 步数不一致：引擎 ${path.length}，参考 ${expect}`);
                bad += 1;
                return;
            }

            // 用真实引擎逐步走一遍：确认路径合法、不推箱、终点正确
            const pushesBefore = game.getState().pushes;
            const boxesBefore = JSON.stringify(game.getState().boxes.map((b) => [b.row, b.col]));
            let illegal = null;
            for (let i = 0; i < path.length; i += 1) {
                const res = game.move(path[i].dr, path[i].dc);
                if (!res.ok) {
                    illegal = `第 ${i + 1} 步非法（${res.reason}）`;
                    break;
                }
            }
            const state = game.getState();
            const boxesAfter = JSON.stringify(state.boxes.map((b) => [b.row, b.col]));
            if (illegal) {
                problems.push(`#${level.id} (${target.row},${target.col}) ${illegal}`);
                bad += 1;
            } else if (state.player.row !== target.row || state.player.col !== target.col) {
                problems.push(`#${level.id} (${target.row},${target.col}) 走完没停在目标格`);
                bad += 1;
            } else if (state.pushes !== pushesBefore) {
                problems.push(`#${level.id} (${target.row},${target.col}) 点击寻路推了箱子`);
                bad += 1;
            } else if (boxesAfter !== boxesBefore) {
                problems.push(`#${level.id} (${target.row},${target.col}) 箱子位置被改变`);
                bad += 1;
            }

            // 顺便验证整段撤销：退回起点、undoCount 只记 1 次。
            // 起点自身这种 0 步样本没有可撤销的步，跳过 —— 否则会要求 undoCount +1 而误报。
            if (path.length > 0) {
                const undoBefore = state.undoCount;
                const reverted = game.undoSteps(path.length);
                const back = game.getState();
                if (reverted !== path.length) {
                    problems.push(`#${level.id} undoSteps 回退 ${reverted} 步，应为 ${path.length}`);
                    bad += 1;
                } else if (back.player.row !== start.row || back.player.col !== start.col) {
                    problems.push(`#${level.id} 整段撤销后没回到起点`);
                    bad += 1;
                } else if (back.undoCount !== undoBefore + 1) {
                    problems.push(
                        `#${level.id} 整段撤销把 undoCount 加了 ${back.undoCount - undoBefore}，应为 1`
                    );
                    bad += 1;
                }
            }
            // 复原到本关初始局面（同时清空撤销栈与 undoCount），继续测下一个落点
            game.restart();
        });

        if (bad === 0) {
            levelOk += 1;
        }
    });

    const total = data.LEVELS.length;
    console.log(
        `[${profiles.length > 1 ? profile : profile}] ${total} 关：` +
            `通过 ${levelOk}，抽样 ${samples} 个落点，失败 ${problems.length}`
    );
    if (problems.length) {
        hasProblem = true;
        problems.slice(0, 20).forEach((p) => console.error('  - ' + p));
        if (problems.length > 20) {
            console.error(`  ... 还有 ${problems.length - 20} 条`);
        }
    }
}

// 临时文件清理：不留在仓库里（.gitignore 也没收录它们）
[ENGINE_TMP, ...profiles.map((p) => path.join(HERE, '.test-path-levels-' + p + '.mjs'))].forEach((f) => {
    if (fs.existsSync(f)) {
        fs.unlinkSync(f);
    }
});

process.exit(hasProblem ? 1 : 0);
