/**
 * 全量探测：把 665 关按关卡集顺序过一遍求解器，看看哪些能算出精确最优、哪些只能给参考解。
 *
 * 用法：
 *   node tools/full-scan.js                # 默认 8 线程、每关最优 1.5s / 参考 2s
 *   node tools/full-scan.js --workers=12 --exact=2000 --ref=3000
 *
 * 结果写到 tools/data/solve-report.json（记录每关的 par 来源，进仓库备查）。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Worker } = require('worker_threads');
const { loadLevelSet } = require('./lib/level-set');
const { toCharMap, countOf } = require('./lib/map-solver');

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? Number(hit.slice(name.length + 3)) : fallback;
};
const WORKERS = argOf('workers', Math.min(8, Math.max(2, Math.floor(os.cpus().length / 2))));
// --resume：读上次的 .scan.json，只重跑当时失败的关卡（用来「加时重算」，不用从头再来）
const RESUME = args.includes('--resume');
const NODE_LIMIT = argOf('nodes', 150000);
const EXACT_MS = argOf('exact', 1500);
const REF_MS = argOf('ref', 2000);
// --max-boxes=N：只处理箱数 ≤ N 的关卡。
// 配合 --resume 用，可以把「加时重算」限定在小关卡子集上：
// 全量失败 494 关里箱数 ≤ 8 的只有 102 关，其余动辄二三十个箱子，加时也穷举不动，
// 拉进来只会白烧 CPU。默认 Infinity 表示不限制（保持原行为）。
const MAX_BOXES = argOf('max-boxes', Infinity);
// --only=319,400,553：精确指定要重算的关号（逗号分隔）。
// 用途：--resume 的「失败则重跑」粒度太粗，某一轮里有几关因为线程崩溃（OOM）
// 根本没被执行到，只想补这几关时，用 --only 直接点名，不必把其余失败关再烧一遍预算。
// 指定了 --only 就以它为准，不再看 --resume 的失败状态和 --max-boxes 限制。
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg
    ? new Set(
          onlyArg
              .slice('--only='.length)
              .split(',')
              .map((s) => Number(s.trim()))
              .filter((n) => n > 0)
      )
    : null;
// --heap=2048：单条 worker 线程的堆上限（MB），0 表示用 Node 默认值。
const HEAP_MB = argOf('heap', 0);

const { list, dup, mainCount, moreCount } = loadLevelSet();
const items = list.map((matrix, i) => ({
    n: i + 1,
    lines: toCharMap(matrix),
    boxes: countOf(toCharMap(matrix), '$*'),
}));

console.log(
    `关卡集：主关卡 ${mainCount} + 扩展 ${moreCount}，去重掉 ${dup}，实际 ${items.length} 关；` +
        `并发 ${WORKERS} 线程，单关预算 最优 ${EXACT_MS}ms / 参考 ${REF_MS}ms`
);

let previous = null;
if (RESUME && fs.existsSync(path.join(__dirname, 'data', 'solve-report.json'))) {
    previous = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'solve-report.json'), 'utf8'));
}

// 需要计算的关卡：默认全量；--resume 时只挑上次失败的；
// 再叠加 --max-boxes 过滤，箱数超限的关卡直接沿用上次结果（不重算）。
// --only 点名时忽略上面两条，只跑点到的关（它们的旧结果同样会被新结果覆盖）。
const queue = items.filter((item) => {
    if (ONLY) return ONLY.has(item.n);
    if (item.boxes > MAX_BOXES) return false;
    if (!RESUME || !previous) return true;
    const old = previous.results.find((r) => r && r.n === item.n);
    return !old || old.status === 'fail';
});
const scope = ONLY ? `（指定关号 ${queue.length} 个）` : MAX_BOXES === Infinity ? '' : `（箱数 ≤ ${MAX_BOXES}）`;
console.log(`本轮计算 ${queue.length} 关${RESUME && !ONLY ? '（上次失败的' + scope + '）' : scope}`);

const chunks = Array.from({ length: WORKERS }, () => []);
queue.forEach((item, i) => chunks[i % WORKERS].push({ n: item.n, lines: item.lines }));

const startedAt = Date.now();
// resume 时先把上次结果铺好，被重算的再覆盖
const results = new Array(items.length);
if (previous) {
    previous.results.forEach((r) => {
        if (r) results[r.n - 1] = r;
    });
}
let done = 0;
let running = WORKERS;

// 进度只在 5% 的整数倍打一次，避免刷屏（重定向到日志时 \r 会堆成一坨）
let lastPct = -1;
const report = () => {
    const pct = Math.floor((done / queue.length) * 100);
    if (pct !== lastPct && pct % 5 === 0) {
        lastPct = pct;
        console.log(`进度 ${done}/${queue.length} (${pct}%)`);
    }
};

chunks.forEach((chunk, wi) => {
    // resourceLimits：给每条线程的堆设硬上限（MB）。
    // 为什么需要：A* 的 seen 表 + 每个节点挂的 boxes 数组和 parent 链，节点上限开到几百万时
    // 单线程能吃到几个 G；不设上限时一个线程爆堆会直接 ERR_WORKER_OUT_OF_MEMORY 中止，
    // 它 chunk 里还没轮到的关卡就一起被吞掉（表现为「本轮没跑、结果还是上一轮的」）。
    // 设了上限只是让崩溃来得更早更可控，真正避免超时关吃内存还得配合 --nodes 收紧节点数。
    const workerOptions = {
        workerData: { items: chunk, nodeLimit: NODE_LIMIT, exactMs: EXACT_MS, refMs: REF_MS },
    };
    if (HEAP_MB > 0) workerOptions.resourceLimits = { maxOldGenerationSizeMb: HEAP_MB };
    const worker = new Worker(path.join(__dirname, 'lib', 'solve-worker.js'), workerOptions);
    worker.on('message', (msg) => {
        results[msg.n - 1] = msg;
        done += 1;
        report();
    });
    worker.on('error', (err) => {
        console.error(`\n线程 ${wi} 出错：`, err);
    });
    worker.on('exit', () => {
        running -= 1;
        if (running === 0) finish();
    });
});

function finish() {
    const total = Date.now() - startedAt;
    const exact = results.filter((r) => r && r.status === 'exact');
    const ref = results.filter((r) => r && r.status === 'ref');
    const fail = results.filter((r) => r && r.status === 'fail');
    const missing = results.filter((r) => !r);

    console.log('\n---- 汇总 ----');
    console.log(`总关数 ${items.length}，耗时 ${(total / 1000).toFixed(1)}s`);
    console.log(`精确最优 ${exact.length} 关`);
    console.log(`只有参考解 ${ref.length} 关`);
    console.log(`算不出来 ${fail.length} 关${missing.length ? '（另有 ' + missing.length + ' 关无结果）' : ''}`);

    // 按页统计，方便看「哪些页完全算不出」
    const PER_PAGE = 28;
    const pages = [];
    for (let p = 0; p * PER_PAGE < items.length; p += 1) {
        const slice = results.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
        const e = slice.filter((r) => r && r.status === 'exact').length;
        const f = slice.filter((r) => r && r.status === 'fail').length;
        pages.push({ page: p + 1, exact: e, ref: slice.length - e - f, fail: f, count: slice.length });
    }
    console.log('\n页  关卡区间     精确 参考 失败');
    pages.forEach((p) => {
        const from = (p.page - 1) * PER_PAGE + 1;
        console.log(
            String(p.page).padStart(2) +
                '  ' +
                (from + '-' + (from + p.count - 1)).padEnd(12) +
                String(p.exact).padStart(3) +
                String(p.ref).padStart(5) +
                String(p.fail).padStart(5)
        );
    });

    const fails = fail.map((r) => `#${r.n}(${r.w}x${r.h},箱${r.boxes})`);
    if (fails.length) console.log('\n失败关卡：' + fails.join(' '));

    fs.writeFileSync(
        path.join(__dirname, 'data', 'solve-report.json'),
        JSON.stringify({ nodeLimit: NODE_LIMIT, exactMs: EXACT_MS, refMs: REF_MS, results }, null, 0)
    );
    console.log('\n明细已写入 tools/data/solve-report.json');
}
