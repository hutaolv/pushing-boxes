/**
 * 全局配置开关
 * ------------------------------------------------------------------
 * 这里只放「影响玩法规则 / 界面展示」的开关，页面和工具函数统一从这里读取，
 * 避免把 true / false 这类魔法值散落在各个页面里，将来要改只需动这一个文件。
 *
 * 注意：**关卡开放数量不在这里**。关卡数是数据层面的量（决定 level-data.prod.js
 * 导出多少关），由 src/utils/level-config.js 的 OPEN_LEVELS 控制，改那个文件。
 */

import { PROFILE } from '@level-data';

/**
 * 构建期注入的解锁策略（'strict' / 'open'），由 vite.config.js 的 define 在编译时
 * 替换成字符串字面量 —— 小程序运行时读不到 process.env，只能靠编译期确定。
 * typeof 兜底：若有脚本绕过 vite 直接 import 本文件（如 node 里跑校验），
 * 该标识符不存在，退回空串，最终按 profile 的默认规则走，不会报错。
 * @type {'strict' | 'open' | ''}
 */
const UNLOCK_MODE = typeof __APP_UNLOCK_MODE__ === 'string' ? __APP_UNLOCK_MODE__ : '';

const APP_CONFIG = {
    /**
     * 关卡解锁策略，优先级从高到低：
     * 1. 构建时显式指定（npm run dev/build:mp-weixin:open 或 uni-profile 传 --strict / --open）
     *    - 'open'   → false，全部关卡直接可玩；生产 150 关数据也能这样打，用于验收
     *    - 'strict' → true，即使打的是测试数据也强制按顺序通关
     * 2. 未指定时跟随数据 profile：
     *    生产包（PROFILE = 'prod'）→ true，正式玩法，必须通关前一关；
     *    测试包（PROFILE = 'test'）→ false，方便验收后面几百关的难度曲线。
     * 想彻底写死某种行为，直接把下面这行换成 true / false 即可。
     */
    strictUnlock:
        UNLOCK_MODE === 'strict' ? true : UNLOCK_MODE === 'open' ? false : PROFILE === 'prod',
};

/**
 * 当前是否启用「必须按顺序通关」的解锁规则。
 * 只把严格的 false 当成关闭，配置漏写或写成其它值都退回默认的正式玩法。
 * @returns {boolean}
 */
function isStrictUnlock() {
    return APP_CONFIG.strictUnlock !== false;
}

/**
 * 判断某一关是否处于锁定（不可进入）状态。
 * @param {number} levelId 关卡序号，从 1 开始
 * @param {number} unlocked 进度里记录的已解锁上限（progress.unlocked）
 * @returns {boolean} true = 锁定不可进入；false = 可以玩
 */
function isLevelLocked(levelId, unlocked) {
    // 测试模式：全部开放，任何关卡都不锁。
    if (!isStrictUnlock()) {
        return false;
    }
    // 正式模式：进度异常时按「只解锁第 1 关」处理，避免因为脏数据把关卡全放开。
    const limit = Number(unlocked) > 0 ? Number(unlocked) : 1;
    return Number(levelId) > limit;
}

export { APP_CONFIG, isStrictUnlock, isLevelLocked };
