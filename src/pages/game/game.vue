<template>
    <view class="game-page" :style="pageStyle">
        <!-- HUD：关卡信息 + 四个计数（步数 / 推箱 / 最佳 / 撤销） -->
        <view class="hud">
            <view class="hud-head">
                <text class="hud-key mono">LEVEL</text>
                <text class="hud-level mono">#{{ levelPad }}</text>
                <text class="hud-name">{{ levelName }}</text>
                <text class="hud-chapter mono">{{ chapterName }}</text>
            </view>
            <view class="hud-grid">
                <view class="hud-item">
                    <text class="hud-val mono">{{ steps }}</text>
                    <text class="hud-key mono">MOVES</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val mono">{{ pushes }}</text>
                    <text class="hud-key mono">PUSHES</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val hud-best mono">{{ bestText }}</text>
                    <text class="hud-key mono">BEST</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val mono">{{ undoCount }}</text>
                    <text class="hud-key mono">UNDO</text>
                </view>
            </view>
        </view>

        <!-- 棋盘：所有格子绝对定位，移动靠 CSS transition 补间，所以不需要 canvas -->
        <view class="board-wrap">
            <view
                class="board"
                :style="boardStyle"
                @touchstart="onTouchStart"
                @touchend="onTouchEnd"
            >
                <!-- 静态层：墙 / 地板 / 目标点，每局只算一次，不随移动变化 -->
                <view v-for="cell in cells" :key="cell.key" class="cell" :style="cell.style">
                    <view v-if="cell.wall" class="wall tile-wall"></view>
                    <!-- 地图外空白：什么都不画，露出棋盘底色，保留不规则关卡的轮廓 -->
                    <view v-else-if="cell.void" class="void"></view>
                    <view v-else class="floor">
                        <view class="floor-face tile-floor"></view>
                        <!-- covered 表示这个目标点上已经有箱子，白圈会被压暗 -->
                        <view v-if="cell.goal" :class="['goal', cell.covered ? 'covered' : '']"></view>
                    </view>
                </view>

                <!-- 动态层：箱子。onGoal 时换成金色描边，一眼看出哪些已就位 -->
                <view v-for="box in boxes" :key="box.id" class="crate" :style="box.style">
                    <view :class="['tile-crate', box.onGoal ? 'done' : '']">
                        <view class="tile-crate-band"></view>
                    </view>
                </view>

                <!-- 玩家小人：十几层纯 CSS 拼出来的搬运工，改动时注意各部件的百分比定位 -->
                <view class="player" :style="playerStyle">
                    <view class="walker">
                        <view class="w-shadow"></view>
                        <view class="w-cap"></view>
                        <view class="w-face">
                            <view class="w-eye w-eye-l"></view>
                            <view class="w-eye w-eye-r"></view>
                        </view>
                        <view class="w-brim"></view>
                        <view class="w-body"></view>
                        <view class="w-hand w-hand-l"></view>
                        <view class="w-hand w-hand-r"></view>
                        <view class="w-apron"></view>
                        <view class="w-foot w-foot-l"></view>
                        <view class="w-foot w-foot-r"></view>
                    </view>
                </view>
            </view>
        </view>

        <!-- 提示行：卡死角时优先显示警告，否则提示可以滑动操作，两个文案互斥 -->
        <view class="tips">
            <text v-if="stuckHint" class="stuck mono">! 有箱子卡进死角了，撤销一步</text>
            <text v-else class="swipe mono">也可以在棋盘上滑动</text>
        </view>

        <!-- 操作区：十字方向键 + 撤销 / 重玩 -->
        <view class="controls">
            <view class="pad">
                <!-- 九宫格里四个角是占位槽，中间是箱子图案，四边才是方向键 -->
                <view class="pad-slot"></view>
                <view class="key" hover-class="key-on" @tap="handleMove(-1, 0)">
                    <view class="tri tri-up"></view>
                </view>
                <view class="pad-slot"></view>
                <view class="key" hover-class="key-on" @tap="handleMove(0, -1)">
                    <view class="tri tri-left"></view>
                </view>
                <view class="key key-mid">
                    <view class="mid-crate"></view>
                </view>
                <view class="key" hover-class="key-on" @tap="handleMove(0, 1)">
                    <view class="tri tri-right"></view>
                </view>
                <view class="pad-slot"></view>
                <view class="key" hover-class="key-on" @tap="handleMove(1, 0)">
                    <view class="tri tri-down"></view>
                </view>
                <view class="pad-slot"></view>
            </view>

            <view class="actions">
                <!-- 没有可撤销步骤时置灰并拦截点击（逻辑里 handleUndo 也会 return） -->
                <view :class="['action', canUndo ? '' : 'disabled']" hover-class="action-on" @tap="handleUndo">
                    <text class="act-icon">↺</text>
                    <text class="act-label mono">撤销</text>
                </view>
                <view class="action" hover-class="action-on" @tap="handleRestart">
                    <text class="act-icon">⟳</text>
                    <text class="act-label mono">重玩</text>
                </view>
            </view>
        </view>

        <!-- 通关弹窗：遮罩是全局最高层（z-index 50），否则棋盘的绝对定位元素会穿透到卡片上面 -->
        <view v-if="showWin" class="mask">
            <view class="win-card">
                <!-- 评级：S = 达到最优步数，A = ≤125%，其余 B -->
                <view :class="['grade', gradeClass]">{{ grade }}</view>
                <view class="win-title mono">LEVEL {{ levelPad }} CLEARED</view>
                <view class="win-comment">{{ winComment }}</view>

                <view class="win-stats">
                    <view class="win-stat">
                        <text class="win-num mono">{{ steps }}</text>
                        <text class="win-label mono">MOVES</text>
                    </view>
                    <view class="win-stat">
                        <text class="win-num mono">{{ parText }}</text>
                        <text class="win-label mono">BEST</text>
                    </view>
                    <view class="win-stat">
                        <text class="win-num mono">{{ undoCount }}</text>
                        <text class="win-label mono">UNDO</text>
                    </view>
                </view>

                <!-- 只有本次通关新解锁的称号才会出现在这里 -->
                <view v-if="newHonors.length" class="new-honor">
                    <view class="new-honor-title mono">NEW TITLE</view>
                    <view class="new-honor-item" v-for="honor in newHonors" :key="honor.key">
                        <view class="new-honor-emblem">{{ honor.emblem }}</view>
                        <view class="new-honor-main">
                            <view class="new-honor-name">{{ honor.name }}</view>
                            <view class="new-honor-desc">{{ honor.desc }}</view>
                        </view>
                    </view>
                </view>

                <view class="win-actions">
                    <view class="btn btn-ghost win-btn" @tap="handleReplay">再玩一次</view>
                    <view class="btn btn-primary win-btn" @tap="handleNext">
                        {{ isLast ? '查看称号' : '下一关' }}
                    </view>
                </view>
                <view class="win-back" @tap="handleBack">返回关卡列表</view>
            </view>
        </view>
    </view>
</template>

<script>
import { LEVEL_COUNT, getLevel, getChapter } from '@level-data';
import { createGame } from '@/utils/game-engine';
import { loadProgress, recordClear, getLevelRecord } from '@/utils/progress-store';
import { evaluate } from '@/utils/honors';
// 直接进对局页时也要过一遍解锁校验，避免绕过选关页（改 URL / 分享卡片）跳关
import { isLevelLocked } from '@/utils/app-config';

export default {
    data() {
        return {
            total: LEVEL_COUNT,
            // 当前关卡（1 起），重置 / 切关都会同步改这几个展示字段
            levelId: 1,
            levelPad: '01',
            levelName: '',
            chapterName: '',
            par: 0,
            // parKind: 'exact' 最优 / 'ref' 参考解 / 'none' 未算出（par 为 0，界面显示 —）
            parKind: 'none',
            parText: '--',
            bestText: '--',
            // cell 是单格像素边长，computeLayout() 里按窗口大小算出来，
            // 棋盘和每个格子都用绝对定位 + 这个值拼 style 字符串
            cell: 36,
            // 页面高度写死成 windowHeight：100vh 在小程序里包含导航栏，H5 下会把底部按钮挤出屏幕
            pageStyle: '',
            boardStyle: '',
            playerStyle: '',
            // cells 是静态地形（墙/地板/目标），boxes/player 是动态层，分开渲染减少重排
            cells: [],
            boxes: [],
            steps: 0,
            pushes: 0,
            undoCount: 0,
            canUndo: false,
            stuckHint: false,
            showWin: false,
            grade: '',
            gradeClass: 'grade-b',
            winComment: '',
            // 本次通关新解锁的称号，通关弹窗里展示一次，不持久化
            newHonors: [],
            isLast: false,
        };
    },

    onLoad(query) {
        const id = Number(query && query.level) || 1;
        // 正式玩法下拦住未解锁的关卡：提示后直接退回选关页；
        // 测试模式（strictUnlock = false）里 isLevelLocked 恒为 false，可以随意跳关。
        if (isLevelLocked(id, loadProgress().unlocked)) {
            uni.showToast({
                title: '先通关第 ' + (id - 1) + ' 关',
                icon: 'none',
            });
            uni.redirectTo({
                url: '/pages/levels/levels',
            });
            return;
        }
        this.startLevel(id);
    },

    methods: {
        /**
         * 载入某一关并重建对局对象。
         * 「下一关」不跳页面而是原地 startLevel，避免页面栈越堆越深（最多 10 层会跳不动）。
         */
        startLevel(id) {
            const level = getLevel(id);
            this.game = createGame(level);
            this.levelId = level.id;
            // 关卡号补三位：生产版 190 关、测试版 665 关都够用，两位会把 100 显示成 00
            this.levelPad = String(level.id).padStart(3, '0');
            this.levelName = level.name;
            this.chapterName = getChapter(level.chapter).name;
            this.par = level.par;
            this.parKind = level.parKind || 'none';
            // 未算出最优的关卡不显示数字，避免出现「BEST 0」这种误导
            this.parText = level.par > 0 ? String(level.par) : '--';
            this.isLast = level.id >= LEVEL_COUNT;
            this.showWin = false;
            this.newHonors = [];

            const record = getLevelRecord(loadProgress(), level.id);
            // 没通关过就显示关卡的理论步数（没有就显示 --），让玩家进场前知道目标
            this.bestText = record ? String(record.bestSteps) : this.parText;

            uni.setNavigationBarTitle({
                title: '推箱子',
            });

            this.computeLayout();
            this.render();
        },

        /**
         * 按窗口尺寸算格子边长。
         * 横向扣掉 40px 页面留白，纵向扣掉 HUD + 提示 + 方向键的固定高度（366px），
         * 再取横纵较小的那个，保证棋盘不会被裁；夹在 22~58px 之间避免超小屏/超大屏失真。
         */
        computeLayout() {
            let info = {};
            try {
                info = uni.getWindowInfo ? uni.getWindowInfo() : uni.getSystemInfoSync();
            } catch (error) {
                info = {};
            }
            const winW = info.windowWidth || 375;
            const winH = info.windowHeight || 667;
            this.pageStyle = 'height:' + winH + 'px;';
            const availW = winW - 40;
            const availH = Math.max(220, winH - 366);
            // 下限从 22 降到 8：后半段有 33 列宽、25 行高的大关卡，
            // 22px 会把棋盘撑到 700 多像素，手机上直接被裁掉；小格子虽然粗糙，但至少完整可见
            const cell = Math.max(
                8,
                Math.min(58, Math.floor(Math.min(availW / this.game.width, availH / this.game.height)))
            );
            this.cell = cell;
            this.boardStyle =
                'width:' + cell * this.game.width + 'px;height:' + cell * this.game.height + 'px;';
        },

        /**
         * 把引擎状态刷成视图数据。
         * 每次移动 / 撤销 / 重玩都整体重建 cells（量级几十个，代价可接受），
         * 换来的是「视图永远等于引擎状态」，不需要手工维护局部更新。
         */
        render() {
            const game = this.game;
            const state = game.getState();
            const cell = this.cell;
            // 先把箱子位置做成 hash，判断目标点是否被压住时 O(1) 查询
            const boxSet = {};
            state.boxes.forEach((box) => {
                boxSet[box.row + ',' + box.col] = true;
            });

            const cells = [];
            for (let r = 0; r < game.height; r += 1) {
                for (let c = 0; c < game.width; c += 1) {
                    const wall = game.isWall(r, c);
                    // 墙已经覆盖了地图外，这里单独取一次 void 标记供渲染分支使用
                    const isVoid = game.isVoid ? game.isVoid(r, c) : false;
                    const goal = !wall && game.isGoal(r, c);
                    cells.push({
                        key: 'c' + r + '_' + c,
                        wall,
                        void: isVoid,
                        goal,
                        covered: goal && boxSet[r + ',' + c] === true,
                        style:
                            'left:' +
                            c * cell +
                            'px;top:' +
                            r * cell +
                            'px;width:' +
                            cell +
                            'px;height:' +
                            cell +
                            'px;',
                    });
                }
            }

            this.cells = cells;
            this.boxes = state.boxes.map((box) => ({
                id: box.id,
                onGoal: game.isGoal(box.row, box.col),
                style:
                    'left:' +
                    box.col * cell +
                    'px;top:' +
                    box.row * cell +
                    'px;width:' +
                    cell +
                    'px;height:' +
                    cell +
                    'px;',
            }));
            this.playerStyle =
                'left:' +
                state.player.col * cell +
                'px;top:' +
                state.player.row * cell +
                'px;width:' +
                cell +
                'px;height:' +
                cell +
                'px;';
            this.steps = state.steps;
            this.pushes = state.pushes;
            this.undoCount = state.undoCount;
            this.canUndo = game.canUndo();
            this.stuckHint = this.detectStuck(state.boxes);
        },

        /**
         * 死角预判：箱子不在目标点上，且同一方向的两侧都是墙 → 已经推不出来了。
         * 这里只覆盖最直观的「墙角死锁」，复杂的连锁死锁不检测（引擎允许玩家踩坑再撤销），
         * 所以它只用来弹一句提示，不影响任何规则。
         */
        detectStuck(boxes) {
            const game = this.game;
            for (let i = 0; i < boxes.length; i += 1) {
                const box = boxes[i];
                if (game.isGoal(box.row, box.col)) {
                    continue;
                }
                const vertical =
                    game.isWall(box.row - 1, box.col) || game.isWall(box.row + 1, box.col);
                const horizontal =
                    game.isWall(box.row, box.col - 1) || game.isWall(box.row, box.col + 1);
                if (vertical && horizontal) {
                    return true;
                }
            }
            return false;
        },

        /**
         * 单步操作入口：按钮和滑动手势共用。
         * 失败分两种：撞墙静默（震动一下即可，玩家自己看得出来），
         * 「两个箱子挨着」才给文案提示——这种情况不看提示会以为点击失效。
         */
        handleMove(dr, dc) {
            if (!this.game || this.showWin) {
                return;
            }
            const result = this.game.move(dr, dc);
            if (!result.ok) {
                if (result.reason === 'TWO_BOXES') {
                    this.hint('两个箱子挨在一起，推不动，先分开它们');
                }
                this.buzz();
                return;
            }
            this.render();
            if (this.game.isWin()) {
                this.handleWin();
            }
        },

        handleUndo() {
            // 通关弹窗显示期间锁住操作，否则玩家能在弹窗背后把局面改掉
            if (!this.game || this.showWin) {
                return;
            }
            if (!this.game.undo()) {
                return;
            }
            this.render();
        },

        /** 重玩：引擎重置后整屏重画，通关弹窗一并收掉 */
        handleRestart() {
            if (!this.game) {
                return;
            }
            this.game.restart();
            this.render();
        },

        /**
         * 通关结算。
         * 评级只跟步数有关：≤ par 是 S，≤ 125% par 是 A，其余 B。
         * 称号用「结算前后各算一次快照」求差集，只把本次新解锁的拿出来展示。
         */
        handleWin() {
            const steps = this.steps;
            const par = this.par;
            let grade = 'B';
            let gradeClass = 'grade-b';
            let comment = '稳妥搬运 · 箱子全到位了';
            if (this.parKind === 'none') {
                // 大关卡算不出最优步数，就没有「差多少」这个概念，直接不给评级
                grade = '—';
                comment = '搬运完成 · 本关未计算最优步数';
            } else if (steps <= par) {
                grade = 'S';
                gradeClass = 'grade-s';
                comment = this.parKind === 'ref'
                    ? '完美路线 · 追平了参考解'
                    : '完美路线 · 一步都没多走';
            } else if (steps <= Math.ceil(par * 1.25)) {
                grade = 'A';
                gradeClass = 'grade-a';
                comment = '利落搬运 · 离最优只差一点';
            }

            // before：结算前已解锁的称号 key 集合；recordClear 之后再算一次，差集就是「本次新增」
            const before = evaluate(loadProgress(), LEVEL_COUNT)
                .filter((item) => item.unlocked)
                .map((item) => item.key);
            const saved = recordClear(
                this.levelId,
                { steps, par, undoCount: this.undoCount },
                LEVEL_COUNT
            );
            const after = evaluate(saved.progress, LEVEL_COUNT);
            const newHonors = after.filter(
                (item) => item.unlocked && before.indexOf(item.key) === -1
            );

            if (saved.isNewBest && saved.record && saved.record.clears > 1) {
                comment = '新纪录 · ' + comment;
            }

            this.bestText = saved.record ? String(saved.record.bestSteps) : this.bestText;
            this.grade = grade;
            this.gradeClass = gradeClass;
            this.winComment = comment;
            this.newHonors = newHonors;
            this.showWin = true;
            this.buzz();
        },

        /** 弹窗里的「再玩一次」：只重置局面，不退出当前关 */
        handleReplay() {
            this.game.restart();
            this.showWin = false;
            this.newHonors = [];
            this.render();
        },

        /**
         * 「下一关」：最后一关通完直接去称号墙，否则原地切关（不压新页面栈）。
         * 正式玩法下 recordClear 已经把 unlocked 推到 id+1，所以这里不会被解锁校验拦住。
         */
        handleNext() {
            if (this.isLast) {
                uni.redirectTo({
                    url: '/pages/honors/honors',
                });
                return;
            }
            this.startLevel(this.levelId + 1);
        },

        /**
         * 返回选关页。
         * 用 redirectTo 而不是 navigateBack：从首页直接「继续」进来时页面栈里没有选关页，
         * navigateBack 会退到首页，和按钮文案不符。
         */
        handleBack() {
            uni.redirectTo({
                url: '/pages/levels/levels',
            });
        },

        /** 记录滑动起点，真正的方向判定放到 onTouchEnd（需要位移量） */
        onTouchStart(event) {
            const touch = event.touches && event.touches[0];
            if (!touch) {
                return;
            }
            this.touchStart = { x: touch.clientX, y: touch.clientY };
        },

        /**
         * 滑动转方向。
         * 24px 以下视为误触（点击也会产生微小位移），超过阈值后按「横竖哪个位移大」取主轴，
         * 保证斜着划也能走一步，不会因为判断严格而漏操作。
         */
        onTouchEnd(event) {
            if (!this.touchStart) {
                return;
            }
            const touch = (event.changedTouches && event.changedTouches[0]) || null;
            const start = this.touchStart;
            this.touchStart = null;
            if (!touch) {
                return;
            }
            const dx = touch.clientX - start.x;
            const dy = touch.clientY - start.y;
            const threshold = 24;
            if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) {
                return;
            }
            if (Math.abs(dx) > Math.abs(dy)) {
                this.handleMove(0, dx > 0 ? 1 : -1);
            } else {
                this.handleMove(dy > 0 ? 1 : -1, 0);
            }
        },

        /** 轻提示，1.5 秒内只弹一次：连续撞箱子时不至于叠一排 toast */
        hint(text) {
            const now = Date.now();
            if (this.lastHintAt && now - this.lastHintAt < 1500) {
                return;
            }
            this.lastHintAt = now;
            uni.showToast({
                title: text,
                icon: 'none',
                duration: 1400,
            });
        },

        buzz() {
            try {
                uni.vibrateShort({ type: 'light' });
            } catch (error) {
                // H5 / 部分机型不支持震动，静默降级
            }
        },
    },

    onShareAppMessage() {
        return {
            title: '推箱子 · 第 ' + this.levelId + ' 关',
            path: '/pages/index/index',
        };
    },
};
</script>

<style scoped>
/* 整页竖向弹性布局：HUD 顶部、棋盘居中吃掉剩余空间、操作区固定底部。
   高度由 pageStyle 写成 px（windowHeight），避免 100vh 把底部按钮挤出屏幕。 */
.game-page {
    height: 100vh;
    padding: 16rpx 20rpx 24rpx;
    background-color: #1b1d20;
    display: flex;
    flex-direction: column;
    align-items: center;
}

/* ---------- HUD：等宽字控制台 ---------- */

.hud {
    width: 100%;
    background-color: #25282c;
    border: 2rpx solid #34383d;
    border-radius: 14rpx;
    padding: 16rpx 20rpx 18rpx;
}

.hud-head {
    display: flex;
    align-items: baseline;
    padding-bottom: 12rpx;
    border-bottom: 2rpx dashed #3a3f45;
}

.hud-key {
    font-size: 20rpx;
    color: #6f9f78;
    letter-spacing: 2rpx;
}

.hud-level {
    margin-left: 12rpx;
    font-size: 30rpx;
    font-weight: 700;
    color: #e0b062;
}

.hud-chapter {
    margin-left: auto;
    padding-left: 12rpx;
    font-size: 19rpx;
    letter-spacing: 2rpx;
    color: #6f9f78;
    flex-shrink: 0;
}

.hud-name {
    margin-left: 16rpx;
    font-size: 26rpx;
    color: #d8d5cf;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.hud-grid {
    display: flex;
    padding-top: 14rpx;
}

.hud-item {
    width: 25%;
    display: flex;
    flex-direction: column;
    align-items: center;
    border-left: 2rpx dashed #3a3f45;
}

.hud-item:first-child {
    border-left: 0;
}

.hud-val {
    font-size: 30rpx;
    font-weight: 700;
    line-height: 1.2;
    color: #f2f0ea;
}

.hud-item .hud-key {
    margin-top: 6rpx;
    font-size: 17rpx;
    letter-spacing: 1rpx;
}

.hud-best {
    color: #e0b062;
}

/* ---------- 棋盘 ---------- */
/* 棋盘外框是「木框 + 内阴影」，坐标全部由 style 字符串给出，这里只管观感 */

.board-wrap {
    margin: auto 0;
    padding: 10px;
    border-radius: 14rpx;
    background-color: #23262a;
    border: 2rpx solid #34383d;
    box-shadow: 0 14rpx 34rpx rgba(0, 0, 0, 0.45), inset 0 0 0 2rpx rgba(0, 0, 0, 0.25);
}

.board {
    position: relative;
    background-color: #17191c;
    border-radius: 6px;
    overflow: hidden;
}

.cell {
    position: absolute;
    left: 0;
    top: 0;
}

.wall {
    position: absolute;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
}

.floor {
    position: absolute;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
    background-color: #17191c;
}

/* 地图外空白：只占位不绘制，让棋盘底色透出来（不规则关卡靠它保持原貌） */
.void {
    position: absolute;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
    background-color: transparent;
}

.floor-face {
    position: absolute;
    left: 1px;
    top: 1px;
    right: 1px;
    bottom: 1px;
}

.goal {
    position: absolute;
    left: 12%;
    top: 12%;
    right: 12%;
    bottom: 12%;
    border-radius: 6px;
    background-color: rgba(238, 247, 252, 0.14);
    box-shadow: inset 0 0 0 3px rgba(250, 252, 255, 0.95), 0 0 9px rgba(198, 232, 255, 0.45);
    animation: goal-breathe 2.4s ease-in-out infinite;
}

.goal.covered {
    opacity: 0.3;
}

@keyframes goal-breathe {
    0%,
    100% {
        opacity: 1;
    }
    50% {
        opacity: 0.6;
    }
}

.crate {
    position: absolute;
    left: 0;
    top: 0;
    transition: left 0.1s ease-out, top 0.1s ease-out;
    z-index: 2;
}

/* ---------- 搬运工 ---------- */

.player {
    position: absolute;
    left: 0;
    top: 0;
    transition: left 0.1s ease-out, top 0.1s ease-out;
    z-index: 3;
}

.walker {
    position: absolute;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
}

.w-shadow {
    position: absolute;
    left: 16%;
    right: 16%;
    bottom: 4%;
    height: 12%;
    border-radius: 50%;
    background-color: rgba(0, 0, 0, 0.4);
}

.w-cap {
    position: absolute;
    left: 21%;
    top: 6%;
    width: 58%;
    height: 19%;
    border-radius: 46% 46% 16% 16%;
    background-image: linear-gradient(#4cb457, #2f8a3d);
    box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.18);
}

.w-face {
    position: absolute;
    left: 25%;
    top: 22%;
    width: 50%;
    height: 26%;
    border-radius: 34%;
    background-image: linear-gradient(#f7d3ab, #e9b98c);
}

.w-eye {
    position: absolute;
    top: 38%;
    width: 13%;
    height: 30%;
    border-radius: 40%;
    background-color: #23282c;
}

.w-eye-l {
    left: 22%;
}

.w-eye-r {
    right: 22%;
}

.w-brim {
    position: absolute;
    left: 17%;
    top: 21%;
    width: 66%;
    height: 7%;
    border-radius: 4px;
    background-image: linear-gradient(#3a9445, #2c7c37);
    box-shadow: 0 2px 2px rgba(0, 0, 0, 0.18);
}

.w-body {
    position: absolute;
    left: 21%;
    top: 46%;
    width: 58%;
    height: 30%;
    border-radius: 30% 30% 22% 22%;
    background-image: linear-gradient(#e05a45, #b43a2c);
    box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.16);
}

.w-hand {
    position: absolute;
    top: 57%;
    width: 14%;
    height: 14%;
    border-radius: 50%;
    background-image: linear-gradient(#f7d3ab, #e5b184);
}

.w-hand-l {
    left: 10%;
}

.w-hand-r {
    right: 10%;
}

.w-apron {
    position: absolute;
    left: 34%;
    top: 54%;
    width: 32%;
    height: 22%;
    border-radius: 12% 12% 20% 20%;
    background-color: #f4ecdd;
}

.w-foot {
    position: absolute;
    bottom: 6%;
    width: 26%;
    height: 14%;
    border-radius: 46% 46% 30% 30%;
    background-image: linear-gradient(#49c0cb, #2b8d98);
}

.w-foot-l {
    left: 17%;
}

.w-foot-r {
    right: 17%;
}

/* ---------- 提示 ---------- */

.tips {
    height: 44rpx;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 8rpx;
}

.swipe {
    font-size: 20rpx;
    color: #5f666e;
    letter-spacing: 1rpx;
}

.stuck {
    font-size: 21rpx;
    color: #e08a52;
}

/* ---------- 操作区：灰方块按钮 ---------- */

.controls {
    width: 100%;
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    margin-top: 6rpx;
}

.pad {
    display: flex;
    flex-wrap: wrap;
    width: 318rpx;
}

.pad-slot,
.key {
    width: 102rpx;
    height: 102rpx;
    margin: 2rpx;
    border-radius: 12rpx;
}

.key {
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: #3a3e43;
    border: 2rpx solid #4a4f55;
    box-shadow: 0 5rpx 0 #23262a;
}

.key-on {
    background-color: #4a4f55;
    box-shadow: 0 2rpx 0 #23262a;
    transform: translateY(3rpx);
}

.key-mid {
    background-color: #2a2d31;
    border-color: #383d42;
    box-shadow: none;
}

.mid-crate {
    width: 42%;
    height: 42%;
    border-radius: 3px;
    background-image: linear-gradient(155deg, #ecd4a4, #cfa055);
    box-shadow: inset 0 0 0 2px #d9803a;
}

.tri {
    width: 0;
    height: 0;
    border-left: 13rpx solid transparent;
    border-right: 13rpx solid transparent;
}

.tri-up {
    border-bottom: 20rpx solid #e9e7e2;
}

.tri-down {
    border-top: 20rpx solid #e9e7e2;
}

.tri-left {
    border-top: 13rpx solid transparent;
    border-bottom: 13rpx solid transparent;
    border-right: 20rpx solid #e9e7e2;
    border-left: 0;
}

.tri-right {
    border-top: 13rpx solid transparent;
    border-bottom: 13rpx solid transparent;
    border-left: 20rpx solid #e9e7e2;
    border-right: 0;
}

.actions {
    display: flex;
    flex-direction: column;
}

.action {
    width: 128rpx;
    height: 102rpx;
    margin-bottom: 14rpx;
    border-radius: 12rpx;
    background-color: #3a3e43;
    border: 2rpx solid #4a4f55;
    box-shadow: 0 5rpx 0 #23262a;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
}

.action-on {
    background-color: #4a4f55;
    box-shadow: 0 2rpx 0 #23262a;
    transform: translateY(3rpx);
}

.action.disabled {
    background-color: #26292d;
    border-color: #2f3338;
    box-shadow: 0 5rpx 0 #1b1d20;
}

.act-icon {
    font-size: 34rpx;
    line-height: 1;
    color: #e9e7e2;
}

.act-label {
    margin-top: 6rpx;
    font-size: 19rpx;
    color: #a8aeb5;
    letter-spacing: 1rpx;
}

.action.disabled .act-icon,
.action.disabled .act-label {
    color: #5a6169;
}

/* ---------- 通关弹窗 ---------- */
/* z-index 必须高于棋盘里的绝对定位元素（box/player 自带层级），否则卡片会被小人穿透 */

.mask {
    position: fixed;
    z-index: 50;
    left: 0;
    top: 0;
    right: 0;
    bottom: 0;
    background-color: rgba(10, 11, 12, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 44rpx;
}

.win-card {
    width: 100%;
    max-height: 86vh;
    padding: 44rpx 32rpx 30rpx;
    border-radius: 18rpx;
    background-color: #25282c;
    border: 2rpx solid #3c4247;
    box-shadow: 0 20rpx 50rpx rgba(0, 0, 0, 0.5);
    display: flex;
    flex-direction: column;
    align-items: center;
    animation: card-pop 0.22s ease-out;
}

@keyframes card-pop {
    from {
        opacity: 0;
        transform: scale(0.94) translateY(12rpx);
    }
    to {
        opacity: 1;
        transform: scale(1) translateY(0);
    }
}

.grade {
    width: 108rpx;
    height: 108rpx;
    border-radius: 50%;
    font-size: 50rpx;
    font-weight: 800;
    line-height: 100rpx;
    text-align: center;
    color: #1b1d20;
    border: 4rpx solid rgba(255, 255, 255, 0.24);
}

.grade-s {
    background-color: #e0b062;
    box-shadow: 0 0 24rpx rgba(224, 176, 98, 0.55);
}

.grade-a {
    background-color: #8fb1d8;
}

.grade-b {
    background-color: #9aa2ab;
}

.win-title {
    margin-top: 22rpx;
    font-size: 26rpx;
    letter-spacing: 4rpx;
    color: #e0b062;
}

.win-comment {
    margin-top: 12rpx;
    font-size: 25rpx;
    color: #9aa0a8;
}

.win-stats {
    width: 100%;
    display: flex;
    margin-top: 28rpx;
    padding: 22rpx 0;
    border-radius: 12rpx;
    background-color: #1e2124;
    border: 2rpx solid #32373c;
}

.win-stat {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
}

.win-num {
    font-size: 36rpx;
    font-weight: 700;
    color: #f2f0ea;
}

.win-label {
    margin-top: 6rpx;
    font-size: 18rpx;
    color: #6f9f78;
    letter-spacing: 2rpx;
}

.new-honor {
    width: 100%;
    margin-top: 22rpx;
    padding: 20rpx;
    border-radius: 12rpx;
    background-color: #2b2620;
    border: 2rpx solid #4a3b26;
}

.new-honor-title {
    font-size: 18rpx;
    color: #c79a52;
    letter-spacing: 3rpx;
    margin-bottom: 14rpx;
}

.new-honor-item {
    display: flex;
    align-items: center;
}

.new-honor-item + .new-honor-item {
    margin-top: 16rpx;
}

.new-honor-emblem {
    width: 60rpx;
    height: 60rpx;
    margin-right: 18rpx;
    border-radius: 50%;
    background-color: #17191c;
    border: 2rpx solid #4a3b26;
    color: #f0c46f;
    font-size: 26rpx;
    font-weight: 700;
    line-height: 56rpx;
    text-align: center;
    flex-shrink: 0;
}

.new-honor-name {
    font-size: 28rpx;
    font-weight: 700;
    color: #f2e6cd;
}

.new-honor-desc {
    margin-top: 4rpx;
    font-size: 22rpx;
    color: #a08a63;
}

.win-actions {
    width: 100%;
    display: flex;
    margin-top: 28rpx;
}

.win-btn {
    flex: 1;
    height: 84rpx;
    font-size: 28rpx;
}

.win-btn:first-child {
    margin-right: 16rpx;
}

.win-back {
    margin-top: 22rpx;
    font-size: 23rpx;
    color: #7d848c;
}
</style>
