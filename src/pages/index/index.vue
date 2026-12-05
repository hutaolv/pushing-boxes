<template>
    <view class="page">
        <!-- 首屏标题区：砖墙压条是全局贴图 .tile-wall 复用的 -->
        <view class="hero">
            <view class="kicker">经典解谜 · 只能推，不能拉</view>
            <view class="title">一步一箱</view>
            <view class="brick-line tile-wall"></view>
            <view class="subtitle">把所有木箱推到目标点上，一步也别浪费。</view>
        </view>

        <!-- 图例：直接用棋盘同款贴图，让玩家进对局页前就知道每种元素长什么样 -->
        <view class="legend">
            <view class="legend-item">
                <view class="swatch swatch-wall tile-wall"></view>
                <text class="legend-text">砖墙</text>
            </view>
            <view class="legend-item">
                <view class="swatch swatch-floor tile-floor"></view>
                <text class="legend-text">石地</text>
            </view>
            <view class="legend-item">
                <view class="swatch">
                    <view class="swatch-crate tile-crate">
                        <view class="tile-crate-band"></view>
                    </view>
                </view>
                <text class="legend-text">木箱</text>
            </view>
            <view class="legend-item">
                <view class="swatch swatch-floor tile-floor">
                    <view class="tile-goal"></view>
                </view>
                <text class="legend-text">目标</text>
            </view>
        </view>

        <!-- 进度卡：通关数 + 主按钮。按钮文案由 JS 算好（从第 1 关 / 继续第 N 关 / 重温最后一关） -->
        <view class="progress-card panel">
            <view class="progress-head">
                <text class="progress-label">已通关</text>
                <text class="progress-value mono">{{ cleared }} <text class="progress-total">/ {{ total }}</text></text>
            </view>
            <view class="progress-track">
                <view class="progress-fill" :style="'width:' + percent + '%'"></view>
            </view>
            <view class="btn btn-primary" @tap="handleContinue">{{ continueLabel }}</view>
            <view v-if="allCleared" class="all-clear">全部通关 · 去称号墙看看</view>
        </view>

        <!-- 每日签到：宗师不再自动发放，必须玩家点一下才算领到。
             这样「当天不领就作废」才是一次玩家可见的取舍，也让首页每天有回来的理由。
             已签到时按钮置灰但仍可点——点一下给一句「明天再来」比彻底没反应更好懂。 -->
        <view class="checkin panel" :class="checkedToday ? 'is-done' : ''" @tap="handleCheckIn">
            <view class="checkin-left">
                <view class="checkin-title">每日签到<text class="checkin-badge mono">宗师 +1</text></view>
                <view class="checkin-desc">{{ checkInDesc }}</view>
            </view>
            <view class="checkin-btn" :class="checkedToday || pouchUnlimited ? 'is-off' : ''">
                {{ checkInLabel }}
            </view>
        </view>

        <!-- 两个入口：关卡选择 / 称号墙 -->
        <view class="entry-row">
            <view class="entry panel" @tap="handleLevels">
                <view class="entry-title">关卡选择</view>
                <view class="entry-desc">{{ total }} 个关卡待挑战</view>
                <view class="entry-arrow mono">→</view>
            </view>
            <view class="entry panel" @tap="handleHonors">
                <view class="entry-title">我的称号</view>
                <view class="entry-desc">已获得 {{ honorText }}</view>
                <view class="entry-arrow mono">→</view>
            </view>
        </view>

        <!-- 分享模块。
             button 必须带 open-type="share" 才能拉起微信转发面板（代码无法主动弹出），
             这个面板里好友与群聊是同一个列表，所以一个按钮覆盖两种目标。
             朋友圈无法用按钮触发，只能从右上角胶囊菜单进，这里补一行提示，
             否则玩家会以为「没有朋友圈入口」。 -->
        <view class="share-block">
            <button class="btn btn-ghost share-btn" open-type="share" @tap="markSharePending">
                分享给好友 / 群聊
            </button>
            <view class="share-reward" v-if="shareDesc">{{ shareDesc }}</view>
            <view class="share-tip" @tap="shareToTimeline">朋友圈：点右上角「···」→ 分享到朋友圈</view>
        </view>

        <!-- 规则说明：RULES 常量驱动，改文案只改数据不动模板 -->
        <view class="rules panel">
            <view class="rules-title">游戏规则</view>
            <view class="rule" v-for="(item, index) in rules" :key="item.key">
                <view class="rule-no mono">{{ index + 1 }}</view>
                <view class="rule-body">
                    <view class="rule-name">{{ item.title }}</view>
                    <view class="rule-text">{{ item.text }}</view>
                </view>
            </view>
        </view>
    </view>
</template>

<script>
import { LEVEL_COUNT } from '@level-data';
import { loadProgress, getLevelRecord } from '@/utils/progress-store';
import { summarize, evaluate } from '@/utils/honors';
// 首页的「继续」按钮在测试模式下不按解锁进度走，需要知道当前是不是测试模式
import { isStrictUnlock } from '@/utils/app-config';
// 分享文案与落地页统一在 share.js 里定义，四个页面共用同一套
import { shareMessage, shareTimeline } from '@/utils/share';
// 每日签到：宗师库存的读取与领取都在 pouch-store，首页只负责展示与触发
import {
    status as pouchStatus,
    checkIn as pouchCheckIn,
    checkInTotal as pouchCheckInTotal,
    isUnlimited as pouchIsUnlimited,
} from '@/utils/pouch-store';
// 首页的分享也能换次数：发的是「继续那一关」的重玩额度，撤销同时补满
import {
    getQuota,
    grantRestart,
    refillUndo,
    SHARE_GRANT,
} from '@/utils/quota-store';

const RULES = [
    {
        key: 'push-only',
        title: '只能推，不能拉',
        text: '你只能从箱子后方把它顶出去一格，任何「往回拉」的动作都不存在。',
    },
    {
        key: 'one-box',
        title: '一次只能推一个箱子',
        text: '两个箱子贴在一起时推不动，得先绕开、把其中一个挪到别处。',
    },
    {
        key: 'dead-corner',
        title: '别把箱子推进死角',
        text: '箱子一旦贴死在非目标点的墙角就再也推不出来，走不通时用撤销退回去。',
    },
];

export default {
    data() {
        return {
            total: LEVEL_COUNT,
            cleared: 0,
            percent: 0,
            continueLevel: 1,
            continueLabel: '从第 1 关开始',
            honorText: '0/9',
            allCleared: false,
            rules: RULES,
            // 签到卡片的三个展示字段：是否已签、按钮文案、说明行文案
            checkedToday: false,
            pouchUnlimited: false,
            checkInLabel: '领取',
            checkInDesc: '',
            // 分享换次数：挂在「继续」那一关上，文案要随剩余次数变
            shareDesc: '',
            shareLevel: 1,
            // 分享面板没有「是否真的发出去」的回调，只能以「微信走了分享流程」为准，
            // 用 pending（点了按钮）+ shareSheet（onShareAppMessage 已回调）+ onShow 三路判定
            sharePending: false,
            shareSheet: false,
            shareGrantTimer: null,
        };
    },

    onShow() {
        this.refresh();
        // 从分享面板回来：确认微信确实走过分享流程才补次数（面板还开着时不到账）
        if (this.sharePending && this.shareSheet) {
            this.grantShareQuota();
        }
    },

    onUnload() {
        if (this.shareGrantTimer) {
            clearTimeout(this.shareGrantTimer);
            this.shareGrantTimer = null;
        }
    },

    methods: {
        /**
         * 首页所有数字都从本地进度现算，不做缓存字段，避免出现「删档后首页还显示旧数据」。
         * onShow 触发：从对局页返回时能立即看到进度变化。
         */
        refresh() {
            const progress = loadProgress();
            const summary = summarize(progress, LEVEL_COUNT);
            // 签到天数不在 progress 里，得单独喂给判定，否则「签到不辍」在首页永远不算解锁，
            // 显示的称号总数会和称号墙差一枚
            const list = evaluate(progress, LEVEL_COUNT, { checkIns: pouchCheckInTotal() });
            let unlockedHonors = 0;
            list.forEach((item) => {
                if (item.unlocked) {
                    unlockedHonors += 1;
                }
            });

            const allCleared = summary.cleared >= LEVEL_COUNT;

            // 测试模式下进度里的 unlocked 不代表「该从哪继续」（可以跳着通关），
            // 改成从第 1 关往后找第一个还没通关的关卡；全通时沿用最后一关。
            let testContinue = LEVEL_COUNT;
            if (!isStrictUnlock()) {
                for (let id = 1; id <= LEVEL_COUNT; id += 1) {
                    if (!getLevelRecord(progress, id)) {
                        testContinue = id;
                        break;
                    }
                }
            }

            const continueLevel = allCleared
                ? LEVEL_COUNT
                : isStrictUnlock()
                  ? Math.min(Math.max(progress.unlocked, 1), LEVEL_COUNT)
                  : testContinue;

            let label = '从第 1 关开始';
            if (allCleared) {
                label = '重温最后一关';
            } else if (summary.cleared > 0) {
                label = '继续第 ' + continueLevel + ' 关';
            }

            this.cleared = summary.cleared;
            this.percent = Math.round((summary.cleared / LEVEL_COUNT) * 100);
            this.continueLevel = continueLevel;
            this.continueLabel = label;
            this.honorText = unlockedHonors + '/' + list.length;
            this.allCleared = allCleared;
            // 宗师存量与签到状态：放在同一次刷新里，避免首页出现「按钮已签、说明还没更新」的中间态
            this.refreshCheckIn();
            // 分享文案跟着「继续」那一关走，切关后要重算
            this.refreshShare();
        },

        /**
         * 刷新分享换次数的说明行。
         * 只在**重玩次数用完**时出现：没用完时分享也补不出更多（上限 5），
         * 常驻一行「还剩几次」只会让人以为要分享，反而碍事。
         * 只读不写：进首页看到这行不会让次数变化，真正的发放只在 grantShareQuota。
         */
        refreshShare() {
            this.shareLevel = this.continueLevel;
            const quota = getQuota(this.continueLevel);
            if (quota.unlimited || quota.restart > 0) {
                this.shareDesc = '';
                return;
            }
            this.shareDesc = '第 ' + this.continueLevel + ' 关重玩已用完 · 分享可得 ' + SHARE_GRANT + ' 次';
        },

        /**
         * 点了分享按钮。这里**只挂标记、不发次数**：
         * 按钮在 H5 里根本拉不起转发面板，真机上也要等 onShareAppMessage
         * 被回调才算「微信真的在走分享流程」。8 秒内没等到就作废，
         * 避免之后某个 onShow 把没分享的次数补上。
         */
        markSharePending() {
            // #ifdef H5
            uni.showToast({ title: '请在微信小程序里分享给好友 / 群', icon: 'none' });
            return;
            // #endif

            this.sharePending = true;
            this.shareSheet = false;
            this.clearShareTimer();
            this.shareGrantTimer = setTimeout(() => {
                this.shareGrantTimer = null;
                if (!this.shareSheet) {
                    this.sharePending = false;
                }
            }, 8000);
        },

        /**
         * 微信确认走了分享流程（点按钮或胶囊菜单都会回调 onShareAppMessage）。
         * 4 秒后兜底发放，而不是 1.2 秒：分享面板通常还开着，
         * 太短会让玩家在面板里就看见「次数自己涨了」。面板关掉回页面走 onShow，会更快到账。
         */
        armShareGrant() {
            this.sharePending = true;
            this.shareSheet = true;
            this.clearShareTimer();
            this.shareGrantTimer = setTimeout(() => {
                this.shareGrantTimer = null;
                this.grantShareQuota();
            }, 4000);
        },

        clearShareTimer() {
            if (this.shareGrantTimer) {
                clearTimeout(this.shareGrantTimer);
                this.shareGrantTimer = null;
            }
        },

        /**
         * 朋友圈没法用按钮拉起，只能从右上角胶囊菜单进。
         * 这里**只给路径提示、不发次数**——点了这一行不代表分享过；
         * 真正的发放挂在 onShareTimeline（用户点了「分享到朋友圈」才会回调）。
         */
        shareToTimeline() {
            uni.showToast({
                title: '点右上角「···」→ 分享到朋友圈，分享后自动到账',
                icon: 'none',
            });
        },

        /**
         * 发放首页分享的次数：重玩 +5，撤销补满（重玩一次本来也会补满撤销，
         * 这里一起补掉，玩家分享完直接就能连撤，不用先重开一局）。
         */
        grantShareQuota() {
            if (!this.sharePending) {
                return;
            }
            this.sharePending = false;
            this.shareSheet = false;
            this.clearShareTimer();

            const levelId = this.shareLevel;
            const quota = getQuota(levelId);
            // 还没用完就不发：这条入口只在「重玩用完」时才有意义，
            // 否则等于普通转发，不该凭空多给次数（也不弹提示打扰玩家）
            if (quota.unlimited || quota.restart > 0) {
                this.refreshShare();
                return;
            }
            grantRestart(levelId, SHARE_GRANT);
            refillUndo(levelId);
            this.refreshShare();
            uni.showToast({
                title: '第 ' + levelId + ' 关 · 重玩 +' + SHARE_GRANT + '，撤销已补满',
                icon: 'none',
            });
        },

        /**
         * 刷新签到卡片。只读不写——真正发放只发生在 handleCheckIn，
         * 所以进首页不会让次数凭空变多。
         *
         * 文案要点：签到领的那一份**当天不用就作废**，永久次数不会。
         * 只显示一个「共 N 次」会让玩家以为都能存到明天，所以下面几种状态
         * 都把「当日」和「永久」分开说清楚。
         */
        refreshCheckIn() {
            this.pouchUnlimited = pouchIsUnlimited();
            const state = pouchStatus();
            this.checkedToday = state.checked;

            if (state.unlimited) {
                // 调试构建提示「不限」，否则会让人以为还能再领一个
                this.checkInLabel = '不限';
                this.checkInDesc = '调试构建 · 宗师不限次数，不需要签到';
                return;
            }
            if (!state.checked) {
                this.checkInLabel = '领取';
                this.checkInDesc = '签到领 1 次宗师 · 当天不领就作废';
                return;
            }

            this.checkInLabel = '已签到';
            if (state.daily > 0 && state.permanent > 0) {
                // 两种次数并存：明说哪一份今晚会没
                this.checkInDesc = '当日 ' + state.daily + ' 次今天不用就作废 · 共 ' + state.total + ' 次';
            } else if (state.daily > 0) {
                this.checkInDesc = '今天不用就作废 · 当前宗师 ' + state.total + ' 次';
            } else if (state.permanent > 0) {
                // 当日的已经用掉了，剩下的都是不过期的永久次数
                this.checkInDesc = '今日次数已用完 · 永久剩余 ' + state.permanent + ' 次';
            } else {
                this.checkInDesc = '今日次数已用完 · 明天再来';
            }
        },

        /** 点签到：真正在这里发次数，重复点只提示不发 */
        handleCheckIn() {
            const result = pouchCheckIn();
            if (result.ok) {
                uni.showToast({ title: '签到成功 · 宗师 +' + result.granted, icon: 'none' });
            } else if (result.reason === 'done') {
                uni.showToast({ title: '今天已经签到过了，明天再来', icon: 'none' });
            } else {
                // unlimited：调试构建本来就不限次数，不需要提示成功
                uni.showToast({ title: '调试构建不限次数', icon: 'none' });
            }
            this.refreshCheckIn();
        },

        /** 主按钮：跳到 continueLevel（正式玩法是下一个未解锁关，测试模式是第一个没通的关） */
        handleContinue() {
            uni.navigateTo({
                url: '/pages/game/game?level=' + this.continueLevel,
            });
        },

        handleLevels() {
            uni.navigateTo({
                url: '/pages/levels/levels',
            });
        },

        handleHonors() {
            uni.navigateTo({
                url: '/pages/honors/honors',
            });
        },
    },

    onShareAppMessage() {
        // 微信转发面板（好友 / 群聊）用这个；落地页固定首页，见 share.js 的说明。
        // 这个钩子被调用 = 微信真的在走分享流程，次数从这里开始计时发放
        this.armShareGrant();
        return shareMessage();
    },

    onShareTimeline() {
        // 朋友圈分享入口只有定义了本方法才会出现在胶囊菜单里。
        // 这个回调只在玩家真的点了「分享到朋友圈」时才触发，所以首页的次数挂在这里发，
        // 而不是点提示文字时就发——那样等于「没分享也到账」。
        this.armShareGrant();
        return shareTimeline();
    },
};
</script>

<style scoped>
/* ---------- 首屏标题 ---------- */
.hero {
    padding: 20rpx 6rpx 30rpx;
}

/* 中文小标题：原来是 SOKOBAN 这种全大写英文，字距 4rpx 是给拉丁字母用的，
   汉字按这个间距会散架，收到 2rpx 并把字号提到 22rpx */
.kicker {
    font-size: 22rpx;
    letter-spacing: 2rpx;
    color: #6f9f78;
}

.title {
    margin-top: 16rpx;
    font-size: 72rpx;
    line-height: 1.1;
    font-weight: 800;
    letter-spacing: 6rpx;
    color: #f2f0ea;
    text-shadow: 0 4rpx 0 rgba(0, 0, 0, 0.35);
}

.brick-line {
    width: 176rpx;
    height: 30rpx;
    margin-top: 20rpx;
    border-radius: 3rpx;
    opacity: 0.9;
}

.subtitle {
    margin-top: 20rpx;
    font-size: 27rpx;
    color: #8c939b;
    line-height: 1.6;
}

/* ---------- 图例：把棋盘四种贴图摆出来 ---------- */

.legend {
    display: flex;
    padding: 18rpx 8rpx 24rpx;
}

.legend-item {
    display: flex;
    align-items: center;
    margin-right: 26rpx;
}

.swatch {
    position: relative;
    width: 40rpx;
    height: 40rpx;
    border-radius: 5rpx;
    overflow: hidden;
}

.swatch-wall {
    border-radius: 4rpx;
}

.swatch-crate {
    position: absolute;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
}

.legend-text {
    margin-left: 10rpx;
    font-size: 21rpx;
    color: #7b828a;
}

/* ---------- 进度 ---------- */

.progress-card {
    padding: 30rpx;
}

.progress-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
}

.progress-label {
    font-size: 22rpx;
    letter-spacing: 1rpx;
    color: #6f9f78;
}

.progress-value {
    font-size: 36rpx;
    font-weight: 700;
    color: #e0b062;
}

.progress-total {
    font-size: 24rpx;
    color: #7b828a;
}

.progress-track {
    margin: 18rpx 0 28rpx;
    height: 12rpx;
    border-radius: 999rpx;
    background-color: #191b1e;
    border: 2rpx solid #32373c;
    overflow: hidden;
}

.progress-fill {
    height: 100%;
    border-radius: 999rpx;
    background-image: linear-gradient(90deg, #b8452c, #e2893c, #e0b062);
    transition: width 0.3s ease;
}

.all-clear {
    margin-top: 18rpx;
    font-size: 22rpx;
    color: #a98544;
    text-align: center;
    letter-spacing: 1rpx;
}

/* ---------- 分享 ---------- */

.share-block {
    margin-top: 20rpx;
}

/* 小程序原生 button 自带灰底、圆角、行高和 ::after 伪边框，
   不抹平的话套上 .btn 会出现「双边框 + 文字偏上」，这几行是必须的复位 */
.share-btn {
    width: 100%;
    margin: 0;
    padding: 0;
    line-height: normal;
    font-size: 28rpx;
}

.share-btn::after {
    border: none;
}

/* 奖励说明：金色，和签到角标同一语汇，让「分享能换次数」一眼可见 */
.share-reward {
    margin-top: 12rpx;
    text-align: center;
    font-size: 20rpx;
    color: #a98544;
    letter-spacing: 1rpx;
}

/* 朋友圈提示用弱化色：它是「说明」不是操作项，避免和上面的按钮抢注意力 */
.share-tip {
    margin-top: 10rpx;
    text-align: center;
    font-size: 20rpx;
    color: #7b828a;
    letter-spacing: 1rpx;
}

/* ---------- 每日签到 ---------- */

/* 横向一条：左边文案、右边领取按钮，和进度卡、入口卡保持同一套深色面板语言 */
.checkin {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 20rpx;
    padding: 24rpx 26rpx;
}

/* 已签到时整条压暗一点，但仍保留可点反馈：
   玩家点它是想确认「确实领过了」，没有反应会被当成按钮坏了 */
.checkin.is-done {
    background-color: #22252a;
}

.checkin-left {
    flex: 1;
    min-width: 0;
    padding-right: 18rpx;
}

.checkin-title {
    display: flex;
    align-items: center;
    font-size: 29rpx;
    font-weight: 700;
    color: #eae8e3;
}

/* 「宗师 +1」小标签：品牌金色描边，和称号墙的角标同一语汇 */
.checkin-badge {
    margin-left: 12rpx;
    padding: 0 8rpx;
    font-size: 19rpx;
    letter-spacing: 0;
    color: #c9a469;
    background-color: rgba(224, 176, 98, 0.12);
    border: 2rpx solid #6a5530;
    border-radius: 4rpx;
}

.checkin-desc {
    margin-top: 8rpx;
    font-size: 23rpx;
    color: #8c939b;
    /* 说明行可能带次数，窄屏放不下时截断而不是撑高整卡 */
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

/* 领取按钮：实心金，是全页第二重要的动作（第一是「继续」主按钮） */
.checkin-btn {
    flex-shrink: 0;
    padding: 12rpx 26rpx;
    font-size: 24rpx;
    font-weight: 700;
    color: #201a10;
    background-color: #e0b062;
    border-radius: 10rpx;
}

/* 已签到 / 不限次数：退成描边，避免和「还能领」的实心金混淆 */
.checkin-btn.is-off {
    color: #6b7278;
    background-color: transparent;
    border: 2rpx solid #3a3f45;
}

/* ---------- 入口 ---------- */

.entry-row {
    display: flex;
    margin-top: 20rpx;
}

.entry {
    position: relative;
    flex: 1;
    padding: 28rpx 26rpx;
}

.entry:first-child {
    margin-right: 18rpx;
}

.entry:active {
    background-color: #2b2f33;
}

.entry-title {
    font-size: 29rpx;
    font-weight: 700;
    color: #eae8e3;
}

.entry-desc {
    margin-top: 10rpx;
    font-size: 23rpx;
    color: #7b828a;
    padding-right: 40rpx;
}

.entry-arrow {
    position: absolute;
    right: 24rpx;
    bottom: 24rpx;
    font-size: 28rpx;
    color: #6f9f78;
}

/* ---------- 规则 ---------- */

.rules {
    margin-top: 20rpx;
    padding: 30rpx;
}

.rules-title {
    font-size: 29rpx;
    font-weight: 700;
    color: #eae8e3;
    margin-bottom: 18rpx;
}

.rule {
    display: flex;
    padding: 20rpx 0;
    border-top: 2rpx dashed #34383d;
}

.rule:first-child {
    border-top: 0;
    padding-top: 0;
}

.rule-no {
    flex-shrink: 0;
    width: 38rpx;
    height: 38rpx;
    margin-right: 18rpx;
    border-radius: 4rpx;
    background-color: #3a2a20;
    border: 2rpx solid #6b3c26;
    color: #e08a52;
    font-size: 20rpx;
    font-weight: 700;
    line-height: 34rpx;
    text-align: center;
}

.rule-name {
    font-size: 27rpx;
    font-weight: 600;
    color: #dcd9d3;
}

.rule-text {
    margin-top: 8rpx;
    font-size: 24rpx;
    line-height: 1.6;
    color: #828a92;
}
</style>
