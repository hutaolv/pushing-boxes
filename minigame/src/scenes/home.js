/**
 * 首页场景
 * ------------------------------------------------------------------
 * 严格对应小程序的 pages/index/index.vue，自上而下五块：
 *   标题区 → 图例 → 进度卡（含主按钮）→ 每日签到 → 两个入口 → 分享 → 规则
 *
 * 和小程序最大的差别是「没有滚动容器」：WXSS 里页面天然可滚，
 * canvas 只有一屏，所以整块内容自己维护 scrollY，用 ctx.translate 整体上移，
 * 点击热区登记时再把这层位移减回去（否则滚过之后按钮会点不中）。
 *
 * 所有尺寸都照抄小程序里的 rpx 值：设计稿宽 750，缩放交给 ctx 的变换矩阵。
 */
import { C, W } from '../theme.js';
import {
    text,
    fillRound,
    strokeRound,
    gradient,
    measure,
    wrapLines,
    wrapText,
    button,
    brickTile,
    brickStrip,
    floorTile,
    goalRing,
    crate,
    progressBar,
} from '../draw.js';
import { LEVEL_COUNT } from '@level-data';
import { isStrictUnlock } from '../../../src/utils/app-config.js';
import { createFling } from '../fling.js';
import {
    getQuota,
    grantRestart,
    refillUndo,
    SHARE_GRANT,
} from '../../../src/utils/quota-store.js';

/** 页面左右内边距，对应 .page 的 32rpx */
const PAD = 32;
/** 内容宽 */
const CW = 750 - PAD * 2;

/**
 * 顶栏高度，对应原生导航栏的 44 CSS px。
 * 小程序首页的标题「一步一箱」是系统导航栏画的，小游戏没有，只能自己画一条同样高的，
 * 否则整页内容会比小程序高 88 个设计单位（44 CSS px），一对比就错位。
 */
const NAV_H = 88;

/** 规则文案：与小程序的 RULES 常量逐字一致，改文案只改这里 */
const RULES = [
    {
        title: '只能推，不能拉',
        text: '你只能从箱子后方把它顶出去一格，任何「往回拉」的动作都不存在。',
    },
    {
        title: '一次只能推一个箱子',
        text: '两个箱子贴在一起时推不动，得先绕开、把其中一个挪到别处。',
    },
    {
        title: '别把箱子推进死角',
        text: '箱子一旦贴死在非目标点的墙角就再也推不出来，走不通时用撤销退回去。',
    },
];

function createHomeScene(app) {
    return {
        ...createFling(),
        scrollY: 0,
        contentH: 0,
        viewH: 0,

        // 分享换次数：发的是「继续」那一关的重玩额度，撤销同时补满。
        // null = 还没算过；'' / 有值 = 算过了（空串表示不显示这行）
        shareLevel: 1,
        shareDesc: null,
        sharePending: false,
        shareGrantTimer: null,

        enter() {
            // 每次回到首页都重算：签到、通关都会改动这两块数据
            app.refreshProgress();
            app.refreshPouch();
            // 剩余次数可能刚在对局里被用掉，强制下一帧重算文案
            this.shareDesc = null;
        },

        onDrag(dx, dy) {
            // 内容跟着手指走：手指往上（dy<0）→ scrollY 变大 → 内容上移，露出下面的内容。
            // 写成 +dy 的话方向是反的（往上滑不动，往下滑才翻页），和小程序页面正好相反。
            this.scrollY = this.clamp(this.scrollY - dy);
            // 采样速度：抬手后靠它继续滑一段，和小程序的页面滚动一致
            this.trackFling(dy);
        },

        clamp(v) {
            const max = Math.max(0, this.contentH - this.viewH);
            return Math.max(0, Math.min(max, v));
        },

        draw(ctx) {
            // 惯性滑行：先按真实时间推进一帧再画，画面不会落后一帧
            this.stepFling();

            const w = app.view.w;
            const h = app.view.h;
            const top = NAV_H;
            this.viewH = h - top;
            // 先夹一次再上屏：滚到边界时不夹就会露出页面外的留白。
            // 用的是上一帧算出的 contentH（首帧为 0，等价于不滚），一帧内自洽。
            this.scrollY = this.clamp(this.scrollY);

            // 顶栏固定：小程序这里是原生导航栏，首页是根页面，只有居中标题、没有返回键
            text(ctx, '一步一箱', w / 2, top / 2, {
                size: 34,
                weight: W.bold,
                color: C.text,
                align: 'center',
            });

            // 整页内容裁到顶栏以下，滚动时不会画到导航条/屏幕外
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, top, w, h - top);
            ctx.clip();
            ctx.translate(0, top - this.scrollY);
            const endY = this.drawPage(ctx, w, top);
            ctx.restore();

            this.contentH = endY;
            this.scrollY = this.clamp(this.scrollY);

            // 滚动条：内容超出一屏才画，和小程序的滚动条呼应
            if (this.contentH > this.viewH) {
                const trackH = this.viewH - 20;
                const thumbH = Math.max(60, (this.viewH / this.contentH) * trackH);
                const max = this.contentH - this.viewH;
                const pos = max > 0 ? this.scrollY / max : 0;
                fillRound(ctx, w - 10, top + 10 + pos * (trackH - thumbH), 5, thumbH, 2.5, 'rgba(255,255,255,0.12)');
            }
        },

        /** @param {number} top 视口内内容区顶部（设计稿坐标），热区要用屏幕坐标 */
        drawPage(ctx, w, top) {
            // 滚动偏移：热区登记时要用屏幕坐标，统一在这里减一次
            const sy = this.scrollY;
            const reg = (x, y, bw, bh, fn) => app.hit({ x, y: top + y - sy, w: bw, h: bh }, fn);

            let y = 0;

            // ================= 标题区 .hero =================
            y += 40 + 20; // .page padding-top + .hero padding-top
            text(ctx, '经典解谜 · 只能推，不能拉', PAD + 6, y + 12, {
                size: 23,
                color: C.green,
            });
            y += 30;

            y += 16; // .title margin-top
            // .title 还有 text-shadow: 0 4rpx 0 rgba(0,0,0,0.35) 与 letter-spacing: 6rpx，
            // canvas 没有 text-shadow，用 shadowColor + 偏移量画一次同色投影
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 4;
            ctx.shadowBlur = 0;
            text(ctx, '一步一箱', PAD + 6, y + 40, {
                size: 72,
                weight: W.heavy,
                color: '#f2f0ea',
                spacing: 6,
            });
            ctx.restore();
            y += 79; // 72rpx × line-height 1.1

            // .brick-line：176×30 的一小段砖墙，和棋盘里的墙同款
            y += 20;
            ctx.save();
            ctx.globalAlpha = 0.9;
            brickStrip(ctx, PAD + 6, y, 176, 30);
            ctx.restore();
            y += 30;

            y += 20;
            text(ctx, '把所有木箱推到目标点上，一步也别浪费。', PAD + 6, y + 14, {
                size: 27,
                color: C.muted,
            });
            y += 43;
            y += 30; // .hero padding-bottom

            // ================= 图例 .legend =================
            y += 18;
            const legendY = y;
            let lx = PAD + 8;
            const legend = [
                { label: '砖墙', draw: (x) => brickTile(ctx, x, legendY, 40) },
                { label: '石地', draw: (x) => floorTile(ctx, x, legendY, 40, 0, 1) },
                { label: '木箱', draw: (x) => crate(ctx, x, legendY, 40) },
                {
                    label: '目标',
                    draw: (x) => {
                        floorTile(ctx, x, legendY, 40, 1, 2);
                        goalRing(ctx, x, legendY, 40);
                    },
                },
            ];
            legend.forEach((item) => {
                item.draw(lx);
                lx += 40 + 10;
                text(ctx, item.label, lx, legendY + 20, { size: 21, color: '#7b828a' });
                lx += measure(ctx, item.label, 21) + 26;
            });
            y += 40 + 24;

            // ================= 进度卡 .progress-card =================
            const cleared = app.clearedCount();
            const percent = Math.round((cleared / LEVEL_COUNT) * 100);
            const allCleared = cleared >= LEVEL_COUNT;
            // 正式玩法严格按顺序解锁，所以「继续」就是当前解锁到的那一关；
            // 测试模式（strictUnlock = false）里进度里的 unlocked 不代表该从哪继续
            // （可以跳着通关），改成从第 1 关往后找第一个还没通关的关卡
            let continueLevel = LEVEL_COUNT;
            if (allCleared) {
                continueLevel = LEVEL_COUNT;
            } else if (isStrictUnlock()) {
                continueLevel = Math.min(Math.max(app.progress.unlocked || 1, 1), LEVEL_COUNT);
            } else {
                for (let id = 1; id <= LEVEL_COUNT; id += 1) {
                    if (!app.recordOf(id)) {
                        continueLevel = id;
                        break;
                    }
                }
            }
            let continueLabel = '从第 1 关开始';
            if (allCleared) {
                continueLabel = '重温最后一关';
            } else if (cleared > 0) {
                continueLabel = '继续第 ' + continueLevel + ' 关';
            }

            // 分享文案挂在「继续」这一关上：关卡变了或还没算过就重算。
            // 不在每帧读存储，只在变化时读一次（getStorageSync 每帧调会拖慢渲染）。
            // null 才是「没算过」——空串是算过但不用显示（次数没用完）
            if (this.shareLevel !== continueLevel || this.shareDesc === null) {
                this.shareLevel = continueLevel;
                this.refreshShare();
            }

            const progH = 30 + 44 + 18 + 12 + 28 + 92 + (allCleared ? 46 : 0) + 30;
            fillRound(ctx, PAD, y, CW, progH, 16, C.panel);
            strokeRound(ctx, PAD, y, CW, progH, 16, C.line, 2);

            let py = y + 30;
            text(ctx, '已通关', PAD + 30, py + 13, { size: 23, color: C.green });
            // 右侧「0 / 150」：总数用小一号灰字，和上面的数值右对齐
            const totalStr = ' / ' + LEVEL_COUNT;
            const totalW = measure(ctx, totalStr, 24);
            text(ctx, totalStr, PAD + CW - 30, py + 18, {
                size: 24,
                color: '#7b828a',
                align: 'right',
            });
            text(ctx, String(cleared), PAD + CW - 30 - totalW, py + 18, {
                size: 36,
                weight: W.bold,
                color: '#e0b062',
                align: 'right',
            });
            py += 44;

            // 进度条：.progress-track 有 2rpx 边框，这里画两层模拟
            py += 18;
            fillRound(ctx, PAD + 30, py, CW - 60, 12, 6, '#191b1e');
            strokeRound(ctx, PAD + 30, py, CW - 60, 12, 6, '#32373c', 2);
            if (percent > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(PAD + 30, py, (CW - 60) * (percent / 100), 12);
                ctx.clip();
                ctx.fillStyle = gradient(ctx, PAD + 30, py, PAD + CW - 30, py, [
                    [0, '#b8452c'],
                    [0.5, '#e2893c'],
                    [1, '#e0b062'],
                ]);
                ctx.fillRect(PAD + 30, py, CW - 60, 12);
                ctx.restore();
            }
            py += 12 + 28;

            button(ctx, PAD + 30, py, CW - 60, 92, {
                label: continueLabel,
                size: 30,
                radius: 12,
            });
            reg(PAD + 30, py, CW - 60, 92, () => {
                app.sound('step');
                app.goto('play', { levelId: continueLevel });
            });
            py += 92;

            if (allCleared) {
                py += 18;
                text(ctx, '全部通关 · 去称号墙看看', PAD + CW / 2, py + 11, {
                    size: 22,
                    color: '#a98544',
                    align: 'center',
                });
                py += 28;
            }
            y += progH;

            // ================= 每日签到 .checkin =================
            // 不再是自动发放：玩家点一下才算领到，「当天不领就作废」才是一次可见的取舍
            y += 20;
            const chkH = 124;
            const pouch = app.pouch;
            const checked = pouch.checked;
            const unlimited = pouch.unlimited;
            fillRound(ctx, PAD, y, CW, chkH, 16, checked ? '#22252a' : C.panel);
            strokeRound(ctx, PAD, y, CW, chkH, 16, C.line, 2);

            // 标题 + 「宗师 +1」小标签
            const titleY = y + 24 + 19;
            text(ctx, '每日签到', PAD + 26, titleY, { size: 29, weight: W.bold, color: C.text });
            const badgeX = PAD + 26 + measure(ctx, '每日签到', 29, W.bold) + 12;
            fillRound(ctx, badgeX, titleY - 13, 76, 26, 4, 'rgba(224,176,98,0.12)');
            strokeRound(ctx, badgeX, titleY - 13, 76, 26, 4, '#6a5530', 2);
            text(ctx, '宗师 +1', badgeX + 38, titleY, { size: 19, color: '#c9a469', align: 'center' });

            // 说明行：把「当日 / 永久」分开讲清楚，别让玩家以为都能存到明天
            let desc;
            if (unlimited) {
                desc = '调试构建 · 宗师不限次数，不需要签到';
            } else if (!checked) {
                desc = '签到领 1 次宗师 · 当天不领就作废';
            } else if (pouch.daily > 0 && pouch.permanent > 0) {
                desc = '当日 ' + pouch.daily + ' 次今天不用就作废 · 共 ' + pouch.total + ' 次';
            } else if (pouch.daily > 0) {
                desc = '今天不用就作废 · 当前宗师 ' + pouch.total + ' 次';
            } else if (pouch.permanent > 0) {
                desc = '今日次数已用完 · 永久剩余 ' + pouch.permanent + ' 次';
            } else {
                desc = '今日次数已用完 · 明天再来';
            }

            const btnW = 132;
            const btnH = 56;
            const btnX = PAD + CW - 26 - btnW;
            const descW = btnX - (PAD + 26) - 18;
            text(ctx, desc, PAD + 26, titleY + 32, {
                size: 23,
                color: C.muted,
                maxWidth: descW,
            });

            // 领取按钮：实心金；已签/不限退成描边，避免和「还能领」混淆
            const label = unlimited ? '不限' : checked ? '已签到' : '领取';
            const off = checked || unlimited;
            if (off) {
                strokeRound(ctx, btnX, y + chkH / 2 - btnH / 2, btnW, btnH, 10, '#3a3f45', 2);
                text(ctx, label, btnX + btnW / 2, y + chkH / 2, {
                    size: 24,
                    weight: W.bold,
                    color: '#6b7278',
                    align: 'center',
                });
            } else {
                fillRound(ctx, btnX, y + chkH / 2 - btnH / 2, btnW, btnH, 10, '#e0b062');
                text(ctx, label, btnX + btnW / 2, y + chkH / 2, {
                    size: 24,
                    weight: W.bold,
                    color: '#201a10',
                    align: 'center',
                });
            }
            // 已签到时仍然可点：点一下给一句「明天再来」，比没反应更好懂
            reg(PAD, y, CW, chkH, () => {
                const r = app.checkInPouch();
                if (r && r.ok) {
                    app.sound('place');
                    app.toast('签到成功 · 宗师 +' + r.granted, 1800);
                } else if (r && r.reason === 'done') {
                    app.toast('今天已经签到过了，明天再来');
                } else {
                    app.toast('调试构建不限次数');
                }
            });
            y += chkH;

            // ================= 两个入口 .entry-row =================
            y += 20;
            const entryH = 134;
            const halfW = (CW - 18) / 2;
            const honorsList = app.honors();
            const honorsOn = honorsList.filter((item) => item.unlocked).length;

            const entries = [
                {
                    x: PAD,
                    title: '关卡选择',
                    desc: LEVEL_COUNT + ' 个关卡待挑战',
                    onTap: () => app.goto('levels', { chapter: this.chapterOfUnlocked() }),
                },
                {
                    x: PAD + halfW + 18,
                    title: '我的称号',
                    desc: '已获得 ' + honorsOn + '/' + honorsList.length,
                    onTap: () => app.goto('honors'),
                },
            ];
            entries.forEach((item) => {
                fillRound(ctx, item.x, y, halfW, entryH, 16, C.panel);
                strokeRound(ctx, item.x, y, halfW, entryH, 16, C.line, 2);
                text(ctx, item.title, item.x + 26, y + 28 + 19, {
                    size: 29,
                    weight: W.bold,
                    color: C.text,
                });
                text(ctx, item.desc, item.x + 26, y + 28 + 38 + 10 + 15, {
                    size: 23,
                    color: '#7b828a',
                    maxWidth: halfW - 66,
                });
                text(ctx, '→', item.x + halfW - 24, y + entryH - 24, {
                    size: 28,
                    color: C.green,
                    align: 'right',
                });
                reg(item.x, y, halfW, entryH, () => {
                    app.sound('step');
                    item.onTap();
                });
            });
            y += entryH;

            // ================= 分享 =================
            y += 20;
            button(ctx, PAD, y, CW, 92, {
                label: '分享给好友 / 群聊',
                primary: false,
                size: 28,
                radius: 12,
            });
            reg(PAD, y, CW, 92, () => {
                app.sound('step');
                this.markShare();
            });
            // 按钮占高 92，先推过去；下面的说明行是在按钮「下方」叠加，不是压在按钮上
            y += 92;
            // 奖励说明：只在重玩用完时出现（金色小字，和签到角标同一语汇）。
            // 没用完时整行不画、不占高度，和小程序那边 v-if 的效果一致
            if (this.shareDesc) {
                y += 12;
                text(ctx, this.shareDesc, PAD + CW / 2, y + 14, {
                    size: 20,
                    color: '#a98544',
                    align: 'center',
                    maxWidth: CW,
                });
                y += 28 + 10;
            } else {
                y += 10;
            }

            // 朋友圈只能从胶囊菜单进：点这一行只给提示，分享动作在胶囊菜单里完成
            text(
                ctx,
                '朋友圈：点右上角「···」→ 分享到朋友圈',
                PAD + CW / 2,
                y + 14,
                { size: 20, color: '#7b828a', align: 'center' }
            );
            reg(PAD, y, CW, 28, () => this.shareTimelineTip());
            y += 28;

            // ================= 规则 =================
            y += 20;
            // 先量高度再画面板：canvas 没有「先占位再填内容」，顺序反了会盖住文字
            const ruleTextW = CW - 60 - 56;
            const ruleHeights = RULES.map((rule, index) => {
                const lines = wrapLines(ctx, rule.text, ruleTextW, 24);
                return (index === 0 ? 0 : 20) + 35 + 8 + lines.length * 38 + 20;
            });
            const rulesH =
                30 + 38 + 18 + ruleHeights.reduce((sum, v) => sum + v, 0) + 30;
            fillRound(ctx, PAD, y, CW, rulesH, 16, C.panel);
            strokeRound(ctx, PAD, y, CW, rulesH, 16, C.line, 2);

            let ry = y + 30;
            text(ctx, '游戏规则', PAD + 30, ry + 19, { size: 29, weight: W.bold, color: C.text });
            ry += 38 + 18;

            RULES.forEach((rule, index) => {
                const top = index === 0 ? 0 : 20;
                // 分隔线：第一条不画（对应 CSS 的 :first-child 去边框）
                if (index > 0) {
                    ctx.save();
                    ctx.strokeStyle = '#34383d';
                    ctx.lineWidth = 2;
                    ctx.setLineDash([6, 6]);
                    ctx.beginPath();
                    ctx.moveTo(PAD + 30, ry);
                    ctx.lineTo(PAD + CW - 30, ry);
                    ctx.stroke();
                    ctx.restore();
                }
                ry += top;

                // 序号方块
                fillRound(ctx, PAD + 30, ry + 2, 38, 38, 4, '#3a2a20');
                strokeRound(ctx, PAD + 30, ry + 2, 38, 38, 4, '#6b3c26', 2);
                text(ctx, String(index + 1), PAD + 49, ry + 21, {
                    size: 20,
                    weight: W.bold,
                    color: '#e08a52',
                    align: 'center',
                });

                const tx = PAD + 30 + 38 + 18;
                text(ctx, rule.title, tx, ry + 19, { size: 27, weight: 600, color: '#dcd9d3' });
                wrapText(ctx, rule.text, tx, ry + 35 + 8, ruleTextW, {
                    size: 24,
                    color: '#828a92',
                    lineHeight: 38,
                });
                ry += 35 + 8 + wrapLines(ctx, rule.text, ruleTextW, 24).length * 38 + 20;
            });

            y += rulesH;

            // .page padding-bottom
            return y + 64;
        },

        /** 当前解锁进度所在的章节，避免每次都从第 1 辑开始翻 */
        chapterOfUnlocked() {
            const unlocked = app.progress.unlocked || 1;
            return Math.max(1, Math.ceil(unlocked / 28));
        },

        // ---------------- 分享换次数 ----------------

        /**
         * 刷新奖励说明行。
         * 只在**重玩次数用完**时出现：没用完时分享也补不出更多（上限 5），
         * 常驻一行「还剩几次」只会让人以为要分享，反而碍事。
         * 只读不写：看到这行不会让次数变化，真正的发放只在 grantShare。
         */
        refreshShare() {
            const quota = getQuota(this.shareLevel);
            if (quota.unlimited || quota.restart > 0) {
                this.shareDesc = '';
                return;
            }
            this.shareDesc =
                '第 ' + this.shareLevel + ' 关重玩已用完 · 分享可得 ' + SHARE_GRANT + ' 次';
        },

        /**
         * 挂起发放。小游戏没有「分享成功」回调，也无法知道面板何时关闭，
         * 所以只能定时兜底——但拉长到 4 秒，避免面板刚弹出来就看见次数自己涨。
         * 切回前台（onShow）会更快到账。
         */
        armShare() {
            this.sharePending = true;
            if (this.shareGrantTimer) {
                clearTimeout(this.shareGrantTimer);
            }
            this.shareGrantTimer = setTimeout(() => {
                this.shareGrantTimer = null;
                this.grantShare();
            }, 4000);
        },

        /**
         * 点了分享按钮：先确认真的拉起了转发面板（测试壳 / 旧基础库没有
         * wx.shareAppMessage，app.share() 返回 false），拉不起来就不发次数。
         */
        markShare() {
            if (!app.share()) {
                return;
            }
            this.armShare();
        },

        /**
         * 朋友圈入口在胶囊菜单里，代码拉不起来：这里**只给路径提示、不发次数**，
         * 点了这一行不代表分享过。发放挂在 onTimelineShare（wx.onShareTimeline 回调）。
         */
        shareTimelineTip() {
            app.toast('点右上角「···」→ 分享到朋友圈，分享后自动到账');
        },

        /** 玩家真的点了「分享到朋友圈」：挂起发放 */
        onTimelineShare() {
            this.armShare();
        },

        /** 回到首页（等价小程序 onShow）：把挂起的次数补上 */
        onShow() {
            if (this.sharePending) {
                this.grantShare();
            }
        },

        /**
         * 发放首页分享的次数：重玩 +5，撤销补满。
         * 重玩一次本来也会补满撤销，这里一起补掉，分享完直接就能连撤，不用先重开一局。
         */
        grantShare() {
            if (!this.sharePending) {
                return;
            }
            this.sharePending = false;
            if (this.shareGrantTimer) {
                clearTimeout(this.shareGrantTimer);
                this.shareGrantTimer = null;
            }
            // 说明行的文案会随剩余次数变化；这条路径由定时器/onShow 触发，不在触摸里，
            // 必须自己标脏，否则要等兜底帧才更新
            app.invalidate();

            const levelId = this.shareLevel;
            const quota = getQuota(levelId);
            // 还没用完就不发：这条入口只在「重玩用完」时才有意义，
            // 否则等于普通转发，不该凭空多给次数（也不弹提示打扰玩家）
            if (quota.unlimited || quota.restart > 0) {
                this.refreshShare();
                return;
            }
            grantRestart(levelId, SHARE_GRANT);
            refillUndo(levelId);
            this.refreshShare();
            app.toast('第 ' + levelId + ' 关 · 重玩 +' + SHARE_GRANT + '，撤销已补满', 1800);
        },

        /** 首页用默认分享标题（对应小程序 index.vue 的 onShareAppMessage 不传参） */
        shareTitle() {
            return '';
        },
    };
}

export { createHomeScene };
