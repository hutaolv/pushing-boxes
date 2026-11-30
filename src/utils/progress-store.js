/**
 * 进度存储：只用本地缓存（uni.setStorageSync），不涉及账号和后端。
 * 所有读写都包在 try/catch 里，缓存被清理或写入失败时退化成「从头开始」，不影响游戏。
 */

const STORAGE_KEY = 'sokoban:progress:v1';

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
