/**
 * 全局配置开关
 * ------------------------------------------------------------------
 * 这里只放「影响玩法规则 / 界面展示」的开关，页面和工具函数统一从这里读取，
 * 避免把 true / false 这类魔法值散落在各个页面里，将来要改只需动这一个文件。
 */

const APP_CONFIG = {
    /**
     * 关卡解锁策略（默认 true）
     * true  ：正式玩法。必须通关前一关，才会解锁下一关，选关页锁住的关卡点不进去。
     * false ：测试模式。忽略通关进度，99 关全部直接可玩，方便验收后面的关卡内容
     *         和难度曲线，不用从头一关一关推。
     */
    strictUnlock: true,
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
