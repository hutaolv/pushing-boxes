<template>
    <view class="page">
        <view class="head">
            <view class="head-title">称号墙</view>
            <view class="head-desc">已解锁 {{ unlockedCount }} / {{ list.length }}，全部由通关进度自动判定</view>
            <view class="head-track">
                <view class="head-fill" :style="'width:' + percent + '%'"></view>
            </view>
        </view>

        <!-- 称号卡片列表：未解锁的整张压暗，但名称和描述仍可见，当作目标提示 -->
        <view v-for="item in list" :key="item.key" :class="['honor', item.unlocked ? '' : 'locked']">
            <view :class="['emblem', item.unlocked ? 'on' : '']">{{ item.emblem }}</view>
            <view class="honor-main">
                <view class="honor-top">
                    <text class="honor-name">{{ item.name }}</text>
                    <text class="honor-state">{{ item.unlocked ? '已获得' : item.progressText }}</text>
                </view>
                <view class="honor-desc">{{ item.desc }}</view>
                <view class="honor-track">
                    <view class="honor-fill" :style="'width:' + item.percent + '%'"></view>
                </view>
            </view>
        </view>

        <view class="foot-tip">通关速度越快、撤销越少，越容易集齐「精算师」「完美主义」这类称号。</view>
    </view>
</template>

<script>
import { LEVEL_COUNT } from '@level-data';
import { loadProgress } from '@/utils/progress-store';
import { evaluate } from '@/utils/honors';
// 分享文案 / 落地页统一走 share.js，避免各页写各自的标题和 path
import { shareMessage, shareTimeline } from '@/utils/share';

export default {
    data() {
        return {
            list: [],
            unlockedCount: 0,
            percent: 0,
        };
    },

    onShow() {
        this.refresh();
    },

    methods: {
        /**
         * 称号全部现算，不在存档里记录「已获得」：
         * 判定逻辑改了就自动生效，也不用担心存档与规则不一致。
         * percent 单独算是因为「已解锁」要显示满格，未解锁按 current/target 走。
         */
        refresh() {
            const progress = loadProgress();
            const list = evaluate(progress, LEVEL_COUNT).map((item) => {
                const percent = item.target > 0
                    ? Math.round((item.current / item.target) * 100)
                    : 0;
                return {
                    key: item.key,
                    name: item.name,
                    desc: item.desc,
                    emblem: item.emblem,
                    unlocked: item.unlocked,
                    progressText: item.progressText,
                    percent: item.unlocked ? 100 : Math.min(100, percent),
                };
            });
            let unlockedCount = 0;
            list.forEach((item) => {
                if (item.unlocked) {
                    unlockedCount += 1;
                }
            });
            this.list = list;
            this.unlockedCount = unlockedCount;
            this.percent = list.length ? Math.round((unlockedCount / list.length) * 100) : 0;
        },
    },

    onShareAppMessage() {
        // 称号是玩家最愿意晒的东西，标题直接带数量；落地页仍是首页
        return shareMessage('我的推箱子称号：已拿到 ' + this.unlockedCount + ' 个');
    },

    onShareTimeline() {
        // 朋友圈入口只有定义了本方法才会出现在胶囊菜单里
        return shareTimeline('我的推箱子称号：已拿到 ' + this.unlockedCount + ' 个');
    },
};
</script>

<style scoped>
.head {
    padding: 14rpx 6rpx 26rpx;
}

.head-title {
    font-size: 44rpx;
    font-weight: 800;
    color: #f2f0ea;
    letter-spacing: 2rpx;
}

.head-desc {
    margin-top: 12rpx;
    font-size: 23rpx;
    color: #7b828a;
}

.head-track {
    margin-top: 22rpx;
    height: 12rpx;
    border-radius: 999rpx;
    background-color: #191b1e;
    border: 2rpx solid #32373c;
    overflow: hidden;
}

.head-fill {
    height: 100%;
    border-radius: 999rpx;
    background-image: linear-gradient(90deg, #b8452c, #e2893c, #e0b062);
    transition: width 0.3s ease;
}

.honor {
    display: flex;
    align-items: flex-start;
    margin-bottom: 18rpx;
    padding: 26rpx;
    border-radius: 14rpx;
    background-color: #25282c;
    border: 2rpx solid #34383d;
}

.honor.locked {
    background-color: #1f2226;
    border-color: #2c3034;
}

.emblem {
    flex-shrink: 0;
    width: 84rpx;
    height: 84rpx;
    margin-right: 22rpx;
    border-radius: 50%;
    background-color: #1b1d20;
    border: 2rpx solid #33383d;
    color: #5f666e;
    font-size: 34rpx;
    font-weight: 700;
    line-height: 80rpx;
    text-align: center;
}

.emblem.on {
    background-color: #2b2620;
    border-color: #6b512c;
    color: #f0c46f;
    box-shadow: 0 0 16rpx rgba(224, 176, 98, 0.25);
}

.honor-main {
    flex: 1;
}

.honor-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.honor-name {
    font-size: 29rpx;
    font-weight: 700;
    color: #eae8e3;
}

.honor.locked .honor-name {
    color: #737a82;
}

.honor-state {
    font-size: 21rpx;
    color: #c79a52;
    letter-spacing: 1rpx;
}

.honor.locked .honor-state {
    color: #5f666e;
}

.honor-desc {
    margin-top: 8rpx;
    font-size: 23rpx;
    line-height: 1.5;
    color: #828a92;
}

.honor.locked .honor-desc {
    color: #6a7178;
}

.honor-track {
    margin-top: 14rpx;
    height: 8rpx;
    border-radius: 999rpx;
    background-color: #191b1e;
    overflow: hidden;
}

.honor-fill {
    height: 100%;
    border-radius: 999rpx;
    background-color: #e0b062;
}

.honor.locked .honor-fill {
    background-color: #4a4f55;
}

.foot-tip {
    margin: 26rpx 6rpx 0;
    font-size: 21rpx;
    line-height: 1.6;
    color: #5f666e;
}
</style>
