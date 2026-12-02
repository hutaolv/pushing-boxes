/**
 * 进度存储：只用本地缓存（uni.setStorageSync），不涉及账号和后端。
 * 所有读写都包在 try/catch 里，缓存被清理或写入失败时退化成「从头开始」，不影响游戏。
 *
 * 存档结构：
 *   unlocked : 已解锁到的最大关卡号（正式玩法的解锁依据；测试模式下前端会忽略它）
 *   levels   : { '关卡号': { bestSteps, assistedSteps, par, clears, perfect, noUndo, assisted, clearedAt } }
 * 读回来一律走 normalize() 重新校验，防止旧版本存档 / 手改缓存把脏数据带进游戏。
 *
 * bestSteps 与 assistedSteps 为什么分开（宗师机制引入）：
 *   bestSteps 只记玩家**亲手**走出的最少步数；用宗师自动通关的步数记在 assistedSteps。
 *   混用一个字段的后果是：「最佳」会显示成玩家从未亲手达到的数字（宗师走的正是最优路线），
 *   而且之后的真成绩永远比不过它，列表里的「最佳」就再也不动——看起来像坏了。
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
    // 有效记录的两种形态：亲手通关（bestSteps > 0），或只用宗师通关过（assistedSteps > 0）。
    // 其余字段缺失都可以按默认值补齐（老版本存档可能没有 noUndo/perfect/assisted）。
    const bestSteps = Number(raw.bestSteps);
    const assistedSteps = Number(raw.assistedSteps);
    const hasManual = isFinite(bestSteps) && bestSteps > 0;
    const hasAssisted = raw.assisted === true && isFinite(assistedSteps) && assistedSteps > 0;
    if (!hasManual && !hasAssisted) {
        return null;
    }
    const par = Number(raw.par);
    return {
        bestSteps: hasManual ? bestSteps : 0,
        assistedSteps: isFinite(assistedSteps) && assistedSteps > 0 ? assistedSteps : 0,
        par: isFinite(par) ? par : 0,
        clears: Number(raw.clears) > 0 ? Number(raw.clears) : 1,
        // 宗师照着最优路线跑，若允许它参与判定就等于白送「精算师」。
        // 所以完美 / 无撤销这两个技术类称号，一律要求有手动成绩（hasManual）
        perfect: hasManual && (raw.perfect === true || (isFinite(par) && par > 0 && bestSteps <= par)),
        noUndo: hasManual && raw.noUndo === true,
        assisted: raw.assisted === true,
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
 *
 * 宗师通关（result.assisted = true）走的是另一条分支：
 *   计入通关数、照常推进解锁，但不写 bestSteps、不置 perfect / noUndo。
 *   理由见文件头；简单说就是「代劳可以过关，但拿不到技术类称号，想拿得自己重打」。
 *
 * @param {number} levelId
 * @param {{steps:number, par:number, undoCount:number, assisted?:boolean}} result
 * @param {number} total 关卡总数
 */
function recordClear(levelId, result, total) {
    const progress = loadProgress();
    const key = String(levelId);
    const prev = progress.levels[key] || null;
    const steps = Number(result && result.steps) || 0;
    const par = Number(result && result.par) || 0;
    const assisted = Boolean(result && result.assisted);

    if (steps <= 0) {
        return { progress, record: prev, isNewBest: false };
    }

    const prevBest = prev ? Number(prev.bestSteps) || 0 : 0;
    const prevAssistedSteps = prev ? Number(prev.assistedSteps) || 0 : 0;

    let bestSteps = prevBest;
    let assistedSteps = prevAssistedSteps;
    let isNewBest = false;
    if (assisted) {
        // 代劳步数只和历史上的代劳步数比，绝不掺进手动最佳
        assistedSteps = prevAssistedSteps > 0 ? Math.min(prevAssistedSteps, steps) : steps;
    } else {
        bestSteps = prevBest > 0 ? Math.min(prevBest, steps) : steps;
        // 「新纪录」只对手动成绩有意义：第一次亲手通关、或比之前更快
        isNewBest = prevBest === 0 || steps < prevBest;
    }

    const record = {
        bestSteps,
        assistedSteps,
        par,
        clears: prev ? prev.clears + 1 : 1,
        // assisted 分支下这两个字段保持原值（可能是之前手动通关拿到的，不能因为
        // 这次用宗师重玩一遍就被清掉）
        perfect: assisted
            ? Boolean(prev && prev.perfect)
            : Boolean(prev && prev.perfect) || (bestSteps > 0 && par > 0 && bestSteps <= par),
        noUndo: assisted
            ? Boolean(prev && prev.noUndo)
            : Boolean(prev && prev.noUndo) || Number(result.undoCount) === 0,
        // 一旦用过宗师就留下痕迹，供列表判断「这关是否代劳过」
        assisted: assisted || Boolean(prev && prev.assisted),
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
        // 必须用上面分支里算出来的值：宗师代劳恒为 false（它不是玩家纪录），
        // 写成 !prev || steps < prev.bestSteps 会在「首次代劳」时误报新纪录
        isNewBest,
    };
}

function getLevelRecord(progress, levelId) {
    if (!progress || !progress.levels) {
        return null;
    }
    return progress.levels[String(levelId)] || null;
}

export { STORAGE_KEY, createEmpty, loadProgress, saveProgress, recordClear, getLevelRecord };
