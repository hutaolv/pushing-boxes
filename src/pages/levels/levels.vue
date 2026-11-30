<template>
    <view class="page">
        <view class="head">
            <view class="head-title">选择关卡</view>
            <view class="head-desc">已通关 {{ cleared }} / {{ total }}，灰色关卡需要先过前一关</view>
        </view>

        <view class="grid">
            <view
                v-for="item in levelList"
                :key="item.id"
                :class="['tile', item.locked ? 'locked' : '', item.cleared ? 'cleared' : '']"
                hover-class="tile-on"
                @tap="handleTap(item)"
            >
                <view class="tile-top">
                    <text class="tile-no mono">{{ pad(item.id) }}</text>
                    <text v-if="item.perfect" class="tile-star mono">PAR</text>
                </view>
                <view class="tile-name">{{ item.name }}</view>
                <view class="tile-meta mono">{{ item.metaText }}</view>
            </view>
        </view>
    </view>
</template>

<script>
import { LEVELS, LEVEL_COUNT } from '@/utils/level-data';
import { loadProgress, getLevelRecord } from '@/utils/progress-store';

export default {
    data() {
        return {
            total: LEVEL_COUNT,
            cleared: 0,
            levelList: [],
        };
    },

    onShow() {
        this.buildList();
    },

    methods: {
        pad(id) {
            return ('0' + id).slice(-2);
        },

        buildList() {
            const progress = loadProgress();
            let cleared = 0;
            const list = LEVELS.map((level) => {
                const record = getLevelRecord(progress, level.id);
                const locked = level.id > progress.unlocked;
                if (record) {
                    cleared += 1;
                }
                let metaText = 'LOCKED';
                if (record) {
                    metaText = record.perfect
                        ? '最优 ' + record.bestSteps + ' 步'
                        : '最佳 ' + record.bestSteps + ' 步';
                } else if (!locked) {
                    metaText = '最优 ' + level.par + ' 步';
                }
                return {
                    id: level.id,
                    name: level.name,
                    locked,
                    cleared: Boolean(record),
                    perfect: Boolean(record && record.perfect),
                    metaText,
                };
            });
            this.cleared = cleared;
            this.levelList = list;
        },

        handleTap(item) {
            if (item.locked) {
                uni.showToast({
                    title: '先通关第 ' + (item.id - 1) + ' 关',
                    icon: 'none',
                });
                return;
            }
            uni.navigateTo({
                url: '/pages/game/game?level=' + item.id,
            });
        },
    },
};
</script>

<style scoped>
.head {
    padding: 14rpx 6rpx 30rpx;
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

.grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
}

.tile {
    width: 48.5%;
    margin-bottom: 18rpx;
    padding: 24rpx 22rpx 22rpx;
    border-radius: 14rpx;
    background-color: #25282c;
    border: 2rpx solid #34383d;
    box-shadow: 0 6rpx 0 #1a1c1f;
}

.tile-on {
    background-color: #2b2f33;
    box-shadow: 0 3rpx 0 #1a1c1f;
    transform: translateY(3rpx);
}

.tile.locked {
    background-color: #1f2226;
    border-color: #2c3034;
    box-shadow: none;
}

.tile-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.tile-no {
    font-size: 32rpx;
    font-weight: 700;
    color: #6b7278;
}

.tile.cleared .tile-no {
    color: #e0b062;
}

.tile-star {
    font-size: 17rpx;
    letter-spacing: 1rpx;
    color: #201a10;
    background-color: #e0b062;
    border-radius: 4rpx;
    padding: 2rpx 10rpx;
}

.tile-name {
    margin-top: 12rpx;
    font-size: 27rpx;
    font-weight: 600;
    color: #dcd9d3;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.tile.locked .tile-name {
    color: #5f666e;
}

.tile-meta {
    margin-top: 8rpx;
    font-size: 20rpx;
    color: #7b828a;
    letter-spacing: 1rpx;
}

.tile.locked .tile-meta {
    color: #4d545b;
}

.tile.cleared .tile-meta {
    color: #9a8455;
}
</style>
