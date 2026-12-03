<template>
    <view class="page">
        <view class="head">
            <view class="head-title">称号墙</view>
            <view class="head-desc">已解锁 {{ unlockedCount }} / {{ total }}，全部由通关进度自动判定</view>
            <view class="head-track">
                <view class="head-fill" :style="'width:' + percent + '%'"></view>
            </view>
        </view>

        <!--
          按维度分组：25 枚平铺要两三屏，玩家很难看出「自己还差哪一类」。
          组头显示该组已解锁数，缺口一眼可见；点组头折叠，方便只看感兴趣的那一组。
        -->
        <view v-for="group in groups" :key="group.id" class="group">
            <view class="group-head" @tap="toggle(group.id)">
                <view class="group-left">
                    <text class="group-name">{{ group.name }}</text>
                    <text class="group-hint">{{ group.hint }}</text>
                </view>
                <view class="group-right">
                    <text :class="['group-count', group.unlocked === group.total ? 'done' : '']">{{ group.unlocked }}/{{ group.total }}</text>
                    <text class="group-arrow">{{ collapsed[group.id] ? '▸' : '▾' }}</text>
                </view>
            </view>

            <!-- 未解锁的整张压暗，但名称和描述仍可见，当作目标提示；隐藏称号由数据层遮成「？？？」 -->
            <view v-if="!collapsed[group.id]" class="group-body">
                <view v-for="item in group.items" :key="item.key" :class="['honor', item.unlocked ? '' : 'locked']">
                    <view :class="['emblem', item.unlocked ? 'on tier-' + item.tier : '']">{{ item.emblem }}</view>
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
            </view>
        </view>

        <view class="foot-tip">
            称号全部由通关记录现算，改规则或调关卡数量都会自动重判。
            「最优步数」类按可评级关卡数取比例，宗师代劳的关不计入手动成绩。
        </view>
    </view>
</template>

<script>
import { LEVEL_COUNT } from '@level-data';
import { loadProgress } from '@/utils/progress-store';
import { evaluate, GROUPS } from '@/utils/honors';
// 签到天数存在宗师档里（progress 没有这个维度），称号判定只读不写
import { checkInTotal } from '@/utils/pouch-store';
// 分享文案 / 落地页统一走 share.js，避免各页写各自的标题和 path
import { shareMessage, shareTimeline } from '@/utils/share';

export default {
    data() {
        return {
            groups: [],
            total: 0,
            unlockedCount: 0,
            percent: 0,
            // 折叠状态：默认全展开（空对象 = 没有一组被折叠）。
            // 用对象按 id 记，切一组只改一个键，不用重建数组
            collapsed: {},
        };
    },

    onShow() {
        this.refresh();
    },

    methods: {
        /**
         * 称号全部现算，不在存档里记录「已获得」：
         * 判定逻辑改了就自动生效，也不用担心存档与规则不一致。
         * 分组在页面这层做，而不是让 honors.js 返回嵌套结构——
         * 判定只关心「这一项解没解锁」，怎么排版属于展示问题。
         */
        refresh() {
            const progress = loadProgress();
            // checkIns 来自宗师档，其余统计量全都从 progress 现算
            const list = evaluate(progress, LEVEL_COUNT, { checkIns: checkInTotal() });
            this.groups = GROUPS.map((group) => {
                const items = list.filter((item) => item.group === group.id);
                return {
                    id: group.id,
                    name: group.name,
                    hint: group.hint,
                    items,
                    total: items.length,
                    unlocked: items.filter((item) => item.unlocked).length,
                };
            }).filter((group) => group.total > 0);
            this.total = list.length;
            this.unlockedCount = list.filter((item) => item.unlocked).length;
            this.percent = list.length ? Math.round((this.unlockedCount / list.length) * 100) : 0;
        },

        toggle(id) {
            // Vue3 的 data 是 Proxy，给对象加新键也能触发视图更新
            this.collapsed[id] = !this.collapsed[id];
        },
    },

    onShareAppMessage() {
        // 称号是玩家最愿意晒的东西，标题直接带数量；落地页仍是首页
        return shareMessage('我的一步一箱称号：已拿到 ' + this.unlockedCount + ' 个');
    },

    onShareTimeline() {
        // 朋友圈入口只有定义了本方法才会出现在胶囊菜单里
        return shareTimeline('我的一步一箱称号：已拿到 ' + this.unlockedCount + ' 个');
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

/* ---------- 分组 ---------- */
.group {
    margin-bottom: 8rpx;
}

.group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18rpx 8rpx;
    margin-bottom: 10rpx;
    border-bottom: 2rpx solid #2a2e33;
}

.group-left {
    display: flex;
    align-items: baseline;
}

.group-name {
    font-size: 27rpx;
    font-weight: 700;
    color: #d8d4cc;
    letter-spacing: 2rpx;
}

.group-hint {
    margin-left: 14rpx;
    font-size: 20rpx;
    color: #5f666e;
}

.group-right {
    display: flex;
    align-items: center;
}

.group-count {
    font-size: 22rpx;
    color: #7b828a;
    letter-spacing: 1rpx;
}

/* 整组集齐时数字转金，给一点「这组清完了」的反馈 */
.group-count.done {
    color: #c79a52;
}

.group-arrow {
    margin-left: 14rpx;
    font-size: 22rpx;
    color: #6a7178;
}

.group-body {
    padding-top: 2rpx;
}

/* ---------- 称号卡片 ---------- */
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

/* 铜 / 银 / 金 / 隐藏四档徽章配色：只改已解锁的徽章，锁定的仍是灰的 */
.emblem.on.tier-bronze {
    color: #d79a68;
    border-color: #7a5230;
    box-shadow: 0 0 16rpx rgba(215, 154, 104, 0.22);
}

.emblem.on.tier-silver {
    color: #cbd4de;
    border-color: #5b6672;
    box-shadow: 0 0 16rpx rgba(203, 212, 222, 0.2);
}

.emblem.on.tier-gold {
    color: #f0c46f;
    border-color: #6b512c;
}

.emblem.on.tier-hidden {
    color: #b5a6e0;
    border-color: #55497a;
    box-shadow: 0 0 16rpx rgba(181, 166, 224, 0.25);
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
