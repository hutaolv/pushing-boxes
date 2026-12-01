import { LEVELS } from '@level-data';

// 能算出步数的关卡数（par > 0）。后段大关卡算不出最优，也就拿不到「最优步数」，
// 所以「完美主义」这类称号只能按这个基数算比例，按总关数算会永远达不成。
const RATED_COUNT = Math.max(1, LEVELS.filter((lv) => lv.par > 0).length);

/**
 * 荣誉称号：全部由本地进度推导，不写死在存档里。
 * 这样即使缓存被清、或者以后调整关卡数量，称号判断依然一致。
 *
 * 每一项的结构：
 *   metric 取值来源：cleared（通关数）/ noUndoClears（无撤销通关数）/ perfectCount（最优步数通关数）
 *   target 阈值。三种写法：
 *           数字      —— 固定门槛（第 1 关、无撤销这类不讲比例的）
 *           'total'   —— 关卡总数，用于最后一档
 *           { ratio } —— 按关卡总数取比例，四舍五入且至少 1。
 *                        关卡数量会随着导入更多页而变（30 → 60 …），
 *                        用比例才好保证每个称号都够得着，不会出现「要 90 关但只有 30 关」。
 *   desc 里的 {n} 会被替换成算出来的关卡数
 */

const HONORS = [
    // ---- 里程碑类：1 关 / 10% / 33% / 66% / 90% / 全通 ----
    // 比例而不是固定数字：当前 30 关时对应 1 / 3 / 10 / 20 / 27 / 30。
    {
        key: 'novice',
        emblem: '见',
        name: '见习搬运工',
        desc: '通关第 1 关，正式入行',
        metric: 'cleared',
        target: 1,
    },
    {
        key: 'skilled',
        emblem: '熟',
        name: '熟练搬运工',
        desc: '累计通关 {n} 关（总量的 10%）',
        metric: 'cleared',
        target: { ratio: 0.1 },
    },
    {
        key: 'senior',
        emblem: '高',
        name: '高级搬运工',
        desc: '累计通关 {n} 关（总量的三分之一）',
        metric: 'cleared',
        target: { ratio: 0.33 },
    },
    {
        key: 'chief',
        emblem: '首',
        name: '首席搬运工',
        desc: '累计通关 {n} 关（总量的三分之二）',
        metric: 'cleared',
        target: { ratio: 0.66 },
    },
    {
        key: 'veteran',
        emblem: '宗',
        name: '仓库宗师',
        desc: '累计通关 {n} 关（总量的 90%）',
        metric: 'cleared',
        target: { ratio: 0.9 },
    },
    {
        key: 'master',
        emblem: '尊',
        name: '推箱子大师',
        desc: '通关全部关卡',
        metric: 'cleared',
        target: 'total',
    },
    // ---- 技术类：看单关质量，和通关数量无关 ----
    {
        key: 'one-take',
        emblem: '一',
        name: '一次成型',
        desc: '有一关全程不用撤销就通关',
        metric: 'noUndoClears',
        target: 1,
    },
    {
        key: 'calculator',
        emblem: '精',
        name: '精算师',
        desc: '有一关走出最优步数',
        metric: 'perfectCount',
        target: 1,
    },
    {
        key: 'flawless',
        emblem: '完',
        name: '完美主义',
        desc: '{n} 关走出最优步数（有步数可比的关卡里的 30%）',
        metric: 'perfectCount',
        target: { ratio: 0.3 },
    },
];

/**
 * 把进度压成称号判定需要的几个计数。
 * 注意 cleared 直接用 levels 的键数量，不依赖 progress.unlocked：
 * 测试模式下可以跳关通关，unlocked 会失真，而通关记录本身是准的。
 *
 * 但有一个前提必须守住：只统计「当前关卡集里真实存在的关号」。
 * 生产版从 190 关收缩到 150 关后，老存档里 151~190 的记录还在缓存里，
 * 不过滤的话首页会显示「已通关 190 / 150」、称号进度也会虚高。
 * 这里只做读取过滤、不删除缓存：以后若重新放开关卡，这些记录会自动复活。
 * @param {object} progress loadProgress() 的返回值
 * @param {number} total 关卡总数
 */
function summarize(progress, total) {
    const levels = (progress && progress.levels) || {};
    const keys = Object.keys(levels);
    let cleared = 0;
    let perfectCount = 0;
    let noUndoClears = 0;
    keys.forEach((key) => {
        const id = Number(key);
        // 关号必须是 1..total 的整数，其它（越界的旧记录、被手改的脏键）一律跳过
        if (!isFinite(id) || id < 1 || id > total || Math.floor(id) !== id) {
            return;
        }
        const record = levels[key];
        cleared += 1;
        if (record.perfect) {
            perfectCount += 1;
        }
        if (record.noUndo) {
            noUndoClears += 1;
        }
    });
    return {
        total,
        cleared,
        perfectCount,
        noUndoClears,
        // remain 只用于展示「还差几关」，不做判定
        remain: Math.max(0, total - cleared),
        unlocked: Math.min((progress && progress.unlocked) || 1, total),
    };
}

/**
 * 逐个称号算当前进度 / 是否解锁。
 * current 用 min(current, target) 截断，是为了让进度文案停在 30/30 而不是 47/30。
 * @returns {Array<{key,name,desc,emblem,unlocked,current,target,progressText}>}
 */
/**
 * 把称号定义里的 target 换算成具体关数。
 * 比例写法至少给 1，避免关卡总数很小的时候算出 0，导致称号一进游戏就白送。
 */
function resolveTarget(target, total, metric) {
    if (target === 'total') {
        return total;
    }
    if (target && typeof target === 'object' && target.ratio) {
        // 「最优步数」类的比例按可评级的关卡数算，其余按总关数算
        const base = metric === 'perfectCount' ? RATED_COUNT : total;
        return Math.max(1, Math.round(base * target.ratio));
    }
    return Number(target) || 1;
}

/**
 * 逐个称号算当前进度 / 是否解锁。
 * current 用 min(current, target) 截断，是为了让进度文案停在 30/30 而不是 47/30。
 * @returns {Array<{key,name,desc,emblem,unlocked,current,target,progressText}>}
 */
function evaluate(progress, total) {
    const summary = summarize(progress, total);
    return HONORS.map((honor) => {
        const target = resolveTarget(honor.target, total, honor.metric);
        const current = Math.min(summary[honor.metric] || 0, target);
        return {
            key: honor.key,
            emblem: honor.emblem,
            name: honor.name,
            // desc 里的 {n} 换成实际关数，改关卡数量时文案自动跟着变
            desc: String(honor.desc).replace('{n}', String(target)),
            unlocked: current >= target,
            current,
            target,
            progressText: current + '/' + target,
        };
    });
}

export { HONORS, summarize, evaluate };
