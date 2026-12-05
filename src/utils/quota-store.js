/**
 * 每关的「撤销 / 重玩」额度
 * ------------------------------------------------------------------
 * 规则（按产品定义）：
 *   1. 每关每天各有 **5 次撤销**、**5 次重玩**；
 *   2. 撤销用完就撤不了，重玩用完要分享才能再拿；
 *   3. **每次重玩都把撤销补满 5 次**（重玩本身会消耗 1 次重玩机会）；
 *   4. 分享一次 +5 次重玩，上限仍是 5；
 *   5. 不分享也可以，**第二天自动恢复 5 / 5**。
 *
 * 为什么按关卡号存、又整体记一个日期：
 *   额度是「每关」的，所以必须按 levelId 分开记；但过期是「每天」的，
 *   所以整份存档只带一个 date 字段。读的时候发现 date 不是今天，直接返回空表，
 *   所有关卡自动回到 5 / 5 —— 不需要定时任务，也不会漏重置。
 *
 * 为什么单独一个 storage key：
 *   和 pouch（宗师）分开，清一个不会带崩另一个；progress 的 normalize 也不必多一层特判。
 *
 * 调试构建（open / test）不限额：验收 665 关时每关只给 5 次撤销没法测，
 * 与宗师的 unlimited 采用同一判断（isStrictUnlock）。
 */

import { PROFILE } from '@level-data';
// 带 .js 后缀：Vite 能省，tools/ 下的原生 node 脚本不能省（同 pouch-store.js）
import { isStrictUnlock } from './app-config.js';

// 键名 v1：规则改了要重来一遍时升版本，避免读到结构不同的旧档
const STORAGE_KEY = 'sokoban:quota:v1:' + PROFILE;

// 每关每天的额度。写成常量而不是散落的 5，以后改数值只动这里
const UNDO_PER_LEVEL = 5;
const RESTART_PER_LEVEL = 5;

// 分享一次补多少重玩次数
const SHARE_GRANT = 5;

/** 本地日期键 'YYYY-MM-DD'：玩家的「今天」是他手机上的今天，不用 UTC */
function todayKey() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
}

function clamp(value, min, max) {
    if (typeof value !== 'number' || !isFinite(value)) {
        return max;
    }
    return Math.max(min, Math.min(max, Math.floor(value)));
}

/** 读存档；跨天或结构不对时返回一张空表（等价于全部回满） */
function readStore() {
    let data = null;
    try {
        data = uni.getStorageSync(STORAGE_KEY);
    } catch (error) {
        data = null;
    }
    const today = todayKey();
    if (!data || typeof data !== 'object' || data.date !== today) {
        return { date: today, levels: {} };
    }
    if (!data.levels || typeof data.levels !== 'object') {
        data.levels = {};
    }
    return data;
}

function writeStore(data) {
    try {
        uni.setStorageSync(STORAGE_KEY, data);
    } catch (error) {
        // 存储写失败不影响本局：额度按本次内存值继续算，下次读档会回到满值
    }
}

/** 取某一关的记录，缺字段时补齐并夹到合法区间 */
function levelEntry(data, levelId) {
    const key = String(levelId);
    let entry = data.levels[key];
    if (!entry || typeof entry !== 'object') {
        entry = {};
        data.levels[key] = entry;
    }
    entry.undo = clamp(entry.undo, 0, UNDO_PER_LEVEL);
    entry.restart = clamp(entry.restart, 0, RESTART_PER_LEVEL);
    return entry;
}

function snapshot(entry) {
    return { undo: entry.undo, restart: entry.restart, unlimited: false };
}

/**
 * 读当前剩余次数。
 * @param {number|string} levelId
 * @returns {{undo: number, restart: number, unlimited: boolean}}
 */
function getQuota(levelId) {
    if (!isStrictUnlock()) {
        return { undo: Infinity, restart: Infinity, unlimited: true };
    }
    const data = readStore();
    return snapshot(levelEntry(data, levelId));
}

/**
 * 消耗一次撤销。返回是否扣成功（false = 本关撤销已用完）。
 * 调用方应在「真的撤销了一步」之后调用，别在拦截分支里扣。
 */
function consumeUndo(levelId) {
    if (!isStrictUnlock()) {
        return true;
    }
    const data = readStore();
    const entry = levelEntry(data, levelId);
    if (entry.undo <= 0) {
        return false;
    }
    entry.undo -= 1;
    writeStore(data);
    return true;
}

/**
 * 消耗一次重玩。成功时把撤销补满（规则：每次重玩都重新拥有 5 次撤销）。
 * @returns {boolean} false = 重玩次数已用完，调用方应改弹分享卡
 */
function consumeRestart(levelId) {
    if (!isStrictUnlock()) {
        return true;
    }
    const data = readStore();
    const entry = levelEntry(data, levelId);
    if (entry.restart <= 0) {
        return false;
    }
    entry.restart -= 1;
    entry.undo = UNDO_PER_LEVEL;
    writeStore(data);
    return true;
}

/**
 * 分享后补次数。
 * @param {number|string} levelId
 * @param {number} [count] 默认 5
 */
function grantRestart(levelId, count) {
    if (!isStrictUnlock()) {
        return { undo: Infinity, restart: Infinity, unlimited: true };
    }
    const data = readStore();
    const entry = levelEntry(data, levelId);
    const add = typeof count === 'number' && count > 0 ? count : SHARE_GRANT;
    entry.restart = Math.min(RESTART_PER_LEVEL, entry.restart + add);
    writeStore(data);
    return snapshot(entry);
}

/**
 * 只把撤销补满，不动重玩次数。
 * 用在结算面板的「再玩一次」：玩家刚通关，不该因为重玩次数为 0 被要求分享；
 * 但新的一局必须重新拥有 5 次撤销，否则下一轮一开局就撤不了，很莫名其妙。
 * @param {number|string} levelId
 */
function refillUndo(levelId) {
    if (!isStrictUnlock()) {
        return { undo: Infinity, restart: Infinity, unlimited: true };
    }
    const data = readStore();
    const entry = levelEntry(data, levelId);
    entry.undo = UNDO_PER_LEVEL;
    writeStore(data);
    return snapshot(entry);
}

export {
    UNDO_PER_LEVEL,
    RESTART_PER_LEVEL,
    SHARE_GRANT,
    todayKey,
    getQuota,
    consumeUndo,
    consumeRestart,
    refillUndo,
    grantRestart,
};
