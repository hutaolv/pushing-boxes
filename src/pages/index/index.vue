<template>
    <view class="page">
        <!-- 首屏标题区：砖墙压条是全局贴图 .tile-wall 复用的 -->
        <view class="hero">
            <view class="kicker">经典解谜 · 只能推，不能拉</view>
            <view class="title">推箱子</view>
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
            <button class="btn btn-ghost share-btn" open-type="share">分享给好友 / 群聊</button>
            <view class="share-tip">朋友圈：点右上角「···」→ 分享到朋友圈</view>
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

        <view class="footer mono">纯本地游戏 · 进度只保存在这台手机上</view>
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
        };
    },

    onShow() {
        this.refresh();
    },

    methods: {
        /**
         * 首页所有数字都从本地进度现算，不做缓存字段，避免出现「删档后首页还显示旧数据」。
         * onShow 触发：从对局页返回时能立即看到进度变化。
         */
        refresh() {
            const progress = loadProgress();
            const summary = summarize(progress, LEVEL_COUNT);
            const list = evaluate(progress, LEVEL_COUNT);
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
        // 微信转发面板（好友 / 群聊）用这个；落地页固定首页，见 share.js 的说明
        return shareMessage();
    },

    onShareTimeline() {
        // 朋友圈分享入口只有定义了本方法才会出现在胶囊菜单里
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

/* 朋友圈提示用弱化色：它是「说明」不是操作项，避免和上面的按钮抢注意力 */
.share-tip {
    margin-top: 12rpx;
    text-align: center;
    font-size: 20rpx;
    color: #7b828a;
    letter-spacing: 1rpx;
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

.footer {
    margin-top: 34rpx;
    text-align: center;
    font-size: 20rpx;
    color: #5f666e;
    letter-spacing: 1rpx;
}
</style>
