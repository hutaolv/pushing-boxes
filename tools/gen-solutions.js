/**
 * 生成「宗师」解法数据
 * ------------------------------------------------------------------
 * 用途：玩家卡关时用宗师，小人要自动把这一关推完。自动推演需要一条**确定的**走法，
 * 不能让小程序在运行时现算（大关卡 A* 要跑几百万节点，手机上必然卡死几秒到几分钟），
 * 所以把走法离线算好、随包发出去，运行时只做「按串回放」。
 *
 * 为什么复用 tools/lib/solve-worker.js 而不是另写一个求解器：
 *   步数（par）和走法必须出自同一个求解器，否则会出现「宗师走完 121 步，但 HUD 显示最优 119」
 *   这种自相矛盾的情况。同一个 solve() 出来的 moves.length 天然等于 par。
 *
 * 关键设计：
 *   1. 按 parKind 直接指定权重——exact 用 weight=1，ref 用 weight=4。
 *      不照搬 solve-worker 的「先精确、失败再加权」两遍流程：那 14 关参考解本来就不可能
 *      精确解出，先跑一遍纯粹是白等几分钟。
 *   2. 以「原始关号 sourceId」为键，而不是生产版关号。生产版 150 关是重编号的，
 *      测试版 665 关按原始顺序编号，同一个数字在两套环境指向不同地图；sourceId 才是稳定的。
 *      这样一份解法数据能同时服务生产版和测试版（测试版里那 190 关同样能开宗师）。
 *   3. 覆盖 ALL_LEVELS 全量（190 关），不是只算当前开放的 150 关。
 *      否则把 level-config.js 的 OPEN_LEVELS 调到 170，第 151~170 关就会「有按钮没解法」。
 *   4. 每关算完立刻用游戏引擎回放校验一遍（真推一遍，不是看字符串长度），
 *      确认回放后箱子全在目标点上。求解器和引擎是两套独立实现，
 *      这层交叉验证能挡住「求解器的走法引擎不认」这类坐标约定不一致的问题。
 *
 * 用法：
 *   node tools/gen-solutions.js                # 全量生成并校验
 *   node tools/gen-solutions.js --workers=4    # 限制并行数（内存紧张时）
 *   node tools/gen-solutions.js --verify-only  # 只回放校验已有数据，不重算
 */

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { loadLevelSet } = require('./lib/level-set');
const { toCharMap } = require('./lib/map-solver');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
const OUT_FILE = path.join(ROOT, 'src', 'utils', 'level-solutions.js');
const PROD_FILE = path.join(ROOT, 'src', 'utils', 'level-data.prod.js');

/** 四个方向到 [dr, dc] 的映射，回放时用；顺序与求解器 DIR_CHAR 一致（U D L R） */
const DIRS = { U: [-1, 0], D: [1, 0], L: [0, -1], R: [0, 1] };

function argValue(name) {
    const prefix = '--' + name + '=';
    const hit = process.argv.find((a) => a.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : undefined;
}
const hasFlag = (name) => process.argv.includes('--' + name);

// 并行数：默认按 CPU 核数的一半。推箱子求解是内存密集型（每个节点挂 boxes 数组 + parent 链），
// 开满核数容易在几百万节点时把堆吃穿，反而更慢。
const CPU = require('os').cpus().length;
const WORKERS = Math.max(1, Number(argValue('workers')) || Math.min(6, Math.floor(CPU / 2)));
// 单关两档时间上限：精确解给得宽（它要保证最优），参考解有解即可，给得也宽但不是关键路径
const EXACT_MS = Number(argValue('exact-ms')) || 120000;
const REF_MS = Number(argValue('ref-ms')) || 180000;
const NODE_LIMIT = Number(argValue('nodes')) || 2500000;
const HEAP_MB = Number(argValue('heap')) || 2500;

async function main() {
    // 生产版数据是 ESM，用动态 import 读（CJS 里不能 require ESM）
    const prod = await import('file://' + PROD_FILE.replace(/\\/g, '/'));
    const levels = prod.ALL_LEVELS || prod.LEVELS;
    const set = loadLevelSet().list;

    const engine = await import(
        'file://' + path.join(ROOT, 'src', 'utils', 'game-engine.js').replace(/\\/g, '/')
    );

    if (hasFlag('verify-only')) {
        return verifyOnly(levels, engine);
    }

    console.log(
        `准备求解 ${levels.length} 关（并行 ${WORKERS} 线程，精确 ${EXACT_MS / 1000}s / 参考 ${REF_MS / 1000}s）`
    );

    const items = levels.map((lv) => ({
        n: lv.sourceId,
        lines: toCharMap(set[lv.sourceId - 1]),
        // 权重跟着 parKind 走：exact 求最优，ref 只求可行
        weight: lv.parKind === 'exact' ? 1 : 4,
        par: lv.par,
        parKind: lv.parKind,
    }));

    // 按权重分两批投递：worker 内部会为每关单独看 item.weight，
    // 但分批仍有意义——精确解和参考解的时间上限不同，混在一起时尾部等待更难预测
    const exactItems = items.filter((it) => it.weight === 1);
    const refItems = items.filter((it) => it.weight !== 1);
    // 长关卡（par 大）优先入队，缩短尾部等待：最后只剩一关在跑是最常见的浪费
    exactItems.sort((a, b) => b.par - a.par);
    refItems.sort((a, b) => b.par - a.par);

    const chunks = Array.from({ length: WORKERS }, () => []);
    // 参考解只有十几关，单独塞进前几个线程，剩下的线程专心跑精确解
    exactItems.forEach((it, i) => chunks[i % WORKERS].push(it));
    refItems.forEach((it, i) => chunks[i % WORKERS].unshift(it));

    const results = new Map();
    const startedAt = Date.now();
    let done = 0;

    await Promise.all(
        chunks
            .filter((c) => c.length)
            .map(
                (chunk, wi) =>
                    new Promise((resolve) => {
                        const worker = new Worker(path.join(HERE, 'lib', 'solve-worker.js'), {
                            workerData: {
                                // 把关卡对象整条投进去（含 weight），worker 据此决定单遍还是两遍
                                items: chunk,
                                nodeLimit: NODE_LIMIT,
                                exactMs: EXACT_MS,
                                refMs: REF_MS,
                            },
                            resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
                        });
                        worker.on('message', (msg) => {
                            results.set(msg.n, msg);
                            done += 1;
                            if (done % 10 === 0 || done === items.length) {
                                console.log(`  进度 ${done}/${items.length}  ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
                            }
                        });
                        worker.on('error', (err) => {
                            console.error(`线程 ${wi} 崩溃：`, err.message);
                        });
                        worker.on('exit', () => resolve());
                    })
            )
    );

    // ---- 校验：长度对齐 par，且用真实引擎回放能通关 ----
    const byLevel = new Map(levels.map((lv) => [lv.sourceId, lv]));
    const ok = new Map();
    const problems = [];

    for (const [sourceId, r] of results) {
        const lv = byLevel.get(sourceId);
        if (!r || r.status === 'fail' || !r.moves) {
            problems.push(`原始 #${sourceId}（生产 #${lv.id}）求解失败`);
            continue;
        }
        if (r.moves.length !== r.par) {
            problems.push(`原始 #${sourceId} 走法长度 ${r.moves.length} ≠ par ${r.par}`);
            continue;
        }
        const check = replay(engine, lv, r.moves, DIRS);
        if (!check.win) {
            problems.push(`原始 #${sourceId} 回放未通关（${check.reason}）`);
            continue;
        }
        ok.set(sourceId, r);
    }

    if (problems.length) {
        console.error('\n有 ' + problems.length + ' 关不合格：');
        problems.slice(0, 20).forEach((p) => console.error('  ' + p));
    }

    const solved = levels.filter((lv) => ok.has(lv.sourceId));
    const totalChars = solved.reduce((n, lv) => n + ok.get(lv.sourceId).moves.length, 0);
    const exactCount = solved.filter((lv) => lv.parKind === 'exact').length;
    console.log(
        `\n解出 ${solved.length}/${levels.length} 关（精确 ${exactCount}，参考 ${solved.length - exactCount}）` +
            `，走法合计 ${totalChars} 字符，耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );

    writeFile(solved, ok, totalChars);
}

/** 用游戏引擎真推一遍，确认箱子全部归位 */
function replay(engine, level, moves, dirs) {
    const game = engine.createGame(level);
    for (let i = 0; i < moves.length; i += 1) {
        const d = dirs[moves[i]];
        if (!d) return { win: false, reason: '非法方向字符 ' + moves[i] };
        const r = game.move(d[0], d[1]);
        if (!r.ok) return { win: false, reason: `第 ${i + 1} 步走不动` };
    }
    return { win: game.isWin(), reason: '走完未通关' };
}

function writeFile(solved, ok, totalChars) {
    const lines = solved.map((lv) => {
        const r = ok.get(lv.sourceId);
        return (
            `  ${lv.sourceId}: '${r.moves}',` +
            // 行尾注释写清「生产版第几关、多少步」，出问题时能直接定位到地图，不用反查
            ` // 生产 #${lv.id} ${lv.name} · ${r.par} 步 · ${lv.parKind}`
        );
    });

    const text = `/**
 * 宗师解法：关卡 → 一条能通关的完整走法（U 上 / D 下 / L 左 / R 右）
 * ------------------------------------------------------------------
 * 由 tools/gen-solutions.js 自动生成，**不要手改**，改关卡数据后重新跑一遍即可。
 *
 * 为什么随包发而不是运行时算：
 *   A* 在大关卡要扩展几百万节点，手机上现算会把界面卡死几十秒甚至直接 OOM。
 *   离线算好、运行时只按字符串回放，代价只是一次 switch 和一次 move()。
 *
 * 为什么键是「原始关号 sourceId」而不是关卡号：
 *   生产版 150 关重新编号 1..150，测试版 665 关按原始顺序编号，同一个数字在两套环境
 *   指向完全不同地图。sourceId 是地图的稳定标识，一份数据能同时服务两种构建。
 *
 * 步数 = par：走法由生成 par 的同一个求解器产出，这个等式是「宗师走完就是最优步数」的依据。
 * 但用宗师通关**不会**因此拿到「完美 / 一次成型」称号，成绩口径见 progress-store.js。
 *
 * 覆盖范围：生产版全量 190 关（不是当前开放的 150 关）。
 * 只算开放的 150 关会让「把 OPEN_LEVELS 调到 170」时新增的关卡没有解法，按钮点了没反应。
 * 测试版里另有 475 关本身算不出步数，它们没有条目，对局页会禁用宗师。
 *
 * 共 ${solved.length} 关 / ${totalChars} 字符。
 */

export const SOLUTIONS = {
${lines.join('\n')}
};

/**
 * 取某关的解法。
 * @param {number} sourceId 原始关号（level-data 里每关的 sourceId 字段）
 * @returns {string|null} UDLR 串；null 表示这关没有离线解法（算不出步数的大关卡）
 */
export function getSolution(sourceId) {
    return SOLUTIONS[sourceId] || null;
}
`;
    fs.writeFileSync(OUT_FILE, text, 'utf8');
    console.log(
        '已写入 ' + path.relative(ROOT, OUT_FILE) + `（${solved.length} 条，约 ${Math.round(text.length / 1024)}KB）`
    );
}

async function verifyOnly(levels, engine) {
    const mod = await import('file://' + OUT_FILE.replace(/\\/g, '/') + '?t=' + Date.now());
    let fail = 0;
    let missing = 0;
    for (const lv of levels) {
        const moves = mod.SOLUTIONS[lv.sourceId];
        if (!moves) {
            missing += 1;
            continue;
        }
        const r = replay(engine, lv, moves, DIRS);
        if (!r.win) {
            fail += 1;
            console.error(`  ✗ 原始 #${lv.sourceId}（生产 #${lv.id}）${r.reason}`);
        }
    }
    console.log(`回放校验：${levels.length} 关中缺失 ${missing} 条，失败 ${fail} 条`);
    if (fail || missing) process.exitCode = 1;
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
