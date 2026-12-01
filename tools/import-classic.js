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
 * 用法：
 *   node tools/full-scan.js            # 先求解（可加 --resume 续跑）
 *   node tools/import-classic.js       # 再写 level-data.js
 *   node tools/import-classic.js --dry # 只看统计
 */
const fs = require('fs');
const path = require('path');
const { loadLevelSet } = require('./lib/level-set');
const { toCharMap, countOf } = require('./lib/map-solver');

const HERE = __dirname;
const SCAN_FILE = path.join(HERE, 'data', 'solve-report.json');
const OUT_FILE = path.join(HERE, '..', 'src', 'utils', 'level-data.js');

// 与 7 列 × 4 行窗口下的每页关数一致（665 关 → 24 页）
const PER_PAGE = 28;

const args = process.argv.slice(2);
const DRY = args.includes('--dry');

if (!fs.existsSync(SCAN_FILE)) {
    console.error('缺少 tools/data/solve-report.json，请先运行：node tools/full-scan.js');
    process.exit(1);
}
const scan = JSON.parse(fs.readFileSync(SCAN_FILE, 'utf8'));
const scanByN = new Map(scan.results.filter(Boolean).map((r) => [r.n, r]));

const { list, dup, mainCount, moreCount } = loadLevelSet();
console.log(`原始数据：主关卡 ${mainCount} + 扩展 ${moreCount}，去重掉 ${dup}，实得 ${list.length} 关`);

const levels = list.map((matrix, i) => {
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
        // 关卡数据没有名字，用尺寸当标识：配合卡片上的编号与「N 箱」信息已经够区分
        name: w + '×' + h,
        chapter: Math.floor(i / PER_PAGE) + 1,
        par: parKind === 'none' ? 0 : solved.par,
        parKind,
        pushes: parKind === 'none' ? 0 : solved.pushes,
        boxes,
        goals,
        map: lines,
    };
});

const chapterCount = Math.ceil(levels.length / PER_PAGE);
const stat = {
    exact: levels.filter((l) => l.parKind === 'exact').length,
    ref: levels.filter((l) => l.parKind === 'ref').length,
    none: levels.filter((l) => l.parKind === 'none').length,
};
console.log(
    `共 ${levels.length} 关 / ${chapterCount} 页：精确最优 ${stat.exact}，参考解 ${stat.ref}，未算出 ${stat.none}`
);

const CHAPTERS = Array.from({ length: chapterCount }, (_, i) => ({
    id: i + 1,
    name: '第 ' + (i + 1) + ' 辑',
    from: i * PER_PAGE + 1,
    to: Math.min((i + 1) * PER_PAGE, levels.length),
}));

if (DRY) {
    console.log('dry run，未写入文件');
} else {
    writeFile(levels, CHAPTERS);
}

function writeFile(list_, chapters) {
    const head = `/**
 * 关卡数据：顺序与分页按每页 28 关切分，共 24 辑。
 *
 * 规模：665 关（主关卡 100 + 扩展 565，按地图指纹去重后合并），
 *       按面积升序、同面积按目标点数升序排列。
 *       本文件由 tools/import-classic.js 生成，不要手改。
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
 * pushes 最优/参考解里的推箱次数，'none' 时为 0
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

    const text = `${head}const CHAPTERS = [
${chapterLines},
];

// 关卡表：顺序即游戏顺序，数组下标 + 1 就是关卡号（id 必须与下标对齐）
const LEVELS = [
${body}
];

// 关卡总数：各处（进度、称号、HUD）都以它为准，不要再写死数字
const LEVEL_COUNT = LEVELS.length;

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

export { CHAPTERS, LEVELS, LEVEL_COUNT, getLevel, getChapter };
`;
    fs.writeFileSync(OUT_FILE, text, 'utf8');
    console.log('已写入 ' + OUT_FILE + '（' + list_.length + ' 关 / ' + chapters.length + ' 辑）');
}
