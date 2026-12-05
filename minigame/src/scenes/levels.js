/**
 * 选关场景
 * ------------------------------------------------------------------
 * 对应 pages/levels/levels.vue：整页可滚，按「辑」分组，
 * 每组一行「区间 + 组名 + 通过数」和一条细进度条，下面两列卡片列表。
 *
 * 卡片信息层次和小程序一致：
 *   关号（等宽 3 位）+ 角标（最优 / 宗 / 未解锁）→ 关名 → 箱数 · 最优步数
 * 未解锁的关卡**照样显示箱数和最优步数**，只压暗配色并挂「未解锁」角标，
 * 让玩家提前知道后面有多硬——这是小程序版专门改过的规则，不要退回「整行写未解锁」。
 */
import { C, W } from '../theme.js';
import { text, fillRound, strokeRound, gradient, measure, wrapLines, wrapText } from '../draw.js';
import { CHAPTERS, LEVELS, LEVEL_COUNT } from '@level-data';
import { isStrictUnlock } from '../../../src/utils/app-config.js';
import { createFling } from '../fling.js';

/** 页面左右内边距，对应 .page 的 32rpx */
const PAD = 32;
const CW = 750 - PAD * 2;
/** 卡片宽：48.5%，两列之间留缝 */
const TILE_W = CW * 0.485;
const TILE_H = 176;
/** 卡片行间距 .tile margin-bottom */
const TILE_GAP = 18;
/** 章节间距 .chapter margin-bottom */
const CHAPTER_GAP = 26;

/** 关号补零成三位（001 / 042 / 150） */
function pad3(id) {
    return String(id).padStart(3, '0');
}

function createLevelsScene(app) {
    return {
        ...createFling(),
        scrollY: 0,
        contentH: 0,
        viewH: 0,
        /** 手动展开/收起的辑：id → bool。进页面时按当前进度决定默认展开哪一辑 */
        openChapters: {},

        enter() {
            app.refreshProgress();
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

        /**
         * 内容坐标里 (y, h) 这一块会不会出现在视口里。
         * 留 240 的余量，把圆角描边、卡片投影和快速滑动时的半张卡都包住，
         * 免得滑到边缘时看见卡片「突然长出来」。
         */
        isVisible(y, h) {
            const margin = 240;
            return y + h >= this.scrollY - margin && y <= this.scrollY + this.viewH + margin;
        },

        draw(ctx) {
            // 惯性滑行先推进一帧，再按新位置绘制
            this.stepFling();

            const w = app.view.w;
            const h = app.view.h;
            this.viewH = h;
            this.scrollY = this.clamp(this.scrollY);

            // 顶栏固定：返回 + 标题。小程序这里是原生导航栏，小游戏只能自己画
            this.drawNav(ctx, w);

            // 内容区从顶栏下方开始，滚动时裁在顶栏以下，标题不会被内容盖住
            const top = 128;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, top, w, h - top);
            ctx.clip();
            ctx.translate(0, top - this.scrollY);
            const endY = this.drawPage(ctx, top);
            ctx.restore();

            this.contentH = endY;
            this.scrollY = this.clamp(this.scrollY);

            if (this.contentH > h - top) {
                const trackH = h - top - 20;
                const thumbH = Math.max(60, ((h - top) / this.contentH) * trackH);
                const max = this.contentH - (h - top);
                const pos = max > 0 ? this.scrollY / max : 0;
                fillRound(ctx, w - 10, top + 10 + pos * (trackH - thumbH), 5, thumbH, 2.5, 'rgba(255,255,255,0.12)');
            }
        },

        drawNav(ctx, w) {
            // 顶栏高度按原生导航栏的 44 CSS px（88 设计单位）算，标题和返回键都以 44 为中线。
            // 返回键只画一个 ‹（和小程序原生导航栏、以及本工程对局页的 drawNav 一致），
            // 之前画了个带底框的圆角方块，小程序那边没有这个东西。
            const mid = 44;
            text(ctx, '‹', 36, mid - 16, { size: 72, color: C.text, align: 'center' });
            app.hit({ x: 0, y: 0, w: 88, h: 88 }, () => {
                app.sound('step');
                app.back();
            });
            text(ctx, '关卡选择', w / 2, mid, {
                size: 34,
                weight: W.bold,
                color: C.text,
                align: 'center',
            });
        },

        /** @param {number} top 视口内内容区顶部（设计稿坐标），用于热区换算 */
        drawPage(ctx, top) {
            const sy = this.scrollY;
            // 热区是屏幕坐标：y 是内容坐标，减掉滚动量再加上内容区顶部
            const reg = (x, y, bw, bh, fn) => app.hit({ x, y: top + y - sy, w: bw, h: bh }, fn);

            const cleared = app.clearedCount();
            const unlocked = Math.min(Math.max(app.progress.unlocked || 1, 1), CHAPTERS[CHAPTERS.length - 1].to);

            let y = 0;

            // ---------- 页头 .head ----------
            y += 14;
            text(ctx, '选择关卡', PAD + 6, y + 28, {
                size: 44,
                weight: W.heavy,
                color: '#f2f0ea',
            });
            y += 56 + 12;
            // 文案跟着解锁策略走：正式玩法提示要按顺序，测试模式提示全开放（同 levels.vue）
            const strict = isStrictUnlock();
            const desc =
                '已通关 ' +
                cleared +
                ' / ' +
                CHAPTERS[CHAPTERS.length - 1].to +
                '，共 ' +
                CHAPTERS.length +
                ' 章，' +
                (strict ? '灰色关卡需要先过前一关' : '测试模式下全部关卡可直接进入');
            const descH = wrapText(ctx, desc, PAD + 6, y, CW - 12, {
                size: 23,
                color: '#7b828a',
                lineHeight: 35,
            });
            y += descH + 20;

            // 测试模式角标：只有关掉 strictUnlock 时才出现，提醒当前不是正式解锁规则
            if (!strict) {
                const tag = '测试模式 · 关卡顺序校验已关闭';
                const tw = measure(ctx, tag, 20) + 24;
                fillRound(ctx, PAD + 6, y, tw, 34, 6, '#e0b062');
                text(ctx, tag, PAD + 6 + tw / 2, y + 17, {
                    size: 20,
                    color: '#201a10',
                    align: 'center',
                });
                y += 34 + 14;
            }

            // ---------- 每一辑 ----------
            CHAPTERS.forEach((chapter) => {
                const levels = LEVELS.filter((lv) => lv.chapter === chapter.id);
                const done = levels.filter((lv) => app.recordOf(lv.id)).length;
                // 没有手动操作过时，默认只展开「当前进度所在」的那一辑
                const open = this.openChapters[chapter.id] !== undefined
                    ? this.openChapters[chapter.id]
                    : chapter.from <= unlocked && unlocked <= chapter.to;

                // 组头：箭头 + 区间 + 组名 + 通过数
                const headY = y;
                text(ctx, open ? '▾' : '▸', PAD + 4, headY + 16, {
                    size: 20,
                    color: '#7b828a',
                });
                text(ctx, pad3(chapter.from) + '–' + pad3(chapter.to), PAD + 38, headY + 16, {
                    size: 20,
                    mono: true,
                    color: C.green,
                });
                // 量宽度必须带上 mono=true，否则等宽体画出来比量出来的窄/宽，组名会压上去
                text(ctx, chapter.name, PAD + 38 + measure(ctx, pad3(chapter.from) + '–' + pad3(chapter.to), 20, null, true) + 14, headY + 18, {
                    size: 30,
                    weight: W.bold,
                    color: '#e6e3dc',
                });
                text(ctx, done + '/' + levels.length, PAD + CW - 4, headY + 16, {
                    size: 20,
                    color: '#7b828a',
                    align: 'right',
                });
                // 点组头折叠：25 关一屏放不下，先收起来才能快速找到想打的那一辑
                reg(PAD, headY - 4, CW, 44, () => {
                    app.sound('step');
                    this.openChapters[chapter.id] = !open;
                });

                // 组进度条
                y = headY + 34;
                y += 12;
                fillRound(ctx, PAD + 4, y, CW - 8, 6, 3, '#191b1e');
                const pct = levels.length ? done / levels.length : 0;
                if (pct > 0) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(PAD + 4, y, (CW - 8) * pct, 6);
                    ctx.clip();
                    ctx.fillStyle = gradient(ctx, PAD + 4, y, PAD + CW - 4, y, [
                        [0, '#b8452c'],
                        [1, '#e0b062'],
                    ]);
                    ctx.fillRect(PAD + 4, y, CW - 8, 6);
                    ctx.restore();
                }
                y += 6 + 18;

                // ---------- 两列卡片 ----------
                if (open) {
                    levels.forEach((level, index) => {
                        const col = index % 2;
                        const row = Math.floor(index / 2);
                        const x = PAD + col * (CW - TILE_W);
                        const ty = y + row * (TILE_H + TILE_GAP);
                        // 视口外的卡片不画：整页展开有 200 张，滚动时只有七八张可见，
                        // 全画一遍等于每帧白搭 1000 多次文字绘制。
                        // 高度照常推进（下面那行 y += 用的是行数），只是跳过绘制
                        if (this.isVisible(ty, TILE_H)) {
                            this.drawTile(ctx, x, ty, level, reg);
                        }
                    });
                    const rows = Math.ceil(levels.length / 2);
                    y += rows * (TILE_H + TILE_GAP);
                }

                y += CHAPTER_GAP;
            });

            return y + 40;
        },

        /** 一张关卡卡：关号 + 角标 + 关名 + 箱数/步数 */
        drawTile(ctx, x, y, level, reg) {
            const record = app.recordOf(level.id);
            const locked = app.isLocked(level.id);
            const cleared = Boolean(record);
            const perfect = Boolean(record && record.perfect);
            const assisted = Boolean(record && record.assisted && !(record.bestSteps > 0));

            // 卡片本体：小程序用 0 6rpx 0 的实心投影做厚度，这里先画一层深色底再叠卡片
            if (!locked) {
                fillRound(ctx, x, y + 6, TILE_W, TILE_H, 14, '#1a1c1f');
            }
            fillRound(ctx, x, y, TILE_W, TILE_H, 14, locked ? '#1f2226' : C.panel);
            strokeRound(ctx, x, y, TILE_W, TILE_H, 14, locked ? '#2c3034' : C.line, 2);

            const inX = x + 22;

            // 关号
            text(ctx, pad3(level.id), inX, y + 46, {
                size: 32,
                weight: W.bold,
                mono: true,
                color: cleared ? '#e0b062' : '#6b7278',
            });

            // 角标：最优 > 宗 > 未解锁（三者互斥，和小程序的三元链同序）
            let badge = null;
            if (perfect) {
                badge = { label: '最优', solid: true };
            } else if (assisted) {
                badge = { label: '宗', solid: false, gold: true };
            } else if (locked) {
                badge = { label: '未解锁', solid: false, gold: false };
            }
            if (badge) {
                const bw = measure(ctx, badge.label, 19) + 16;
                const bx = x + TILE_W - 22 - bw;
                if (badge.solid) {
                    fillRound(ctx, bx, y + 31, bw, 30, 4, '#e0b062');
                    text(ctx, badge.label, bx + bw / 2, y + 47, {
                        size: 19,
                        color: '#201a10',
                        align: 'center',
                    });
                } else {
                    // 描边角标（宗/未解锁）必须和实心角标同一基线：
                    // 之前填充画在 y+26、描边画在 y+31，会露出一圈错位的底边
                    fillRound(ctx, bx, y + 31, bw, 30, 4, badge.gold ? 'rgba(224,176,98,0.12)' : 'rgba(255,255,255,0.05)');
                    strokeRound(ctx, bx, y + 31, bw, 30, 4, badge.gold ? '#6a5530' : '#3a3f45', 2);
                    text(ctx, badge.label, bx + bw / 2, y + 47, {
                        size: 19,
                        color: badge.gold ? '#c9a469' : '#6b7278',
                        align: 'center',
                    });
                }
            }

            // 关名（超长截断，和 WXSS 的 ellipsis 一致）
            text(ctx, level.name, inX, y + 99, {
                size: 27,
                weight: 600,
                color: locked ? '#5f666e' : '#dcd9d3',
                maxWidth: TILE_W - 44,
            });

            // 箱数 · 步数
            let meta;
            if (record) {
                if (record.bestSteps > 0) {
                    meta = (perfect ? '最优 ' : '最佳 ') + record.bestSteps + ' 步';
                } else {
                    meta = '宗师代劳';
                }
            } else {
                meta = level.boxes + ' 箱';
                if (level.parKind === 'exact') {
                    meta += ' · 最优 ' + level.par + ' 步';
                } else if (level.parKind === 'ref') {
                    meta += ' · 参考 ' + level.par + ' 步';
                }
            }
            text(ctx, meta, inX, y + 140, {
                size: 20,
                mono: true,
                color: locked ? '#4d545b' : cleared ? '#9a8455' : '#7b828a',
                maxWidth: TILE_W - 44,
            });

            reg(x, y, TILE_W, TILE_H, () => {
                if (locked) {
                    app.sound('block');
                    app.toast('先通关第 ' + (level.id - 1) + ' 关');
                    return;
                }
                app.sound('step');
                app.goto('play', { levelId: level.id });
            });
        },

        /** 选关页分享文案：带上自家进度（对应 levels.vue 的 onShareAppMessage） */
        shareTitle() {
            return app.clearedCount() + '/' + LEVEL_COUNT + ' 关已通关，你能追上吗？';
        },
    };
}

export { createLevelsScene };
