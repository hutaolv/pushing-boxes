/**
 * 从离线快照导入推箱子关卡（严格使用原始地图，不做改造）
 *
 * 原始数据（已在仓库内，无需联网）：
 *   tools/data/sokoban-levels.json   —— 主关卡 100 关
 *   tools/data/sokoban-more.json     —— 扩展关卡 565 关
 *
 * 装配规则（沿用数据源既定的排序，顺序才能和分页一一对应）：
 *   1. 两个文件合并；2. 按地图指纹去重；3. 按面积升序、同面积按目标点数升序。
 * 分页是窗口算出来的：itemsPerRow × rowsPerPage。在 7 列 × 4 行的窗口下是
 * 每页 28 关、共 24 页，所以这里按 PER_PAGE = 28 切。
 *
 * 求解结果来自 tools/full-scan.js 生成的 tools/data/solve-report.json（先跑扫描，再跑本脚本）：
 *   exact —— A* 求出的最优步数（parKind = 'exact'）
 *   ref   —— 加权 A* 找到的一条可行解，不是最优（parKind = 'ref'）
 *   fail  —— 算不出来（par = 0，parKind = 'none'，页面显示「—」，不参与评级）
 *
 * 两个 profile，产出两份文件（页面通过 vite alias '@level-data' 选取其中一份）：
 *   --profile=prod  生产版：只保留 par > 0 的关卡（当前 190 关），按保留顺序编号 1..N。
 *                   实际对外开放多少关由 src/utils/level-config.js 的 OPEN_LEVELS 决定，
 *                   这份数据始终写全量，改配置后重新编译即可生效，不必重跑本脚本。
 *   --profile=test  测试版：全量 665 关，编号与原始顺序一致，24 辑。
 *
 * 用法：
 *   node tools/full-scan.js                          # 先求解（可加 --resume 续跑）
 *   node tools/import-classic.js --profile=prod      # 写 level-data.prod.js
 *   node tools/import-classic.js --profile=test      # 写 level-data.test.js
 *   node tools/import-classic.js --profile=prod --dry # 只看统计
 */
const fs = require('fs');
const path = require('path');
const { loadLevelSet } = require('./lib/level-set');
const { toCharMap, countOf } = require('./lib/map-solver');

const HERE = __dirname;
const SCAN_FILE = path.join(HERE, 'data', 'solve-report.json');
// 关卡命名表：{ 原始关号: '名字' }，由 tools/gen-level-names.js 生成
const NAMES_FILE = path.join(HERE, 'data', 'level-names.json');

// 与 7 列 × 4 行窗口下的每页关数一致（665 关 → 24 页）
const PER_PAGE = 28;

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const argValue = (name) => {
    const hit = args.find((a) => a.startsWith('--' + name + '='));
    return hit ? hit.slice(name.length + 3) : null;
};

// 默认 test：不加参数时产出全量，和这个脚本改造前的行为一致
const PROFILE = (argValue('profile') || 'test').toLowerCase();
if (PROFILE !== 'prod' && PROFILE !== 'test') {
    console.error('--profile 只接受 prod 或 test，收到：' + PROFILE);
    process.exit(1);
}

/**
 * 注意：这里刻意不提供「只生成前 N 关」的开关。
 * 开放数量是运行期配置（src/utils/level-config.js 的 OPEN_LEVELS），数据始终写全量，
 * 这样调 150 → 170 只需改一个数字重新编译，不用重跑导入、也不会出现「脚本说生成 150 关、
 * 配置又说 170 关」两套真源打架的情况。
 */

const OUT_FILE = argValue('out')
    ? path.resolve(argValue('out'))
    : path.join(HERE, '..', 'src', 'utils', 'level-data.' + PROFILE + '.js');

if (!fs.existsSync(SCAN_FILE)) {
    console.error('缺少 tools/data/solve-report.json，请先运行：node tools/full-scan.js');
    process.exit(1);
}
const scan = JSON.parse(fs.readFileSync(SCAN_FILE, 'utf8'));
const scanByN = new Map(scan.results.filter(Boolean).map((r) => [r.n, r]));

// 读命名表；文件缺失时不报错，回退成「宽×高」——先跑扫描、还没命名也能正常导入
const levelNames = fs.existsSync(NAMES_FILE)
    ? JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8'))
    : {};
if (!Object.keys(levelNames).length) {
    console.warn('未找到 tools/data/level-names.json，关卡名回退为地图尺寸（先跑 node tools/gen-level-names.js）');
}

const { list, dup, mainCount, moreCount } = loadLevelSet();
console.log(`原始数据：主关卡 ${mainCount} + 扩展 ${moreCount}，去重掉 ${dup}，实得 ${list.length} 关`);

/**
 * 全部关卡，id 为原始顺序（1..665），sourceId 同 id。
 * 先建全量再按 profile 裁剪：par 是按原始序号从报告里取的，顺序不能乱。
 */
const allLevels = list.map((matrix, i) => {
    const id = i + 1;
    const lines = toCharMap(matrix);
    const w = lines[0].length;
    const h = lines.length;
    const boxes = countOf(lines, '$*');
    const goals = countOf(lines, '.+*');
    const solved = scanByN.get(id) || { status: 'fail', par: 0, pushes: 0 };
    const parKind = solved.status === 'exact' ? 'exact' : solved.status === 'ref' ? 'ref' : 'none';
    return {
        id,
        // 名字按「原始关号」查：生产版重编号后 id 会变，但同一张地图在两套环境里名字必须一致，
        // 所以命名表的键是 sourceId（此时 id 尚未重编号，等于原始关号）。
        // 表里没有的关卡（测试版后 475 关）回退成「宽×高」，配合编号和箱数信息足够区分。
        name: levelNames[id] || w + '×' + h,
        chapter: Math.floor(i / PER_PAGE) + 1,
        par: parKind === 'none' ? 0 : solved.par,
        parKind,
        pushes: parKind === 'none' ? 0 : solved.pushes,
        boxes,
        goals,
        map: lines,
        // 原始关卡号：prod 重编号后靠它回溯到报告里的解法与原始数据
        sourceId: id,
    };
});

// prod 只留能算出步数的关卡（exact + ref）；test 全量
const kept = PROFILE === 'prod' ? allLevels.filter((lv) => lv.parKind !== 'none') : allLevels;

// 重编号：prod 从 1 连续排到 N，章节跟着重算，避免出现「第 12 关跳到第 15 关」
const levels = kept.map((lv, i) => ({
    ...lv,
    id: i + 1,
    chapter: Math.floor(i / PER_PAGE) + 1,
}));

const chapterCount = Math.ceil(levels.length / PER_PAGE);
const stat = {
    exact: levels.filter((l) => l.parKind === 'exact').length,
    ref: levels.filter((l) => l.parKind === 'ref').length,
    none: levels.filter((l) => l.parKind === 'none').length,
};
console.log(
    `[${PROFILE}] 共 ${levels.length} 关 / ${chapterCount} 辑：` +
        `精确最优 ${stat.exact}，参考解 ${stat.ref}，未算出 ${stat.none}`
);

const CHAPTERS = Array.from({ length: chapterCount }, (_, i) => ({
    id: i + 1,
    name: '第 ' + (i + 1) + ' 辑',
    from: i * PER_PAGE + 1,
    to: Math.min((i + 1) * PER_PAGE, levels.length),
}));

if (DRY) {
    console.log('dry run，未写入文件（目标路径：' + OUT_FILE + '）');
} else {
    writeFile(levels, CHAPTERS);
}

function writeFile(list_, chapters) {
    // 两份文件的头注释只有「规模」和「定位」不同，其余说明一致
    const intro =
        PROFILE === 'prod'
            ? ` * 生产版关卡数据：能算出步数的 ${list_.length} 关（exact + ref）全量写在这里，
 * 按保留顺序编号 1..${list_.length}，每 ${PER_PAGE} 关一辑。
 * 实际对外开放多少关由 level-config.js 的 OPEN_LEVELS 决定（默认 150）：改那个数字重新编译
 * 即可生效，不需要重跑本脚本，所以这里保留全量，方便随时放开。
 * 原关卡号记在每关的 sourceId 上，需要和原始数据/求解报告对照时用它。
 * 算不出最优的关卡不进生产包：没有可比步数，评级和称号都无从判断。`
            : ` * 测试版关卡数据：全量 ${list_.length} 关，编号与原始顺序一致，
 * 每 ${PER_PAGE} 关一辑共 ${chapters.length} 辑。生产版会裁掉其中 parKind 为 none 的关卡。`;

    const head = `/**
 * 关卡数据（由 tools/import-classic.js 生成，不要手改）
 *
${intro}
 *
 * map 字符含义：
 *   ~  地图外（不可通行、不绘制）   #  墙壁        (空格) 地板
 *   .  目标点      $  箱子      *  箱子已在目标点
 *   @  玩家        +  玩家站在目标点
 *
 * par / parKind 说明（重要）：
 *   'exact' —— A* 求出的最优移动步数，可信
 *   'ref'   —— 加权 A* 找到的一条可行解，只是参考值，可能比真正最优长
 *   'none'  —— 关卡太大（后半段动辄几十上百个箱子），算不出来，par 记 0，
 *              页面显示「—」、不参与评级；玩家照样能通关，只是没有最优成绩可比
 *              （生产版不包含这类关卡）
 * pushes 最优/参考解里的推箱次数，'none' 时为 0
 *
 * PROFILE 给进度存储用：两套关卡集编号语义不同，存档必须分开，否则会串档。
 */
`;
    const chapterLines = chapters
        .map((c) => `    { id: ${c.id}, name: '${c.name}', from: ${c.from}, to: ${c.to} }`)
        .join(',\n');
    const body = list_
        .map((lv) => {
            const mapLines = lv.map.map((l) => `            '${l}'`).join(',\n');
            return `    {
        id: ${lv.id},
        sourceId: ${lv.sourceId},
        name: '${lv.name}',
        chapter: ${lv.chapter},
        par: ${lv.par},
        parKind: '${lv.parKind}',
        pushes: ${lv.pushes},
        boxes: ${lv.boxes},
        goals: ${lv.goals},
        map: [
${mapLines},
        ],
    },`;
        })
        .join('\n');

    // 生产版多一层「按配置截断」：数据全量写进去，开放数量交给 level-config.js，
    // 调 150 → 170 只改一个数字重新编译，不用重跑导入脚本。
    const dataBlock =
        PROFILE === 'prod'
            ? `const ALL_LEVELS = [
${body}
];

// 每辑关数：与选关页「7 列 × 4 行」的窗口一致
const PER_PAGE = ${PER_PAGE};

// 实际开放数量：读配置并夹在 [1, 全量数] 之间。
// 写超（比如 300）按上限封顶，写 0 / 非法值视为全开，两种情况都不会出现空关卡。
const OPEN_COUNT = Math.floor(Number(OPEN_LEVELS)) || ALL_LEVELS.length;
const LEVEL_COUNT = Math.max(1, Math.min(OPEN_COUNT, ALL_LEVELS.length));

// 对外只暴露前 LEVEL_COUNT 关。id 与下标对齐（1 起），
// 调整开放数只是「截掉尾巴」或「补回尾巴」，1..N 编号不变，老存档不会错位。
const LEVELS = ALL_LEVELS.slice(0, LEVEL_COUNT);

// 章节跟着实际开放数重算：最后一辑可能不满 PER_PAGE 关
const CHAPTERS = Array.from({ length: Math.ceil(LEVEL_COUNT / PER_PAGE) }, (_, i) => ({
    id: i + 1,
    name: '第 ' + (i + 1) + ' 辑',
    from: i * PER_PAGE + 1,
    to: Math.min((i + 1) * PER_PAGE, LEVEL_COUNT),
}));`
            : `const CHAPTERS = [
${chapterLines},
];

// 关卡表：顺序即游戏顺序，数组下标 + 1 就是关卡号（id 必须与下标对齐）
const LEVELS = [
${body}
];

// 关卡总数：各处（进度、称号、HUD）都以它为准，不要再写死数字
const LEVEL_COUNT = LEVELS.length;

// 测试版没有「按配置截断」这层，全量即开放量。
// 仍然导出 ALL_LEVELS 这个名字，是为了让离线工具（gen-solutions.js 生成宗师解法）
// 不用区分 profile，统一从 ALL_LEVELS 取「数据里一共有多少关」。
const ALL_LEVELS = LEVELS;`;

    // 生产版要从配置文件读开放数量，测试版全量 665 关、不参与截断
    const importLine =
        PROFILE === 'prod'
            ? `// 开放关卡数由配置决定：改 src/utils/level-config.js 里的 OPEN_LEVELS，重新编译即生效
// 这里必须带 .js 后缀：Vite 能省，但 tools/ 下的校验脚本用原生 node 跑，
// node 的 ESM 解析不做扩展名补全，省了会 ERR_MODULE_NOT_FOUND
import { OPEN_LEVELS } from './level-config.js';

`
            : '';

    const text = `${head}${importLine}// 当前这份数据属于哪个环境：'prod' | 'test'
const PROFILE = '${PROFILE}';

${dataBlock}

/**
 * 按关卡号取关卡。
 * 找不到时退化成第 1 关而不是抛错：分享链接/手改 URL 传了越界值时，
 * 至少还能进游戏，不至于白屏。
 */
function getLevel(id) {
    const index = Number(id);
    for (let i = 0; i < LEVELS.length; i += 1) {
        if (LEVELS[i].id === index) {
            return LEVELS[i];
        }
    }
    return LEVELS[0];
}

/** 按章节 id 取章节信息，对局页 HUD 用它显示章节名；找不到同样退回第 1 章 */
function getChapter(chapterId) {
    const index = Number(chapterId);
    for (let i = 0; i < CHAPTERS.length; i += 1) {
        if (CHAPTERS[i].id === index) {
            return CHAPTERS[i];
        }
    }
    return CHAPTERS[0];
}

/** 按原始关卡号反查（校验脚本要用它把 prod 的新编号映射回求解报告） */
function getLevelBySourceId(sourceId) {
    const index = Number(sourceId);
    for (let i = 0; i < LEVELS.length; i += 1) {
        if (LEVELS[i].sourceId === index) {
            return LEVELS[i];
        }
    }
    return null;
}

export { PROFILE, CHAPTERS, LEVELS, ALL_LEVELS, LEVEL_COUNT, getLevel, getChapter, getLevelBySourceId };
`;
    fs.writeFileSync(OUT_FILE, text, 'utf8');
    // 生产版写的是全量数据，实际开放数在构建时才由 level-config.js 决定，
    // 所以提示里点明这一点，免得误以为「生成完就等于开放这么多关」
    const openNote =
        PROFILE === 'prod'
            ? '；实际开放数量见 src/utils/level-config.js 的 OPEN_LEVELS'
            : '';
    console.log(
        '已写入 ' + OUT_FILE + '（' + list_.length + ' 关 / ' + chapters.length + ' 辑' + openNote + '）'
    );
}
