// 端到端校验：把求解器给出的走法逐步喂给真实游戏引擎，确认「能通关」且「步数 = par」。
//
//   node tools/verify-play.mjs          # 抽查 15 关（均匀取样）
//   node tools/verify-play.mjs all      # 全量校验
//
// 走法来自 tools/data/solve-report.json（由 tools/full-scan.js 生成）。
// 为什么不在校验时现算：665 关里有一半以上是加权 A* 求的参考解，重算既慢又可能算出别的长度；
// 直接回放当时记录的走法，才能真正验证「写进关卡数据的 par 是可达的」。
//
// 源码是 ESM，这里复制成临时 .mjs 再 import，跑完自动清理。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_TMP = path.join(HERE, '.verify-engine.mjs');
const LEVELS_TMP = path.join(HERE, '.verify-levels.mjs');
const REPORT = path.join(HERE, 'data', 'solve-report.json');

if (!fs.existsSync(REPORT)) {
    console.error('缺少 tools/data/solve-report.json，请先运行：node tools/full-scan.js');
    process.exit(1);
}

fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'game-engine.js'), ENGINE_TMP);
fs.copyFileSync(path.join(HERE, '..', 'src', 'utils', 'level-data.js'), LEVELS_TMP);

const { createGame } = await import('file://' + ENGINE_TMP.replace(/\\/g, '/') + '?t=' + Date.now());
const { LEVELS } = await import('file://' + LEVELS_TMP.replace(/\\/g, '/') + '?t=' + Date.now());
const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
const byId = new Map(report.results.filter(Boolean).map((r) => [r.n, r]));

const ALL = process.argv[2] === 'all';
// 均匀取样，避免只抽查到开头的简单关
const targets = ALL
    ? LEVELS
    : Array.from({ length: 15 }, (_, i) => LEVELS[Math.floor((i * LEVELS.length) / 15)]);

const MOVE = {
    U: [-1, 0],
    D: [1, 0],
    L: [0, -1],
    R: [0, 1],
};

let ok = 0;
let skipped = 0;
const problems = [];

targets.forEach((level) => {
    const solution = byId.get(level.id);
    if (!solution || solution.status === 'fail' || !solution.moves) {
        // 未算出最优的关卡没有走法可回放，跳过但单独计数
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
        problems.push(`#${level.id} ${illegal}`);
    } else if (!game.isWin()) {
        problems.push(`#${level.id} 回放完没有通关（走了 ${state.steps} 步）`);
    } else if (state.steps !== level.par) {
        problems.push(`#${level.id} 步数 ${state.steps} ≠ par ${level.par}`);
    } else {
        ok += 1;
        if (!ALL) console.log(`#${level.id} ${level.name} 通关，${state.steps} 步 = par ✓`);
    }
});

console.log(
    `\n校验 ${targets.length} 关：通过 ${ok}，跳过 ${skipped}（未算出最优），失败 ${problems.length}`
);
if (problems.length) {
    problems.forEach((p) => console.log('  ✗ ' + p));
    process.exitCode = 1;
}

fs.unlinkSync(ENGINE_TMP);
fs.unlinkSync(LEVELS_TMP);
