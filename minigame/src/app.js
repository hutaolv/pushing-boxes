/**
 * 小游戏应用骨架
 * ------------------------------------------------------------------
 * 负责四件事：
 *   1. 持有全局状态（进度、宗师存量、音效开关）；
 *   2. 场景栈（首页 → 选关 → 对局 → 称号墙）；
 *   3. 触摸事件到「按钮回调」的分发（每个场景每帧登记自己的热区）；
 *   4. 逐帧渲染循环。
 *
 * 为什么用「每帧重新登记热区」而不是常驻事件监听：
 * 场景会随滚动、折叠变化，热区位置跟着变。每帧重算一遍是最省心的做法，
 * 一屏最多几十个热区，开销可以忽略，但省掉了大量「状态变了忘了同步坐标」的 bug。
 */
import { C, W } from './theme.js';
import { text, measure, fillRound } from './draw.js';
import { LEVELS, LEVEL_COUNT, getLevel, CHAPTERS } from '@level-data';
import {
    loadProgress,
    saveProgress,
    recordClear,
} from '../../src/utils/progress-store.js';
import {
    isLevelLocked,
} from '../../src/utils/app-config.js';
import {
    status as pouchStatus,
    available as pouchAvailable,
    checkIn as pouchCheckIn,
    consume as pouchConsume,
    rewardOnClear,
    checkInTotal,
} from '../../src/utils/pouch-store.js';
import { evaluate, GROUPS } from '../../src/utils/honors.js';
// 分享文案与小程序共用一份，改名时只改一处
import { shareMessage, shareTimeline } from '../../src/utils/share.js';
import { play as playSfx, isEnabled as sfxIsEnabled, setEnabled as setSfxEnabled, dispose as disposeSfx } from '../../src/utils/sfx.js';

import { createHomeScene } from './scenes/home.js';
import { createLevelsScene } from './scenes/levels.js';
import { createPlayScene } from './scenes/play.js';
import { createHonorsScene } from './scenes/honors.js';

class App {
    /**
     * @param {CanvasRenderingContext2D} ctx 已经设置好缩放矩阵的上下文
     * @param {{w:number,h:number}} view 设计稿坐标系下的可视区域（w 固定 750）
     */
    constructor(ctx, view) {
        this.ctx = ctx;
        this.view = view;

        // 进度与宗师：每次进入页面/结算后重新读，避免多场景各持一份缓存
        this.progress = loadProgress();
        this.pouch = pouchStatus();

        // 音效开关是设备级偏好，从缓存读一次即可
        this.sfxOn = sfxIsEnabled();

        // 场景栈：栈顶就是当前场景
        this.stack = [];
        this.scenes = {
            home: createHomeScene(this),
            levels: createLevelsScene(this),
            play: createPlayScene(this),
            honors: createHonorsScene(this),
        };

        // 本帧登记的点击热区，draw 时清空、场景自己往里塞
        this.hits = [];
        // 浮动提示
        this.toastText = '';
        this.toastUntil = 0;

        // 脏标记：主循环只在「有东西变了」或「有动画在跑」时才出一帧。
        // 之前是每帧无脑重绘、还主动砍到 30fps——既费电又卡，见 needsFrame 的说明
        this.dirty = true;
        /** 本帧的时间戳（Date.now），场景画动画时统一读它，避免各自取时间 */
        this.now = Date.now();

        this.goto('home');
    }

    // ---------------- 帧调度 ----------------

    /** 标记画面已过期，下一帧重画。任何改了可见状态的地方都要调一次 */
    invalidate() {
        this.dirty = true;
    }

    /**
     * 这一帧要不要画。
     * 三种情况必须出帧：
     *   1. 有状态变化（dirty）；
     *   2. 浮动提示还在——它有淡出，必须连续画；
     *   3. 当前场景有自走动画（滚动惯性、落点闪烁、宗师推演）。
     * 其余时候（静止的首页、停在结算面板上）一帧都不画：
     * 以前空闲也按 30fps 全量重绘，手机一直发热，热到降频再滚动就更卡。
     */
    needsFrame() {
        if (this.dirty) {
            return true;
        }
        if (this.toastText) {
            return true;
        }
        const scene = this.current();
        return Boolean(scene && scene.isAnimating && scene.isAnimating());
    }

    // ---------------- 导航 ----------------

    /** 打开新场景（压栈） */
    goto(name, params) {
        const scene = this.scenes[name];
        if (!scene) {
            return;
        }
        this.stack.push(name);
        if (scene.enter) {
            scene.enter(params || {});
        }
        this.hits = [];
        this.invalidate();
    }

    /** 替换当前场景（结算页「下一关」用，避免栈越积越深） */
    replace(name, params) {
        this.stack.pop();
        this.goto(name, params);
    }

    /** 返回上一屏；已在首页则不动 */
    back() {
        if (this.stack.length <= 1) {
            return;
        }
        const current = this.current();
        if (current && current.leave) {
            current.leave();
        }
        this.stack.pop();
        this.hits = [];
        // 回到的这一屏相当于小程序的 onShow：进度、宗师存量、音效开关都可能变了。
        // 对局页不在这里重进（那会把当前局面清掉），其它场景的 enter 只刷新数据、不动滚动位置
        const revealed = this.current();
        if (revealed && revealed !== this.scenes.play && revealed.enter) {
            revealed.enter({});
        }
        this.invalidate();
    }

    current() {
        return this.scenes[this.stack[this.stack.length - 1]];
    }

    // ---------------- 状态刷新 ----------------

    /** 重新读进度（通关、签到后调用） */
    refreshProgress() {
        this.progress = loadProgress();
        return this.progress;
    }

    /** 重新读宗师存量 */
    refreshPouch() {
        this.pouch = pouchStatus();
        return this.pouch;
    }

    /** 该关是否还没解锁 */
    isLocked(levelId) {
        return isLevelLocked(levelId, this.progress.unlocked);
    }

    /** 取某关存档 */
    recordOf(levelId) {
        return this.progress.levels[String(levelId)] || null;
    }

    /** 已通关数量（有记录就算，含宗师代劳） */
    clearedCount() {
        return Object.keys(this.progress.levels || {}).length;
    }

    /** 称号评估：extra.checkIns 必须带，否则「签到不辍」在结算里恒为未解锁 */
    honors() {
        return evaluate(this.progress, LEVEL_COUNT, { checkIns: checkInTotal() });
    }

    /** 消耗 1 次宗师：先扣当日再扣永久，扣完立刻刷新角标 */
    consumePouch() {
        const ok = pouchConsume();
        this.refreshPouch();
        return ok;
    }

    /** 签到：成功后立刻刷新存量，首页与对局页读同一份 */
    checkInPouch() {
        const result = pouchCheckIn();
        this.refreshPouch();
        return result;
    }

    /**
     * 拉起转发。
     * 小游戏没有小程序的 <button open-type="share">，对应的 API 是 wx.shareAppMessage：
     * 它不会直接弹面板，而是把这份内容登记为「本次转发的默认卡片」，
     * 随后由系统面板发出。文案仍走 share.js，和小程序保持同一句。
     * 浏览器测试壳里没有这个 API，降级成一句提示，不影响其他验证。
     */
    share() {
        const conf = this.shareConf();
        if (typeof wx !== 'undefined' && typeof wx.shareAppMessage === 'function') {
            wx.shareAppMessage({ title: conf.title, imageUrl: conf.imageUrl });
            return true;
        }
        this.toast('小游戏里点这里可以转发给好友');
        return false;
    }

    /** 当前场景的分享标题，对应小程序各页 onShareAppMessage 的文案；空串 = 用默认标题 */
    shareTitle() {
        const scene = this.current();
        return scene && scene.shareTitle ? scene.shareTitle() : '';
    }

    /** 转发卡片内容：小游戏没有 path 概念，落地页固定是游戏本身，只给标题与封面 */
    shareConf() {
        const conf = shareMessage(this.shareTitle() || undefined);
        return { title: conf.title, imageUrl: conf.imageUrl };
    }

    /** 朋友圈卡片：小程序走 onShareTimeline，小游戏走 wx.onShareTimeline，文案同一份 */
    shareTimelineConf() {
        const conf = shareTimeline(this.shareTitle() || undefined);
        return { title: conf.title, query: conf.query };
    }

    /**
     * 朋友圈分享被触发（wx.onShareTimeline 里调）：先通知当前场景，再回卡片。
     * 这个回调只在玩家真的点了「分享到朋友圈」时来，所以首页/对局页的
     * 「分享换次数」都挂在这里发——点提示文字不发，避免没分享也到账。
     */
    timelineShare() {
        const scene = this.current();
        if (scene && scene.onTimelineShare) {
            scene.onTimelineShare();
        }
        return this.shareTimelineConf();
    }

    // ---------------- 生命周期 ----------------

    /** 切后台（等价小程序 onHide）：把正在进行的推演一次走完，避免扣了次数没通关 */
    onHide() {
        const scene = this.current();
        if (scene && scene.onHide) {
            scene.onHide();
        }
        // 切后台期间可能过了一夜，回来要重算签到/额度，先标脏
        this.invalidate();
    }

    /** 回前台（等价小程序 onShow）：重读可能被别处改过的三份状态 */
    onShow() {
        this.refreshProgress();
        this.refreshPouch();
        this.sfxOn = sfxIsEnabled();
        const scene = this.current();
        if (scene && scene.onShow) {
            scene.onShow();
        }
        this.invalidate();
    }

    // ---------------- 音效 ----------------
    toggleSfx() {
        this.sfxOn = setSfxEnabled(!this.sfxOn);
        if (this.sfxOn) {
            playSfx('step');
        }
        this.toast(this.sfxOn ? '音效已开启' : '音效已关闭');
        return this.sfxOn;
    }

    sound(name) {
        if (this.sfxOn) {
            playSfx(name);
        }
    }

    buzz() {
        try {
            uni.vibrateShort({ type: 'light' });
        } catch (error) {
            // 不支持震动的机型直接忽略
        }
    }

    // ---------------- 提示 ----------------

    toast(msg, duration) {
        this.toastText = msg;
        this.toastUntil = Date.now() + (duration || 1400);
        this.invalidate();
    }

    /**
     * 轻提示：1.5 秒内只弹一次。
     * 和小程序 game.vue 的 hint() 同一条规则——推演中连着点棋盘 / 按钮，
     * 每次都弹会叠成一排提示，反而看不清在说什么。
     */
    hint(msg, duration) {
        const now = Date.now();
        if (this.lastHintAt && now - this.lastHintAt < 1500) {
            return;
        }
        this.lastHintAt = now;
        this.toast(msg, duration || 1400);
    }

    // ---------------- 触摸 ----------------

    /**
     * 登记一个点击热区。
     * @param {{x:number,y:number,w:number,h:number}} rect 设计稿坐标
     * @param {Function} fn 命中后的回调
     */
    hit(rect, fn) {
        this.hits.push({ ...rect, fn });
    }

    /**
     * 点击分发：后登记的优先（后画的通常在上面）。
     * @returns {boolean} 是否命中某个热区
     */
    tap(x, y) {
        for (let i = this.hits.length - 1; i >= 0; i -= 1) {
            const h = this.hits[i];
            if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) {
                h.fn(x, y);
                return true;
            }
        }
        return false;
    }

    // ---------------- 渲染 ----------------

    /**
     * 画一帧。
     * @param {number} [now] 主循环给的时间戳；缺省用 Date.now()
     */
    render(now) {
        const ctx = this.ctx;
        const { w, fullH, top } = this.view;

        // 先清脏标记再画：绘制过程中如果又有状态变化（比如换了场景），
        // 那一帧画的是旧状态，标记得留到下一帧，不能在这里一起清掉
        this.dirty = false;
        this.now = now || Date.now();

        // 背景铺满整屏（含状态栏那一条），否则刘海区域会露出画布的黑底
        ctx.clearRect(0, 0, w, fullH);
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, fullH);

        // 每帧重建热区：场景随滚动/折叠变化，坐标不能缓
        this.hits = [];
        // 场景与提示都画在「状态栏以下」的坐标系里，热区因此也是这一套坐标；
        // main.js 的 toDesign 已经先扣掉了同一个 top，点击才能对得上
        ctx.save();
        ctx.translate(0, top);
        const scene = this.current();
        if (scene && scene.draw) {
            scene.draw(ctx);
        }
        this.drawToast(ctx);
        ctx.restore();
    }

    /** 底部浮动提示，带一点淡出，避免突然消失 */
    drawToast(ctx) {
        if (!this.toastText) {
            return;
        }
        const left = this.toastUntil - Date.now();
        if (left <= 0) {
            this.toastText = '';
            return;
        }
        const alpha = Math.min(1, left / 260);
        const w = Math.min(this.view.w - 120, measure(ctx, this.toastText, 26) + 64);
        const x = (this.view.w - w) / 2;
        const y = this.view.h - 190;
        ctx.globalAlpha = alpha;
        fillRound(ctx, x, y, w, 68, 34, 'rgba(20,22,24,0.92)');
        text(ctx, this.toastText, this.view.w / 2, y + 35, {
            size: 26,
            color: C.text,
            align: 'center',
        });
        ctx.globalAlpha = 1;
    }
}

export { App, LEVELS, LEVEL_COUNT, getLevel, CHAPTERS, GROUPS, pouchAvailable, pouchCheckIn, pouchConsume, rewardOnClear, recordClear, saveProgress, disposeSfx };
