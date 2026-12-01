// 端到端校验：把求解器给出的走法逐步喂给真实游戏引擎，确认「能通关」且「步数 = par」。
//
//   node tools/verify-play.mjs            # 两份数据都校验（prod + test）
//   node tools/verify-play.mjs prod       # 只校验生产版 190 关
//   node tools/verify-play.mjs test       # 只校验测试版 665 关
//
// 走法来自 tools/data/solve-report.json（由 tools/full-scan.js 生成）。
// 为什么不在校验时现算：很多关是加权 A* 求的参考解，重算既慢又可能算出别的长度；
// 直接回放当时记录的走法，才能真正验证「写进关卡数据的 par 是可达的」。
//
// 生产版的关卡是重编号的，所以要用 level.sourceId（原始关卡号）去报告里找解法，
// 不能用 level.id —— 这是两套编号最容易对错的地方。
//
// 源码是 ESM，这里复制成临时 .mjs 再 import，跑完自动清理。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_TMP = path.join(HERE, '.verify-engine.mjs');
const REPORT = path.join(HERE, 'data', 'solve-report.json');

if (!fs.existsSync(REPORT)) {
    console.error('缺少 tools/data/solve-report.json，请先运行：node tools/full-scan.js');
    process.exit(1);
}

const arg = (process.argv[2] || 'all').toLowerCase();
const profiles = arg === 'all' ? ['prod', 'test'] : [arg];
if (profiles.some((p) => p !== 'prod' && p !== 'test')) {
    console.error('参数只接受 prod / test / all，收到：' + arg);
    process.exit(1);
}

const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
const byN = new Map(report.results.filter(Boolean).map((r) => [r.n, r]));

const MOVE = {
    U: [-1, 0],
    D: [1, 0],
    L: [0, -1],
    R: [0, 1],
};

// 引擎只需复制一次，两份数据共用；带时间戳打断 ESM 模块缓存
fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'game-engine.js'), ENGINE_TMP);
const { createGame } = await import('file://' + ENGINE_TMP.replace(/\\/g, '/') + '?t=' + Date.now());

let hasProblem = false;

for (const profile of profiles) {
    const src = path.join(HERE, '..', 'src', 'utils', 'level-data.' + profile + '.js');
    if (!fs.existsSync(src)) {
        console.error('缺少 ' + src + '，请先运行：node tools/import-classic.js --profile=' + profile);
        hasProblem = true;
        continue;
    }
    const tmp = path.join(HERE, '.verify-levels-' + profile + '.mjs');
    // 副本落在 tools/ 下，生产版数据里的 `from './level-config.js'` 会失效，
    // 复制时改写成相对 tools/ 的路径（测试版数据没有这条 import，替换不会命中，无副作用）
    const dataCode = fs
        .readFileSync(src, 'utf8')
        .replace("from './level-config.js'", "from '../src/utils/level-config.js'");
    fs.writeFileSync(tmp, dataCode);
    const data = await import('file://' + tmp.replace(/\\/g, '/') + '?t=' + Date.now());

    let ok = 0;
    let skipped = 0;
    const problems = [];

    data.LEVELS.forEach((level) => {
        // 生产版 id 与原始关卡号不同，必须用 sourceId 查报告
        const solution = byN.get(level.sourceId);
        if (!solution || solution.status === 'fail' || !solution.moves) {
            skipped += 1;
            return;
        }

        const game = createGame(level);
        let illegal = null;
        for (let i = 0; i < solution.moves.length; i += 1) {
            const delta = MOVE[solution.moves[i]];
            const res = game.move(delta[0], delta[1]);
            if (!res.ok) {
                illegal = `第 ${i + 1} 步 ${solution.moves[i]} 非法（${res.reason}）`;
                break;
            }
        }

        const state = game.getState();
        if (illegal) {
            problems.push(`#${level.id}(源${level.sourceId}) ${illegal}`);
        } else if (!game.isWin()) {
            problems.push(`#${level.id}(源${level.sourceId}) 回放完没有通关（走了 ${state.steps} 步）`);
        } else if (state.steps !== level.par) {
            problems.push(`#${level.id}(源${level.sourceId}) 步数 ${state.steps} ≠ par ${level.par}`);
        } else {
            ok += 1;
        }
    });

    console.log(
        `[${profile}] ${data.LEVEL_COUNT} 关 / ${data.CHAPTERS.length} 辑：` +
            `通过 ${ok}，跳过 ${skipped}（无步数），失败 ${problems.length}`
    );
    if (problems.length) {
        hasProblem = true;
        problems.slice(0, 20).forEach((p) => console.log('  ✗ ' + p));
        if (problems.length > 20) console.log(`  ...另有 ${problems.length - 20} 条`);
    }

    fs.unlinkSync(tmp);
}

fs.unlinkSync(ENGINE_TMP);
if (hasProblem) process.exitCode = 1;
