/**
 * 关卡集装配：按既定规则合并主关卡与扩展关卡，供导入与探测脚本共用。
 *
 * 不是直接把 more.json 铺开，而是：
 *   1. levels.json（主关卡 100 关）+ more.json（扩展 565 关）合并；
 *   2. 用地图指纹（宽高 + 行内游程编码）去重；
 *   3. 按「面积升序」排，面积相同再按目标点数量升序。
 * 只有按这个顺序排，分页才和页面上的展示顺序一致（每页 28 关时正好 24 页）。
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

/** 地图指纹：宽,高 + 游程编码 */
function mapId(matrix) {
    const flat = [];
    for (let r = 0; r < matrix.length; r += 1) {
        for (let c = 0; c < matrix[r].length; c += 1) flat.push(matrix[r][c]);
    }
    let out = '';
    let prev = flat[0];
    let count = 1;
    for (let i = 1; i < flat.length; i += 1) {
        const cur = flat[i];
        if (cur === prev) count += 1;
        else {
            out += (count > 1 ? count + 'x' + prev : prev) + ',';
            prev = cur;
            count = 1;
        }
    }
    out += count > 1 ? count + 'x' + prev : prev;
    return matrix[0].length + ',' + matrix.length + ';' + out;
}

const countChars = (matrix, chars) =>
    matrix.reduce(
        (n, row) => n + row.reduce((m, v) => (chars.indexOf(v) >= 0 ? m + 1 : m), 0),
        0
    );

/** 读出合并、去重、排序后的关卡矩阵列表（顺序即最终展示顺序） */
function loadLevelSet() {
    const main = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sokoban-levels.json'), 'utf8'));
    const more = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sokoban-more.json'), 'utf8'));
    const mainLevels = main.levels || main;

    const seen = new Set();
    const list = [];
    let dup = 0;
    for (const matrix of mainLevels.concat(more)) {
        const id = mapId(matrix);
        if (seen.has(id)) {
            dup += 1;
            continue;
        }
        seen.add(id);
        list.push(matrix);
    }

    list.sort((a, b) => {
        const sa = a.length * a[0].length;
        const sb = b.length * b[0].length;
        if (sa !== sb) return sa - sb;
        const ta = countChars(a, [3, 7]);
        const tb = countChars(b, [3, 7]);
        return ta - tb;
    });

    return { list, dup, mainCount: mainLevels.length, moreCount: more.length };
}

module.exports = { loadLevelSet, mapId };
