/**
 * 把候选关卡整理成正式的 utils/level-data.js，并逐关复核 par。
 */
const fs = require('fs');
const path = require('path');

const DIRS = [
    { dr: -1, dc: 0 },
    { dr: 1, dc: 0 },
    { dr: 0, dc: -1 },
    { dr: 0, dc: 1 },
];

function parseMap(rows) {
    const w = Math.max.apply(null, rows.map((r) => r.length));
    const h = rows.length;
    const walls = new Array(w * h).fill(false);
    const goals = new Array(w * h).fill(false);
    const boxes = [];
    let player = -1;
    for (let r = 0; r < h; r += 1) {
        for (let c = 0; c < w; c += 1) {
            const ch = rows[r][c] || ' ';
            const i = r * w + c;
            if (ch === '#') walls[i] = true;
            if (ch === '.' || ch === '*' || ch === '+') goals[i] = true;
            if (ch === '$' || ch === '*') boxes.push(i);
            if (ch === '@' || ch === '+') player = i;
        }
    }
    return { w, h, walls, goals, boxes, player };
}

function solve(map, limit = 3000000) {
    const { w, h, walls, goals } = map;
    const goalList = [];
    for (let i = 0; i < goals.length; i += 1) if (goals[i]) goalList.push(i);
    const goalStr = goalList.join(',');
    const start = map.boxes.slice().sort((a, b) => a - b);
    if (start.join(',') === goalStr) return 0;

    let frontier = [{ p: map.player, b: start, d: 0 }];
    const seen = new Set([map.player + '#' + start.join(',')]);
    let visited = 0;

    while (frontier.length && visited < limit) {
        const next = [];
        for (let f = 0; f < frontier.length; f += 1) {
            const node = frontier[f];
            visited += 1;
            const boxSet = new Set(node.b);
            const pr = Math.floor(node.p / w);
            const pc = node.p % w;
            for (let k = 0; k < 4; k += 1) {
                const nr = pr + DIRS[k].dr;
                const nc = pc + DIRS[k].dc;
                if (nr < 0 || nr >= h || nc < 0 || nc >= w) continue;
                const ni = nr * w + nc;
                if (walls[ni]) continue;
                let boxes = node.b;
                if (boxSet.has(ni)) {
                    const br = nr + DIRS[k].dr;
                    const bc = nc + DIRS[k].dc;
                    if (br < 0 || br >= h || bc < 0 || bc >= w) continue;
                    const bi = br * w + bc;
                    if (walls[bi] || boxSet.has(bi)) continue;
                    boxes = node.b.map((x) => (x === ni ? bi : x)).sort((a, b) => a - b);
                }
                const nk = ni + '#' + boxes.join(',');
                if (seen.has(nk)) continue;
                seen.add(nk);
                if (boxes.join(',') === goalStr) return node.d + 1;
                next.push({ p: ni, b: boxes, d: node.d + 1 });
            }
        }
        frontier = next;
    }
    return -1;
}

const handcrafted = [
    [
        '#######',
        '#     #',
        '# @$ .#',
        '#     #',
        '#######',
    ],
    [
        '#######',
        '#  .  #',
        '#     #',
        '# @$  #',
        '#     #',
        '#######',
    ],
    [
        '########',
        '#      #',
        '#  $   #',
        '#  .   #',
        '#  @   #',
        '#      #',
        '########',
    ],
];

const NAMES = [
    '第一推',
    '拐个弯',
    '顺水推舟',
    '窄门',
    '绕柱而行',
    '回廊',
    '贴墙走',
    '十字路口',
    '夹缝求生',
    '各归各位',
    '逆流而上',
    '错位',
    '长廊尽头',
    '步步为营',
    '合围',
    '守门人',
    '对位',
    '推演',
    '最后一格',
    '大师之门',
];

const gen = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'levels.json'), 'utf8')
);

const all = [];
handcrafted.forEach((rows) => all.push({ rows }));
gen.forEach((g) => all.push({ rows: g.rows }));

const withPar = all.map((item) => {
    const map = parseMap(item.rows);
    const par = solve(map);
    if (par < 1) throw new Error('关卡不可解: ' + item.rows.join('/'));
    return { rows: item.rows, par, boxes: map.boxes.length };
});

withPar.sort((a, b) => a.par - b.par || a.boxes - b.boxes);

const levels = withPar.slice(0, 20).map((item, i) => ({
    id: i + 1,
    name: NAMES[i],
    par: item.par,
    boxes: item.boxes,
    map: item.rows,
}));

// 复核
levels.forEach((lv) => {
    const map = parseMap(lv.map);
    const par = solve(map);
    if (par !== lv.par) console.log('!! par 不一致', lv.id, lv.name, par, lv.par);
    if (map.boxes.length !== lv.boxes) console.log('!! 箱子数不一致', lv.id);
});

const body = levels
    .map((lv) => {
        const rows = lv.map.map((r) => "            '" + r + "',").join('\n');
        return [
            '    {',
            '        id: ' + lv.id + ',',
            "        name: '" + lv.name + "',",
            '        par: ' + lv.par + ',',
            '        boxes: ' + lv.boxes + ',',
            '        map: [',
            rows,
            '        ],',
            '    },',
        ].join('\n');
    })
    .join('\n');

const content = [
    '/**',
    ' * 关卡数据',
    ' *',
    ' * map 字符含义：',
    ' *   #  墙壁        (空格) 地板',
    ' *   .  目标点      $  箱子      *  箱子已在目标点',
    ' *   @  玩家        +  玩家站在目标点',
    ' *',
    ' * par 为该关最优移动步数（每走一格算 1 步），由 tools/build-level-data.js',
    ' * 用 BFS 求解并逐关复核，修改地图后必须重新生成，否则评分会失真。',
    ' */',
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
    'module.exports = {',
    '    LEVELS,',
    '    LEVEL_COUNT,',
    '    getLevel,',
    '};',
    '',
].join('\n');

const target = path.join(__dirname, '..', 'src', 'utils', 'level-data.js');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, content, 'utf8');

console.log('生成关卡数:', levels.length);
levels.forEach((lv) => {
    console.log(
        '  #' + lv.id,
        lv.name,
        'par=' + lv.par,
        'boxes=' + lv.boxes,
        lv.map[0].length + 'x' + lv.map.length
    );
});
