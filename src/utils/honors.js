import { LEVELS } from '@level-data';

// 能算出步数的关卡数（par > 0）。后段大关卡算不出最优，也就拿不到「最优步数」，
// 所以「完美主义」这类称号只能按这个基数算比例，按总关数算会永远达不成。
const RATED_COUNT = Math.max(1, LEVELS.filter((lv) => lv.par > 0).length);

// 「长关卡」的最优步数门槛。当前 150 关里有 9 关超过 200 步（最长的一关 290 步）。
// 用固定阈值而不是「当前最长的那一关」：后者会随关卡集变化而漂移，
// 玩家已经拿到的称号可能因为换了关卡数据就消失，体验上像掉档。
const LONG_PAR = 200;

// 「大件」的箱子数门槛。当前关卡集里 >= 9 箱的只有 3 关（9 / 9 / 12 箱）。
const BIG_BOXES = 9;

// 这两组关号在模块加载时算一次，summarize 每次只做集合查找，不用反复遍历全量关卡
const BIG_IDS = LEVELS.filter((lv) => lv.boxes >= BIG_BOXES).map((lv) => String(lv.id));
const LONG_IDS = LEVELS.filter((lv) => lv.par >= LONG_PAR).map((lv) => String(lv.id));

/**
 * 称号分组。称号墙按这个顺序渲染，每组一个可折叠的组头。
 * 顺序有意从「数量」走到「质量」再走到「趣味」，玩家扫一眼就知道墙上还有哪些维度没碰。
 */
const GROUPS = [
    { id: 'milestone', name: '里程碑', hint: '过关数量' },
    { id: 'precision', name: '精度', hint: '走出最优步数' },
    { id: 'restraint', name: '克制', hint: '全程不撤销' },
    { id: 'efficiency', name: '效率', hint: '少走冤枉路' },
    { id: 'discipline', name: '自律', hint: '不借宗师之力' },
    { id: 'challenge', name: '挑战', hint: '硬关卡与连击' },
    { id: 'fun', name: '趣味', hint: '收集与坚持' },
    { id: 'hidden', name: '隐藏', hint: '集齐之后揭晓' },
];

/**
 * 荣誉称号：全部由本地进度推导，不写死在存档里。
 * 这样即使缓存被清、或者以后调整关卡数量，称号判断依然一致。
 *
 * 每一项的结构：
 *   group  分组 id，见 GROUPS
 *   tier   徽章档次：bronze / silver / gold / hidden，只影响配色，不参与判定
 *   metric 取值来源，见 summarize() 的返回值；配合 target 使用
 *   target 阈值。三种写法：
 *           数字      —— 固定门槛（第 1 关、无撤销这类不讲比例的）
 *           'total'   —— 关卡总数，用于最后一档
 *           { ratio } —— 按关卡总数取比例，四舍五入且至少 1。
 *                        关卡数量会随着导入更多页而变（150 → 190 …），
 *                        用比例才好保证每个称号都够得着，不会出现「要 90 关但只有 30 关」。
 *   calc   可选。复合条件（「通关 75 关且没用过宗师」这类）没法用一个数字表达，
 *          用 calc(summary, total) 直接返回 { current, target, ok }。
 *          ok 可以比 current >= target 更严，比如「进度条按通关数走，但还必须零代劳」。
 *   desc 里的 {n} 会被替换成算出来的门槛
 */

const HONORS = [
    // ---------------- 里程碑：过关数量 ----------------
    {
        key: 'novice',
        emblem: '见',
        name: '见习搬运工',
        group: 'milestone',
        tier: 'bronze',
        desc: '通关第 1 关，正式入行',
        metric: 'cleared',
        target: 1,
    },
    {
        key: 'skilled',
        emblem: '熟',
        name: '熟练搬运工',
        group: 'milestone',
        tier: 'bronze',
        desc: '累计通关 {n} 关（总量的 10%）',
        metric: 'cleared',
        target: { ratio: 0.1 },
    },
    {
        key: 'senior',
        emblem: '高',
        name: '高级搬运工',
        group: 'milestone',
        tier: 'silver',
        desc: '累计通关 {n} 关（总量的三分之一）',
        metric: 'cleared',
        target: { ratio: 0.33 },
    },
    {
        // 补在 33% 与 66% 之间：原来这中间 50 关完全没有反馈
        key: 'halfway',
        emblem: '半',
        name: '半程旅人',
        group: 'milestone',
        tier: 'silver',
        desc: '累计通关 {n} 关（刚好一半）',
        metric: 'cleared',
        target: { ratio: 0.5 },
    },
    {
        key: 'chief',
        emblem: '首',
        name: '首席搬运工',
        group: 'milestone',
        tier: 'gold',
        desc: '累计通关 {n} 关（总量的三分之二）',
        metric: 'cleared',
        target: { ratio: 0.66 },
    },
    {
        key: 'veteran',
        emblem: '宗',
        name: '仓库宗师',
        group: 'milestone',
        tier: 'gold',
        desc: '累计通关 {n} 关（总量的 90%）',
        metric: 'cleared',
        target: { ratio: 0.9 },
    },
    {
        key: 'master',
        emblem: '尊',
        name: '推箱子大师',
        group: 'milestone',
        tier: 'gold',
        desc: '通关全部关卡',
        metric: 'cleared',
        target: 'total',
    },

    // ---------------- 精度：最优步数 ----------------
    {
        key: 'calculator',
        emblem: '精',
        name: '精算师',
        group: 'precision',
        tier: 'bronze',
        desc: '有一关走出最优步数',
        metric: 'perfectCount',
        target: 1,
    },
    {
        key: 'flawless',
        emblem: '完',
        name: '完美主义',
        group: 'precision',
        tier: 'silver',
        desc: '{n} 关走出最优步数（有步数可比的关卡里的 30%）',
        metric: 'perfectCount',
        target: { ratio: 0.3 },
    },
    {
        key: 'precise',
        emblem: '厘',
        name: '毫厘必争',
        group: 'precision',
        tier: 'gold',
        desc: '{n} 关走出最优步数（60%），一步都不肯多走',
        metric: 'perfectCount',
        target: { ratio: 0.6 },
    },
    {
        key: 'exact',
        emblem: '差',
        name: '分毫不差',
        group: 'precision',
        tier: 'gold',
        desc: '{n} 关走出最优步数（90%），几乎每关都是最短解',
        metric: 'perfectCount',
        target: { ratio: 0.9 },
    },

    // ---------------- 克制：不撤销 ----------------
    {
        key: 'one-take',
        emblem: '一',
        name: '一次成型',
        group: 'restraint',
        tier: 'bronze',
        desc: '有一关全程不用撤销就通关',
        metric: 'noUndoClears',
        target: 1,
    },
    {
        key: 'flowing',
        emblem: '云',
        name: '行云流水',
        group: 'restraint',
        tier: 'silver',
        desc: '{n} 关全程不撤销（总量的 30%）',
        metric: 'noUndoClears',
        target: { ratio: 0.3 },
    },
    {
        key: 'traceless',
        emblem: '痕',
        name: '秋水无痕',
        group: 'restraint',
        tier: 'gold',
        desc: '全部 {n} 关都不曾撤销一次',
        metric: 'noUndoClears',
        target: 'total',
    },

    // ---------------- 效率：步数控制 ----------------
    {
        key: 'oneshot',
        emblem: '中',
        name: '一击必中',
        group: 'efficiency',
        tier: 'silver',
        desc: '有一关同时做到「最优步数」和「零撤销」',
        metric: 'oneShotCount',
        target: 1,
    },
    {
        key: 'efficient',
        emblem: '效',
        name: '效率至上',
        group: 'efficiency',
        tier: 'gold',
        // 进度条按「亲手通关数」走，但要全部亲手通关、且总步数压在最优点附近才点亮。
        // 为什么不用步数比做进度条：比值会随关卡推进上下跳，越打越“退步”，观感很怪。
        desc: '亲手通关全部关卡，且总步数不超过最优总和的 1.1 倍',
        calc: (s, total) => {
            const target = Math.max(1, total);
            const okAll = s.manualCount >= target;
            const okSteps = s.sumPar > 0 && s.sumSteps <= s.sumPar * 1.1;
            return {
                current: Math.min(s.manualCount, target),
                target,
                ok: okAll && okSteps,
            };
        },
    },

    // ---------------- 自律：不碰宗师 ----------------
    {
        key: 'selfmade',
        emblem: '自',
        name: '自力更生',
        group: 'discipline',
        tier: 'gold',
        // 进度条照常按通关数走，方便玩家看到还差多少；只要用过一次宗师，ok 就为假，
        // 描述里写明了原因，玩家不至于以为是进度条坏了
        desc: '通关 {n} 关，且一次都没用过宗师',
        calc: (s, total) => {
            const target = Math.max(1, Math.round(total * 0.5));
            return {
                current: Math.min(s.cleared, target),
                target,
                ok: s.cleared >= target && s.assistedCount === 0,
            };
        },
    },
    {
        key: 'clean',
        emblem: '白',
        name: '清白之身',
        group: 'discipline',
        tier: 'gold',
        desc: '通关全部关卡，且从未让宗师代劳',
        calc: (s, total) => {
            const target = Math.max(1, total);
            return {
                current: Math.min(s.cleared, target),
                target,
                ok: s.cleared >= target && s.assistedCount === 0,
            };
        },
    },

    // ---------------- 挑战：硬关卡与连击 ----------------
    {
        // 长关卡的通关本身就是一道坎：这 9 关最优都要 200 步以上，属于中后段的大工程
        key: 'longhaul',
        emblem: '进',
        name: '知难而进',
        group: 'challenge',
        tier: 'silver',
        desc: '通关 {n} 关「最优步数 200 以上」的长关卡',
        metric: 'longCleared',
        target: 3,
    },
    {
        // 连续段按关号顺序判定：中间只要断一关（没通关、或用了撤销），连击就重新开始。
        // 和「行云流水」的区别是那个看累计数量，这个看一口气。
        key: 'streak',
        emblem: '成',
        name: '一气呵成',
        group: 'challenge',
        tier: 'gold',
        desc: '连续 {n} 关全部零撤销通关',
        metric: 'noUndoStreak',
        target: 10,
    },

    // ---------------- 趣味：收集与坚持 ----------------
    {
        key: 'heavy',
        emblem: '重',
        name: '大件搬运',
        group: 'fun',
        tier: 'silver',
        desc: '通关全部 {n} 关「9 箱以上」的大件关卡',
        calc: (s) => {
            const target = Math.max(1, s.bigBoxTotal);
            return {
                current: Math.min(s.bigBoxCleared, target),
                target,
                ok: s.bigBoxTotal > 0 && s.bigBoxCleared >= s.bigBoxTotal,
            };
        },
    },
    {
        key: 'repeat',
        emblem: '客',
        name: '回头客',
        group: 'fun',
        tier: 'silver',
        desc: '累计通关 {n} 次（同一关反复打也算）',
        metric: 'totalClears',
        target: 200,
    },
    {
        // 有意做成「奖励用道具」的逆向成就：别的称号都在夸不用宗师，这枚给用过的人一次认可，
        // 顺带把宗师和称号墙串起来，让玩家愿意试一次代推
        key: 'borrow',
        emblem: '借',
        name: '借东风',
        group: 'fun',
        tier: 'bronze',
        desc: '让宗师代劳通关 {n} 关',
        metric: 'assistedCount',
        target: 10,
    },
    {
        key: 'checkin',
        emblem: '签',
        name: '签到不辍',
        group: 'fun',
        tier: 'silver',
        desc: '累计签到 {n} 天',
        metric: 'checkIns',
        target: 7,
    },

    // ---------------- 隐藏 ----------------
    {
        key: 'endgame',
        emblem: '尽',
        name: '墙的尽头',
        group: 'hidden',
        tier: 'hidden',
        desc: '集齐其它称号中的 {n} 枚后揭晓',
        // 判定在 evaluate() 里做：必须等其它项都算完才知道解锁了几个
        metric: 'cleared',
        target: 1,
    },
];

/**
 * 把进度压成称号判定需要的计数。
 * 注意 cleared 直接用 levels 的键数量，不依赖 progress.unlocked：
 * 测试模式下可以跳关通关，unlocked 会失真，而通关记录本身是准的。
 *
 * 但有一个前提必须守住：只统计「当前关卡集里真实存在的关号」。
 * 生产版从 190 关收缩到 150 关后，老存档里 151~190 的记录还在缓存里，
 * 不过滤的话首页会显示「已通关 190 / 150」、称号进度也会虚高。
 * 这里只做读取过滤、不删除缓存：以后若重新放开关卡，这些记录会自动复活。
 *
 * @param {object} progress loadProgress() 的返回值
 * @param {number} total 关卡总数
 * @param {{checkIns?:number}} extra 不属于 progress 的统计量（签到天数来自 pouch-store）
 */
function summarize(progress, total, extra) {
    const levels = (progress && progress.levels) || {};
    const keys = Object.keys(levels);
    let cleared = 0;
    let perfectCount = 0;
    let noUndoClears = 0;
    let oneShotCount = 0;
    let totalClears = 0;
    let assistedCount = 0;
    let manualCount = 0;
    let sumSteps = 0;
    let sumPar = 0;
    const done = {};

    keys.forEach((key) => {
        const id = Number(key);
        // 关号必须是 1..total 的整数，其它（越界的旧记录、被手改的脏键）一律跳过
        if (!isFinite(id) || id < 1 || id > total || Math.floor(id) !== id) {
            return;
        }
        const record = levels[key] || {};
        cleared += 1;
        done[String(id)] = true;
        // clears 缺省按 1 算：老存档里可能有没写 clears 的记录，不能让它把累计次数拖成 0
        totalClears += Math.max(1, Number(record.clears) || 1);
        if (record.perfect) {
            perfectCount += 1;
        }
        if (record.noUndo) {
            noUndoClears += 1;
        }
        // 「一击必中」要求同一关两个条件同时成立，不能拿两个总数去拼
        if (record.perfect && record.noUndo) {
            oneShotCount += 1;
        }
        if (record.assisted) {
            assistedCount += 1;
        }
        const best = Number(record.bestSteps) || 0;
        const par = Number(record.par) || 0;
        // 只统计亲手成绩：宗师代劳那几关 bestSteps 为 0，混进来会让「效率至上」白捡便宜
        if (best > 0) {
            manualCount += 1;
            sumSteps += best;
            if (par > 0) {
                sumPar += par;
            }
        }
    });

    // 最长「连续零撤销」段：按关号从 1 扫到 total，断了就重新计数。
    // 未通关的关也算断点——不能跳过缺口把 1~5 和 11~15 拼成 10 连。
    let run = 0;
    let noUndoStreak = 0;
    for (let id = 1; id <= total; id += 1) {
        const record = levels[String(id)];
        if (record && record.noUndo) {
            run += 1;
            if (run > noUndoStreak) {
                noUndoStreak = run;
            }
        } else {
            run = 0;
        }
    }

    let bigBoxCleared = 0;
    BIG_IDS.forEach((id) => {
        if (done[id]) {
            bigBoxCleared += 1;
        }
    });
    let longCleared = 0;
    LONG_IDS.forEach((id) => {
        if (done[id]) {
            longCleared += 1;
        }
    });

    return {
        total,
        cleared,
        perfectCount,
        noUndoClears,
        oneShotCount,
        totalClears,
        assistedCount,
        manualCount,
        sumSteps,
        sumPar,
        noUndoStreak,
        bigBoxCleared,
        bigBoxTotal: BIG_IDS.length,
        longCleared,
        longTotal: LONG_IDS.length,
        checkIns: Math.max(0, Number(extra && extra.checkIns) || 0),
        // remain 只用于展示「还差几关」，不做判定
        remain: Math.max(0, total - cleared),
        unlocked: Math.min((progress && progress.unlocked) || 1, total),
    };
}

/**
 * 把称号定义里的 target 换算成具体关数。
 * 比例写法至少给 1，避免关卡总数很小的时候算出 0，导致称号一进游戏就白送。
 */
function resolveTarget(target, total, metric) {
    if (target === 'total') {
        return Math.max(1, total);
    }
    if (target && typeof target === 'object' && target.ratio) {
        // 「最优步数」类的比例按可评级的关卡数算，其余按总关数算
        const base = metric === 'perfectCount' ? RATED_COUNT : total;
        return Math.max(1, Math.round(base * target.ratio));
    }
    return Math.max(1, Number(target) || 1);
}

/**
 * 把一个称号换算成 current / target / ok。
 * calc 类自己给 ok（可能比 current >= target 更严），普通类直接比大小。
 */
function measure(honor, summary, total) {
    if (typeof honor.calc === 'function') {
        const result = honor.calc(summary, total) || {};
        const target = Math.max(1, Number(result.target) || 1);
        const current = Math.max(0, Math.min(Number(result.current) || 0, target));
        return {
            current,
            target,
            ok: result.ok === undefined ? current >= target : Boolean(result.ok),
        };
    }
    const target = resolveTarget(honor.target, total, honor.metric);
    const current = Math.max(0, Math.min(Number(summary[honor.metric]) || 0, target));
    return { current, target, ok: current >= target };
}

/**
 * 逐个称号算当前进度 / 是否解锁。
 * current 用 min(current, target) 截断，是为了让进度文案停在 30/30 而不是 47/30。
 *
 * 隐藏称号要最后算：它依赖「其它称号解锁了几个」，所以先跑一遍普通项，
 * 再回填隐藏项的 current / target。
 *
 * @param {object} progress loadProgress() 的返回值
 * @param {number} total 关卡总数
 * @param {{checkIns?:number}} extra 额外统计量
 * @returns {Array<{key,name,desc,emblem,group,tier,unlocked,current,target,progressText,percent,masked}>}
 */
function evaluate(progress, total, extra) {
    const summary = summarize(progress, total, extra);
    const measured = HONORS.map((honor) => ({
        honor,
        ...measure(honor, summary, total),
    }));

    const normal = measured.filter((item) => item.honor.group !== 'hidden');
    const normalDone = normal.filter((item) => item.ok).length;
    const normalTotal = normal.length;

    return measured.map((item) => {
        const honor = item.honor;
        let current = item.current;
        let target = item.target;
        let unlocked = item.ok;
        if (honor.group === 'hidden') {
            // 留 2 枚余量，而不是要求 24/24：
            // 「借东风」要代劳 10 关、「清白之身」要求从未代劳，这两枚天然互斥，
            // 按「全部集齐」判定的话，这堵墙会永远差两格，隐藏称号谁也拿不到。
            target = Math.max(1, normalTotal - 2);
            current = Math.min(normalDone, target);
            unlocked = normalDone >= target;
        }
        // 未解锁的隐藏称号连名字都不露，进度条改成「已集齐几枚」的线索
        const masked = honor.group === 'hidden' && !unlocked;
        return {
            key: honor.key,
            emblem: masked ? '?' : honor.emblem,
            name: masked ? '？？？' : honor.name,
            group: honor.group,
            tier: honor.tier,
            // desc 里的 {n} 换成实际门槛，改关卡数量时文案自动跟着变
            desc: masked
                ? '集齐其它 ' + target + ' 枚称号后揭晓'
                : String(honor.desc).replace('{n}', String(target)),
            unlocked,
            hidden: honor.group === 'hidden',
            masked,
            current,
            target,
            progressText: current + '/' + target,
            // 进度条百分比在这里算好，页面直接绑，不再各自重复一遍除法
            percent: unlocked ? 100 : Math.min(100, Math.round((current / target) * 100)),
        };
    });
}

export { HONORS, GROUPS, summarize, evaluate };
