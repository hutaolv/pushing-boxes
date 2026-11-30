/**
 * 荣誉称号：全部由本地进度推导，不写死在存档里。
 * 这样即使缓存被清、或者以后调整关卡数量，称号判断依然一致。
 *
 * 每一项的结构：
 *   metric 取值来源：cleared（通关数）/ noUndoClears（无撤销通关数）/ perfectCount（最优步数通关数）
 *   target 阈值，数字表示固定门槛；字符串 'total' 表示「关卡总数」，用于最后一档
 */

const HONORS = [
    // ---- 里程碑类：按累计通关数解锁（1 / 10 / 30 / 60 / 90 / 全通）----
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
        desc: '累计通关 10 关',
        metric: 'cleared',
        target: 10,
    },
    {
        key: 'senior',
        emblem: '高',
        name: '高级搬运工',
        desc: '累计通关 30 关',
        metric: 'cleared',
        target: 30,
    },
    {
        key: 'chief',
        emblem: '首',
        name: '首席搬运工',
        desc: '累计通关 60 关',
        metric: 'cleared',
        target: 60,
    },
    {
        key: 'veteran',
        emblem: '宗',
        name: '仓库宗师',
        desc: '累计通关 90 关',
        metric: 'cleared',
        target: 90,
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
        desc: '30 关走出最优步数',
        metric: 'perfectCount',
        target: 30,
    },
];

/**
 * 把进度压成称号判定需要的几个计数。
 * 注意 cleared 直接用 levels 的键数量，不依赖 progress.unlocked：
 * 测试模式下可以跳关通关，unlocked 会失真，而通关记录本身是准的。
 * @param {object} progress loadProgress() 的返回值
 * @param {number} total 关卡总数
 */
function summarize(progress, total) {
    const levels = (progress && progress.levels) || {};
    const keys = Object.keys(levels);
    let perfectCount = 0;
    let noUndoClears = 0;
    keys.forEach((key) => {
        const record = levels[key];
        if (record.perfect) {
            perfectCount += 1;
        }
        if (record.noUndo) {
            noUndoClears += 1;
        }
    });
    const cleared = keys.length;
    return {
        total,
        cleared,
        perfectCount,
        noUndoClears,
        // remain 只用于展示「还差几关」，不做判定
        remain: Math.max(0, total - cleared),
        unlocked: (progress && progress.unlocked) || 1,
    };
}

/**
 * 逐个称号算当前进度 / 是否解锁。
 * current 用 min(current, target) 截断，是为了让进度文案停在 30/30 而不是 47/30。
 * @returns {Array<{key,name,desc,emblem,unlocked,current,target,progressText}>}
 */
function evaluate(progress, total) {
    const summary = summarize(progress, total);
    return HONORS.map((honor) => {
        const target = honor.target === 'total' ? total : honor.target;
        const current = Math.min(summary[honor.metric] || 0, target);
        return {
            key: honor.key,
            emblem: honor.emblem,
            name: honor.name,
            desc: honor.desc,
            unlocked: current >= target,
            current,
            target,
            progressText: current + '/' + target,
        };
    });
}

export { HONORS, summarize, evaluate };
