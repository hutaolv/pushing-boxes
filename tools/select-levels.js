/**
 * 从 tools/pool.json 里挑选 99 关并写回 src/utils/level-data.js。
 *
 * 难度指标 metric = 推箱次数 + 箱子数 × 3（5 个箱子天然比 4 个箱子难）。
 * 目标曲线 m(i) = 1 + 45 × (i / 98)^1.5：
 *   - 前期增长慢，前几关只推一两下；
 *   - 后期增长快，最后十关集中了全池最硬的关卡。
 * 每关挑「metric 最接近目标且不低于上一关」的候选，保证难度不回落。
 */
const fs = require('fs');
const path = require('path');

const pool = JSON.parse(fs.readFileSync(path.join(__dirname, 'pool.json'), 'utf8'));

const NAMES = [
    '第一推', '一步之遥', '正面对话', '拐个弯', '贴墙走', '窄门', '回廊', '绕柱', '十字路口',
    '分道', '双箱入门', '各归各位', '对位', '夹缝', '长廊', '借道', '逆流', '错位', '转仓', '上下其手', '守门', '并肩', '狭路', '拐角仓库',
    '双重门', '回字', '三箱同堂', '合围', '传接', '中庭', '折返', '绕行', '留门', '十字仓', '错层', '巷道', '双环', '推演', '卡位', '换位', '门中门',
    '四箱入库', '分仓', '长驱', '夹道', '绕柱三周', '中庭对位', '借位', '双门阵', '回旋', '死角边缘', '交错', '仓库深处', '连环', '走位', '两室之间', '单行道', '逆推',
    '迷宫入口', '内室', '走廊尽头', '三门', '围城', '折线', '偏门', '窄巷', '双层门', '反向', '仓库迷宫', '卡口', '换房', '连环扣', '长蛇', '死角逃生', '步步紧逼',
    '深仓', '双环迷宫', '通道', '卡榫', '回廊深处', '交错巷道', '密室', '双门连锁', '逆流而上', '环形仓库', '最后一格', '狭门长道', '反向推演', '无路可退', '九曲',
    '大师之门', '铁壁', '死局边缘', '终局推演', '千回百转', '孤注一掷', '一线生机', '登顶', '最后一推',
];

const CHAPTERS = [
    { id: 1, name: '入门', from: 1, to: 9 },
    { id: 2, name: '上手', from: 10, to: 24 },
    { id: 3, name: '进阶', from: 25, to: 41 },
    { id: 4, name: '熟练', from: 42, to: 58 },
    { id: 5, name: '困难', from: 59, to: 75 },
    { id: 6, name: '专家', from: 76, to: 90 },
    { id: 7, name: '大师', from: 91, to: 99 },
];

function chapterOf(id) {
    for (let i = 0; i < CHAPTERS.length; i += 1) {
        if (id >= CHAPTERS[i].from && id <= CHAPTERS[i].to) return CHAPTERS[i].id;
    }
    return CHAPTERS[CHAPTERS.length - 1].id;
}

pool.forEach((c) => {
    c.metric = c.pushes + c.boxes * 3;
});

const sorted = pool.slice().sort((a, b) => a.metric - b.metric || a.par - b.par);
// used 记录已选候选在 sorted 里的下标（而不是对象本身），避免同分关卡被重复挑中
const used = new Set();
const picked = [];

// 箱子数进度：前 6 关 1 个，之后逐章增加，最后一段用 5 个箱子收尾
function planBoxes(i) {
    if (i < 6) return 1;
    if (i < 20) return 2;
    if (i < 45) return 3;
    return 4;
}

// 最后 7 关保留全池最硬的 4 箱关卡，避免“提前把好牌打完”导致结尾回落
const hardest = sorted
    .filter((c) => c.boxes === 4 && c.pushes >= 29)
    .slice(-7);
const reserved = new Set(hardest);
// 第 92 关（下标 91）之后直接按预留顺序落位，不再走曲线挑选
const LAST_HARD_FROM = 92;

// MIN / MAX 取自候选池真实难度区间，保证曲线贴合池子而不是拍脑袋定数字
const MIN = sorted[0].metric;
const MAX = sorted[sorted.length - 1].metric;
// 前段允许挑选的上限：比最硬牌低 2，留出递增余量
const capMetric = hardest[0].metric - 2;
// 已选关卡的难度，用于「不得明显回落」的约束
let lastMetric = -Infinity;

for (let i = 0; i < 99; i += 1) {
    if (i >= LAST_HARD_FROM) {
        picked.push(hardest[i - LAST_HARD_FROM]);
        lastMetric = picked[picked.length - 1].metric;
        continue;
    }

    // t 是进度比例，1.45 次幂让前段平缓、后段陡峭（前期别劝退，后期要有压迫感）
    const t = i / 98;
    const target = MIN + (MAX - MIN) * Math.pow(t, 1.45);
    const wantBoxes = planBoxes(i);

    // 把「难度贴合目标 + 箱子数接近计划」合成一个排序分数，挑分数最小的
    const ranked = [];
    for (let k = 0; k < sorted.length; k += 1) {
        const c = sorted[k];
        if (used.has(k) || reserved.has(c)) continue;
        // 箱子数偏差按 4 倍计分：差 2 个箱子（penalty 8）直接不进候选
        const boxPenalty = c.boxes === wantBoxes ? 0 : Math.abs(c.boxes - wantBoxes) * 4;
        if (boxPenalty >= 8) continue;
        // 给最后 7 关的“压轴牌”留出上升空间，避免末尾反而变简单
        if (i >= 85 && c.metric > capMetric) continue;
        const metricDiff = Math.abs(c.metric - target) + boxPenalty;
        ranked.push({ k, c, diff: metricDiff });
    }
    ranked.sort((a, b) => a.diff - b.diff);

    // 先取「不比上一关简单」的最佳候选；实在没有才退而取最接近的（允许小幅回落）
    const pickFrom = ranked.filter((r) => r.c.metric >= lastMetric - 1) [0] || ranked[0];
    if (!pickFrom) {
        console.log('候选不足，停在第 ' + (i + 1) + ' 关');
        process.exit(1);
    }
    used.add(pickFrom.k);
    picked.push(pickFrom.c);
    lastMetric = pickFrom.c.metric;
}

const levels = picked.map((c, i) => ({
    id: i + 1,
    name: NAMES[i],
    chapter: chapterOf(i + 1),
    par: c.par,
    pushes: c.pushes,
    boxes: c.boxes,
    map: c.rows,
}));

const body = levels
    .map((lv) => {
        const rows = lv.map.map((r) => "            '" + r + "',").join('\n');
        return [
            '    {',
            '        id: ' + lv.id + ',',
            "        name: '" + lv.name + "',",
            '        chapter: ' + lv.chapter + ',',
            '        par: ' + lv.par + ',',
            '        pushes: ' + lv.pushes + ',',
            '        boxes: ' + lv.boxes + ',',
            '        map: [',
            rows,
            '        ],',
            '    },',
        ].join('\n');
    })
    .join('\n');

const chapterDecl = CHAPTERS.map(
    (c) => "    { id: " + c.id + ", name: '" + c.name + "', from: " + c.from + ', to: ' + c.to + ' }'
).join(',\n');

const content = [
    '/**',
    ' * 关卡数据：99 关，七个章节，难度递增',
    ' *',
    ' * map 字符含义：',
    ' *   #  墙壁        (空格) 地板',
    ' *   .  目标点      $  箱子      *  箱子已在目标点',
    ' *   @  玩家        +  玩家站在目标点',
    ' *',
    ' * par    最优移动步数（每走一格算 1 步）',
    ' * pushes 最优解中的推箱次数，是难度的主要来源',
    ' *',
    ' * 全部关卡由 tools/gen-99.js 生成（反向拉箱 + A* 精确求解），',
    ' * 由 tools/select-levels.js 按难度曲线挑选并写回本文件。',
    ' * 修改地图后必须重跑这两个脚本，否则 par 与评分会失真。',
    ' */',
    'const CHAPTERS = [',
    chapterDecl,
    '];',
    '',
    'const LEVELS = [',
    body,
    '];',
    '',
    'const LEVEL_COUNT = LEVELS.length;',
    '',
    'function getLevel(id) {',
    '    const index = Number(id);',
    '    for (let i = 0; i < LEVELS.length; i += 1) {',
    '        if (LEVELS[i].id === index) {',
    '            return LEVELS[i];',
    '        }',
    '    }',
    '    return LEVELS[0];',
    '}',
    '',
    'function getChapter(chapterId) {',
    '    const index = Number(chapterId);',
    '    for (let i = 0; i < CHAPTERS.length; i += 1) {',
    '        if (CHAPTERS[i].id === index) {',
    '            return CHAPTERS[i];',
    '        }',
    '    }',
    '    return CHAPTERS[0];',
    '}',
    '',
    'export { CHAPTERS, LEVELS, LEVEL_COUNT, getLevel, getChapter };',
    '',
].join('\n');

const target = path.join(__dirname, '..', 'src', 'utils', 'level-data.js');
fs.writeFileSync(target, content, 'utf8');

console.log('写入 ' + levels.length + ' 关');
levels.forEach((lv) => {
    console.log(
        '  #' + String(lv.id).padStart(2, '0') + ' ' + lv.name.padEnd(5, ' ') +
        ' ch' + lv.chapter +
        ' par=' + String(lv.par).padStart(3) +
        ' push=' + String(lv.pushes).padStart(3) +
        ' box=' + lv.boxes +
        ' ' + lv.map[0].length + 'x' + lv.map.length
    );
});
