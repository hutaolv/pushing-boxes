/**
 * 小游戏启动入口
 * ------------------------------------------------------------------
 * 小游戏没有页面栈、没有 WXML，启动流程就是：
 *   1. 装 uni 垫片（让 src/utils 那套逻辑原样跑起来）
 *   2. 建画布，按 750 设计宽设好缩放矩阵
 *   3. 把触摸事件换算成设计稿坐标，分发给 App
 *   4. 起一个逐帧循环
 *
 * 坐标换算只在这一层做：进来是物理像素，出去全是 0..750 的设计单位，
 * 场景里所有数字因此都能直接照抄小程序的 rpx，不用每处乘系数。
 */
import { installUniShim } from './shim.js';

// 必须在 import 玩法模块之前装好：那套模块内部会调 uni.getStorageSync
installUniShim();

import { App } from './app.js';
import { getSolution } from '../../src/utils/level-solutions.js';
import { DESIGN_W } from './theme.js';
import { setPlayerImage, setWallImage, setPxScale } from './draw.js';

/** 取窗口信息：新基础库用 getWindowInfo，旧版退回 getSystemInfoSync */
function windowInfo() {
    try {
        if (typeof wx.getWindowInfo === 'function') {
            return wx.getWindowInfo();
        }
        return wx.getSystemInfoSync();
    } catch (error) {
        return { windowWidth: 375, windowHeight: 667, pixelRatio: 2 };
    }
}

const info = windowInfo();
const screenW = info.windowWidth || 375;
const screenH = info.windowHeight || 667;
const dpr = info.pixelRatio || 1;

const canvas = wx.createCanvas();
// 物理像素 = 逻辑像素 × dpr，否则真机上文字发虚
canvas.width = Math.floor(screenW * dpr);
canvas.height = Math.floor(screenH * dpr);

const ctx = canvas.getContext('2d');
// 一次性把「设计稿单位 → 物理像素」写进变换矩阵，之后所有绘制都用 750 坐标系
const scale = (screenW / DESIGN_W) * dpr;
ctx.setTransform(scale, 0, 0, scale, 0, 0);

/**
 * 可视区域。
 * cssW / cssH 是逻辑像素（小程序里的 px），场景算棋盘布局时要按它复刻
 * game.vue 的 computeLayout（那边是 availW = winW - 40、availH = winH - 366 这种 px 公式），
 * 直接用设计稿单位算会和手机上的格子大小对不上。
 *
 * top 是顶部安全区（状态栏 / 刘海）在**设计稿单位**下的高度：
 * 小程序有原生导航栏挡着，状态栏不会压住内容；小游戏的画布从屏幕最顶上开始画，
 * 不留这一段的话 HUD 会钻到系统状态栏下面去。
 */
const safeAreaTop = info.safeArea && info.safeArea.top ? info.safeArea.top : 0;
const scale750 = DESIGN_W / screenW;
const view = {
    w: DESIGN_W,
    // 内容可用高度（扣掉状态栏）：场景里所有「贴底」的布局都以它为基准
    h: (screenH - safeAreaTop) * scale750,
    fullH: screenH * scale750,
    top: safeAreaTop * scale750,
    cssW: screenW,
    cssH: screenH - safeAreaTop,
};

const app = new App(ctx, view);
/**
 * 场景做静态层烘焙要用到这两个：
 *   canvas    —— 上屏画布本身（离屏工厂用它排除「桩把同一个 canvas 返回」的情况）
 *   pixelScale —— 设计稿单位 → 物理像素，离屏图必须按物理像素建，否则 blit 会糊
 */
app.canvas = canvas;
app.pixelScale = scale;

// CSS 里的固定像素（圆角 5px、内描边 3px、噪点 1px）在小程序里不随格子缩放，
// 换算成设计稿单位才能照搬到 canvas 上
setPxScale(DESIGN_W / screenW);

// 贴图异步加载：加载完成前 draw.js 会退回矢量/手绘画法，不会出现空白格。
// 加载完要主动标脏：按需出帧下没人会替它刷新，否则最多要等 250ms 兜底帧才换上贴图
if (typeof wx.createImage === 'function') {
    const img = wx.createImage();
    img.onload = () => {
        setPlayerImage(img);
        app.invalidate();
    };
    img.src = 'images/player.png';

    // 砖墙用小程序那张 64×64 位图，构建时从 App.vue 的 base64 解出来
    const wall = wx.createImage();
    wall.onload = () => {
        setWallImage(wall);
        // 静态棋盘层按「墙图就绪」分键，标脏后会在下一帧自动重烘一次
        app.invalidate();
    };
    wall.src = 'images/tile-wall.png';
}

// ---------------- 触摸 ----------------
// 设计稿坐标 = 逻辑像素 / 屏宽 × 750；纵向再扣掉顶部安全区，
// 这样场景收到的坐标与它自己绘制的坐标系（App.render 里已整体下移 top）是同一套
const toDesign = (clientX, clientY) => ({
    x: (clientX / screenW) * DESIGN_W,
    y: (clientY / screenH) * view.fullH - view.top,
});

let gesture = null;

/**
 * 轻点 / 拖动的分界（设计稿单位）。
 * 24 设计稿单位 = 12 CSS px，和小程序 onTouchEnd 里「moved < 12 才是轻点」的阈值一致
 * （.board 的 touch 事件用的是 clientX/clientY，单位就是 CSS px）。
 * 这个值比「超过 12 单位才算拖动」的旧值大一倍，手指轻微发抖也不会把一次点击吞成拖动。
 */
const TAP_SLOP = 24;

wx.onTouchStart((e) => {
    const t = e.touches && e.touches[0];
    if (!t) {
        return;
    }
    const p = toDesign(t.clientX, t.clientY);
    gesture = { startX: p.x, startY: p.y, x: p.x, y: p.y, moved: false };
    // 场景可以借此重置手势状态（对局页的「一次拨动只走一步」靠它复位）
    const scene = app.current();
    if (scene && scene.onTouchStart) {
        scene.onTouchStart(p.x, p.y);
    }
    // 按下可能改变按压态 / 打断上一次滑行，需要立刻重画
    app.invalidate();
});

wx.onTouchMove((e) => {
    if (!gesture) {
        return;
    }
    const t = e.touches && e.touches[0];
    if (!t) {
        return;
    }
    const p = toDesign(t.clientX, t.clientY);
    const dx = p.x - gesture.x;
    const dy = p.y - gesture.y;
    gesture.x = p.x;
    gesture.y = p.y;
    if (Math.abs(p.x - gesture.startX) > TAP_SLOP || Math.abs(p.y - gesture.startY) > TAP_SLOP) {
        gesture.moved = true;
    }
    if (gesture.moved) {
        const scene = app.current();
        if (scene && scene.onDrag) {
            scene.onDrag(dx, dy);
        }
    }
    // 拖动改了滚动位置：通知主循环出一帧，否则要等下一个兜底帧才动
    app.invalidate();
});

wx.onTouchEnd(() => {
    if (!gesture) {
        return;
    }
    const scene = app.current();
    if (!gesture.moved) {
        // 没拖动就当点击：命中当前场景本帧登记的热区
        app.tap(gesture.startX, gesture.startY);
    } else if (scene && scene.onTouchEnd) {
        // 拖动结束：列表页据此起滑（惯性），对局页没有这个方法，不受影响
        scene.onTouchEnd();
    }
    gesture = null;
    // 点击可能换了场景 / 弹了提示，统统一帧内反映出来
    app.invalidate();
});

// ---------------- 生命周期 ----------------
// 小程序有 onHide / onShow，小游戏对应全局的 wx.onHide / wx.onShow。
// 对局页的两个动作依赖它们：切后台时把宗师推演一次走完（扣了次数就必须给通关），
// 回到前台时重读宗师存量与音效开关（可能刚在别处改过）。
// 浏览器测试壳里没有这两个 API，注册前先看存在性（真机一定有）
if (typeof wx.onHide === 'function') {
    wx.onHide(() => app.onHide());
}
if (typeof wx.onShow === 'function') {
    wx.onShow(() => app.onShow());
}

// ---------------- 转发 ----------------
// 小游戏没有小程序的 open-type="share"，对应的是「右上角菜单 + onShareAppMessage 注册」：
// 菜单里的「转发」会来问这里要文案。showShareMenu 把转发 / 朋友圈两项都打开，
// 否则胶囊菜单里可能只显示「重新进入小程序」。
try {
    if (typeof wx.showShareMenu === 'function') {
        wx.showShareMenu({ withShareTicket: false, menus: ['shareAppMessage', 'shareTimeline'] });
    }
    if (typeof wx.onShareAppMessage === 'function') {
        wx.onShareAppMessage(() => app.shareConf());
    }
    if (typeof wx.onShareTimeline === 'function') {
        // 包一层：除了给卡片文案，还要让当前场景知道「玩家确实点了分享到朋友圈」
        wx.onShareTimeline(() => app.timelineShare());
    }
} catch (error) {
    // 旧基础库没有这些 API：转发入口不可用不影响玩法
}

// ---------------- 渲染循环 ----------------
// rAF 在小游戏里是全局的；个别旧基础库没有，退化成 30fps 的定时器
const raf =
    typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb) => setTimeout(() => cb(Date.now()), 33);

/**
 * 按需出帧。
 * 之前这里是「now - last > 24 才画」，本意是省电，实际把帧率砍成了 30fps
 * （rAF 间隔 16.7ms，小于 24 就每两帧画一次），滚动看着就是一格一格跳。
 * 现在改成：脏了就画，且有动画（惯性/闪烁/提示淡出）时连续画到动画结束，
 * 鼠标静止的首页反而一帧都不画——既顺又比原来省电。
 *
 * 兜底：任何改了状态却忘了 invalidate 的地方，最多 250ms 内也会自己刷新一次。
 */
const WATCHDOG_MS = 250;
let lastPaint = 0;

function tick(now) {
    const t = now || Date.now();
    if (t - lastPaint > WATCHDOG_MS) {
        app.invalidate();
    }
    if (app.needsFrame()) {
        lastPaint = t;
        app.render(t);
    }
    raf(tick);
}

app.render();
raf(tick);

// 暴露给浏览器测试壳用（小游戏里没有 window，这段不会执行）
if (typeof window !== 'undefined') {
    // 浏览器测试壳用：直接拿到场景与解法表，方便脚本跳到指定状态截图
    window.__app = app;
    window.__miniDebug = { getSolution };
}
