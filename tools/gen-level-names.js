/**
 * 生成关卡命名表 tools/data/level-names.json
 *
 * 为什么单独一张表、以「原始关号（sourceId）」为键：
 *   生产版把能算出步数的关卡重新编号成 1..150（见 import-classic.js 的 --limit），
 *   测试版仍是原始 1..665，同一个数字在两套环境指向不同地图。
 *   只有原始关号是稳定标识，用它做键，同一张地图在两套环境里名字一致。
 *
 * 命名原则（改名字时也请守住这几条）：
 *   1. 2~4 个汉字。选关卡片是单行 nowrap，27rpx 字号，超过 4 字会被裁切。
 *   2. 全局不重复。重名会让「继续 / 第 N 关」这类入口指代不清。
 *   3. 与章节难度氛围一致：第 1 辑是方寸小院，第 7 辑是旷野巨图，名字跟着空间感走。
 *   4. 少数关卡用「数字 + 量词」呼应箱子数量（八阵、九宫、十二环、十七仓），
 *      这类名字既是提示也是记忆点，不要滥用。
 *
 * 用法：
 *   node tools/gen-level-names.js        # 校验并写 tools/data/level-names.json
 *   node tools/gen-level-names.js --dry  # 只校验打印，不写文件
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const DRY = process.argv.includes('--dry');
const SCAN_FILE = path.join(HERE, 'data', 'solve-report.json');
const OUT_FILE = path.join(HERE, 'data', 'level-names.json');

/**
 * 按生产版顺序（只含 exact / ref，现为 190 条）排列的名字。
 * 下标 i 对应「可算出步数的第 i+1 关」，写文件时再换算成原始关号。
 * 注意：生产版当前用 --limit=150 只放出前 150 关，表里后 40 条暂时用不到；
 * 这里保留全量，是为了以后放开限制时名字已经就位，不用重新起名。
 */
const NAMES = [
    // 第 1 辑：方寸之间，2~4 箱的小箱庭，动作都是「进门、拐角、归位」
    '方寸', '初启', '窄门', '墙角', '小院', '一线', '三叠', '对垒',
    '门厅', '迂回', '短巷', '四隅', '偏门', '横梁', '孤箱', '双影',
    '回路', '拐角', '侧门', '四壁', '错位', '并肩', '直道', '微光',
    '叠箱', '竖井', '双程', '窄台',
    // 第 2 辑：开始出现较长通路与死路，「长考」是其中唯一 par 155 的硬骨头
    '起步', '石阶', '双岔', '夹道', '四方', '密箱', '横陈', '长匣',
    '斜径', '过隙', '折返', '回旋', '错步', '穿巷', '绕行', '长考',
    '缓坡', '八阵', '六柜', '远程', '并列', '远道', '交叠', '横越',
    '五联', '竖列', '深巷', '归途',
    // 第 3 辑：地图拉长到 15 格，出现「田字」「回廊」这类规整结构
    '接续', '长廊', '三门', '窄室', '分段', '叠廊', '七匣', '驿栈',
    '双门', '深耕', '中程', '长巷', '分道', '三径', '竖间', '上斜',
    '四折', '密匣', '长路', '五节', '田字', '三折', '回廊', '交错',
    '联排', '五重', '细线', '曲径',
    // 第 4 辑：10×10 上下的箱庭密集出现，九宫 / 十方 是两关方图
    '连廊', '层进', '长垣', '九叠', '双井', '三阶', '四阶', '偏落',
    '深室', '回字', '正格', '六栈', '六叠', '落阶', '九宫', '竖长',
    '横阁', '五驿', '叠阁', '短促', '深涉', '环室', '方厅', '十方',
    '曲廊', '堤岸', '三渡', '遥径',
    // 第 5 辑：路开始绕，环 / 转 / 还 一组名字对应连续绕行的关卡
    '连营', '四叠', '五叠', '复廊', '五回', '六方', '长桥', '双厅',
    '三厢', '五井', '短桥', '远厅', '三驿', '遥望', '回环', '四驿',
    '五台', '三环', '折还', '旋步', '短途', '盘转', '五转', '十二环',
    '竖峡', '远陌', '长阶', '叠仓',
    // 第 6 辑：进入 20×10 以上的开阔场地，名字转向「野 / 原 / 滩 / 城」
    '五阶', '远阶', '六驿', '五仓', '八方', '三台', '五渡', '五越',
    '七峡', '方城', '四台', '三越', '越岭', '窄口', '边疆', '八厢',
    '五厢', '五巡', '远途', '围垣', '六台', '横野', '空场', '五原',
    '平滩', '平畴', '四野', '三望',
    // 第 7 辑：全篇最大的几张图。孤旅 / 独行 / 终局 对应三关极端地形
    '四眺', '六野', '十原', '长驱', '关塞', '三隘', '孤旅', '极地',
    '五极', '八荒', '八宇', '远涯', '双庭', '远屿', '六院', '界外',
    '殊途', '十七仓', '九阙', '独行', '十一仓', '终局',
];

const scan = JSON.parse(fs.readFileSync(SCAN_FILE, 'utf8'));
// 生产版包含哪些原始关：求解结果不是 fail 的那些（与 import-classic.js 的过滤条件一致）
const prodSourceIds = scan.results.filter(Boolean).filter((r) => r.status !== 'fail').map((r) => r.n);

const problems = [];
if (prodSourceIds.length !== NAMES.length) {
    problems.push(`名字数量 ${NAMES.length} 与生产关卡数 ${prodSourceIds.length} 不一致`);
}

// 重复检查：重名会让「第 N 关」指代不清
const seen = new Map();
NAMES.forEach((name, i) => {
    if (seen.has(name)) {
        problems.push(`重名「${name}」：第 ${seen.get(name) + 1} 关 与 第 ${i + 1} 关`);
    } else {
        seen.set(name, i);
    }
    // 卡片单行显示，超过 4 字会被裁切
    if (name.length < 2 || name.length > 4) {
        problems.push(`第 ${i + 1} 关「${name}」长度 ${name.length}，应为 2~4 字`);
    }
});

if (problems.length) {
    console.error('命名校验失败：');
    problems.forEach((p) => console.error('  - ' + p));
    process.exit(1);
}

// 以原始关号为键，两套 profile 共用同一张表
const table = {};
prodSourceIds.forEach((sourceId, i) => {
    table[sourceId] = NAMES[i];
});

console.log(`校验通过：${NAMES.length} 关，无重名，长度 2~4 字`);
for (let i = 0; i < prodSourceIds.length; i += 1) {
    const chunk = NAMES.slice(i, i + 1).map((n, j) => `${String(i + 1 + j).padStart(3, '0')} ${n}`);
    // 每行 8 个，方便肉眼扫一遍
    if (i % 8 === 0) process.stdout.write('\n');
    process.stdout.write(chunk.join('  ') + '  ');
}
console.log('\n');

if (DRY) {
    console.log('dry run，未写入 ' + OUT_FILE);
} else {
    fs.writeFileSync(OUT_FILE, JSON.stringify(table, null, 2) + '\n', 'utf8');
    console.log('已写入 ' + OUT_FILE + `（${Object.keys(table).length} 条）`);
}
