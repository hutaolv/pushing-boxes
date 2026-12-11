<template>
    <view class="game-page" :style="pageStyle">
        <!-- HUD：关卡信息 + 四个计数（步数 / 推箱 / 最佳 / 撤销） -->
        <view class="hud">
            <view class="hud-head">
                <text class="hud-key">关卡</text>
                <text class="hud-level mono">#{{ levelPad }}</text>
                <text class="hud-name">{{ levelName }}</text>
                <text class="hud-chapter">{{ chapterName }}</text>
                <!-- 音效开关：放在章节名右边，不占操作区的高度。
                     ♪ = 开启（金色），静音时变灰并划一道斜杠 -->
                <view :class="['hud-sfx', sfxOn ? '' : 'off']" @tap.stop="toggleSfx">
                    <text class="hud-sfx-icon">♪</text>
                </view>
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

        <!-- 提示行：推演中优先提示，卡死角时显示警告，否则提示两种操作方式 -->
        <view class="tips">
            <!-- 宗师推演中：只提示状态，不提供任何操作。
                 曾经做过「跳过」按钮：真机上小按钮命中率差、点下去像没反应，
                 而且推演本来就只有 9 秒左右，为此维护一个容易误触的入口不值当，
                 干脆去掉。剩下的步骤在切后台时由 onHide 内部一次走完（见 runReplayToEnd） -->
            <text v-if="solving" class="solving mono">宗师推演中 · 请稍候</text>
            <text v-else-if="stuckHint" class="stuck mono">! 有箱子卡进死角了，撤销一步</text>
            <text v-else class="swipe mono">点击格子走过去 · 也可以滑动</text>
        </view>

            <!-- 操作区：十字方向键 + 宗师 / 撤销 / 重玩 -->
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
                <!-- 宗师：卡关时让小人按离线解法把本关推完。
                     角标显示剩余次数（调试构建显示 ∞），次数为 0 或本关无解法时置灰。
                     规则与库存见 utils/pouch-store.js -->
                <view
                    :class="['action', 'action-pouch', pouchUsable && !solving ? '' : 'disabled']"
                    hover-class="action-on"
                    @tap="handlePouch"
                >
                    <text class="act-icon">宗</text>
                    <text class="act-label">宗师</text>
                    <!-- 角标跟按钮一起变灰：推演中按钮不可用，次数还亮着金色会显得「能点」 -->
                    <text :class="['pouch-badge', pouchUsable && !solving ? '' : 'badge-off']">{{ pouchText }}</text>
                </view>
                <!-- 没有可撤销步骤、撤销次数用完、或宗师正在推演时置灰（逻辑里 handleUndo 也会拦下来只给提示） -->
                <view
                    :class="['action', canUndo && !solving && (quotaUnlimited || undoLeft > 0) ? '' : 'disabled']"
                    hover-class="action-on"
                    @tap="handleUndo"
                >
                    <text class="act-icon">↺</text>
                    <text class="act-label mono">撤销</text>
                    <!-- 本关剩余撤销次数：每重玩一次都会补满 5 次（utils/quota-store.js） -->
                    <text
                        :class="['pouch-badge', 'badge-quota', quotaUnlimited || undoLeft > 0 ? '' : 'badge-off']"
                    >{{ quotaUnlimited ? '∞' : undoLeft }}</text>
                </view>
                <!-- 推演中重玩会打断已扣费的宗师，一并置灰。
                     重玩次数为 0 时整块换成「分享」：图标变分享、标签写清能换到几次，
                     点下去弹的是分享卡（handleRestart 里拦的）。不置灰也不留「0」，
                     置灰和 0 都像是在说「这局没救了」 -->
                <view
                    :class="['action', solving ? 'disabled' : '', restartShare ? 'action-share' : '']"
                    hover-class="action-on"
                    @tap="handleRestart"
                >
                    <template v-if="restartShare">
                        <!-- 三点连线（微信那套分享图标），三个圆点 + 两根斜线拼出来：
                             '⤴' 这类字符在部分安卓机型上会缺字形，变成豆腐块 -->
                        <view class="act-icon act-share">
                            <view class="as-line as-line-up"></view>
                            <view class="as-line as-line-down"></view>
                            <view class="as-dot as-dot-1"></view>
                            <view class="as-dot as-dot-2"></view>
                            <view class="as-dot as-dot-3"></view>
                        </view>
                        <text class="act-label mono">分享得次数</text>
                    </template>
                    <template v-else>
                        <text class="act-icon">⟳</text>
                        <text class="act-label mono">重玩</text>
                        <text
                            :class="['pouch-badge', 'badge-quota', quotaUnlimited || restartLeft > 0 ? '' : 'badge-off']"
                        >{{ quotaUnlimited ? '∞' : restartLeft }}</text>
                    </template>
                </view>
            </view>
        </view>

        <!-- 宗师确认：挡在操作区之上（z-index 60），避免玩家在推演准备阶段继续操作棋盘 -->
        <view v-if="showPouchAsk" class="mask mask-top">
            <view class="pouch-card">
                <view class="pouch-emblem">宗</view>
                <view class="pouch-title">交给宗师</view>
                <view class="pouch-desc">小人会从第一步重来，按最优路线把本关推完。</view>
                <view class="pouch-note">
                    用宗师过关照样计入通关、解锁下一关，但拿不到「最优」「一次成型」称号——想拿得自己再打一遍。
                    签到领的次数当天不用会作废，永久次数不会。
                </view>
                <view class="pouch-stock">剩余 <text class="pouch-stock-num mono">{{ pouchText }}</text></view>
                <view class="win-actions">
                    <view class="btn btn-ghost win-btn" @tap="showPouchAsk = false">再想想</view>
                    <view class="btn btn-primary win-btn" @tap="confirmPouch">交给宗师</view>
                </view>
            </view>
        </view>

        <!-- 重玩次数用完：分享换 5 次。
             层级与宗师确认一致（z-index 60），要盖住操作区；
             微信拿不到「是否真的分享出去」的回调，所以以「点了按钮」为准发次数 -->
        <view v-if="showShareQuota" class="mask mask-top">
            <view class="pouch-card">
                <view class="share-emblem">⟳</view>
                <view class="pouch-title">重玩次数用完了</view>
                <view class="pouch-desc">分享给好友或群聊，可以再获得 {{ shareGrant }} 次重玩次数。</view>
                <view class="pouch-note">
                    分享得到的次数马上就能用，重玩一次还会把撤销补满 5 次。
                    不想分享也可以，明天会自动恢复 5 次重玩、5 次撤销。
                </view>
                <!-- open-type="share" 会拉起转发面板，同时触发 onShareAppMessage -->
                <button class="btn btn-primary share-btn" open-type="share" @tap="markSharePending">
                    分享给好友 / 群
                </button>
                <view class="btn btn-ghost share-btn" @tap="shareToTimeline">分享到朋友圈</view>
                <view class="share-cancel" @tap="showShareQuota = false">暂不分享，明天再来</view>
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
                <view v-if="shownHonors.length" class="new-honor">
                    <view class="new-honor-title">解锁新称号</view>
                    <view class="new-honor-item" v-for="honor in shownHonors" :key="honor.key">
                        <view class="new-honor-emblem">{{ honor.emblem }}</view>
                        <view class="new-honor-main">
                            <view class="new-honor-name">{{ honor.name }}</view>
                            <view class="new-honor-desc">{{ honor.desc }}</view>
                        </view>
                    </view>
                    <!-- 超出 3 枚的部分汇总成一行：卡片高度封顶 86vh，全部铺开会把按钮挤到屏幕外 -->
                    <view v-if="honorMore" class="new-honor-more" @tap="handleHonorsWall">
                        还有 {{ honorMore }} 枚新称号 · 去称号墙查看 ›
                    </view>
                </view>

                <!-- 本次通关发放的宗师。两个渠道可能同时达成，所以列出原因 -->
                <view v-if="pouchReward && pouchReward.granted > 0" class="pouch-gain">
                    <text class="pouch-gain-main">宗师出手 +{{ pouchReward.granted }}</text>
                    <text class="pouch-gain-sub">{{ pouchReward.reasons.join(' · ') }}</text>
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
// 宗师：离线解法（按原始关号索引）+ 库存（每日签到 / 首次 S / 每 10 关发放）
import { getSolution } from '@/utils/level-solutions';
import {
    available as pouchAvailable,
    checkInTotal as pouchCheckInTotal,
    consume as consumePouch,
    isUnlimited as pouchIsUnlimited,
    rewardOnClear,
} from '@/utils/pouch-store';
// 每关的撤销 / 重玩额度：撤销 5 次、重玩 5 次，重玩会把撤销补满，分享可再拿 5 次重玩
import {
    getQuota,
    consumeUndo,
    consumeRestart,
    refillUndo,
    grantRestart,
    SHARE_GRANT,
    todayKey,
} from '@/utils/quota-store';
// 断点续玩：退出对局再进来，人和箱子还在原处（按关卡存，见 utils/run-store.js）
import { saveRun, loadRun, clearRun } from '@/utils/run-store';
// 音效：文件由 tools/gen-sfx.cjs 生成到 static/sfx，这里只管触发时机
import {
    play as playSfx,
    isEnabled as sfxIsEnabled,
    setEnabled as setSfxEnabled,
    dispose as disposeSfx,
} from '@/utils/sfx';

/**
 * 解法串（U 上 / D 下 / L 左 / R 右）到方向向量的映射。
 * 必须与 tools/gen-solutions.js 里的 DIRS 完全一致——那份数据是那个脚本写出来的，
 * 这里解错一个方向，整个推演会从某一步开始全部错位。
 */
const SOLUTION_DIRS = {
    U: [-1, 0],
    D: [1, 0],
    L: [0, -1],
    R: [0, 1],
};

/**
 * 推演期间点了任何操作入口（棋盘、方向键、宗师、撤销、重玩）时的统一提示。
 * 走 hint() 而不是 showToast：hint 内部有 1.5 秒节流，连续乱点不会刷屏一片 toast。
 */
const SOLVING_TIP = '宗师正在推演中~~';

/**
 * 宗师代劳的推演节奏（单步间隔，毫秒）
 * ------------------------------------------------------------------
 * 先按「整关 9 秒」分摊，再把单步夹在 [90, 170] 之间：
 *   - 下限 90ms：已经接近手动行走的下限（105ms/步），最长的关（近 300 步）一步也有
 *     肉眼可辨的移动过程，不会连成一串影子；
 *   - 上限 170ms：几十步的短关卡自动放慢，能看清是一格一格推过去的。
 * 之前的 5000 / [30, 80] 太快，短关卡像瞬间跳完、长关卡 30ms/步更是看不清。
 * 想再快或再慢只改这三个数：数字越小越快。
 */
const ASSIST_TOTAL_MS = 9000;
const ASSIST_STEP_MIN = 90;
const ASSIST_STEP_MAX = 170;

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
            // 本关剩余额度（utils/quota-store.js）：撤销 5 次、重玩 5 次，跨天重置。
            // 调试构建 unlimited = true，界面显示 ∞ 且不扣减
            undoLeft: 5,
            restartLeft: 5,
            // 重玩次数为 0：右下角那个键整体换成「分享」，由 refreshQuota() 同步
            restartShare: false,
            quotaUnlimited: false,
            // 重玩次数用完时弹出的分享卡
            showShareQuota: false,
            // 分享换次数：pending = 点了按钮，shareSheet = 微信已回调 onShareAppMessage
            // （真的走了分享流程）。两个都成立才发，光点按钮不算。
            sharePending: false,
            shareSheet: false,
            shareGrantTimer: null,
            // 断点续玩的存档定时器：自动寻路每走一步都写存储太频繁，攒 200ms 写一次
            saveRunTimer: null,
            // 这一局是「哪一天」开的（YYYY-MM-DD）。存档只在当天有效，
            // onShow 时拿它和今天比：日期变了就把局面作废、从头开始
            runDay: '',
            // 分享一次补多少（文案里要用，别在模板里写死 5）
            shareGrant: SHARE_GRANT,
            stuckHint: false,
            showWin: false,
            grade: '',
            gradeClass: 'grade-b',
            winComment: '',
            // 本次通关新解锁的称号，通关弹窗里展示一次，不持久化
            newHonors: [],
            // 弹窗里完整展示的那几枚（最多 3 枚）。一次通关可能同时解锁 5~8 枚，
            // 全铺出来会把「下一关」按钮顶出屏幕，详见 handleWin 里的说明
            shownHonors: [],
            // 超出 3 枚的部分只报数量，引导去称号墙看，不再逐条占高度
            honorMore: 0,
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
            // ---- 宗师相关 ----
            // 本关的离线解法（UDLR 串），空串 = 这关没有解法（算不出步数的大关卡）
            solution: '',
            // 剩余次数；Infinity 表示调试构建不限次数
            pouchCount: 0,
            pouchUnlimited: false,
            // 按钮角标文案与可用状态：页面没有 computed，靠 refreshPouch() 维护这两个字段，
            // 模板里就不用写三元表达式，也不会有 Infinity 被渲染成 "Infinity" 的问题
            pouchText: '0',
            pouchUsable: false,
            // 确认弹窗开关
            showPouchAsk: false,
            // true = 正在按解法自动推演，期间锁住手动操作，棋盘不响应任何触摸
            solving: false,
            // 本次通关是否由宗师代劳，结算时据此决定评级与称号口径
            assistedRun: false,
            // 本次通关发放的宗师 { granted, reasons }，弹窗里展示一次
            pouchReward: null,
            // 推演进度：已应用到第几步（runReplayToEnd 会把它直接推到末尾）
            solveCursor: 0,
            // 音效开关的界面状态，真实值存在 utils/sfx 的本地缓存里；
            // 这里只是为了模板能换图标，进入页面时同步一次
            sfxOn: true,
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

    onShow() {
        // 宗师改成「每日签到」后不再自动补领，这里只读当前存量。
        // 之所以仍然挂在 onShow：签到是在首页完成的，从首页签到后跳进来要能立刻看到新的次数
        this.refreshPouch();
        // 从分享面板回到前台：确认微信确实走过分享流程才补次数（面板还开着时不到账）
        if (this.sharePending && this.shareSheet) {
            this.grantShareQuota();
        }
        // 跨天回到这一页时额度要重读，否则还显示昨天的「剩 0 次」
        this.refreshQuota();
        // 局面同理：存档只在当天有效。页面挂在后台过夜再回来时，
        // 日期变了就把这一关重开——否则会出现「额度回到 5/5、棋盘却还是昨晚那个残局」。
        // 只在日期真的变了才动，切出去看一眼微信不会清掉正在玩的局面
        if (this.runDay && this.runDay !== todayKey()) {
            this.startNewDay();
        }
        // 音效开关是设备级偏好，可能在别的页面被改过，每次进前台同步一次图标状态
        this.sfxOn = sfxIsEnabled();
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
            // 切后台（含从分享面板回来、系统杀进程前的最后一次回调）：
            // 先把这一局的局面落盘，之后再进来能接着走
            this.persistRun();
            // 切后台时停掉自动行走：定时器在后台继续跑会出现「回来发现小人自己走完了」
        // 宗师推演也走同一个定时器。不过推演是已经扣过宗师的，直接中断会让玩家白亏一个，
        // 所以这里先把剩余步骤一次走完（runReplayToEnd），再停
        if (this.solving) {
            this.runReplayToEnd();
        }
        this.stopWalk();
    },

    onUnload() {
        // 返回选关页会销毁页面：先把局面落盘，再清定时器。
        // 顺序不能反——persistRun 自己也会清掉那个攒批定时器
        this.persistRun();
        // 页面销毁前清掉定时器，避免回调打到已卸载的页面实例上
        this.stopWalk();
        if (this.tapMarkTimer) {
            clearTimeout(this.tapMarkTimer);
            this.tapMarkTimer = null;
        }
        // 分享补发的兜底定时器也要清，否则回调会打到已卸载的页面上
        if (this.shareGrantTimer) {
            clearTimeout(this.shareGrantTimer);
            this.shareGrantTimer = null;
        }
        // 音频上下文是原生实例，不主动释放会随着进出对局页越积越多
        disposeSfx();
    },

    methods: {
        /**
         * 载入某一关并重建对局对象。
         * 「下一关」不跳页面而是原地 startLevel，避免页面栈越堆越深（最多 10 层会跳不动）。
         */
        startLevel(id) {
            // 换关前先把上一关的进度落盘：下面 this.game 会被换掉，晚了就存成新关卡的局面了。
            // 首次进页面时 this.game 还是 null，persistRun 里会直接返回
            this.persistRun();
            // 换关前必须停掉上一关的自动行走：
            // 定时器回调里读的是 this.game，换了对象就会拿着旧路径在新关卡上走
            this.stopWalk();
            this.walkBatch = 0;
            this.playerStyle = '';
            const level = getLevel(id);
            // 断点续玩：这一关有存档就从上次的位置接着走（存档不自洽时 createGame 会忽略）
            this.game = createGame(level, loadRun(level.id));
            // 记下这一局是哪天开的：onShow 里发现日期变了就把局面作废
            this.runDay = todayKey();
            this.levelId = level.id;
            // 关卡号补三位：生产版 150 关、测试版 665 关都够用，两位会把 100 显示成 00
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
            // 换关时一并清掉结算弹窗里的称号展示，避免上一关的列表在新关卡结算前被复用
            this.shownHonors = [];
            this.honorMore = 0;
            // 换关必须清掉上一关的宗师状态，否则「是否代劳」会串到新关卡上
            this.assistedRun = false;
            this.showPouchAsk = false;
            this.pouchReward = null;
            // 解法按原始关号取（sourceId 跨生产/测试两套编号都稳定）；没有就是空串
            this.solution = getSolution(level.sourceId) || '';
            this.refreshPouch();
            // 换关要重读额度：每关独立计数，上一关的剩余次数不能带过来
            this.showShareQuota = false;
            this.refreshQuota();

            const record = getLevelRecord(loadProgress(), level.id);
            // 没通关过就显示关卡的理论步数（没有就显示 --），让玩家进场前知道目标。
            // bestSteps 只记手动成绩，只用宗师过过的关这里是 0，必须显示 -- 而不是 0
            this.bestText = record
                ? record.bestSteps > 0
                    ? String(record.bestSteps)
                    : '--'
                : this.parText;

            // 导航栏标题跟小程序名保持一致，玩家从分享卡片进来时对得上号
            uni.setNavigationBarTitle({
                title: '一步一箱',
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
            // null = 墙 / 箱子 / 被围死走不到。震动 + 闷响即可，尤其是点到箱子：
            // 点击移动绝不推箱，一次误点就可能把箱子送进死角，推箱始终留给玩家手动决定
            if (!path) {
                playSfx('block');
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
                // 自动寻路也走一步响一下：踩着节拍能听出「小人还在走」，
                // 长路径（4 秒以上）中途想改主意时不用一直盯着屏幕
                playSfx('step');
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
            // 推演期间不接受手动输入：两股操作同时改局面会让解法从下一步起全部错位。
            // 但别静默丢弃——按了没反应玩家会以为卡死，给一句提示
            if (this.solving) {
                this.hint(SOLVING_TIP);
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
                // 撞墙 / 推不动给一记闷响，比只有震动更容易察觉；
                // 音效内部有 220ms 间隔限制，贴着墙连按不会变成机关枪
                playSfx('block');
                this.buzz();
                return;
            }
            this.playMoveSound(result, dr, dc);
            this.render();
            // 局面变了：存一下，退回选关页再进来能接着走
            this.schedulePersistRun();
            if (this.game.isWin()) {
                this.handleWin();
            }
        },

        /**
         * 走一步之后的声音。三种情况刻意用三种音色区分：
         *   空地走 → step（最轻）、推箱子 → push（低沉摩擦）、
         *   把箱子推上目标点 → place（清脆铃音，不用看屏幕也知道踩中了）。
         * @param {{pushed:boolean}} result 引擎 move() 的返回值
         * @param {number} dr 行方向
         * @param {number} dc 列方向
         */
        playMoveSound(result, dr, dc) {
            if (!result.pushed) {
                playSfx('step');
                return;
            }
            // 箱子被推到的位置 = 玩家移动后的位置再往前一格，用它判断是否落到目标点上
            const state = this.game.getState();
            const boxRow = state.player.row + dr;
            const boxCol = state.player.col + dc;
            playSfx(this.game.isGoal(boxRow, boxCol) ? 'place' : 'push');
        },

        handleUndo() {
            // 通关弹窗显示期间锁住操作，否则玩家能在弹窗背后把局面改掉
            if (!this.game || this.showWin) {
                return;
            }
            // 推演中按撤销：直接拦下来。
            // 以前这里会「把剩余步骤走完」，看起来像点一下撤销就通关了，容易误以为是 bug，
            // 而且推演本来就会自己走完，快进没有意义——只提示，等它播完再撤
            if (this.solving) {
                this.hint(SOLVING_TIP);
                return;
            }
            // 本关撤销次数用完了：只提示、不动局面。重玩一次能把 5 次补回来
            if (!this.quotaUnlimited && this.undoLeft <= 0) {
                this.hint('本关撤销次数用完了，重玩一次可恢复 5 次');
                return;
            }
            // 先停掉自动行走，并把「走到一半」的步数结算进当前段
            this.stopWalk();
            // 自动寻路走过一整段时，一次撤销退回这段的起点：
            // 走 20 格要点 20 次撤销完全不讲道理，引擎那边整段只记 1 次 undoCount
            if (this.walkBatch > 0) {
                this.game.undoSteps(this.walkBatch);
                this.walkBatch = 0;
                this.consumeUndoQuota();
                playSfx('undo');
                this.render();
                this.schedulePersistRun();
                return;
            }
            if (!this.game.undo()) {
                return;
            }
            this.consumeUndoQuota();
            playSfx('undo');
            this.render();
            this.schedulePersistRun();
        },

        /**
         * 撤销成功之后扣一次额度。
         * 只在「真的退了一步」的分支里调用，被拦下或没得撤时不能扣。
         */
        consumeUndoQuota() {
            if (this.quotaUnlimited) {
                return;
            }
            consumeUndo(this.levelId);
            this.refreshQuota();
        },

        /** 重读本关剩余次数（进关、换关、消耗、跨天回前台都要调） */
        refreshQuota() {
            const quota = getQuota(this.levelId);
            this.undoLeft = quota.undo;
            this.restartLeft = quota.restart;
            this.quotaUnlimited = quota.unlimited;
            // 重玩次数为 0 时按钮要变成「分享」：这个判断只在读额度的地方算一次，
            // 模板里就不用再拼一遍三元表达式（两处写反了会很难查）
            this.restartShare = !quota.unlimited && quota.restart <= 0;
        },

        // ---------- 断点续玩 ----------

        /**
         * 把当前局面写进本关存档（含撤销栈）。
         * 一步没走、也没撤过，等于还在开局：直接清掉存档。
         * 这样以后如果改了关卡的初始布局，不会因为留着旧存档还原出一个不存在的局面。
         */
        persistRun() {
            if (this.saveRunTimer) {
                clearTimeout(this.saveRunTimer);
                this.saveRunTimer = null;
            }
            if (!this.game) {
                return;
            }
            // 通关态不存：handleWin 已经把本关存档作废了，
            // 这里再存一次会把「箱子都就位」的残局写回去
            if (this.showWin) {
                return;
            }
            const state = this.game.getState();
            if (state.steps <= 0 && state.undoCount <= 0 && !this.game.canUndo()) {
                clearRun(this.levelId);
                return;
            }
            saveRun(this.levelId, this.game.serialize());
        },

        /**
         * 攒 200ms 再写。
         * 自动寻路是每 60~120ms 走一步，每步都写一次存储会把逻辑层堵住；
         * 真正离开时（切后台、页面卸载、换关）走 persistRun 立即落盘，不会丢。
         */
        schedulePersistRun() {
            if (this.saveRunTimer) {
                clearTimeout(this.saveRunTimer);
            }
            this.saveRunTimer = setTimeout(() => {
                this.saveRunTimer = null;
                this.persistRun();
            }, 200);
        },

        /**
         * 通关后作废本关存档。
         * 必须先把攒批定时器停掉：它晚一步触发的话会把「箱子都就位」的残局又写回去，
         * 下次进来就会看到一个赢了却没人结算的画面。
         */
        clearRunRecord() {
            if (this.saveRunTimer) {
                clearTimeout(this.saveRunTimer);
                this.saveRunTimer = null;
            }
            clearRun(this.levelId);
        },

        /**
         * 跨天回到对局页：这一关从头开始。
         * 先把 game 置空——startLevel 开头的 persistRun 会把「昨晚那个残局」当成当前局面
         * 重新写进存档（那份档刚刚才因为跨天被作废），置空后它直接返回。
         */
        startNewDay() {
            const levelId = this.levelId;
            this.clearRunRecord();
            this.game = null;
            this.startLevel(levelId);
            this.hint('新的一天，本关从头开始');
        },

        /** 重玩：引擎重置后整屏重画，通关弹窗一并收掉 */
        handleRestart() {
            if (!this.game) {
                return;
            }
            // 推演期间按重玩：拦下来。
            // 停掉推演等于把刚扣的宗师白扔，而且玩家看到的只是「局面突然回到开局」
            if (this.solving) {
                this.hint(SOLVING_TIP);
                return;
            }
            // 重玩次数用完：不直接重开，弹分享卡换次数
            if (!this.quotaUnlimited && this.restartLeft <= 0) {
                this.showShareQuota = true;
                return;
            }
            this.doRestart();
        },

        /** 真正重开一局：消耗 1 次重玩，并把撤销补满（规则：每次重玩都有 5 次撤销） */
        doRestart() {
            // 重玩后撤销栈本来就空了，整段撤销的记账也要一起清掉
            this.stopWalk();
            this.walkBatch = 0;
            // 重新开局，上一轮「宗师代劳」的记录作废
            this.assistedRun = false;
            this.game.restart();
            if (!this.quotaUnlimited) {
                consumeRestart(this.levelId);
                this.refreshQuota();
            }
            // 重玩等于整局退回起点，用撤销的降调音告诉玩家「刚才那些步数没了」
            playSfx('undo');
            this.render();
            // 已经回到开局：这一步会把本关存档清掉，再进来就是全新的一局
            this.persistRun();
        },

        // ---------- 分享换次数 ----------

        /**
         * 点了分享按钮。这里**只挂标记、不发次数**：
         * 按钮在 H5 里拉不起转发面板，真机上也要等 onShareAppMessage
         * 被回调才算「微信真的在走分享流程」。8 秒内没等到就作废。
         */
        markSharePending() {
            // #ifdef H5
            this.hint('请在微信小程序里分享给好友 / 群');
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

        /** 微信确认走了分享流程：4 秒兜底发放；面板关掉回页面走 onShow 会更快到账 */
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
         * 这里**只提示路径、不发次数**：点了这一行不代表分享过。
         * 真正的发放挂在 onShareTimeline——微信只在用户点了「分享到朋友圈」时回调它。
         */
        shareToTimeline() {
            this.hint('点右上角「···」→ 分享到朋友圈，分享后自动到账');
        },

        /** 发放分享奖励：重玩 +5，关掉分享卡 */
        grantShareQuota() {
            if (!this.sharePending) {
                return;
            }
            this.sharePending = false;
            this.shareSheet = false;
            this.clearShareTimer();
            // 统一走 refreshQuota()：它会把「重玩为 0 → 按钮变分享」的标志一起复位。
            // 手写 undoLeft / restartLeft 三个字段很容易漏，漏了就是分享完还写着「分享得 5 次」
            grantRestart(this.levelId, SHARE_GRANT);
            this.refreshQuota();
            this.showShareQuota = false;
            this.hint('分享成功，重玩次数 +' + SHARE_GRANT);
        },

        // ---------- 宗师 ----------

        /**
         * 刷新宗师按钮的可用状态与角标。
         * 每次进页面 / 切回前台 / 消耗或发放之后都要调，页面没有 computed，
         * 这几个字段是手动同步的，漏调就会出现「次数用完了按钮还亮着」。
         */
        refreshPouch() {
            this.pouchUnlimited = pouchIsUnlimited();
            // 只读存量，不再顺手领取：签到是玩家在首页点的显式动作，
            // 在对局页后台把次数补上会让「签到」这个设计失去意义
            this.pouchCount = this.pouchUnlimited ? Infinity : pouchAvailable();
            this.pouchText = this.pouchUnlimited ? '∞' : String(this.pouchCount);
            // 本关没有解法时也要置灰：测试版里有 475 关算不出步数，它们没有离线走法
            this.pouchUsable =
                Boolean(this.solution) && (this.pouchUnlimited || this.pouchCount > 0);
        },

        /** 点宗师按钮：先弹确认。确认框里写清了「代劳拿不到技术类称号」，不能省这一步 */
        handlePouch() {
            if (!this.game || this.showWin) {
                return;
            }
            // 推演中不能再开一次，提示一句而不是当成没点
            if (this.solving) {
                this.hint(SOLVING_TIP);
                return;
            }
            if (!this.solution) {
                uni.showToast({ title: '这关没有解法，先自己试试', icon: 'none' });
                return;
            }
            if (!this.pouchUsable) {
                // 次数不再自动发放，用完了只能回去签到（或等首次 S / 里程碑奖励）。
                // 补一句「当天有效」：签到领的那份今晚就过期，别让玩家以为可以攒着
                uni.showToast({ title: '宗师次数用完了，去首页签到领 1 次（当天有效）', icon: 'none' });
                return;
            }
            this.showPouchAsk = true;
        },

        /**
         * 确认使用宗师：扣一次库存 → 重置本关 → 逐格播放离线解法。
         *
         * 为什么必须重置：解法是从**开局第一步**开始算的整条路线，
         * 玩家当前已经把箱子推得到处都是，直接接着播第一步就会撞墙（表现为「点了没反应」）。
         */
        confirmPouch() {
            this.showPouchAsk = false;
            if (!this.pouchUsable || this.solving || !this.game) {
                return;
            }
            // 库存以扣减结果为准，不信任界面上的计数：另一处（比如每日过期）可能刚改过
            if (!consumePouch()) {
                this.refreshPouch();
                uni.showToast({ title: '宗师次数不够了', icon: 'none' });
                return;
            }
            this.stopWalk();
            this.walkBatch = 0;
            this.game.restart();
            this.assistedRun = true;
            this.solveCursor = 0;
            this.solving = true;
            this.render();
            // 扣完立刻刷新角标，让玩家看到次数确实少了
            this.refreshPouch();
            // 上行琶音，和「宗师出手」这个动作绑在一起，和结算音区分开
            playSfx('pouch');
            this.playSolution();
        },

        /**
         * 逐格回放解法。
         * 节奏由 ASSIST_TOTAL_MS / ASSIST_STEP_MIN / ASSIST_STEP_MAX 三个常量决定：
         * 整关约 9 秒，单步夹在 90~170ms（详见文件顶部常量处的说明）。
         * 推演期间棋盘、方向键、宗师/撤销/重玩一律不生效，点下去只弹一句 SOLVING_TIP：
         * 局面必须和推演进度严格对齐，中途改一步后面整条解法就全错位了。
         * 也没有「跳过」——整关只有 9 秒左右，等它走完即可。
         */
        playSolution() {
            if (!this.solving) {
                return;
            }
            const moves = this.solution;
            const interval = Math.max(
                ASSIST_STEP_MIN,
                Math.min(ASSIST_STEP_MAX, Math.round(ASSIST_TOTAL_MS / Math.max(1, moves.length)))
            );
            const tick = () => {
                // 走完 / 重玩 / 离开页面都会把 solving 置 false，已排队的回调据此退出
                if (!this.solving) {
                    return;
                }
                if (this.solveCursor >= moves.length) {
                    this.finishSolution();
                    return;
                }
                this.applySolutionMove(moves[this.solveCursor]);
                this.solveCursor += 1;
                if (this.solving) {
                    this.walkTimer = setTimeout(tick, interval);
                }
            };
            tick();
        },

        /**
         * 走一步解法。推了箱子就全量重绘，空走一格只挪小人（和点击寻路同一套省法）。
         * @param {string} ch 解法里的方向字符 U/D/L/R
         * @param {boolean} [silent] true = 只改引擎状态、不刷新视图，
         *        给 runReplayToEnd 一口气走完剩余步骤用（几百次移动只重绘一次）
         */
        applySolutionMove(ch, silent) {
            const dir = SOLUTION_DIRS[ch];
            if (!dir) {
                return false;
            }
            const result = this.game.move(dir[0], dir[1]);
            if (!result.ok) {
                return false;
            }
            if (silent) {
                return true;
            }
            // 推演期间只给推箱 / 到位两种声音：整关几十步空走，
            // 每步都响会密成一片噪音，反而盖掉了「推箱子」这个关键动作
            if (result.pushed) {
                const state = this.game.getState();
                const landed = this.game.isGoal(state.player.row + dir[0], state.player.col + dir[1]);
                playSfx(landed ? 'place' : 'push');
                this.render();
            } else {
                this.renderPlayer();
            }
            // 宗师推演的每一步同样落进存档：中途切后台/退出，回来还是走在半路的状态
            this.schedulePersistRun();
            return true;
        },

        /**
         * 一口气走完剩余步骤（内部用，没有对应按钮，玩家也触发不到）。
         * 唯一的调用点是切后台（onHide）：定时器在后台会被挂起，回来时推演可能停在半路，
         * 而宗师已经扣过了，所以离开前先把剩余步骤走完，保证「扣了就一定给通关」。
         * 这里不逐步重绘：一关几十次推箱就是几十次 setData（大地图每次几百个格子），
         * 真机逻辑层会被堵住好几秒，看着像卡死。只推进引擎状态，收尾由 finishSolution 重绘一次。
         */
        runReplayToEnd() {
            if (!this.solving) {
                return;
            }
            while (this.solveCursor < this.solution.length) {
                if (!this.applySolutionMove(this.solution[this.solveCursor], true)) {
                    break;
                }
                this.solveCursor += 1;
            }
            this.finishSolution();
        },

        /** 推演收尾：停定时器、整屏重绘、走到通关就结算 */
        finishSolution() {
            this.solving = false;
            if (this.walkTimer) {
                clearTimeout(this.walkTimer);
                this.walkTimer = null;
            }
            this.render();
            if (this.game.isWin()) {
                this.handleWin();
                return;
            }
            // 没走通也要把局面存下来，别让玩家白等一场推演
            this.persistRun();
            // 解法都是离线回放校验过的，正常走不到这里；真走到了要明确告知，不能静默
            uni.showToast({ title: '推演没走通，撤销后重试', icon: 'none' });
        },

        /**
         * 通关结算。
         * 评级只跟步数有关：≤ par 是 S，≤ 125% par 是 A，其余 B。
         * 宗师代劳的另算一类：给「宗」，不给 S —— 那条路线不是玩家走出来的。
         * 称号用「结算前后各算一次快照」求差集，只把本次新解锁的拿出来展示。
         */
        handleWin() {
            const steps = this.steps;
            const par = this.par;
            const assisted = this.assistedRun;
            // 通关即作废本关的续玩存档：再进来应该是全新一局
            this.clearRunRecord();
            let grade = 'B';
            let gradeClass = 'grade-b';
            let comment = '稳妥搬运 · 箱子全到位了';
            if (assisted) {
                // 代劳直接走这条分支：即使步数等于 par 也不评 S，
                // 否则用宗师反而能稳拿最高评级，认真玩的人会觉得不值
                grade = '宗';
                gradeClass = 'grade-pouch';
                comment = '宗师代劳 · 箱子都到位了';
            } else if (this.parKind === 'none') {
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
            // 两次都必须带 checkIns，否则「签到不辍」在结算里恒为未解锁，
            // 条件依赖它的隐藏称号「墙的尽头」就永远弹不出「新称号」
            const before = evaluate(loadProgress(), LEVEL_COUNT, { checkIns: pouchCheckInTotal() })
                .filter((item) => item.unlocked)
                .map((item) => item.key);
            const saved = recordClear(
                this.levelId,
                // assisted 传下去：存档层据此不写手动最佳、不置 perfect / noUndo
                { steps, par, undoCount: this.undoCount, assisted },
                LEVEL_COUNT
            );
            const after = evaluate(saved.progress, LEVEL_COUNT, { checkIns: pouchCheckInTotal() });
            const newHonors = after.filter(
                (item) => item.unlocked && before.indexOf(item.key) === -1
            );

            // 宗师发放：首次 S 与「每 10 关」两个渠道。
            // 代劳拿不到 S，所以 gotS 只在本人走出最优时为真。
            // 末尾的 assisted 也要传：代劳会作废本关的「首次 S」名额，
            // 否则「代劳一次 → 照最优路线重玩拿 S → 又补回一次」可以无限循环
            const clearedCount = Object.keys(saved.progress.levels || {}).length;
            this.pouchReward = rewardOnClear(
                this.levelId,
                !assisted && grade === 'S',
                clearedCount,
                assisted
            );
            this.refreshPouch();

            if (saved.isNewBest && saved.record && saved.record.clears > 1) {
                comment = '新纪录 · ' + comment;
            }

            // bestSteps 为 0 只可能是「只用宗师过过、没亲手通关」，显示 -- 而不是 0
            this.bestText = saved.record
                ? saved.record.bestSteps > 0
                    ? String(saved.record.bestSteps)
                    : '--'
                : this.bestText;
            this.grade = grade;
            this.gradeClass = gradeClass;
            this.winComment = comment;
            this.newHonors = newHonors;
            // 一次通关同时解锁多枚是常态：首关完美通关就是 4 枚
            // （见习搬运工 + 精算师 + 一次成型 + 一击必中），
            // 打到中后段遇到「全通 + 全最优 + 零撤销 + 零代劳」还会再加隐藏称号。
            // 卡片是 max-height: 86vh 且不带滚动，全部铺出来会把「下一关」按钮顶到屏幕外，
            // 玩家点不到按钮就会被卡在结算页。所以只完整展示 3 枚，其余汇总一行。
            this.shownHonors = newHonors.slice(0, 3);
            this.honorMore = Math.max(0, newHonors.length - 3);
            this.showWin = true;
            // 弹窗和音效同时出现：音效在震动之前触发，先出声、再震手，层次更像「完成了」
            playSfx('win');
            this.buzz();
        },

        /** 弹窗里的「再玩一次」：只重置局面，不退出当前关 */
        handleReplay() {
            // 结算面板的「再玩一次」不扣重玩次数：玩家刚通关，不该被要求去分享换次数。
            // 但新的一局必须重新拥有 5 次撤销，否则一开局就撤不了。
            if (!this.quotaUnlimited) {
                refillUndo(this.levelId);
                this.refreshQuota();
            }
            this.game.restart();
            this.showWin = false;
            this.newHonors = [];
            this.shownHonors = [];
            this.honorMore = 0;
            this.pouchReward = null;
            // 再玩一次是全新一轮：上一轮如果是宗师代劳，标记必须清掉，
            // 否则这一次亲手走完仍会被按「代劳」结算，白白拿不到评级
            this.assistedRun = false;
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
         * 结算弹窗里「还有 N 枚新称号」那一行：跳称号墙看全集。
         * 用 navigateTo 而不是 redirectTo——玩家看完还能退回这一页继续「下一关」，
         * 而这时的局面已经通关，退回来点按钮也不会重复结算（handleWin 前有 showWin 拦截）。
         */
        handleHonorsWall() {
            uni.navigateTo({
                url: '/pages/honors/honors',
            });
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
            // 推演期间棋盘不接受操作，但碰一下要给提示。
            // 这里以前是「一碰就跳到通关」，推演本身要十几秒，手指无意碰一下就会把剩余
            // 步骤一口气走完并结算，表现为「小人没推完就通关了」；后来一度完全静默，
            // 又变成「点了没反应」。现在统一走 hint（内部 1.5 秒节流），既不改变局面，
            // 也让玩家知道此刻在等宗师。不能在这里落 stopWalk：那会把推演打断在半路，
            // 宗师已扣却不给通关。
            if (this.solving) {
                this.hint(SOLVING_TIP);
                return;
            }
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

        /**
         * 切换音效开关。
         * 状态以 utils/sfx 的缓存为准，这里只把返回结果同步给图标，
         * 不自己维护一份，避免两处状态打架。
         */
        toggleSfx() {
            this.sfxOn = setSfxEnabled(!this.sfxOn);
            // 静音时也弹一句：图标变化很小，不看提示的话玩家会以为按钮没反应
            uni.showToast({
                title: this.sfxOn ? '音效已开启' : '音效已关闭',
                icon: 'none',
                duration: 1000,
            });
            // 刚打开时给一声确认音，让玩家立刻听到效果（关闭时不需要，会静默）
            if (this.sfxOn) {
                playSfx('step');
            }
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
        // 这个钩子被调用 = 微信真的在走分享流程，次数从这里开始计时发放。
        // 放在这里而不是只靠 button 的 @tap：个别基础库上 open-type="share" 的 tap
        // 不一定冒泡，只靠 tap 会「分享了但没到账」。
        // 玩家从胶囊菜单分享时 showShareQuota 是 false，不会误发。
        if (this.showShareQuota) {
            this.armShareGrant();
        }
        // 文案带上关卡号与关卡名，好友点开看到的是「有人卡在第几关」的具体感，比通用标题有点击欲。
        // 但 path 故意不给 /pages/game/game?level=N：对方大概率没解锁这一关，
        // onLoad 的解锁校验会把他直接弹回选关页，等于分享了个死链，所以统一落到首页。
        return shareMessage(
            '一步一箱第 ' + this.levelPad + ' 关「' + this.levelName + '」，你能过吗？'
        );
    },

    onShareTimeline() {
        // 朋友圈入口只有定义了本方法才会出现在胶囊菜单里。
        // 玩家点「分享到朋友圈」时微信才会回调这里，次数就挂在这一刻发；
        // 只有分享卡还开着（玩家正在换次数）才发，避免从菜单随手分享也算进额度。
        if (this.showShareQuota) {
            this.armShareGrant();
        }
        return shareTimeline(
            '一步一箱第 ' + this.levelPad + ' 关「' + this.levelName + '」，你能过吗？'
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

/* 音效开关。
   hud-head 是 baseline 对齐，圆形按钮必须自己改成 center，否则会跟着文字基线往下沉半格。
   margin-left 不给 auto：章节名已经把它推到最右，这里只留一点间距。 */
.hud-sfx {
    align-self: center;
    margin-left: 14rpx;
    width: 44rpx;
    height: 44rpx;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 2rpx solid #4a5560;
    border-radius: 50%;
    background-color: #2e3237;
    position: relative;
}

.hud-sfx-icon {
    font-size: 26rpx;
    line-height: 1;
    color: #e0b062;
}

/* 关闭态：压暗 + 一道 45° 斜杠划掉音符。
   用伪元素而不是再塞一个图标：不额外引入图片资源，两端表现一致 */
.hud-sfx.off {
    border-color: #3a3f45;
}

.hud-sfx.off .hud-sfx-icon {
    color: #6b7078;
}

.hud-sfx.off::after {
    content: '';
    position: absolute;
    left: 7rpx;
    right: 7rpx;
    top: 50%;
    height: 2rpx;
    background-color: #6b7078;
    transform: rotate(-45deg);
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
/* 推演中的提示用金色，和「操作提示」区分：此刻玩家什么都不能做，等它走完即可 */
.solving {
    font-size: 21rpx;
    color: #e0b062;
    letter-spacing: 1rpx;
    /* 不允许折行，否则提示行会撑高、顶到方向键 */
    white-space: nowrap;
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
    /* 高度与间距之和 × 3 = 318rpx，正好等于左侧方向键九宫格的高度。
       三个按钮（宗师/撤销/重玩）并排一列，不能比十字键更高，否则会顶掉棋盘的可用高度 */
    height: 94rpx;
    margin-bottom: 12rpx;
    border-radius: 12rpx;
    background-color: #3a3e43;
    border: 2rpx solid #4a4f55;
    box-shadow: 0 5rpx 0 #23262a;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    position: relative;
}

/* 宗师是消耗道具，用金色把它和普通的撤销/重玩区分开，一眼能找到 */
.action-pouch {
    background-color: #3c3323;
    border-color: #6a5530;
    box-shadow: 0 5rpx 0 #241d11;
}

.action-pouch .act-icon {
    color: #e0b062;
}

.action-pouch .act-label {
    color: #c9a469;
}

/* 重玩次数用完：整块换成「分享」。青绿和分享卡（#7fd4e8 / #3d5a63）同源，
   一眼就能和金色「宗师」、灰蓝「额度」分开 */
.action-share {
    background-color: #28343a;
    border-color: #3d5a63;
    box-shadow: 0 5rpx 0 #1b262b;
}

.action-share .act-icon {
    color: #7fd4e8;
}

.action-share .act-label {
    color: #a6c9d3;
    letter-spacing: 0;
}

/* 分享图标：三个圆点 + 两根连线，用绝对定位的方块拼。
   不用 '⤴' 这类字符——能显示 ⟳ '↺ 不代表这个字符也有字形，安卓上会变豆腐块。
   颜色全取 currentColor：切到 disabled 时跟着 .act-icon 一起变灰，不用再写覆盖规则。
   尺寸按 34rpx 的图标框摆：左边一点居中，右边两点上下分开，连线从圆心连到圆心，
   圆点后画，把线的两头盖住——这样不用去算切点，也不会出现「线从圆点边上戳出来」 */
.act-icon.act-share {
    position: relative;
    width: 34rpx;
    height: 34rpx;
}

.as-dot {
    position: absolute;
    width: 11rpx;
    height: 11rpx;
    border-radius: 50%;
    background-color: currentColor;
}

.as-dot-1 {
    left: 0;
    top: 11.5rpx;
}

.as-dot-2 {
    right: 0;
    top: 2.5rpx;
}

.as-dot-3 {
    right: 0;
    top: 20.5rpx;
}

/* 连线：宽 24.7rpx = √(23² + 9²)，先绕左端中点转 ±21.4°（atan(9/23)）再摆到位 */
.as-line {
    position: absolute;
    left: 5.5rpx;
    top: 15rpx;
    width: 24.7rpx;
    height: 4rpx;
    border-radius: 2rpx;
    background-color: currentColor;
    transform-origin: 0 50%;
}

.as-line-up {
    transform: rotate(-21.4deg);
}

.as-line-down {
    transform: rotate(21.4deg);
}

/* 剩余次数角标：右上角小圆标，不占标签的宽度（「宗师 ∞」挤在一行会换行） */
.pouch-badge {
    position: absolute;
    top: -6rpx;
    right: -6rpx;
    min-width: 30rpx;
    height: 30rpx;
    padding: 0 6rpx;
    border-radius: 15rpx;
    background-color: #e0b062;
    color: #1b1d20;
    font-size: 19rpx;
    line-height: 30rpx;
    text-align: center;
    font-weight: 700;
}

.badge-off {
    background-color: #4a4f55;
    color: #8b929a;
}

/* 撤销 / 重玩的次数角标：用中性灰蓝，不和宗师的亮金色抢「道具」的语义 */
.badge-quota {
    background-color: #6f7780;
    color: #f2f3f5;
    font-weight: 600;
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
    /* 兜底滚动：正常情况下称号区已经限了 3 枚，内容不会超；
       但极端小屏（屏幕高度折算成 rpx 很小时）仍可能顶出去，
       没有这行的话溢出内容会盖到屏幕外，「下一关」按钮就点不到了。
       小程序端 view 不支持 overflow 滚动，靠上面限条数来保证高度 */
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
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

/* 宗师代劳：深金底 + 描边，和 S（亮金实心）区分开——都有一个「金」，但成败不同 */
.grade-pouch {
    background-color: #4a3d28;
    color: #e0b062;
    font-size: 44rpx;
    border-color: #6a5530;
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

/* 「还有 N 枚」那一行：做成可点的引导，颜色比正文亮一点 */
.new-honor-more {
    margin-top: 16rpx;
    padding-top: 14rpx;
    border-top: 2rpx dashed #4a3b26;
    font-size: 21rpx;
    color: #c79a52;
    letter-spacing: 1rpx;
}

/* ---------- 宗师确认弹窗 ---------- */
/* 层级要高于通关弹窗（50）：万一结算瞬间被点开，确认框也不能被压在下面 */
.mask-top {
    z-index: 60;
}

.pouch-card {
    width: 100%;
    padding: 40rpx 34rpx 30rpx;
    border-radius: 20rpx;
    background-color: #26292d;
    border: 2rpx solid #4a4231;
    box-shadow: 0 20rpx 50rpx rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    align-items: center;
}

.pouch-emblem {
    width: 92rpx;
    height: 92rpx;
    border-radius: 50%;
    background-color: #3c3323;
    border: 2rpx solid #6a5530;
    color: #e0b062;
    font-size: 44rpx;
    line-height: 88rpx;
    text-align: center;
}

.pouch-title {
    margin-top: 18rpx;
    font-size: 32rpx;
    letter-spacing: 4rpx;
    color: #ecebe7;
}

.pouch-desc {
    margin-top: 16rpx;
    font-size: 25rpx;
    line-height: 1.6;
    color: #a8aeb5;
    text-align: center;
}

/* 规则说明单独压暗一档：它是「代价」，不该和上面的介绍同样醒目 */
.pouch-note {
    margin-top: 14rpx;
    padding: 16rpx 18rpx;
    border-radius: 10rpx;
    background-color: #1f2226;
    font-size: 22rpx;
    line-height: 1.6;
    color: #7f858d;
}

.pouch-stock {
    margin-top: 20rpx;
    font-size: 24rpx;
    color: #9aa0a8;
}

.pouch-stock-num {
    color: #e0b062;
    font-size: 28rpx;
    font-weight: 700;
}

/* 弹窗里的「获得宗师」一行 */
.pouch-gain {
    margin-top: 20rpx;
    padding: 14rpx 18rpx;
    border-radius: 10rpx;
    background-color: #3c3323;
    border: 2rpx solid #6a5530;
    display: flex;
    flex-direction: column;
}

.pouch-gain-main {
    font-size: 25rpx;
    color: #e0b062;
}

.pouch-gain-sub {
    margin-top: 4rpx;
    font-size: 20rpx;
    color: #a08a63;
}

/* ---------- 重玩次数用尽：分享换次数 ---------- */

/* 青绿色，刻意避开宗师的金色：分享是「补充」，不是「道具」 */
.share-emblem {
    width: 92rpx;
    height: 92rpx;
    border-radius: 50%;
    background-color: #2b3a3f;
    border: 2rpx solid #3d5a63;
    color: #7fd4e8;
    font-size: 46rpx;
    line-height: 88rpx;
    text-align: center;
}

/* 分享卡里两个按钮竖排、等宽，压在说明文字下面 */
.share-btn {
    width: 100%;
    height: 84rpx;
    margin-top: 16rpx;
    font-size: 28rpx;
    /* 小程序 button 自带 line-height 和 border-radius，覆盖掉才能和 .btn-ghost 长得一样 */
    line-height: 84rpx;
    border-radius: 12rpx;
}

/* 原生 button 的边框是 ::after 画的，不写这行会多出一圈灰边 */
.share-btn::after {
    border: none;
}

.share-cancel {
    margin-top: 20rpx;
    font-size: 23rpx;
    color: #7f858d;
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
