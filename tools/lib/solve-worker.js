/**
 * 求解工作线程：接收一批关卡，逐关算「精确最优」和「参考解」，把结果回传主线程。
 * 拆成 worker 是因为 665 关单线程跑要几十分钟，16 核并行能压到几分钟。
 */
const { parentPort, workerData } = require('worker_threads');
const { parseMap, solve } = require('./map-solver');

const DIR_CHAR = ['U', 'D', 'L', 'R'];

const { items, nodeLimit, exactMs, refMs } = workerData;

for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const map = parseMap(item.lines);
    const startedAt = Date.now();

    let result;
    let status;
    if (typeof item.weight === 'number') {
        // 指定权重模式：只跑一遍，不再「先精确后加权」。
        // 给 gen-solutions.js 用——它已经知道每关该用哪种权重（parKind 为 ref 的关卡
        // 精确求解本来就会超时，硬跑一遍只是白等几分钟），直接按已知权重出解。
        // status 仍用 exact/ref 表示「这条路线的质量」，不是求解轮次。
        result = solve(map, {
            nodeLimit,
            weight: item.weight,
            timeMs: item.weight === 1 ? exactMs : refMs,
        });
        status = result.failed ? 'fail' : item.weight === 1 ? 'exact' : 'ref';
    } else {
        // 第一遍：标准 A*，weight = 1，算出来的就是最优步数
        result = solve(map, { nodeLimit, weight: 1, timeMs: exactMs });
        status = result.failed ? null : 'exact';

        // 第二遍：算不出最优时，用加权 A* 找一条可行解当参考步数
        if (!status) {
            result = solve(map, { nodeLimit, weight: 4, timeMs: refMs });
            status = result.failed ? 'fail' : 'ref';
        }
    }

    parentPort.postMessage({
        n: item.n,
        status,
        par: status === 'fail' ? 0 : result.par,
        pushes: status === 'fail' ? 0 : result.pushes,
        // 走法压成 UDLR 字符串：主线程稍后可以拿真实引擎逐步回放校验
        moves: status === 'fail' ? '' : result.moves.map((m) => DIR_CHAR[dirIndex(m)]).join(''),
        ms: Date.now() - startedAt,
        boxes: map.boxes.length,
        goals: map.goals.length,
        w: map.w,
        h: map.h,
    });
}

/** 把 [dr, dc] 换算回 DIRS 下标，顺序必须与 map-solver 里的 DIRS 一致 */
function dirIndex(move) {
    const dr = move[0];
    const dc = move[1];
    if (dr === -1) return 0;
    if (dr === 1) return 1;
    if (dc === -1) return 2;
    return 3;
}
