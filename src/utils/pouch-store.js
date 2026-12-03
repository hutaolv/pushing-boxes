/**
 * 宗师库存：卡关代推道具「宗师」的存量与发放
 * ------------------------------------------------------------------
 * 规则（按产品定义，改动请同步 README「宗师」一节）：
 *   1. 每天可**手动签到**领取 1 次「宗师出手」机会，**当天不领不用就作废**，不累积；
 *   2. 某关**首次**拿到 S 评价，永久 +1；
 *   3. 累计通关数每跨过 10 的倍数，永久 +1；
 *   4. 调试构建（测试版 / open 构建）不限次数，方便验收关卡。
 *
 * 为什么把「当日」和「永久」分开存：
 *   规则 1 要求「不用就过期」，如果混成一个数字，就必须每天写一次盘去扣减；
 *   而拆成 daily + dailyDate 之后，过期只是一次日期比较——读的时候发现
 *   dailyDate 不是今天，当日额度自然为 0，不需要定时任务，也不会漏扣。
 *
 * 为什么和 progress 分开存在另一个 key：
 *   存档结构（progress-store.js）里的 levels 是按关卡号记录的，宗师库存属于玩家级数据，
 *   塞进去会让 normalize 多一层特判；分 key 存，两边互不影响，清一个不会带崩另一个。
 */

import { PROFILE } from '@level-data';
// 带 .js 后缀：Vite 能省，但 tools/ 下的校验脚本用原生 node 跑本模块时不省，
// 省了会 ERR_MODULE_NOT_FOUND（和 level-data.prod.js 里 OPEN_LEVELS 的处理一致）
import { isStrictUnlock } from './app-config.js';

// v1：宗师首次上线；profile 后缀同 progress-store，生产/测试两套数据互不串档。
// 键名沿用 pouch 而不是 zongshi：改名只是界面文案，存档键一变，玩家已经攒到的次数就全清零了
const STORAGE_KEY = 'sokoban:pouch:v1:' + PROFILE;

// 「每通关 10 关奖励 1 个」的步长。写成常量而不是散落的 10，
// 以后调成 5 关一个只改这里
const CLEAR_MILESTONE = 10;

// 每日签到赠送的数量。当前是 1 个/天；留成常量是为了以后能改成「周末 2 个」这类规则
const DAILY_GRANT = 1;

function createEmpty() {
    return {
        permanent: 0,
        daily: 0,
        dailyDate: '',
        // 已经发过「首次 S」奖励的关卡号集合，防止同一关反复刷 S 白嫖宗师
        sAwarded: {},
        // 已经结算过多少轮「每 10 关」奖励。存次数而不是通关数：
        // 通关数从 progress 实时算，这里只记「发到第几档了」，避免重复发放
        milestonePaid: 0,
        // 累计签到天数，只增不减（同一天重复点不会再加，checkIn 里已挡住）。
        // 称号「签到不辍」要用它，而 progress 里没有这个维度，所以只能存在宗师档里。
        // 老存档没有这个字段时 normalize 兜底为 0，不需要迁移。
        totalCheckIns: 0,
    };
}

/** 本地日期键 'YYYY-MM-DD'。用本地时区而不是 UTC：玩家的「今天」是他手机上的今天 */
function todayKey() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
}

function normalize(raw) {
    const state = createEmpty();
    if (!raw || typeof raw !== 'object') {
        return state;
    }
    const num = (v) => (isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
    state.permanent = num(raw.permanent);
    state.daily = num(raw.daily);
    state.dailyDate = typeof raw.dailyDate === 'string' ? raw.dailyDate : '';
    state.milestonePaid = num(raw.milestonePaid);
    state.totalCheckIns = num(raw.totalCheckIns);
    if (raw.sAwarded && typeof raw.sAwarded === 'object') {
        Object.keys(raw.sAwarded).forEach((k) => {
            if (raw.sAwarded[k]) {
                state.sAwarded[k] = true;
            }
        });
    }
    return state;
}

function load() {
    try {
        return normalize(uni.getStorageSync(STORAGE_KEY));
    } catch (error) {
        return createEmpty();
    }
}

function save(state) {
    try {
        uni.setStorageSync(STORAGE_KEY, state);
        return true;
    } catch (error) {
        return false;
    }
}

/**
 * 调试构建是否不限次数。
 * 判据与解锁策略共用一套逻辑：测试版（PROFILE=test）或显式 --open 构建，
 * 都是「用来验收关卡」的包，这时候还限制次数会妨碍测试。
 * 正式生产包（prod + strict）严格按规则扣。
 * @returns {boolean}
 */
function isUnlimited() {
    return PROFILE !== 'prod' || !isStrictUnlock();
}

/** 当日宗师是否还有效（跨天即作废，不写盘，纯读时判断） */
function dailyValid(state) {
    return state.dailyDate === todayKey() ? state.daily : 0;
}

/**
 * 一次性取回库存明细，供界面区分「当日次数」和「永久次数」。
 * 为什么要拆开返回：界面上要提示「今天不用就作废」，只给一个总数说不清
 * 哪一份会过期——玩家只看到「共 3 次」，就不知道其中 1 次今晚会没。
 * @returns {{unlimited:boolean, checked:boolean, daily:number, permanent:number, total:number}}
 */
function status() {
    if (isUnlimited()) {
        return { unlimited: true, checked: false, daily: 0, permanent: 0, total: Infinity };
    }
    const state = load();
    const daily = dailyValid(state);
    return {
        unlimited: false,
        checked: state.dailyDate === todayKey(),
        daily,
        permanent: state.permanent,
        total: state.permanent + daily,
    };
}

/**
 * 当前可用数量。
 * 不限次数时返回 Infinity，调用方据此显示「不限」而不是数字。
 * @returns {number}
 */
function available() {
    if (isUnlimited()) {
        return Infinity;
    }
    const state = load();
    return state.permanent + dailyValid(state);
}

/**
 * 今天是否已经签到过。
 * 签到是**手动**动作：dailyDate 只有在玩家点了签到之后才会写成今天，
 * 所以这个判断同时也是「还能不能再领」的答案，首页据此切换按钮状态。
 * @returns {boolean}
 */
function checkedToday() {
    return load().dailyDate === todayKey();
}

/**
 * 累计签到天数，只给称号判定用（「签到不辍」）。
 * 单独开一个函数而不是让 honors 直接读存档：归档字段怎么变都收在这里，
 * 称号那边只依赖一个数字，不用知道 pouch 档的内部结构。
 * @returns {number}
 */
function checkInTotal() {
    return load().totalCheckIns;
}

/**
 * 每日签到：显式领取当天的那 1 次宗师。
 *
 * 与旧的 claimDaily 的区别：**不再自动发放**。旧实现会在进对局页 / 切回前台时静默补上，
 * 玩家既没有感知（次数凭空多了 1），也失去了「今天回来看一眼」的理由；
 * 现在只有点签到才会写盘，dailyDate 也只在那一刻更新。
 *
 * @returns {{ok:boolean, reason:string, granted:number, total:number}}
 *   ok=false 时 reason 说明原因：'done' = 今天已签到，'unlimited' = 调试构建不限次数
 */
function checkIn() {
    if (isUnlimited()) {
        return { ok: false, reason: 'unlimited', granted: 0, total: Infinity };
    }
    const state = load();
    const today = todayKey();
    if (state.dailyDate === today) {
        // 今天已签到。注意这里**不能**把 daily 补回 DAILY_GRANT：
        // 签到领的那一份可能已经被用掉了，补回来等于无限刷
        return { ok: false, reason: 'done', granted: 0, total: state.permanent + state.daily };
    }
    // 跨天（或首次）：旧的当日额度直接覆盖——没领 / 没用的都作废，换成今天的这一份
    state.daily = DAILY_GRANT;
    state.dailyDate = today;
    // 签到天数只在「真正发出去」这一支里加，已签到的分支提前 return 了，不会重复计数。
    // 这个数只用于称号统计，不影响库存
    state.totalCheckIns += 1;
    save(state);
    return { ok: true, reason: '', granted: DAILY_GRANT, total: state.permanent + state.daily };
}

/**
 * 消耗一个宗师。
 * 先扣当日额度、再扣永久额度：当日那个今天不用也会归零，先用它是玩家的最优解，
 * 顺序反过来会让「有永久、也有即将过期的当日」的玩家白亏一个。
 * @returns {boolean} true = 扣成功（可以开始自动推演）；false = 库存不足
 */
function consume() {
    if (isUnlimited()) {
        return true;
    }
    const state = load();
    if (dailyValid(state) > 0) {
        state.daily -= 1;
        // dailyDate 保持今天，避免被误判成「跨天」而重新发一个
        save(state);
        return true;
    }
    if (state.permanent > 0) {
        state.permanent -= 1;
        save(state);
        return true;
    }
    return false;
}

/**
 * 通关后结算奖励。两个渠道都在这里发，页面只需要调一次。
 * @param {number} levelId 本次通关的关卡号
 * @param {boolean} gotS 本次是否拿到 S 评价（代劳的调用方必须传 false）
 * @param {number} clearedCount 通关后的累计通关数（progress 里 levels 的条数）
 * @param {boolean} assisted 本次是否由宗师代劳
 * @returns {{granted:number, reasons:string[]}} 本次发放数量与来源，用于弹窗提示
 */
function rewardOnClear(levelId, gotS, clearedCount, assisted) {
    const state = load();
    const reasons = [];
    let granted = 0;
    const key = String(levelId);

    // 代劳过的关卡，直接作废它的「首次 S」名额。
    // sAwarded 的语义因此是「这关的 S 奖励名额已用掉」，而不是「已经发过奖」。
    //
    // 为什么必须堵：宗师走的就是最优路线，玩家只要记住路线重玩一遍，几乎必然拿到 S。
    // 若不作废，就会形成「消耗 1 个代劳 → 重玩拿 S → 又补回 1 个」的闭环，
    // 库存永远不见底，等于无限代推。
    // 作废只影响「发不发宗师」：重玩拿 S 时评级 S、bestSteps、perfect 与相关称号照常生效。
    if (assisted) {
        state.sAwarded[key] = true;
    }

    // 渠道一：首次 S。按关卡号记账，同一关第二次拿 S 不再发
    if (gotS && !state.sAwarded[key]) {
        state.sAwarded[key] = true;
        granted += 1;
        reasons.push('首次最优');
    }

    // 渠道二：每 10 关一档。可能一次跨多档（补录旧存档时），所以用循环补齐
    const reached = Math.floor(Number(clearedCount) / CLEAR_MILESTONE);
    while (state.milestonePaid < reached) {
        state.milestonePaid += 1;
        granted += 1;
        reasons.push('通关 ' + state.milestonePaid * CLEAR_MILESTONE + ' 关');
    }

    // 代劳时 granted 恒为 0，但上面「作废名额」的修改必须落盘：
    // 只在 granted > 0 时 save，作废就只存在于内存里，下次读回来名额又是可用的
    if (granted > 0 || assisted) {
        state.permanent += granted;
        save(state);
    }
    return { granted, reasons };
}

export {
    STORAGE_KEY,
    CLEAR_MILESTONE,
    DAILY_GRANT,
    createEmpty,
    load,
    available,
    status,
    checkedToday,
    checkInTotal,
    checkIn,
    consume,
    rewardOnClear,
    isUnlimited,
};
