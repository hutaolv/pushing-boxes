<template>
    <view class="game-page" :style="pageStyle">
        <!-- HUD：关卡信息 + 四个计数（步数 / 推箱 / 最佳 / 撤销） -->
        <view class="hud">
            <view class="hud-head">
                <text class="hud-key">关卡</text>
                <text class="hud-level mono">#{{ levelPad }}</text>
                <text class="hud-name">{{ levelName }}</text>
                <text class="hud-chapter">{{ chapterName }}</text>
            </view>
            <view class="hud-grid">
                <view class="hud-item">
                    <text class="hud-val mono">{{ steps }}</text>
                    <text class="hud-key">步数</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val mono">{{ pushes }}</text>
                    <text class="hud-key">推箱</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val hud-best mono">{{ bestText }}</text>
                    <text class="hud-key">最佳</text>
                </view>
                <view class="hud-item">
                    <text class="hud-val mono">{{ undoCount }}</text>
                    <text class="hud-key">撤销</text>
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

                <!-- 点击落点提示：走路期间常亮闪烁，到达后 320ms 淡出。
                     blink 类负责「一直闪」，flash 类负责「收尾」，见 methods.showTapMark -->
                <view v-if="tapMark" :class="['tap-mark', tapMarkBlink ? 'blink' : 'flash']" :style="tapMark"></view>

                <!-- 动态层：箱子。onGoal 时换成金色描边，一眼看出哪些已就位 -->
                <view v-for="box in boxes" :key="box.id" class="crate" :style="box.style">
                    <view :class="['tile-crate', box.onGoal ? 'done' : '']">
                        <view class="tile-crate-band"></view>
                    </view>
                </view>

                <!-- 玩家小人：贴图来自 static/player.png，由 tools/prepare-player-sprite.cjs 生成
                     （白底抠除 → 裁到角色边界 → 去毛边 → 等比缩放，脚贴图片底边）。
                     全身 Q 版，头身比约 1:1.6：大格子能看出帽子和胡子，
                     8px 极限格子退化成蓝白 + 深色的色块，仍然认得出是人。
                     换图只需重跑那个脚本，不用碰样式 -->
                <view class="player" :style="playerStyle">
                    <image class="w-sprite" src="/static/player.png" mode="aspectFit"></image>
                </view>
            </view>
        </view>

        <!-- 提示行：卡死角时优先显示警告，否则提示两种操作方式，两个文案互斥 -->
        <view class="tips">
            <text v-if="stuckHint" class="stuck mono">! 有箱子卡进死角了，撤销一步</text>
            <text v-else class="swipe mono">点击格子走过去 · 也可以滑动</text>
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
                <view class="win-title">第 {{ levelPad }} 关 · 通关</view>
                <view class="win-comment">{{ winComment }}</view>

                <view class="win-stats">
                    <view class="win-stat">
                        <text class="win-num mono">{{ steps }}</text>
                        <text class="win-label">步数</text>
                    </view>
                    <view class="win-stat">
                        <!-- 这里显示的是关卡目标步数（par），不是个人最佳，所以标「目标」 -->
                        <text class="win-num mono">{{ parText }}</text>
                        <text class="win-label">目标</text>
                    </view>
                    <view class="win-stat">
                        <text class="win-num mono">{{ undoCount }}</text>
                        <text class="win-label">撤销</text>
                    </view>
                </view>

                <!-- 只有本次通关新解锁的称号才会出现在这里 -->
                <view v-if="newHonors.length" class="new-honor">
                    <view class="new-honor-title">解锁新称号</view>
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
// 分享文案 / 落地页统一走 share.js，避免各页写各自的标题和 path
import { shareMessage, shareTimeline } from '@/utils/share';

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
            // ---- 点击寻路相关 ----
            // 棋盘（.board）在屏幕上的位置，点击时用它把触点换算成行列；onReady / 尺寸变化时重测
            boardRect: null,
            // 逐格行走的定时器与令牌：令牌自增后，已排队但没执行的回调会自行退出
            walkTimer: null,
            walkToken: 0,
            // 当前这一段自动行走已走的步数，走完结算进 walkBatch
            walkMoved: 0,
            // 最近一整段自动行走的步数：撤销时整段回退。手动操作会清零
            walkBatch: 0,
            // 落点高亮的 style 字符串，空串表示不显示
            tapMark: '',
            // true = 闪烁态（自动行走过程中一直闪）；false = 收尾淡出态（320ms 后消失）
            tapMarkBlink: false,
            tapMarkTimer: null,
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

    onReady() {
        // 棋盘位置要等首帧渲染完才准；点击换算格子依赖它，先测一次
        this.measureBoard();
    },

    onResize() {
        // 横竖屏切换后格子边长和棋盘位置都会变，重算布局并重新测量
        if (!this.game) {
            return;
        }
        this.computeLayout();
        this.render();
        this.measureBoard();
    },

    onHide() {
        // 切后台时停掉自动行走：定时器在后台继续跑会出现「回来发现小人自己走完了」
        this.stopWalk();
    },

    onUnload() {
        // 页面销毁前清掉定时器，避免回调打到已卸载的页面实例上
        this.stopWalk();
        if (this.tapMarkTimer) {
            clearTimeout(this.tapMarkTimer);
            this.tapMarkTimer = null;
        }
    },

    methods: {
        /**
         * 载入某一关并重建对局对象。
         * 「下一关」不跳页面而是原地 startLevel，避免页面栈越堆越深（最多 10 层会跳不动）。
         */
        startLevel(id) {
            // 换关前必须停掉上一关的自动行走：
            // 定时器回调里读的是 this.game，换了对象就会拿着旧路径在新关卡上走
            this.stopWalk();
            this.walkBatch = 0;
            this.playerStyle = '';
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
         * 棋盘轻点：换算成行列，让小人在最短路上走过去。
         * 触点换算依赖 boardRect（.board 自身没有内边距，外层 .board-wrap 的 10px 不在格子区里），
         * 所以 (x - left) / cell 取整就是列号，不用再扣 padding。
         * @param {number} clientX 触点横坐标
         * @param {number} clientY 触点纵坐标
         * @param {boolean} [retried] 是否已经补测过棋盘位置（防无限递归）
         */
        handleBoardTap(clientX, clientY, retried) {
            if (!this.game || this.showWin) {
                return;
            }
            const rect = this.boardRect;
            // onReady 与首帧渲染有先后，极少数情况首次点击时还没测到；补测一次再重试
            if (!rect) {
                if (retried) {
                    return;
                }
                this.measureBoard(() => this.handleBoardTap(clientX, clientY, true));
                return;
            }
            const col = Math.floor((clientX - rect.left) / this.cell);
            const row = Math.floor((clientY - rect.top) / this.cell);
            if (!this.game.inBounds(row, col)) {
                return;
            }
            // 先亮出落点：大地图单格只有 8px，不闪一下玩家不知道点到了哪一格
            this.showTapMark(row, col);

            const path = this.game.findPath(row, col);
            // null = 墙 / 箱子 / 被围死走不到。震动一下即可，尤其是点到箱子：
            // 点击移动绝不推箱，一次误点就可能把箱子送进死角，推箱始终留给玩家手动决定
            if (!path) {
                this.buzz();
                // 走不过去就别让高亮一直闪，否则玩家会以为还在赶路
                this.fadeTapMark();
                return;
            }
            // 空数组 = 已经站在这格上，不用动
            if (!path.length) {
                this.fadeTapMark();
                return;
            }
            this.startWalk(path);
        },

        /**
         * 测量棋盘在屏幕上的位置。
         * 页面不滚动，boundingClientRect 拿到的就是视口坐标，与 touch 事件的 clientX/Y 同一坐标系。
         * @param {Function} [callback] 测量结束后的回调（首次点击补测时用）
         */
        measureBoard(callback) {
            uni.createSelectorQuery()
                .select('.board')
                .boundingClientRect((rect) => {
                    if (rect && rect.width) {
                        this.boardRect = { left: rect.left, top: rect.top };
                    }
                    if (typeof callback === 'function') {
                        callback();
                    }
                })
                .exec();
        },

        /**
         * 落点高亮：切到闪烁态并常驻。
         * 高亮不再「闪一下就消失」——走路要几秒，玩家得能一直看到目标格在哪，
         * 只有到达（finishWalk）或被手动操作打断（stopWalk）时才调用 fadeTapMark 收尾。
         */
        showTapMark(row, col) {
            const cell = this.cell;
            this.tapMark =
                'left:' +
                col * cell +
                'px;top:' +
                row * cell +
                'px;width:' +
                cell +
                'px;height:' +
                cell +
                'px;';
            this.tapMarkBlink = true;
            // 上一段残留的收尾计时器必须清掉，否则新标记刚亮起就会被它抹掉
            if (this.tapMarkTimer) {
                clearTimeout(this.tapMarkTimer);
                this.tapMarkTimer = null;
            }
        },

        /**
         * 落点高亮收尾：从闪烁态切到淡出态，320ms 后清空。
         * 不直接删元素是因为硬切会「啪」一下消失，淡出更像落子收束。
         */
        fadeTapMark() {
            if (!this.tapMark) {
                return;
            }
            // 换 class 触发 .tap-mark.flash 动画；两个 keyframes 名字不同，动画会从头播
            this.tapMarkBlink = false;
            if (this.tapMarkTimer) {
                clearTimeout(this.tapMarkTimer);
            }
            this.tapMarkTimer = setTimeout(() => {
                this.tapMark = '';
                this.tapMarkTimer = null;
            }, 320);
        },

        /**
         * 沿最短路径逐格走过去。
         * 每格只调一次 move + 刷新小人位置，不重建地形与箱子：
         * 自动行走不推箱，cells / boxes 全程不变，而全量 render 会把 630 个格子对象重建几十遍。
         * @param {Array<{dr:number,dc:number}>} path findPath 返回的方向序列
         */
        startWalk(path) {
            // 上一段先结算（把已走的步数记进 walkBatch），再开始新的一段。
            // 这里用 haltWalk 而不是 stopWalk：落点高亮是刚点下的那一格，
            // 走 stopWalk 会顺手把它淡出，等于新标记亮不起来
            this.haltWalk();
            const token = this.walkToken + 1;
            this.walkToken = token;
            this.walkMoved = 0;
            // 长路径按比例提速，避免点一下要等太久，但必须比 CSS 过渡（0.07s）长，
            // 否则小人还没走到位就被下一步覆盖，视觉上会变成瞬移而不是走路。
            // 下限 105ms：比过渡 70ms 多留 35ms 停顿，大图长路径也能看清一格一格挪。
            // 上限 200ms：短路径（≤20 格）恒定 200ms，5 格/秒，明显的落子感。
            // 基准 4000ms：20~38 格维持 200~105ms 的渐变，总时长稳定在 4 秒；
            // 更长的路径恒定 105ms（50 格约 5.3 秒），这一段是刻意放慢的，嫌熬人就把下限调回 90。
            const interval = Math.max(105, Math.min(200, Math.round(4000 / path.length)));
            let cursor = 0;
            const stepOnce = () => {
                // 令牌变了说明这段已被打断（新点击 / 方向键 / 撤销 / 重玩），直接退出
                if (token !== this.walkToken) {
                    return;
                }
                if (cursor >= path.length) {
                    this.finishWalk();
                    return;
                }
                const dir = path[cursor];
                cursor += 1;
                const result = this.game.move(dir.dr, dir.dc);
                if (!result.ok) {
                    // BFS 已经避开障碍，正常不会失败；真失败就停下，绝不硬走
                    this.finishWalk();
                    return;
                }
                this.walkMoved += 1;
                this.renderPlayer();
                this.walkTimer = setTimeout(stepOnce, interval);
            };
            stepOnce();
        },

        /** 走完一整段：记下步数供整段撤销，再用一次全量 render 兜底 */
        finishWalk() {
            this.walkTimer = null;
            this.walkBatch = this.walkMoved;
            this.walkMoved = 0;
            this.render();
            // 已经站到目标格上，高亮可以收了
            this.fadeTapMark();
            if (this.game.isWin()) {
                this.handleWin();
            }
        },

        /**
         * 只停行走，不动落点高亮。
         * startWalk 复用它：新一段连线刚开始，高亮要留着继续闪。
         */
        haltWalk() {
            if (this.walkTimer) {
                clearTimeout(this.walkTimer);
                this.walkTimer = null;
            }
            // 令牌自增：已经排队但还没执行的回调会因 token 不匹配而退出
            this.walkToken += 1;
            if (this.walkMoved > 0) {
                this.walkBatch = this.walkMoved;
                this.walkMoved = 0;
            }
        },

        /**
         * 停掉正在进行的自动行走，并收起落点高亮。
         * 已走的步数会结算进 walkBatch：中途改点别处时，撤销仍能退回上一段的起点。
         */
        stopWalk() {
            this.haltWalk();
            // 手动方向键 / 撤销 / 重玩 / 换关都会走到这里：
            // 这些操作之后目标格已经不作数了，高亮必须跟着消失
            this.fadeTapMark();
        },

        /** 走动时只刷新小人位置与步数：地形和箱子都没变，没必要重建 cells */
        renderPlayer() {
            const state = this.game.getState();
            const cell = this.cell;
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
            this.canUndo = this.game.canUndo();
        },

        /**
         * 单步操作入口：方向键、滑动手势、以及「点击寻路」里的每一格都走这里。
         * 失败分两种：撞墙静默（震动一下即可，玩家自己看得出来），
         * 「两个箱子挨着」才给文案提示——这种情况不看提示会以为点击失效。
         */
        handleMove(dr, dc) {
            if (!this.game || this.showWin) {
                return;
            }
            // 手动一步会打断自动行走；同时清掉「整段」语义，
            // 否则撤销会一次退回好几步之外，和玩家刚按的方向键对不上
            this.stopWalk();
            this.walkBatch = 0;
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
            // 先停掉自动行走，并把「走到一半」的步数结算进当前段
            this.stopWalk();
            // 自动寻路走过一整段时，一次撤销退回这段的起点：
            // 走 20 格要点 20 次撤销完全不讲道理，引擎那边整段只记 1 次 undoCount
            if (this.walkBatch > 0) {
                this.game.undoSteps(this.walkBatch);
                this.walkBatch = 0;
                this.render();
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
            // 重玩后撤销栈本来就空了，整段撤销的记账也要一起清掉
            this.stopWalk();
            this.walkBatch = 0;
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

        /** 记录触点起点，真正的判定放到 onTouchEnd（需要位移量判断点击还是滑动） */
        onTouchStart(event) {
            const touch = event.touches && event.touches[0];
            if (!touch) {
                return;
            }
            // 一碰棋盘就停掉自动行走：新指令优先，避免两股移动同时改局面
            this.stopWalk();
            this.touchStart = { x: touch.clientX, y: touch.clientY };
        },

        /**
         * 触点落在棋盘上时的三种处理：
         *   < 12px  —— 轻点：用「按下位置」换算格子，自动寻路走过去；
         *   12~24px —— 手指抖动，忽略（原逻辑就是丢弃，这里保持一致）；
         *   ≥ 24px  —— 滑动：按主轴方向走一步。
         * 用按下位置而不是抬起位置，是因为大地图上手指会轻微偏移，按下那一刻的格子才是玩家想点的。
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
            const moved = Math.max(Math.abs(dx), Math.abs(dy));

            if (moved < 12) {
                this.handleBoardTap(start.x, start.y);
                return;
            }
            const threshold = 24;
            if (moved < threshold) {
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
        // 文案带上关卡号与关卡名，好友点开看到的是「有人卡在第几关」的具体感，比通用标题有点击欲。
        // 但 path 故意不给 /pages/game/game?level=N：对方大概率没解锁这一关，
        // onLoad 的解锁校验会把他直接弹回选关页，等于分享了个死链，所以统一落到首页。
        return shareMessage(
            '推箱子第 ' + this.levelPad + ' 关「' + this.levelName + '」，你能过吗？'
        );
    },

    onShareTimeline() {
        // 朋友圈入口只有定义了本方法才会出现在胶囊菜单里
        return shareTimeline(
            '推箱子第 ' + this.levelPad + ' 关「' + this.levelName + '」，你能过吗？'
        );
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

/* HUD 标签改成中文后，字号从 20rpx 提到 22rpx、字距从 2rpx 收到 1rpx：
   汉字笔画密度远高于大写拉丁字母，原来的尺寸在横屏和窄屏上会糊成一团 */
.hud-key {
    font-size: 22rpx;
    color: #6f9f78;
    letter-spacing: 1rpx;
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
    font-size: 21rpx;
    letter-spacing: 1rpx;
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

/* 网格里的四个标签：原来 17rpx 是给 MOVES/PUSHES 这类大写字母留的细窄感，
   换成「步数 / 推箱 / 最佳 / 撤销」后 17rpx 只有 8px 出头，汉字会糊，提到 21rpx */
.hud-item .hud-key {
    margin-top: 6rpx;
    font-size: 21rpx;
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

/* 点击落点高亮：走路期间一直闪，到达后淡出。
   两种状态用两个 class 切换，不靠 JS 改透明度：
   - blink：常驻闪烁（infinite），玩家在路上始终能看见目标格；
   - flash：收尾，320ms 淡出后由 JS 把元素清掉。
   两个 keyframes 名字不同，class 一换动画就从第一帧重播，连点新格子时会自然「重新亮起」。 */
.tap-mark {
    position: absolute;
    left: 0;
    top: 0;
    box-sizing: border-box;
    border: 2px solid rgba(255, 236, 200, 0.9);
    border-radius: 6px;
    background-color: rgba(255, 236, 200, 0.16);
    box-shadow: 0 0 12rpx rgba(255, 214, 140, 0.5);
    pointer-events: none;
}

.tap-mark.blink {
    animation: tap-mark-blink 900ms ease-in-out infinite;
}

.tap-mark.flash {
    animation: tap-mark-fade 320ms ease-out forwards;
}

/* 闪烁：亮到 30% 再回满，留一段「全亮」的停留，避免一直处在半透明状态看不清 */
@keyframes tap-mark-blink {
    0% {
        opacity: 1;
        transform: scale(1);
    }
    50% {
        opacity: 0.3;
        transform: scale(0.96);
    }
    100% {
        opacity: 1;
        transform: scale(1);
    }
}

@keyframes tap-mark-fade {
    0% {
        opacity: 1;
        transform: scale(1.06);
    }
    60% {
        opacity: 0.85;
    }
    100% {
        opacity: 0;
        transform: scale(1);
    }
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
    /* 70ms：必须短于自动行走的最小间隔（85ms），否则每步过渡走不完就被下一步覆盖。
       手动单步移动时也更利落，不会拖着尾巴 */
    transition: left 0.07s ease-out, top 0.07s ease-out;
    z-index: 2;
}

/* ---------- 搬运工 ---------- */

.player {
    position: absolute;
    left: 0;
    top: 0;
    /* 与 .crate 保持一致：70ms 过渡 + 85ms 最小间隔 = 每步走完再停 15ms，看得清方向 */
    transition: left 0.07s ease-out, top 0.07s ease-out;
    z-index: 3;
}

/* 小人贴图：撑满格子（.player 的宽高由 playerStyle 按 cell 设置）。
   原图是正方形画布、角色居中竖排，aspectFit 既不会变形也不会被裁掉。
   角色脚部已经贴住图片底边，格子底部就是站立位置，不需要再补投影 */
.w-sprite {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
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

/* 通关标题从「LEVEL 001 CLEARED」改成中文，字距 4rpx 对汉字太散，收到 2rpx */
.win-title {
    margin-top: 22rpx;
    font-size: 28rpx;
    letter-spacing: 2rpx;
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
    font-size: 22rpx;
    color: #6f9f78;
    letter-spacing: 1rpx;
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
    font-size: 21rpx;
    color: #c79a52;
    letter-spacing: 1rpx;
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
