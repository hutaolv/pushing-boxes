<template>
    <view class="page">
        <view class="head">
            <view class="head-title">选择关卡</view>
            <!-- 文案跟着 app-config 里的 strictUnlock 走：正式玩法提示要按顺序解锁，测试模式提示全开放 -->
            <view class="head-desc">已通关 {{ cleared }} / {{ total }}，共 {{ sections.length }} 章，{{ strictUnlock ? '灰色关卡需要先过前一关' : '测试模式下全部关卡可直接进入' }}</view>
            <view v-if="!strictUnlock" class="test-tag">测试模式 · 关卡顺序校验已关闭</view>
        </view>

        <!-- 按章节分组渲染：每组顶部有编号 / 章节名 / 通过数 + 进度条 -->
        <!-- 测试版 665 关 × 每关 4 个节点，一次全渲染会明显卡顿，所以默认只展开当前进度所在的那一辑，点标题切换 -->
        <view class="chapter" v-for="sec in sections" :key="sec.id">
            <view class="chapter-head" @tap="toggleChapter(sec)">
                <view class="chapter-left">
                    <text class="chapter-arrow mono">{{ sec.open ? '▾' : '▸' }}</text>
                    <!-- 原来是 CH.01：章节名已经写着「第 1 辑」，直接译成中文会重复一遍，
                         这里改成该辑的关卡号区间，既去掉英文也不重复 -->
                    <text class="chapter-no mono">{{ pad(sec.from) }}–{{ pad(sec.to) }}</text>
                    <text class="chapter-name">{{ sec.name }}</text>
                </view>
                <text class="chapter-count mono">{{ sec.cleared }}/{{ sec.total }}</text>
            </view>
            <view class="chapter-track">
                <view class="chapter-fill" :style="'width:' + sec.percent + '%'"></view>
            </view>

            <view class="grid" v-if="sec.open">
                <!-- 关卡卡片：locked 只换配色与角标，关名、箱数、最优步数照常显示，
                     让玩家知道后面有什么、要打多少步 -->
                <view
                    v-for="item in sec.levels"
                    :key="item.id"
                    :class="['tile', item.locked ? 'locked' : '', item.cleared ? 'cleared' : '']"
                    hover-class="tile-on"
                    @tap="handleTap(item)"
                >
                    <view class="tile-top">
                        <text class="tile-no mono">{{ pad(item.id) }}</text>
                        <text v-if="item.perfect" class="tile-star">最优</text>
                        <!-- 只用宗师过过、还没亲手通关：单独标出来，玩家一眼知道哪些该补 -->
                        <text v-else-if="item.assisted" class="tile-pouch">宗</text>
                        <!-- 未解锁：状态角标。meta 行现在要显示「箱数 · 最优步数」，
                             锁定的信息就挪到这个位置，不再靠 meta 文案表达 -->
                        <text v-else-if="item.locked" class="tile-lock">未解锁</text>
                    </view>
                    <view class="tile-name">{{ item.name }}</view>
                    <view class="tile-meta mono">{{ item.metaText }}</view>
                </view>
            </view>
        </view>
    </view>
</template>

<script>
// '@level-data' 由 vite.config.js 的 alias 按构建 profile 指向 prod / test 两份数据之一
import { CHAPTERS, LEVELS, LEVEL_COUNT } from '@level-data';
import { loadProgress, getLevelRecord } from '@/utils/progress-store';
// 关卡是否锁定统一由配置开关决定，页面里不再自己写 level.id > progress.unlocked 这种硬逻辑
import { isStrictUnlock, isLevelLocked } from '@/utils/app-config';
// 分享文案 / 落地页统一走 share.js，避免各页写各自的标题和 path
import { shareMessage, shareTimeline } from '@/utils/share';

export default {
    data() {
        return {
            total: LEVEL_COUNT,
            cleared: 0,
            sections: [],
            // 记录用户手动展开/收起的辑（id -> bool），onShow 重建列表时用它恢复
            openChapters: {},
            // 当前是否为「必须按顺序通关」的正式玩法，模板据此切换提示文案
            strictUnlock: isStrictUnlock(),
        };
    },

    onShow() {
        this.buildList();
    },

    methods: {
        /**
         * 关卡号补零成三位（001 / 042 / 150）：生产 150 关、测试 665 关都够用，两位会把 100 显示成 00 */
        pad(id) {
            return String(id).padStart(3, '0');
        },

        /** 展开 / 收起某一辑，只改这一项，不重建整个列表 */
        toggleChapter(sec) {
            sec.open = !sec.open;
            this.openChapters[sec.id] = sec.open;
        },

        /**
         * 组装选关列表，onShow 时重算。
         * 放在 onShow 而不是 onLoad：从对局页返回时要立刻反映新解锁 / 新纪录。
         */
        buildList() {
            const progress = loadProgress();
            // 老存档的 unlocked 可能还停在 190（关卡集收缩到 150 关之前打到的）。
            // 直接拿来比较不会误锁关卡，但会让「默认展开当前进度所在那一辑」失效——
            // 190 落在任何一辑的区间之外，结果是进页面所有辑都收着。这里夹一次上限。
            // 缓存里的原值不动：以后若把关卡放回去，进度还能接上。
            const unlocked = Math.min(Math.max(progress.unlocked, 1), LEVEL_COUNT);
            let cleared = 0;

            // 配置开关可能被热更新改过，每次进页面都同步一次，避免沿用上次的旧值
            this.strictUnlock = isStrictUnlock();

            const sections = CHAPTERS.map((chapter) => {
                const levels = LEVELS.filter((level) => level.chapter === chapter.id).map((level) => {
                    const record = getLevelRecord(progress, level.id);
                    // 测试模式下这里恒为 false，所有关卡都可点
                    const locked = isLevelLocked(level.id, unlocked);
                    if (record) {
                        cleared += 1;
                    }
                    let metaText = '';
                    if (record) {
                        // bestSteps 只记手动成绩：为 0 说明这关只被宗师代劳过，
                        // 显示「代劳」而不是「最佳 0 步」
                        if (record.bestSteps > 0) {
                            metaText = record.perfect
                                ? '最优 ' + record.bestSteps + ' 步'
                                : '最佳 ' + record.bestSteps + ' 步';
                        } else {
                            metaText = '宗师代劳';
                        }
                    } else {
                        // 未通关的关卡（含未解锁）一律显示箱数与最优步数，让玩家提前看到目标。
                        // 以前未解锁这里写「未解锁」，把整行文案占掉了；现在锁定状态交给
                        // 卡片的暗色配色 + 右上角「未解锁」角标表达，信息不再二选一。
                        // parKind 决定用词：exact 是证明过的最优，ref 只是参考值，none 则没有可比步数
                        metaText = level.boxes + ' 箱';
                        if (level.parKind === 'exact') {
                            metaText += ' · 最优 ' + level.par + ' 步';
                        } else if (level.parKind === 'ref') {
                            metaText += ' · 参考 ' + level.par + ' 步';
                        }
                    }
                    return {
                        id: level.id,
                        name: level.name,
                        boxes: level.boxes,
                        locked,
                        cleared: Boolean(record),
                        perfect: Boolean(record && record.perfect),
                        // 角标条件：用过宗师、且还没亲手通关（亲手通关后 bestSteps > 0，
                        // 这时更该显示成绩，而不是继续挂「宗」）
                        assisted: Boolean(record && record.assisted && !(record.bestSteps > 0)),
                        metaText,
                    };
                });
                const done = levels.filter((item) => item.cleared).length;
                // 没有手动操作过时，默认只展开「当前进度所在」的那一辑
                const open =
                    this.openChapters[chapter.id] !== undefined
                        ? this.openChapters[chapter.id]
                        : chapter.from <= unlocked && unlocked <= chapter.to;
                return {
                    open,
                    id: chapter.id,
                    name: chapter.name,
                    from: chapter.from,
                    to: chapter.to,
                    total: levels.length,
                    cleared: done,
                    percent: levels.length ? Math.round((done / levels.length) * 100) : 0,
                    levels,
                };
            });

            this.cleared = cleared;
            this.sections = sections;
        },

        handleTap(item) {
            // 锁定关卡在正式玩法下才会出现；这里再兜一次底，防止误触进入对局页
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

    // 选关页没有放分享按钮（操作目标是选关不是传播），但胶囊菜单里的
    // 「发送给朋友 / 分享到朋友圈」只要有这两个方法就能用，
    // 文案带上自家进度，比通用标题更有说服力。
    onShareAppMessage() {
        return shareMessage(this.cleared + '/' + this.total + ' 关已通关，你能追上吗？');
    },

    onShareTimeline() {
        return shareTimeline(this.cleared + '/' + this.total + ' 关已通关，你能追上吗？');
    },
};
</script>

<style scoped>
/* ---------- 页头 ---------- */
.head {
    padding: 14rpx 6rpx 20rpx;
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
    line-height: 1.5;
    color: #7b828a;
}

/* 测试模式角标：只有 strictUnlock 关掉时才渲染，提醒当前不是正式解锁规则 */
.test-tag {
    display: inline-block;
    margin-top: 14rpx;
    padding: 4rpx 12rpx;
    border-radius: 6rpx;
    font-size: 20rpx;
    letter-spacing: 1rpx;
    color: #201a10;
    background-color: #e0b062;
}

/* ---------- 章节标题与进度条 ---------- */
.chapter {
    margin-bottom: 26rpx;
}

.chapter-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding: 4rpx 4rpx 0;
}

.chapter-left {
    display: flex;
    align-items: baseline;
}

/* 折叠箭头：展开时朝下，收起时朝右，宽高固定避免文案跳动 */
.chapter-arrow {
    width: 28rpx;
    margin-right: 6rpx;
    font-size: 20rpx;
    color: #7b828a;
}

/* 关卡号区间（001–028）：纯数字，用等宽字体对齐，比原来的 CH.01 多两位但不挤 */
.chapter-no {
    font-size: 20rpx;
    letter-spacing: 0;
    color: #6f9f78;
}

.chapter-name {
    margin-left: 14rpx;
    font-size: 30rpx;
    font-weight: 700;
    color: #e6e3dc;
}

.chapter-count {
    font-size: 20rpx;
    color: #7b828a;
}

.chapter-track {
    margin: 12rpx 4rpx 18rpx;
    height: 6rpx;
    border-radius: 999rpx;
    background-color: #191b1e;
    overflow: hidden;
}

.chapter-fill {
    height: 100%;
    border-radius: 999rpx;
    background-image: linear-gradient(90deg, #b8452c, #e0b062);
    transition: width 0.3s ease;
}

/* ---------- 关卡卡片 ---------- */
/* 两列布局，用 48.5% 而不是 50% 留出中间缝，配合 space-between 自动对齐 */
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

/* 完美通关角标：原来是 PAR，换成「最优」两个字后宽度翻倍，内边距收紧一点 */
.tile-star {
    font-size: 19rpx;
    letter-spacing: 0;
    color: #201a10;
    background-color: #e0b062;
    border-radius: 4rpx;
    padding: 2rpx 8rpx;
}

/* 宗师代劳：同尺寸但用描边而不是实心，视觉上比「最优」弱一档 */
.tile-pouch {
    font-size: 19rpx;
    letter-spacing: 0;
    color: #c9a469;
    background-color: rgba(224, 176, 98, 0.12);
    border: 2rpx solid #6a5530;
    border-radius: 4rpx;
    padding: 0 6rpx;
}

/* 未解锁角标：与「最优」「宗」同尺寸，用最弱的配色，只表达状态不抢注意力 */
.tile-lock {
    font-size: 19rpx;
    letter-spacing: 0;
    color: #6b7278;
    background-color: rgba(255, 255, 255, 0.05);
    border: 2rpx solid #3a3f45;
    border-radius: 4rpx;
    padding: 0 6rpx;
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
