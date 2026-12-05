/**
 * 称号墙场景
 * ------------------------------------------------------------------
 * 对应 pages/honors/honors.vue：整页可滚，头部是标题 + 总进度条，
 * 下面按 8 个维度分组，组头可折叠，每组里每枚称号一张卡。
 *
 * 卡片信息层次和小程序一致：圆形徽章 → 名称（右侧「已获得 / 4/15」）→ 描述 → 细进度条。
 * 未解锁整张压暗但名称和描述照常显示，当作目标提示；隐藏称号由数据层遮成「？」。
 *
 * 小游戏没有滚动容器，自己维护 scrollY：拖动改偏移，绘制时裁在列表区。
 */
import { C, W } from '../theme.js';
import { text, fillRound, strokeRound, gradient, measure, wrapLines, wrapText } from '../draw.js';
import { GROUPS } from '../../../src/utils/honors.js';
import { createFling } from '../fling.js';

/** 徽章配色：铜 / 银 / 金 / 隐藏，和称号项里的 tier 对应 */
const TIER = {
    bronze: { color: '#d79a68', border: '#7a5230' },
    silver: { color: '#cbd4de', border: '#5b6672' },
    gold: { color: '#f0c46f', border: '#6b512c' },
    hidden: { color: '#b5a6e0', border: '#55497a' },
};

const PAD = 32;
const CW = 750 - PAD * 2;
/** 组头高度：18 上下内边距 + 一行文字 + 10 外边距 */
const GROUP_H = 74;
/** 卡片左右内边距 */
const CARD_PAD = 26;
/** 徽章直径 */
const EMBLEM = 84;

function createHonorsScene(app) {
    return {
        ...createFling(),
        scrollY: 0,
        contentH: 0,
        viewH: 0,
        collapsed: {},

        enter() {
            app.refreshProgress();
            app.refreshPouch();
        },

        onDrag(dx, dy) {
            // 内容跟着手指走（手指往上 dy<0 → 内容上移），与小程序的页面滚动同向
            this.scrollY = this.clamp(this.scrollY - dy);
            this.trackFling(dy);
        },

        clamp(v) {
            const max = Math.max(0, this.contentH - this.viewH);
            return Math.max(0, Math.min(max, v));
        },

        /** 内容坐标里 (y, h) 这一块会不会出现在视口里；留余量给小圆角与卡片描边 */
        isVisible(y, h) {
            const margin = 240;
            return y + h >= this.scrollY - margin && y <= this.scrollY + this.viewH + margin;
        },

        draw(ctx) {
            // 惯性滑行先推进一帧
            this.stepFling();

            const w = app.view.w;
            const h = app.view.h;
            const items = app.honors();
            const unlocked = items.filter((i) => i.unlocked).length;

            // ---- 顶栏 ----
            // 顶栏中线取原生导航栏 44 CSS px（88 设计单位）的一半；返回键只画 ‹，不画底框
            const mid = 44;
            text(ctx, '‹', 36, mid - 16, { size: 72, color: C.text, align: 'center' });
            app.hit({ x: 0, y: 0, w: 88, h: 88 }, () => {
                app.sound('step');
                app.back();
            });
            text(ctx, '我的称号', w / 2, mid, {
                size: 34,
                weight: W.bold,
                color: C.text,
                align: 'center',
            });

            // ---- 内容区 ----
            const top = 128;
            this.viewH = h - top;
            this.scrollY = this.clamp(this.scrollY);

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, top, w, this.viewH);
            ctx.clip();
            ctx.translate(0, top - this.scrollY);
            const endY = this.drawPage(ctx, items, unlocked, top);
            ctx.restore();

            this.contentH = endY;
            this.scrollY = this.clamp(this.scrollY);

            if (this.contentH > this.viewH) {
                const trackH = this.viewH - 20;
                const thumbH = Math.max(60, (this.viewH / this.contentH) * trackH);
                const max = this.contentH - this.viewH;
                const pos = max > 0 ? this.scrollY / max : 0;
                fillRound(ctx, w - 10, top + 10 + pos * (trackH - thumbH), 5, thumbH, 2.5, 'rgba(255,255,255,0.12)');
            }
        },

        drawPage(ctx, items, unlocked, top) {
            const sy = this.scrollY;
            const reg = (x, y, bw, bh, fn) => app.hit({ x, y: top + y - sy, w: bw, h: bh }, fn);

            let y = 0;

            // ---------- 头部 .head ----------
            y += 14;
            text(ctx, '称号墙', PAD + 6, y + 28, {
                size: 44,
                weight: W.heavy,
                color: '#f2f0ea',
            });
            y += 56 + 12;
            text(ctx, '已解锁 ' + unlocked + ' / ' + items.length + '，全部由通关进度自动判定', PAD + 6, y + 12, {
                size: 23,
                color: '#7b828a',
                maxWidth: CW - 12,
            });
            y += 24 + 22;

            // 总进度条：12 高、带描边，和小程序的 .head-track 一致
            const pct = items.length ? unlocked / items.length : 0;
            fillRound(ctx, PAD, y, CW, 12, 6, '#191b1e');
            strokeRound(ctx, PAD, y, CW, 12, 6, '#32373c', 2);
            if (pct > 0) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(PAD + 1, y + 1, (CW - 2) * pct, 10);
                ctx.clip();
                ctx.fillStyle = gradient(ctx, PAD, y, PAD + CW, y, [
                    [0, '#b8452c'],
                    [0.5, '#e2893c'],
                    [1, '#e0b062'],
                ]);
                ctx.fillRect(PAD, y, CW, 12);
                ctx.restore();
            }
            y += 12 + 26;

            // ---------- 每组 ----------
            GROUPS.forEach((group) => {
                const list = items.filter((i) => i.group === group.id);
                const done = list.filter((i) => i.unlocked).length;
                const isCollapsed = Boolean(this.collapsed[group.id]);

                // 组头：名称 + 维度说明 …… 计数 + 箭头，底边一条实线
                const headTop = y;
                ctx.save();
                ctx.strokeStyle = '#2a2e33';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(PAD, y + GROUP_H - 10);
                ctx.lineTo(PAD + CW, y + GROUP_H - 10);
                ctx.stroke();
                ctx.restore();
                text(ctx, group.name, PAD + 12, y + 24, {
                    size: 27,
                    weight: W.bold,
                    color: '#d8d4cc',
                });
                text(ctx, group.hint, PAD + 12 + measure(ctx, group.name, 27, W.bold) + 14, y + 25, {
                    size: 20,
                    color: '#5f666e',
                });
                text(ctx, done + '/' + list.length, PAD + CW - 40, y + 24, {
                    size: 22,
                    color: done === list.length ? '#c79a52' : '#7b828a',
                    align: 'right',
                });
                text(ctx, isCollapsed ? '▸' : '▾', PAD + CW - 16, y + 24, {
                    size: 22,
                    color: '#6a7178',
                    align: 'right',
                });
                reg(PAD, headTop, CW, GROUP_H - 10, () => {
                    app.sound('step');
                    this.collapsed[group.id] = !isCollapsed;
                });
                y += GROUP_H - 10 + 10;

                if (isCollapsed) {
                    y += 8;
                    return;
                }

                list.forEach((item) => {
                    const h = this.itemHeight(ctx, item, CW);
                    // 视口外的卡不画：称号墙有 100 多张卡，每张要折行、量宽、画徽章，
                    // 全画一遍正是这里每帧 900 多次 measureText 的来源。高度照常推进
                    if (this.isVisible(y, h)) {
                        this.drawItem(ctx, PAD, y, CW, item, reg);
                    }
                    y += h + 18;
                });
                y += 8;
            });

            // ---------- 页脚说明 ----------
            // 对应小程序 .foot-tip：解释「称号不写存档、宗师代劳不算手动成绩」这两件事，
            // 玩家看到灰色称号时最常问的就是这两个问题
            y += 26;
            y += wrapText(
                ctx,
                '称号全部由通关记录现算，改规则或调关卡数量都会自动重判。「最优步数」类按可评级关卡数取比例，宗师代劳的关不计入手动成绩。',
                PAD + 6,
                y,
                CW - 12,
                { size: 21, color: '#5f666e', lineHeight: 34 }
            );

            return y + 40;
        },

        /**
         * 卡片高度：固定部分是「上边距 + 名称行 + 间距 + 进度条 + 下边距」，
         * 描述可能折成两行，所以不能写死。
         * 单独抽出来是因为滚动时要用它判断这张卡在不在视口里——
         * 不画也得知道它占多高。
         */
        itemHeight(ctx, item, w) {
            const mainW = w - CARD_PAD * 2 - EMBLEM - 22;
            const descH = wrapLines(ctx, item.desc, mainW, 23).length * 34;
            return Math.max(EMBLEM, 35 + 8 + descH + 14 + 8) + CARD_PAD * 2;
        },

        /**
         * 一枚称号卡，返回卡高。
         */
        drawItem(ctx, x, y, w, item, reg) {
            const on = item.unlocked;
            const tier = TIER[item.tier] || TIER.bronze;

            const mainX = x + CARD_PAD + EMBLEM + 22;
            const mainW = w - CARD_PAD * 2 - EMBLEM - 22;
            const cardH = this.itemHeight(ctx, item, w);
            // 折行结果走 wrapLines 的缓存，这里再取一次不产生额外测量
            const descH = wrapLines(ctx, item.desc, mainW, 23).length * 34;

            // 卡片本体
            fillRound(ctx, x, y, w, cardH, 14, on ? C.panel : '#1f2226');
            strokeRound(ctx, x, y, w, cardH, 14, on ? C.line : '#2c3034', 2);

            // 圆形徽章
            const ex = x + CARD_PAD;
            const ey = y + CARD_PAD;
            ctx.beginPath();
            ctx.arc(ex + EMBLEM / 2, ey + EMBLEM / 2, EMBLEM / 2, 0, Math.PI * 2);
            ctx.fillStyle = on ? '#2b2620' : '#1b1d20';
            ctx.fill();
            ctx.strokeStyle = on ? tier.border : '#33383d';
            ctx.lineWidth = 2;
            ctx.stroke();
            text(ctx, item.emblem, ex + EMBLEM / 2, ey + EMBLEM / 2 + 2, {
                size: 34,
                weight: W.bold,
                color: on ? tier.color : '#5f666e',
                align: 'center',
            });

            // 名称 + 右侧状态
            const nameY = y + CARD_PAD + 18;
            text(ctx, item.name, mainX, nameY, {
                size: 29,
                weight: W.bold,
                color: on ? '#eae8e3' : '#737a82',
                maxWidth: mainW - 110,
            });
            text(ctx, on ? '已获得' : item.progressText, x + w - CARD_PAD, nameY, {
                size: 21,
                color: on ? '#c79a52' : '#5f666e',
                align: 'right',
            });

            // 描述
            wrapText(ctx, item.desc, mainX, y + CARD_PAD + 35 + 8, mainW, {
                size: 23,
                color: on ? '#828a92' : '#6a7178',
                lineHeight: 34,
            });

            // 细进度条：通栏，锁定时灰条
            const barY = y + CARD_PAD + 35 + 8 + descH + 14;
            fillRound(ctx, mainX, barY, mainW, 8, 4, '#191b1e');
            const p = on ? 1 : Math.max(0, Math.min(1, (item.percent || 0) / 100));
            if (p > 0) {
                fillRound(ctx, mainX, barY, Math.max(8, mainW * p), 8, 4, on ? '#e0b062' : '#4a4f55');
            }

            return cardH;
        },

        /** 称号墙分享文案：称号是玩家最愿意晒的东西，标题直接带数量 */
        shareTitle() {
            const count = app.honors().filter((item) => item.unlocked).length;
            return '我的一步一箱称号：已拿到 ' + count + ' 个';
        },
    };
}

export { createHonorsScene };
