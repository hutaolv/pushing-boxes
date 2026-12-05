/**
 * 断点续玩：记住每关「走到哪儿了」
 * ------------------------------------------------------------------
 * 需求：在对局里走了几步，退回选关页、再进来，人和箱子应该还在原位，
 * 而不是回到关卡开头。两端的页面都是「进关就 createGame()」，
 * 不做存档的话状态一到离开就没了，所以这里单独存一份。
 *
 * 存的是 game-engine 的 `serialize()` 产物（局面 + 撤销栈），按 levelId 分开存：
 *   - 每个关卡之间互不影响，玩家可以几关都玩到一半；
 *   - 只保留最近 MAX_LEVELS 关，超出按时间淘汰，避免存档无限膨胀
 *     （一份存档含最多 300 步撤销栈，量级是几 KB，留 6 关足够周转）。
 *
 * 什么算「不值得存」由调用方判断：一步没走的局面等于新局，直接 clearRun 清掉，
 * 免得以后改了关卡初始布局、旧存档却还原出一个已经不对的开局。
 */

import { PROFILE } from '@level-data';

// 键名带 v1：存档结构改了要升版本，避免读到旧结构
const STORAGE_KEY = 'sokoban:run:v1:' + PROFILE;

/** 最多同时保留几关的进度：按最近保存时间淘汰 */
const MAX_LEVELS = 6;

function readAll() {
    let data = null;
    try {
        data = uni.getStorageSync(STORAGE_KEY);
    } catch (error) {
        data = null;
    }
    if (!data || typeof data !== 'object' || !data.levels || typeof data.levels !== 'object') {
        return { levels: {} };
    }
    return data;
}

function writeAll(data) {
    try {
        uni.setStorageSync(STORAGE_KEY, data);
    } catch (error) {
        // 写失败不影响本局：这一局照常玩，只是退出后不能续玩
    }
}

/**
 * 存下某一关的当前局面。
 * @param {number|string} levelId
 * @param {object} run game-engine 的 serialize() 产物
 */
function saveRun(levelId, run) {
    if (!run || typeof run !== 'object') {
        return;
    }
    const data = readAll();
    data.levels[String(levelId)] = { run, at: Date.now() };

    const keys = Object.keys(data.levels);
    if (keys.length > MAX_LEVELS) {
        // 按保存时间从新到旧排，只留最近几关
        keys.sort((a, b) => (data.levels[b].at || 0) - (data.levels[a].at || 0));
        keys.slice(MAX_LEVELS).forEach((key) => {
            delete data.levels[key];
        });
    }
    writeAll(data);
}

/**
 * 取某一关的存档。
 * @returns {object|null} 没有就返回 null（调用方据此按新局开）
 */
function loadRun(levelId) {
    const data = readAll();
    const entry = data.levels[String(levelId)];
    if (!entry || typeof entry !== 'object' || !entry.run) {
        return null;
    }
    return entry.run;
}

/** 清掉某一关的存档：通关、重玩、或者一步都没走的时候用 */
function clearRun(levelId) {
    const data = readAll();
    const key = String(levelId);
    if (!data.levels[key]) {
        return;
    }
    delete data.levels[key];
    writeAll(data);
}

export { MAX_LEVELS, saveRun, loadRun, clearRun };
