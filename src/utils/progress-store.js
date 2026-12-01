/**
 * 进度存储：只用本地缓存（uni.setStorageSync），不涉及账号和后端。
 * 所有读写都包在 try/catch 里，缓存被清理或写入失败时退化成「从头开始」，不影响游戏。
 *
 * 存档结构：
 *   unlocked : 已解锁到的最大关卡号（正式玩法的解锁依据；测试模式下前端会忽略它）
 *   levels   : { '关卡号': { bestSteps, par, clears, perfect, noUndo, clearedAt } }
 * 读回来一律走 normalize() 重新校验，防止旧版本存档 / 手改缓存把脏数据带进游戏。
 */

import { PROFILE } from '@level-data';

// 存档 key 带版本号和 profile：
//   v4  —— 关卡集从「99 关自研」换成经典关卡集，编号语义全变，旧档必须作废
//   prod/test —— 生产版 150 关是重编号的，测试版 665 关按原始顺序编号，
//                同一个数字在两套环境里指向完全不同的关卡，共用 key 必然串档
//                （比如测试版第 150 关的通关记录会被当成生产版第 150 关的成绩）
const STORAGE_KEY = 'sokoban:progress:v4:' + PROFILE;

function createEmpty() {
    return {
        unlocked: 1,
        levels: {},
    };
}

function normalizeLevelRecord(raw) {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    // bestSteps 是唯一必须有效的字段：建立步数就说明这关确实通过了，
    // 其它字段缺失都可以按默认值补齐（老版本存档可能没有 noUndo/perfect）。
    const bestSteps = Number(raw.bestSteps);
    const par = Number(raw.par);
    if (!isFinite(bestSteps) || bestSteps <= 0) {
        return null;
    }
    return {
        bestSteps,
        par: isFinite(par) ? par : 0,
        clears: Number(raw.clears) > 0 ? Number(raw.clears) : 1,
        perfect: raw.perfect === true || (isFinite(par) && par > 0 && bestSteps <= par),
        noUndo: raw.noUndo === true,
        clearedAt: Number(raw.clearedAt) || 0,
    };
}

function normalize(raw) {
    const progress = createEmpty();
    if (!raw || typeof raw !== 'object') {
        return progress;
    }
    const levels = raw.levels && typeof raw.levels === 'object' ? raw.levels : {};
    Object.keys(levels).forEach((key) => {
        const record = normalizeLevelRecord(levels[key]);
        if (record) {
            progress.levels[key] = record;
        }
    });
    const unlocked = Number(raw.unlocked);
    progress.unlocked = isFinite(unlocked) && unlocked >= 1 ? Math.floor(unlocked) : 1;
    return progress;
}

function loadProgress() {
    try {
        return normalize(uni.getStorageSync(STORAGE_KEY));
    } catch (error) {
        return createEmpty();
    }
}

function saveProgress(progress) {
    try {
        uni.setStorageSync(STORAGE_KEY, progress);
        return true;
    } catch (error) {
        return false;
    }
}

/**
 * 记录一次通关。
 * 同一关反复通关时只保留更好的成绩：bestSteps 取最小，perfect / noUndo 一旦达成就置真
 * （这两个称号条件只要出现过一次就算，不需要重复达成）。
 * @param {number} levelId
 * @param {{steps:number, par:number, undoCount:number}} result
 * @param {number} total 关卡总数
 */
function recordClear(levelId, result, total) {
    const progress = loadProgress();
    const key = String(levelId);
    const prev = progress.levels[key] || null;
    const steps = Number(result && result.steps) || 0;
    const par = Number(result && result.par) || 0;

    if (steps <= 0) {
        return { progress, record: prev, isNewBest: false };
    }

    const bestSteps = prev ? Math.min(prev.bestSteps, steps) : steps;
    const record = {
        bestSteps,
        par,
        clears: prev ? prev.clears + 1 : 1,
        perfect: (prev ? prev.perfect : false) || (par > 0 && bestSteps <= par),
        noUndo: (prev ? prev.noUndo : false) || Number(result.undoCount) === 0,
        clearedAt: Date.now(),
    };

    progress.levels[key] = record;
    // 通关就把解锁上限推到下一关（不超出总关数）；测试模式下 unlocked 不参与判定，但照样维护，
    // 这样把开关切回严格模式时进度是连续的。
    const nextUnlocked = Math.min(levelId + 1, total);
    if (nextUnlocked > progress.unlocked) {
        progress.unlocked = nextUnlocked;
    }
    saveProgress(progress);
    return {
        progress,
        record,
        isNewBest: !prev || steps < prev.bestSteps,
    };
}

function getLevelRecord(progress, levelId) {
    if (!progress || !progress.levels) {
        return null;
    }
    return progress.levels[String(levelId)] || null;
}

export { STORAGE_KEY, createEmpty, loadProgress, saveProgress, recordClear, getLevelRecord };
