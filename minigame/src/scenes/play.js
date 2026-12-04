/**
 * 对局场景
 * ------------------------------------------------------------------
 * 对应 pages/game/game.vue，是小游戏里唯一有实时交互的页面。
 *
 * 结构从下往上：
 *   顶栏（返回 / 关号与关名 / 宗师 / 音效）
 *   状态条（步数 / 最优 / 最佳）
 *   棋盘（自己算格子边长，8~70 之间夹住，大关卡自动缩小）
 *   操作区（十字方向键 + 撤销 + 重玩）
 *   浮层（宗师确认 / 通关结算）
 *
 * 玩法逻辑一行都没重写：全部转调 src/utils 里的引擎与存档，
 * 这里只负责「把状态画出来」和「把点击翻译成引擎调用」。
 */
import { C, W } from '../theme.js';
import {
    text,
    fillRound,
    strokeRound,
    button,
    gradient,
    px,
    brickTile,
    floorTile,
    goalRing,
    crate,
    player,
    measure,
    wrapLines,
    wrapText,
} from '../draw.js';
import { createGame } from '../../../src/utils/game-engine.js';
import { getSolution } from '../../../src/utils/level-solutions.js';
import { recordClear } from '../../../src/utils/progress-store.js';
import { rewardOnClear } from '../../../src/utils/pouch-store.js';
import { LEVEL_COUNT, getLevel, CHAPTERS } from '@level-data';

/** 解法串到方向向量：与 tools 里生成的最优路线同一套约定 */
const DIRS = {
    U: { dr: -1, dc: 0 },
    D: { dr: 1, dc: 0 },
    L: { dr: 0, dc: -1 },
    R: { dr: 0, dc: 1 },
};

/** 推演期间点了任何操作入口的统一提示，与小程序 game.vue 的 SOLVING_TIP 一字不差 */
const SOLVING_TIP = '宗师正在推演中~~';

/**
 * 宗师推演节奏：整关按 9 秒分摊，单步夹在 [90, 170] ms。
 * 三个数和 game.vue 的 ASSIST_TOTAL_MS / ASSIST_STEP_MIN / ASSIST_STEP_MAX 完全一致——
 * 短关卡自动放慢到 170ms（看得清一格一格推），长关卡不会慢到熬人。
 */
const ASSIST_TOTAL_MS = 9000;
const ASSIST_STEP_MIN = 90;
const ASSIST_STEP_MAX = 170;

/**
 * 自动寻路的步进间隔：clamp(105, 200, 4000 / 路径长度)。
 * 下限 105ms 要长于补间时长（70ms），否则每步还没走完就被下一步覆盖，看起来像瞬移；
 * 上限 200ms 让短路径（≤20 格）有明确的落子感；20~38 格维持 4 秒走完。
 */
const WALK_BASE_MS = 4000;
const WALK_STEP_MIN = 105;
const WALK_STEP_MAX = 200;

/** 移动补间时长，对应 game.vue 里 .crate / .player 的 transition: 0.07s */
const ANIM_MS = 70;

/**
 * 顶部导航条高度（设计稿单位）：44 CSS px，和小程序的原生导航栏一致。
 * 小程序对局页上面有一条系统导航栏（返回箭头 + 标题），页面内容从它下面开始；
 * 小游戏画布从屏幕顶端开始画，没有这条栏就只能自己补一条，
 * 否则既少了「返回」入口，内容又会被状态栏压住。
 */
const NAV_H = 88;
/** 导航条在 CSS px 下的高度，算棋盘可用高度时要一起扣掉（game.vue 的 winH 本来就不含导航栏） */
const NAV_CSS = 44;

/** 落点高亮淡出时长，对应 .tap-mark.flash 的 320ms */
const MARK_FADE_MS = 320;

/**
 * 滑动走一步的阈值（设计稿单位）。48 单位 = 24 CSS px，
 * 和小程序 onTouchEnd 里 threshold = 24 的判定一致。
 */
const SWIPE_THRESHOLD = 48;

function createPlayScene(app) {
    return {
        // ---- 生命周期 ----
        enter(params) {
            const levelId = Math.max(1, Math.min(LEVEL_COUNT, (params && params.levelId) || 1));
            // 和小程序 onLoad 同一道闸：正式玩法拦住未解锁的关卡，
            // 否则结算「下一关」之外任何一条路径（比如改参数）都能越关
            if (app.isLocked(levelId)) {
                app.toast('先通关第 ' + (levelId - 1) + ' 关');
                app.back();
                return;
            }
            this.levelId = levelId;
            this.level = getLevel(levelId);
            this.game = createGame(this.level);
            this.par = this.level.par || 0;
            // 缺字段时按「未算出最优」处理，和小程序一致；否则会被当成 exact 白给一个 S
            this.parKind = this.level.parKind || 'none';
            // 解法按原始关号取（sourceId 跨生产/测试两套编号都稳定），没有就是空串
            this.solution = getSolution(this.level.sourceId) || '';

            this.walkTimer = null;
            this.walkToken = 0;
            this.walkMoved = 0;
            this.walkBatch = 0;
            this.solveTimer = null;
            this.solveCursor = 0;
            // 代劳标记：本次通关如果是宗师推完的，评级不给 S、存档不写手动最佳
            this.assistedRun = false;

            this.showWin = false;
            this.win = null;
            this.confirm = null;
            this.tapMark = null;
            this.tapMarkUntil = 0;
            // 手势与补间状态：换关必须清，否则会拿上一关的位移去插值
            this.dragAcc = { x: 0, y: 0 };
            this.dragDone = false;
            this.anim = null;
        },

        leave() {
            // 定时器必须在离开时清掉，否则退回选关页后小人还在原地走
            if (this.walkTimer) {
                clearInterval(this.walkTimer);
                this.walkTimer = null;
            }
            if (this.solveTimer) {
                clearInterval(this.solveTimer);
                this.solveTimer = null;
            }
        },

        // ---------------- 绘制 ----------------

        draw(ctx) {
            const w = app.view.w;
            const h = app.view.h;

            this.drawNav(ctx, w);
            this.drawHud(ctx, w);
            const geo = this.computeBoard(w, h);
            // 先按引擎状态更新补间起点，再画：这样这一帧画出来的是「走到一半」的位置
            this.syncAnim();
            this.drawBoard(ctx, geo);
            this.drawTips(ctx, w, h, geo);
            this.drawControls(ctx, w, h);

            if (this.showWin) {
                this.drawWin(ctx, w, h);
            } else if (this.confirm) {
                this.drawConfirm(ctx, w, h);
            }
        },

        /**
         * 顶部导航条：返回箭头 + 标题，高度和小程序原生导航栏一致（44 CSS px）。
         * 小游戏没有导航栏，这条是亲手画的——它只是为了补齐「怎么回去」和「我被状态栏压住」，
         * 不参与任何玩法。
         */
        drawNav(ctx, w) {
            const mid = NAV_H / 2;

            // 返回：只画箭头不画底框，观感和原生导航栏的 ‹ 一致（尺寸和另外两页对齐）
            text(ctx, '‹', 36, mid - 16, {
                size: 72,
                color: C.text,
                align: 'center',
            });
            app.hit({ x: 0, y: 0, w: 88, h: NAV_H }, () => {
                if (this.showWin || this.confirm) {
                    return;
                }
                app.sound('step');
                app.back();
            });

            text(ctx, '一步一箱', w / 2, mid, {
                size: 34,
                weight: W.bold,
                color: C.text,
                align: 'center',
            });
        },

        /**
         * HUD：一整块卡片，上半行是关卡信息，下半行四格计数。
         * 布局照抄 game.vue 的 .hud / .hud-head / .hud-grid：
         *   关卡 #001 方寸 …… 第 1 辑 ♪
         *   步数 | 推箱 | 最佳 | 撤销
         */
        drawHud(ctx, w) {
            const x = 20;
            const y = NAV_H + 16;
            const cw = w - 40;
            const ch = 162;

            fillRound(ctx, x, y, cw, ch, 14, C.panel);
            strokeRound(ctx, x, y, cw, ch, 14, C.line, 2);

            // ---- 上半行 ----
            const headY = y + 33;
            let hx = x + 20;
            text(ctx, '关卡', hx, headY, { size: 22, color: C.green });
            hx += measure(ctx, '关卡', 22) + 12;

            const noText = '#' + this.pad(this.levelId);
            text(ctx, noText, hx, headY, {
                size: 30,
                weight: W.bold,
                mono: true,
                color: C.goldHi,
            });
            hx += measure(ctx, noText, 30, W.bold, true) + 16;

            // 音效圆钮贴右边，章节名在它左边右对齐（.hud-chapter 的 margin-left:auto）
            const sfxD = 44;
            const sfxX = x + cw - 20 - sfxD;
            const sfxY = headY - sfxD / 2;
            const chapter = CHAPTERS[this.level.chapter - 1];
            if (chapter) {
                text(ctx, chapter.name, sfxX - 14, headY, {
                    size: 21,
                    color: C.green,
                    align: 'right',
                });
            }

            // 关名：给右边留出章节名 + 音效的位置，超长截断
            const nameMax = sfxX - 14 - measure(ctx, chapter ? chapter.name : '', 21) - 24 - hx;
            text(ctx, this.level.name || '', hx, headY, {
                size: 26,
                color: '#d8d5cf',
                maxWidth: Math.max(80, nameMax),
            });

            fillRound(ctx, sfxX, sfxY, sfxD, sfxD, sfxD / 2, '#2e3237');
            strokeRound(ctx, sfxX, sfxY, sfxD, sfxD, sfxD / 2, app.sfxOn ? '#4a5560' : '#3a3f45', 2);
            text(ctx, '♪', sfxX + sfxD / 2, headY, {
                size: 26,
                color: app.sfxOn ? C.gold : '#6b7078',
                align: 'center',
            });
            // 关闭态：45° 斜杠划掉音符，和小程序的 .hud-sfx.off::after 一致
            if (!app.sfxOn) {
                ctx.strokeStyle = '#6b7078';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(sfxX + 9, sfxY + sfxD - 9);
                ctx.lineTo(sfxX + sfxD - 9, sfxY + 9);
                ctx.stroke();
            }
            app.hit({ x: sfxX - 8, y: sfxY - 8, w: sfxD + 16, h: sfxD + 16 }, () => {
                // 浮层打开时按钮在遮罩之下，不应该还能改音效
                if (this.showWin || this.confirm) {
                    return;
                }
                app.toggleSfx();
            });

            // 头部分隔线（.hud-head 的 border-bottom，虚线）
            this.dashLine(ctx, x + 20, y + 66, x + cw - 20, y + 66, '#3a3f45');

            // ---- 下半行：四格计数 ----
            const state = this.game.getState();
            const record = app.recordOf(this.levelId);
            // 和小程序一致：没通关过就显示本关目标步数（让玩家进场前知道目标），
            // 只被宗师代劳过（bestSteps 为 0）时显示 -- 而不是 0
            const best = record
                ? record.bestSteps > 0
                    ? String(record.bestSteps)
                    : '--'
                : this.par > 0
                  ? String(this.par)
                  : '--';
            const cols = [
                { label: '步数', value: String(state.steps), color: '#f2f0ea' },
                { label: '推箱', value: String(state.pushes), color: '#f2f0ea' },
                { label: '最佳', value: best, color: '#e0b062' },
                { label: '撤销', value: String(state.undoCount), color: '#f2f0ea' },
            ];
            const colW = (cw - 40) / 4;
            cols.forEach((col, i) => {
                const cx = x + 20 + colW * i + colW / 2;
                text(ctx, col.value, cx, y + 96, {
                    size: 30,
                    weight: W.bold,
                    mono: true,
                    color: col.color,
                    align: 'center',
                });
                text(ctx, col.label, cx, y + 133, {
                    size: 21,
                    color: C.green,
                    align: 'center',
                });
                if (i > 0) {
                    this.dashLine(
                        ctx,
                        x + 20 + colW * i,
                        y + 82,
                        x + 20 + colW * i,
                        y + 148,
                        '#3a3f45'
                    );
                }
            });

            return y + ch;
        },

        /** 虚线段：canvas 的 setLineDash 在个别基础库上没有，兜一层降级成实线 */
        dashLine(ctx, x1, y1, x2, y2, color) {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            if (typeof ctx.setLineDash === 'function') {
                ctx.setLineDash([6, 6]);
            }
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            ctx.restore();
        },

        /** 算棋盘位置与格子边长。上下都被 HUD 和操作区夹住，格子只在这中间找最大 */
        computeBoard(w, h) {
            const hudBottom = NAV_H + 178;
            const controlsTop = h - 24 - 318;
            const tipsTop = controlsTop - 6 - 44;
            /**
             * 格子边长直接照抄 game.vue 的 computeLayout：
             *   availW = winW - 40；availH = max(220, winH - 366)
             *   cell   = clamp(8, 58, min(availW / 宽, availH / 高))   —— 单位 CSS px
             * 小程序那边 windowHeight 本来就不含导航栏，所以这里也要把自绘导航条扣掉；
             * 预留的 366px 是「HUD + 提示行 + 方向键 + 页面内边距」的定值。
             * 直接用设计稿单位估（比如 92 上限）会让大屏手机上的棋盘比小程序大一圈。
             */
            const cssW = app.view.cssW || 375;
            const cssH = (app.view.cssH || 667) - NAV_CSS;
            const availW = cssW - 40;
            const availH = Math.max(220, cssH - 366);
            const cellPx = Math.max(
                8,
                Math.min(58, Math.floor(Math.min(availW / this.game.width, availH / this.game.height)))
            );
            const cell = (cellPx * 750) / cssW;
            const bw = cell * this.game.width;
            const bh = cell * this.game.height;
            return {
                cell,
                x: Math.floor((w - bw) / 2),
                y: Math.floor(hudBottom + (tipsTop - 12 - hudBottom - bh) / 2),
                w: bw,
                h: bh,
            };
        },

        /**
         * 移动补间。
         * 小程序里小人和箱子是绝对定位 + CSS transition 0.07s，canvas 没有过渡，
         * 不补间的话每步都是「啪」地瞬移，长路径看着像闪屏。
         * 这里记录「上一帧的目标格 → 这一帧的格子」，绘制时按时间插值，
         * 补间时长 ANIM_MS 与 .crate / .player 的 transition 一致。
         */
        syncAnim() {
            const now = Date.now();
            const st = this.game.getState();
            if (!this.anim) {
                this.anim = { player: null, boxes: {} };
            }
            // 玩家：起点取上一帧的目标格，连续移动时会自然接上，不会退回更早的位置
            const prev = this.anim.player;
            if (!prev || prev.toRow !== st.player.row || prev.toCol !== st.player.col) {
                this.anim.player = {
                    fromRow: prev ? prev.toRow : st.player.row,
                    fromCol: prev ? prev.toCol : st.player.col,
                    toRow: st.player.row,
                    toCol: st.player.col,
                    start: now,
                };
            }
            // 箱子按 id 记：重玩时所有箱子一起回位，也是一次正常的位移
            const next = {};
            st.boxes.forEach((box) => {
                const old = this.anim.boxes[box.id];
                if (old && old.toRow === box.row && old.toCol === box.col) {
                    next[box.id] = old;
                    return;
                }
                next[box.id] = {
                    fromRow: old ? old.toRow : box.row,
                    fromCol: old ? old.toCol : box.col,
                    toRow: box.row,
                    toCol: box.col,
                    start: now,
                };
            });
            this.anim.boxes = next;
        },

        /** 取补间后的浮点坐标；anim 为空时返回 null，调用方退回静态坐标 */
        animPos(anim, now) {
            if (!anim) {
                return null;
            }
            const t = Math.min(1, (now - anim.start) / ANIM_MS);
            return {
                row: anim.fromRow + (anim.toRow - anim.fromRow) * t,
                col: anim.fromCol + (anim.toCol - anim.fromCol) * t,
            };
        },

        drawBoard(ctx, geo) {
            const { cell, x: ox, y: oy } = geo;
            const game = this.game;
            const now = Date.now();

            // 木框：.board-wrap —— padding 10 CSS px + 2rpx 边框 + 圆角 14rpx + 外投影
            const wrapOut = px(10) + 2;
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
            ctx.shadowBlur = 34;
            ctx.shadowOffsetY = 14;
            fillRound(
                ctx,
                ox - wrapOut,
                oy - wrapOut,
                geo.w + wrapOut * 2,
                geo.h + wrapOut * 2,
                14,
                '#23262a'
            );
            ctx.restore();
            strokeRound(
                ctx,
                ox - wrapOut,
                oy - wrapOut,
                geo.w + wrapOut * 2,
                geo.h + wrapOut * 2,
                14,
                C.line,
                2
            );

            // 目标点呼吸：对应 .goal 的 goal-breathe（2.4s 一个来回，1 → 0.6 → 1）
            const breathe = 0.8 + 0.2 * Math.cos((now / 2400) * Math.PI * 2);
            for (let r = 0; r < game.height; r += 1) {
                for (let c = 0; c < game.width; c += 1) {
                    if (game.isVoid(r, c)) {
                        continue;
                    }
                    const x = ox + c * cell;
                    const y = oy + r * cell;
                    if (game.isWall(r, c)) {
                        brickTile(ctx, x, y, cell);
                    } else {
                        floorTile(ctx, x, y, cell, r, c);
                        if (game.isGoal(r, c)) {
                            ctx.save();
                            ctx.globalAlpha = breathe;
                            goalRing(ctx, x, y, cell);
                            ctx.restore();
                        }
                    }
                }
            }

            // 箱子：压在目标点上就换成金色
            const anim = this.anim || { player: null, boxes: {} };
            game.getState().boxes.forEach((box) => {
                const pos = this.animPos(anim.boxes[box.id], now) || box;
                crate(
                    ctx,
                    ox + pos.col * cell,
                    oy + pos.row * cell,
                    cell,
                    game.isGoal(box.row, box.col)
                );
            });

            // 玩家
            const p = game.getState().player;
            const ppos = this.animPos(anim.player, now) || p;
            player(ctx, ox + ppos.col * cell, oy + ppos.row * cell, cell);

            this.drawTapMark(ctx, ox, oy, cell, now);

            // 整块棋盘点一下子：按格子寻路（绝不推箱）
            app.hit({ x: ox, y: oy, w: geo.w, h: geo.h }, (px, py) => {
                const col = Math.floor((px - ox) / cell);
                const row = Math.floor((py - oy) / cell);
                this.walkTo(row, col);
            });
        },

        /**
         * 落点高亮：走路期间常驻闪烁，到达或被手动操作打断后 320ms 淡出。
         * 对应 .tap-mark 的 blink / flash 两个 keyframes：
         *   - 闪烁：900ms 一个来回，最暗到 30%，玩家在路上始终能看到目标格；
         *   - 淡出：1 → 0，同时轻微放大（scale 1.06）收束。
         * 大地图单格只有 8px，没有这层提示玩家根本不知道「我点的是哪一格」。
         */
        drawTapMark(ctx, ox, oy, cell, now) {
            if (!this.tapMark) {
                return;
            }
            let alpha = 1;
            let scale = 1;
            if (this.tapMarkUntil) {
                const left = this.tapMarkUntil - now;
                if (left <= 0) {
                    this.tapMark = null;
                    return;
                }
                const t = 1 - left / MARK_FADE_MS;
                alpha = 1 - t;
                scale = 1 + t * 0.06;
            } else {
                // 0 → 1 → 0 的呼吸：前半段变暗，后半段回亮
                const phase = (now % 900) / 900;
                alpha = phase < 0.5 ? 1 - phase * 1.4 : 0.3 + (phase - 0.5) * 1.4;
                scale = 1 - (1 - alpha) * 0.04;
            }
            if (alpha <= 0) {
                return;
            }
            const mx = ox + this.tapMark.col * cell;
            const my = oy + this.tapMark.row * cell;
            const cx = mx + cell / 2;
            const cy = my + cell / 2;
            const w = (cell - 2) * scale;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(cx, cy);
            ctx.translate(-w / 2, -w / 2);
            fillRound(ctx, 0, 0, w, w, 6, 'rgba(255,236,200,0.16)');
            strokeRound(ctx, 0, 0, w, w, 6, 'rgba(255,236,200,0.9)', 2);
            ctx.restore();
        },

        /** 提示行：推演中 > 卡死角 > 常规操作提示，优先级和小程序一致 */
        drawTips(ctx, w, h, geo) {
            const controlsTop = h - 24 - 318;
            const tipY = controlsTop - 6 - 22;

            if (this.solveTimer) {
                text(ctx, '宗师推演中 · 请稍候', w / 2, tipY, {
                    size: 21,
                    color: '#e0b062',
                    align: 'center',
                });
                return;
            }
            if (this.isStuck()) {
                text(ctx, '! 有箱子卡进死角了，撤销一步', w / 2, tipY, {
                    size: 21,
                    color: '#e08a52',
                    align: 'center',
                });
                return;
            }
            text(ctx, '点击格子走过去 · 也可以滑动', w / 2, tipY, {
                size: 20,
                color: '#5f666e',
                align: 'center',
            });
        },

        /** 有箱子被顶进非目标的墙角就再也推不出来，提示玩家撤销 */
        isStuck() {
            const game = this.game;
            const boxes = game.getState().boxes;
            for (let i = 0; i < boxes.length; i += 1) {
                const b = boxes[i];
                if (game.isGoal(b.row, b.col)) {
                    continue;
                }
                const up = game.isWall(b.row - 1, b.col);
                const down = game.isWall(b.row + 1, b.col);
                const left = game.isWall(b.row, b.col - 1);
                const right = game.isWall(b.row, b.col + 1);
                if ((up || down) && (left || right)) {
                    return true;
                }
            }
            return false;
        },

        /**
         * 操作区：左边 3×3 十字方向键（318），右边一列三个动作键（128×3）。
         * 高度都是 318，和 .controls 里「三个动作键 + 间距 = 九宫格高度」的算法一致。
         */
        drawControls(ctx, w, h) {
            const top = h - 24 - 318;
            const padX = 24;
            const key = 102;
            const step = 104;

            // 四角留空，中间放个木箱图案，和 .pad 的九宫格一致
            this.drawKey(ctx, padX + step, top, key, 'up');
            this.drawKey(ctx, padX, top + step, key, 'left');
            this.drawKey(ctx, padX + step, top + step, key, 'mid');
            this.drawKey(ctx, padX + step * 2, top + step, key, 'right');
            this.drawKey(ctx, padX + step, top + step * 2, key, 'down');

            const ax = w - 24 - 128;
            const pouch = app.pouch;
            // 次数为 0、或本关没有离线解法，都置灰；置灰后仍然可点——点了给一句说明，
            // 比「按下去像坏了」好懂（小程序 handlePouch 里也是这么处理的）
            const canUse =
                (pouch.unlimited || pouch.total > 0) && Boolean(this.solution) && !this.solveTimer;
            this.drawAction(ctx, ax, top, '宗', '宗师', {
                gold: true,
                disabled: !canUse,
                badge: pouch.unlimited ? '∞' : String(pouch.total),
                onTap: () => this.askPouch(),
            });

            const canUndo = this.game.canUndo() && !this.solveTimer;
            this.drawAction(ctx, ax, top + 106, '↺', '撤销', {
                disabled: !canUndo,
                onTap: () => {
                    if (this.showWin) {
                        return;
                    }
                    this.handleUndo();
                },
            });

            this.drawAction(ctx, ax, top + 212, '⟳', '重玩', {
                disabled: Boolean(this.solveTimer),
                onTap: () => {
                    if (this.showWin) {
                        return;
                    }
                    this.handleRestart();
                },
            });
        },

        /** 右侧动作键：图标 + 标签，可选金色（消耗品）与角标 */
        drawAction(ctx, x, y, icon, label, opts) {
            const o = opts || {};
            const w = 128;
            const h = 94;
            const bg = o.disabled ? '#26292d' : o.gold ? '#3c3323' : '#3a3e43';
            const border = o.disabled ? '#2f3338' : o.gold ? '#6a5530' : '#4a4f55';
            // 底部实心投影模拟按压前的厚度，禁用态用更暗的一层
            fillRound(ctx, x, y + 5, w, h, 12, o.disabled ? '#1b1d20' : o.gold ? '#241d11' : '#23262a');
            fillRound(ctx, x, y, w, h, 12, bg);
            strokeRound(ctx, x, y, w, h, 12, border, 2);

            const iconColor = o.disabled ? '#5a6169' : o.gold ? '#e0b062' : C.text;
            const labelColor = o.disabled ? '#5a6169' : o.gold ? '#c9a469' : '#a8aeb5';

            text(ctx, icon, x + w / 2, y + 38, {
                size: 34,
                color: iconColor,
                align: 'center',
            });
            text(ctx, label, x + w / 2, y + 70, {
                size: 19,
                mono: true,
                color: labelColor,
                align: 'center',
            });

            if (o.badge) {
                const bw = Math.max(30, measure(ctx, o.badge, 19, W.bold) + 12);
                const bx = x + w - bw + 6;
                fillRound(ctx, bx, y - 6, bw, 30, 15, o.disabled ? '#4a4f55' : '#e0b062');
                text(ctx, o.badge, bx + bw / 2, y + 9, {
                    size: 19,
                    weight: W.bold,
                    color: o.disabled ? '#8b929a' : '#1b1d20',
                    align: 'center',
                });
            }

            // 置灰的按钮也登记热区：小程序里 @tap 对 disabled 样式照样触发，
            // 由处理函数给出「为什么不能用」的一句话；canvas 若直接不登记，点下去就是彻底没反应
            if (!o.onTap) {
                return;
            }
            app.hit({ x, y, w, h }, () => {
                if (this.showWin || this.confirm) {
                    return;
                }
                app.sound('step');
                o.onTap();
            });
        },

        /** 单个方向键：灰方块 + 三角箭头（.key / .tri） */
        drawKey(ctx, x, y, s, dir) {
            if (dir === 'mid') {
                // 中间格是装饰：深色底 + 一个木箱图案
                fillRound(ctx, x, y, s, s, 12, '#2a2d31');
                strokeRound(ctx, x, y, s, s, 12, '#383d42', 2);
                const cw = s * 0.42;
                fillRound(ctx, x + (s - cw) / 2, y + (s - cw) / 2, cw, cw, 3, '#ecd4a4');
                strokeRound(ctx, x + (s - cw) / 2, y + (s - cw) / 2, cw, cw, 3, '#d9803a', 2);
                return;
            }

            fillRound(ctx, x, y + 5, s, s, 12, '#23262a');
            fillRound(ctx, x, y, s, s, 12, '#3a3e43');
            strokeRound(ctx, x, y, s, s, 12, '#4a4f55', 2);

            const cx = x + s / 2;
            const cy = y + s / 2;
            const r = s * 0.16;
            ctx.fillStyle = '#e9e7e2';
            ctx.beginPath();
            if (dir === 'up') {
                ctx.moveTo(cx, cy - r);
                ctx.lineTo(cx + r, cy + r * 0.7);
                ctx.lineTo(cx - r, cy + r * 0.7);
            } else if (dir === 'down') {
                ctx.moveTo(cx, cy + r);
                ctx.lineTo(cx + r, cy - r * 0.7);
                ctx.lineTo(cx - r, cy - r * 0.7);
            } else if (dir === 'left') {
                ctx.moveTo(cx - r, cy);
                ctx.lineTo(cx + r * 0.7, cy + r);
                ctx.lineTo(cx + r * 0.7, cy - r);
            } else {
                ctx.moveTo(cx + r, cy);
                ctx.lineTo(cx - r * 0.7, cy + r);
                ctx.lineTo(cx - r * 0.7, cy - r);
            }
            ctx.closePath();
            ctx.fill();

            const d = DIRS[dir === 'up' ? 'U' : dir === 'down' ? 'D' : dir === 'left' ? 'L' : 'R'];
            app.hit({ x, y, w: s, h: s }, () => {
                if (this.showWin) {
                    return;
                }
                this.move(d.dr, d.dc);
            });
        },

        // ---------------- 手势 ----------------

        /** 新手势开始：清掉上一段的位移累加（「一次拨动只走一步」靠 dragDone 挡住多余步进） */
        onTouchStart() {
            this.dragAcc = { x: 0, y: 0 };
            this.dragDone = false;
        },

        /**
         * 棋盘上滑动 = 走一步（对应小程序 onTouchEnd 里的滑动分支）。
         * 判定：净位移超过 48 设计稿单位（24 CSS px）才算滑动，取主轴方向；
         * 一次拨动只走一步，手指没抬起就继续拖不会再走——和小程序「抬手时判一次」等价。
         * 滚动的三个页面自己实现 onDrag，对局页没有滚动，所以这里可以独占这个回调。
         */
        onDrag(dx, dy) {
            if (this.showWin || this.confirm || this.solveTimer || this.walkTimer) {
                return;
            }
            if (this.dragDone) {
                return;
            }
            if (!this.dragAcc) {
                this.dragAcc = { x: 0, y: 0 };
            }
            this.dragAcc.x += dx;
            this.dragAcc.y += dy;
            const ax = Math.abs(this.dragAcc.x);
            const ay = Math.abs(this.dragAcc.y);
            if (Math.max(ax, ay) < SWIPE_THRESHOLD) {
                return;
            }
            this.dragDone = true;
            if (ax > ay) {
                this.move(0, this.dragAcc.x > 0 ? 1 : -1);
            } else {
                this.move(this.dragAcc.y > 0 ? 1 : -1, 0);
            }
        },

        // ---------------- 操作 ----------------

        /** 手动走一步：撞墙/推不动给闷响 + 震动，否则按「走 / 推 / 到位」放音 */
        move(dr, dc) {
            if (this.solveTimer) {
                // 推演期间不接受手动输入：两股操作同时改局面，解法从下一步起就全错位了
                app.hint(SOLVING_TIP);
                return;
            }
            // 手动一步会打断自动行走，同时清掉「整段」语义，
            // 否则撤销会一次退回好几步之外，和玩家刚按的方向键对不上
            this.stopWalk();
            this.walkBatch = 0;
            const result = this.game.move(dr, dc);
            if (!result.ok) {
                if (result.reason === 'TWO_BOXES') {
                    app.hint('两个箱子挨在一起，推不动，先分开它们');
                }
                // 撞墙 / 推不动给一记闷响，比只有震动更容易察觉；
                // 音效内部有 220ms 间隔限制，贴着墙连按不会变成机关枪
                app.sound('block');
                app.buzz();
                return;
            }
            this.playMoveSound(result, dr, dc);
            if (this.game.isWin()) {
                this.handleWin(false);
            }
        },

        /** 三种音色区分「走 / 推 / 推到位」，不看屏幕也能听出踩没踩中 */
        playMoveSound(result, dr, dc) {
            if (!result.pushed) {
                app.sound('step');
                return;
            }
            const state = this.game.getState();
            const landed = this.game.isGoal(state.player.row + dr, state.player.col + dc);
            app.sound(landed ? 'place' : 'push');
        },

        /** 点击格子：BFS 找路后逐格走过去，绝不推箱 */
        walkTo(row, col) {
            if (this.showWin || this.confirm) {
                return;
            }
            if (this.solveTimer) {
                app.hint(SOLVING_TIP);
                return;
            }
            // 先亮出落点：大地图单格只有 8px，不闪一下玩家不知道点到了哪一格
            this.showTapMark(row, col);
            const path = this.game.findPath(row, col);
            if (!path) {
                // 墙 / 箱子 / 被围死：震动 + 闷响，然后收起高亮（不然会以为还在赶路）
                app.sound('block');
                app.buzz();
                this.fadeTapMark();
                return;
            }
            if (!path.length) {
                // 已经站在这一格上
                this.fadeTapMark();
                return;
            }
            this.startWalk(path);
        },

        /** 亮起落点高亮并切回「常驻闪烁」态（tapMarkUntil = 0） */
        showTapMark(row, col) {
            this.tapMark = { row, col };
            this.tapMarkUntil = 0;
        },

        /** 收尾：从闪烁态切到 320ms 淡出态，由 drawTapMark 到期清空 */
        fadeTapMark() {
            if (!this.tapMark || this.tapMarkUntil) {
                return;
            }
            this.tapMarkUntil = Date.now() + MARK_FADE_MS;
        },

        /**
         * 沿最短路径逐格走过去。
         * 步进节奏与 game.vue 的 startWalk 一致：clamp(105, 200, 4000 / 路径长度)。
         * 用令牌而不是 clearInterval：已排队但还没执行的回调会因 token 不匹配自行退出。
         */
        startWalk(path) {
            // 上一段先结算进 walkBatch，再开始新的一段；落点高亮要留着继续闪
            this.haltWalk();
            const token = this.walkToken + 1;
            this.walkToken = token;
            this.walkMoved = 0;
            const interval = Math.max(
                WALK_STEP_MIN,
                Math.min(WALK_STEP_MAX, Math.round(WALK_BASE_MS / path.length))
            );
            let cursor = 0;
            const stepOnce = () => {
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
                // 自动寻路也走一步响一下：踩着节拍能听出「小人还在走」
                app.sound('step');
                this.walkTimer = setTimeout(stepOnce, interval);
            };
            stepOnce();
        },

        /** 走完一整段：记下步数供整段撤销，收起高亮，走到通关就结算 */
        finishWalk() {
            if (this.walkTimer) {
                clearTimeout(this.walkTimer);
                this.walkTimer = null;
            }
            this.walkBatch = this.walkMoved;
            this.walkMoved = 0;
            this.fadeTapMark();
            if (this.game.isWin()) {
                this.handleWin(false);
            }
        },

        /** 只停行走，不动落点高亮（startWalk 复用它：新一段刚开始，高亮要继续闪） */
        haltWalk() {
            if (this.walkTimer) {
                clearTimeout(this.walkTimer);
                this.walkTimer = null;
            }
            this.walkToken += 1;
            if (this.walkMoved > 0) {
                this.walkBatch = this.walkMoved;
                this.walkMoved = 0;
            }
        },

        /** 停掉自动行走并收起高亮：手动方向键 / 撤销 / 重玩 / 换场都走这里 */
        stopWalk() {
            this.haltWalk();
            this.fadeTapMark();
        },

        handleUndo() {
            if (this.showWin) {
                return;
            }
            if (this.solveTimer) {
                app.hint(SOLVING_TIP);
                return;
            }
            // 先停掉自动行走，并把「走到一半」的步数结算进当前段
            this.stopWalk();
            // 自动寻路走过一整段时，一次撤销退回这段的起点：
            // 走 20 格要点 20 次撤销完全不讲道理，引擎那边整段只记 1 次 undoCount
            if (this.walkBatch > 0) {
                this.game.undoSteps(this.walkBatch);
                this.walkBatch = 0;
                app.sound('undo');
                return;
            }
            if (!this.game.undo()) {
                return;
            }
            app.sound('undo');
        },

        handleRestart() {
            if (this.solveTimer) {
                // 停掉推演等于把刚扣的宗师白扔，玩家看到的只是「局面突然回到开局」
                app.hint(SOLVING_TIP);
                return;
            }
            // 重玩后撤销栈本来就空了，整段撤销的记账也要一起清掉
            this.stopWalk();
            this.walkBatch = 0;
            // 重新开局，上一轮「宗师代劳」的记录作废
            this.assistedRun = false;
            this.game.restart();
            // 重玩等于整局退回起点，用撤销的降调音告诉玩家「刚才那些步数没了」
            app.sound('undo');
        },

        // ---------------- 宗师 ----------------

        /** 点宗师：先拦三种不可用情况，再弹确认框（文案照抄小程序的 pouch-card） */
        askPouch() {
            if (this.showWin || this.confirm) {
                return;
            }
            if (this.solveTimer) {
                app.hint(SOLVING_TIP);
                return;
            }
            if (!this.solution) {
                app.toast('这关没有解法，先自己试试');
                return;
            }
            const pouch = app.pouch;
            if (!pouch.unlimited && pouch.total <= 0) {
                // 次数不再自动发放：用完了只能回首页签到（或等首次 S / 里程碑奖励）
                app.toast('宗师次数用完了，去首页签到领 1 次（当天有效）');
                return;
            }
            this.confirm = {
                title: '交给宗师',
                desc: '小人会从第一步重来，按最优路线把本关推完。',
                note: '用宗师过关照样计入通关、解锁下一关，但拿不到「最优」「一次成型」称号——想拿得自己再打一遍。签到领的次数当天不用会作废，永久次数不会。',
                stock: pouch.unlimited ? '不限' : String(pouch.total),
                onOk: () => {
                    this.confirm = null;
                    this.runPouch();
                },
            };
        },

        /**
         * 确认使用宗师：扣一次库存 → 重置本关 → 逐格播放离线解法。
         * 为什么必须重置：解法是从**开局第一步**开始算的整条路线，
         * 玩家当前已经把箱子推得到处都是，直接接着播第一步就会撞墙（表现为「点了没反应」）。
         */
        runPouch() {
            if (this.showWin || this.solveTimer || !this.solution) {
                return;
            }
            // 库存以扣减结果为准，不信任界面上的计数：另一处（比如每日过期）可能刚改过
            if (!app.consumePouch()) {
                app.toast('宗师次数不够了');
                return;
            }
            this.stopWalk();
            this.walkBatch = 0;
            this.game.restart();
            this.assistedRun = true;
            this.solveCursor = 0;
            // 上行琶音，和「宗师出手」这个动作绑在一起，和结算音区分开
            app.sound('pouch');
            app.buzz();

            const interval = Math.max(
                ASSIST_STEP_MIN,
                Math.min(ASSIST_STEP_MAX, Math.round(ASSIST_TOTAL_MS / Math.max(1, this.solution.length)))
            );
            const tick = () => {
                if (this.solveCursor >= this.solution.length) {
                    this.finishSolution();
                    return;
                }
                this.applySolutionMove(this.solution[this.solveCursor]);
                this.solveCursor += 1;
                if (this.solveTimer) {
                    this.solveTimer = setTimeout(tick, interval);
                }
            };
            this.solveTimer = setTimeout(tick, 0);
        },

        /**
         * 走一步解法。
         * 推了箱子才出声（推演几十步空走全响会盖掉关键动作），声音与手动推箱同一套。
         */
        applySolutionMove(ch) {
            const d = DIRS[ch];
            if (!d) {
                return false;
            }
            const result = this.game.move(d.dr, d.dc);
            if (!result || !result.ok) {
                return false;
            }
            if (result.pushed) {
                const st = this.game.getState();
                const landed = this.game.isGoal(st.player.row + d.dr, st.player.col + d.dc);
                app.sound(landed ? 'place' : 'push');
            }
            return true;
        },

        /**
         * 一口气走完剩余步骤（内部用，玩家触发不到）。
         * 调用点只有切后台（onHide）：小游戏进后台后定时器会被挂起，
         * 回来时推演可能停在半路，而宗师已经扣过了，所以离开前把剩余步骤走完，
         * 保证「扣了就一定给通关」。这里不逐步重绘，收尾由 finishSolution 画一次。
         */
        runReplayToEnd() {
            if (!this.solveTimer) {
                return;
            }
            clearTimeout(this.solveTimer);
            this.solveTimer = null;
            while (this.solveCursor < this.solution.length) {
                if (!this.applySolutionMove(this.solution[this.solveCursor])) {
                    break;
                }
                this.solveCursor += 1;
            }
            this.finishSolution();
        },

        /** 推演收尾：停定时器、走到通关就结算 */
        finishSolution() {
            if (this.solveTimer) {
                clearTimeout(this.solveTimer);
                this.solveTimer = null;
            }
            if (this.game.isWin()) {
                this.handleWin(true);
                return;
            }
            // 解法都是离线回放校验过的，正常走不到这里；真走到了要明确告知，不能静默
            app.toast('推演没走通，撤销后重试');
        },

        /** 切后台：推演必须先走完（扣了次数就得给通关），再停掉自动行走 */
        onHide() {
            if (this.solveTimer) {
                this.runReplayToEnd();
            }
            this.stopWalk();
        },

        /** 回前台：宗师次数与音效开关可能被别处改过，重读一次 */
        onShow() {
            // app.onShow 已经刷过全局状态，这里只需要让界面的「最佳」跟着存档走
        },

        // ---------------- 结算 ----------------

        handleWin(assisted) {
            const state = this.game.getState();
            const steps = state.steps;
            const par = this.par;
            const recordLike = this.parKind === 'none' || par <= 0;

            let grade = 'B';
            let comment = '稳妥搬运 · 箱子全到位了';
            let color = C.textDim;
            if (assisted) {
                grade = '宗';
                comment = '宗师代劳 · 箱子都到位了';
                color = C.goldHi;
            } else if (recordLike) {
                grade = '—';
                comment = '搬运完成 · 本关未计算最优步数';
            } else if (steps <= par) {
                grade = 'S';
                comment = this.parKind === 'ref' ? '完美路线 · 追平了参考解' : '完美路线 · 一步都没多走';
                color = C.goldHi;
            } else if (steps <= Math.ceil(par * 1.25)) {
                grade = 'A';
                comment = '利落搬运 · 离最优只差一点';
                color = C.green;
            }

            // 结算前后各算一次称号，差集就是本次新增；两次都必须带 checkIns
            app.refreshProgress();
            const before = app.honors().filter((h) => h.unlocked).map((h) => h.key);
            const saved = recordClear(
                this.levelId,
                { steps, par, undoCount: state.undoCount, assisted },
                LEVEL_COUNT
            );
            app.refreshProgress();
            const after = app.honors();
            const newHonors = after.filter((h) => h.unlocked && before.indexOf(h.key) === -1);

            const reward = rewardOnClear(
                this.levelId,
                !assisted && grade === 'S',
                app.clearedCount(),
                assisted
            );
            app.refreshPouch();

            // 「新纪录」只对第二次及以后的手动通关有意义：第一次通关必然是新纪录，说了是废话。
            // 和小程序一致，直接并进评语行，不单独占一行高度
            if (saved.isNewBest && saved.record && saved.record.clears > 1) {
                comment = '新纪录 · ' + comment;
            }

            this.win = {
                grade,
                undo: state.undoCount,
                color,
                comment,
                steps,
                par,
                newHonors,
                reward,
                isNewBest: saved.isNewBest,
            };
            this.showWin = true;
            app.sound('win');
            app.buzz();
        },

        drawWin(ctx, w, h) {
            const win = this.win;
            ctx.fillStyle = 'rgba(0,0,0,0.66)';
            ctx.fillRect(0, 0, w, h);

            const cw = Math.min(w - 72, 640);
            const cx = (w - cw) / 2;
            const padX = 32;
            const innerW = cw - padX * 2;

            // 新称号区高度：标题 + 每条 76，最多 3 条，多的汇总一行
            const shown = win.newHonors.slice(0, 3);
            const more = win.newHonors.length - shown.length;
            const honorBlockH = win.newHonors.length
                ? 20 + 24 + 14 + shown.length * 76 + (more > 0 ? 34 : 0) + 20
                : 0;
            const gainH = win.reward && win.reward.granted > 0 ? 76 : 0;

            // 卡片高度按内容算：固定部分 + 新称号区 + 宗师奖励区。
            // 上限 86vh 对应小程序 .win-card 的 max-height：称号可以成批解锁，
            // 全铺出来会把「下一关」按钮顶到屏幕外
            const cardH = Math.min(
                44 + 108 + 22 + 36 + 12 + 34 + 28 + 114 + 22 + honorBlockH + 18 + gainH + 28 + 92 + 22 + 32 + 30,
                Math.round(h * 0.86)
            );
            const cy = Math.max(30, (h - cardH) / 2);

            fillRound(ctx, cx, cy, cw, cardH, 18, '#20242a');
            strokeRound(ctx, cx, cy, cw, cardH, 18, C.line, 2);

            let y = cy + 44;

            // ---- 评级圆章：S 亮金 / A 蓝 / B 灰 / 宗 深金描边 ----
            const gradeStyles = {
                S: { bg: '#e0b062', fg: '#1b1d20', border: 'rgba(255,255,255,0.24)' },
                A: { bg: '#8fb1d8', fg: '#1b1d20', border: 'rgba(255,255,255,0.24)' },
                B: { bg: '#9aa2ab', fg: '#1b1d20', border: 'rgba(255,255,255,0.24)' },
                宗: { bg: '#4a3d28', fg: '#e0b062', border: '#6a5530' },
                '—': { bg: '#9aa2ab', fg: '#1b1d20', border: 'rgba(255,255,255,0.24)' },
            };
            const gs = gradeStyles[win.grade] || gradeStyles.B;
            const gd = 108;
            const gcx = cx + cw / 2;
            const gcy = y + gd / 2;
            if (win.grade === 'S') {
                ctx.save();
                ctx.shadowColor = 'rgba(224,176,98,0.55)';
                ctx.shadowBlur = 24;
                ctx.beginPath();
                ctx.arc(gcx, gcy, gd / 2, 0, Math.PI * 2);
                ctx.fillStyle = gs.bg;
                ctx.fill();
                ctx.restore();
            } else {
                ctx.beginPath();
                ctx.arc(gcx, gcy, gd / 2, 0, Math.PI * 2);
                ctx.fillStyle = gs.bg;
                ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(gcx, gcy, gd / 2, 0, Math.PI * 2);
            ctx.strokeStyle = gs.border;
            ctx.lineWidth = 4;
            ctx.stroke();
            text(ctx, win.grade, gcx, gcy + 2, {
                size: win.grade === '宗' ? 44 : 50,
                weight: W.heavy,
                color: gs.fg,
                align: 'center',
            });
            y += gd;

            // ---- 标题与评语 ----
            y += 22;
            text(ctx, '第 ' + this.pad(this.levelId) + ' 关 · 通关', gcx, y + 16, {
                size: 28,
                color: '#e0b062',
                align: 'center',
            });
            y += 36 + 12;
            text(ctx, win.comment, gcx, y + 16, {
                size: 25,
                color: '#9aa0a8',
                align: 'center',
                maxWidth: innerW,
            });
            y += 34 + 28;

            // ---- 三格统计：步数 / 目标 / 撤销 ----
            const statsH = 114;
            fillRound(ctx, cx + padX, y, innerW, statsH, 12, '#1e2124');
            strokeRound(ctx, cx + padX, y, innerW, statsH, 12, '#32373c', 2);
            const stats = [
                { v: String(win.steps), label: '步数' },
                { v: win.par > 0 ? String(win.par) : '—', label: '目标' },
                { v: String(win.undo), label: '撤销' },
            ];
            const sw = innerW / 3;
            stats.forEach((st, i) => {
                const sx = cx + padX + sw * i + sw / 2;
                text(ctx, st.v, sx, y + 22 + 21, {
                    size: 36,
                    weight: W.bold,
                    mono: true,
                    color: '#f2f0ea',
                    align: 'center',
                });
                text(ctx, st.label, sx, y + 22 + 42 + 6 + 14, {
                    size: 22,
                    color: C.green,
                    align: 'center',
                });
            });
            // 「新纪录」已经并进上面的评语行，这里不再单独占一行（和小程序一致）
            y += statsH + 22;

            // ---- 新称号 ----
            if (win.newHonors.length) {
                fillRound(ctx, cx + padX, y, innerW, honorBlockH, 12, '#2b2620');
                strokeRound(ctx, cx + padX, y, innerW, honorBlockH, 12, '#4a3b26', 2);

                let hy = y + 20;
                text(ctx, '解锁新称号', cx + padX + 20, hy + 12, {
                    size: 21,
                    color: '#c79a52',
                });
                hy += 24 + 14;

                shown.forEach((honor) => {
                    // 圆形徽章，和小程序 .new-honor-emblem 一致
                    ctx.beginPath();
                    ctx.arc(cx + padX + 20 + 30, hy + 30, 30, 0, Math.PI * 2);
                    ctx.fillStyle = '#17191c';
                    ctx.fill();
                    ctx.strokeStyle = '#4a3b26';
                    ctx.lineWidth = 2;
                    ctx.stroke();
                    text(ctx, honor.emblem, cx + padX + 50, hy + 31, {
                        size: 26,
                        weight: W.bold,
                        color: '#f0c46f',
                        align: 'center',
                    });
                    text(ctx, honor.name, cx + padX + 20 + 60 + 18, hy + 22, {
                        size: 26,
                        weight: W.bold,
                        color: '#eae8e3',
                        maxWidth: innerW - 140,
                    });
                    text(ctx, honor.desc, cx + padX + 20 + 60 + 18, hy + 52, {
                        size: 20,
                        color: '#8c939b',
                        maxWidth: innerW - 140,
                    });
                    hy += 76;
                });

                if (more > 0) {
                    text(ctx, '还有 ' + more + ' 枚 · 去称号墙查看 ›', gcx, hy + 14, {
                        size: 21,
                        color: '#c79a52',
                        align: 'center',
                    });
                    // 小程序这一行是可点的引导（navigateTo 称号墙），不是纯文案。
                    // 用 goto 压栈而不是 replace：看完还能退回来继续「下一关」
                    app.hit({ x: gcx - 170, y: hy - 8, w: 340, h: 44 }, () => {
                        app.sound('step');
                        app.goto('honors');
                    });
                }
                y += honorBlockH + 18;
            }

            // ---- 宗师奖励 ----
            if (win.reward && win.reward.granted > 0) {
                text(ctx, '宗师出手 +' + win.reward.granted, gcx, y + 18, {
                    size: 26,
                    weight: W.bold,
                    color: C.goldHi,
                    align: 'center',
                });
                text(ctx, win.reward.reasons.join(' · '), gcx, y + 50, {
                    size: 21,
                    color: '#c9a469',
                    align: 'center',
                    maxWidth: innerW,
                });
                y += 76;
            }

            // ---- 按钮 ----
            const btnH = 92;
            const btnW = (innerW - 18) / 2;
            const btnY = cy + cardH - 30 - 32 - 22 - btnH;

            button(ctx, cx + padX, btnY, btnW, btnH, {
                label: '再玩一次',
                primary: false,
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX, y: btnY, w: btnW, h: btnH }, () => {
                app.sound('step');
                this.showWin = false;
                this.win = null;
                this.enter({ levelId: this.levelId });
            });

            const last = this.levelId >= LEVEL_COUNT;
            button(ctx, cx + padX + btnW + 18, btnY, btnW, btnH, {
                label: last ? '查看称号' : '下一关',
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX + btnW + 18, y: btnY, w: btnW, h: btnH }, () => {
                app.sound('step');
                this.showWin = false;
                this.win = null;
                if (last) {
                    app.replace('honors');
                } else {
                    app.replace('play', { levelId: this.levelId + 1 });
                }
            });

            // 返回关卡列表：次要入口，放在按钮下面当链接
            text(ctx, '返回关卡列表', gcx, cy + cardH - 30 - 16, {
                size: 22,
                color: '#7b828a',
                align: 'center',
            });
            app.hit({ x: gcx - 90, y: cy + cardH - 30 - 32, w: 180, h: 40 }, () => {
                app.sound('step');
                this.showWin = false;
                this.win = null;
                app.replace('levels');
            });
        },

        drawConfirm(ctx, w, h) {
            const c = this.confirm;
            ctx.fillStyle = 'rgba(0,0,0,0.66)';
            ctx.fillRect(0, 0, w, h);

            const cw = Math.min(w - 88, 620);
            const cx = (w - cw) / 2;
            const padX = 34;
            const innerW = cw - padX * 2;

            // 介绍与规则说明都要折行，先量出行数再定卡片高度
            const descLines = wrapLines(ctx, c.desc, innerW - 20, 25);
            const descH = descLines.length * 40;
            const noteLines = wrapLines(ctx, c.note, innerW - 36, 22);
            const noteH = 16 + noteLines.length * 35 + 16;
            const cardH = 40 + 92 + 18 + 44 + 16 + descH + 14 + noteH + 20 + 40 + 28 + 92 + 30;
            const cy = Math.max(30, (h - cardH) / 2);

            fillRound(ctx, cx, cy, cw, cardH, 20, '#26292d');
            strokeRound(ctx, cx, cy, cw, cardH, 20, '#4a4231', 2);

            let y = cy + 40;
            const ecx = cx + cw / 2;

            // 圆形「宗」徽章
            const ed = 92;
            ctx.beginPath();
            ctx.arc(ecx, y + ed / 2, ed / 2, 0, Math.PI * 2);
            ctx.fillStyle = '#3c3323';
            ctx.fill();
            ctx.strokeStyle = '#6a5530';
            ctx.lineWidth = 2;
            ctx.stroke();
            text(ctx, '宗', ecx, y + ed / 2 + 2, { size: 44, color: '#e0b062', align: 'center' });
            y += ed + 18;

            text(ctx, c.title, ecx, y + 16, {
                size: 32,
                weight: W.bold,
                color: '#ecebe7',
                align: 'center',
            });
            y += 44 + 16;

            wrapText(ctx, c.desc, cx + padX + 10, y, innerW - 20, {
                size: 25,
                color: '#a8aeb5',
                lineHeight: 40,
                align: 'center',
            });
            y += descH + 14;

            // 规则说明：压暗一块，和上面的介绍分层
            fillRound(ctx, cx + padX, y, innerW, noteH, 10, '#1f2226');
            wrapText(ctx, c.note, cx + padX + 18, y + 16, innerW - 36, {
                size: 22,
                color: '#7f858d',
                lineHeight: 35,
            });
            y += noteH + 20;

            // 剩余次数
            const stockLabel = '剩余 ' + c.stock;
            const sw2 = measure(ctx, '剩余 ', 24) + measure(ctx, c.stock, 28, W.bold);
            text(ctx, '剩余', ecx - sw2 / 2, y + 20, { size: 24, color: '#9aa0a8' });
            text(ctx, c.stock, ecx - sw2 / 2 + measure(ctx, '剩余 ', 24), y + 20, {
                size: 28,
                weight: W.bold,
                mono: true,
                color: '#e0b062',
            });
            y += 40 + 28;

            const btnH = 92;
            const btnW = (innerW - 18) / 2;
            button(ctx, cx + padX, y, btnW, btnH, {
                label: '再想想',
                primary: false,
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX, y, w: btnW, h: btnH }, () => {
                app.sound('step');
                this.confirm = null;
            });
            button(ctx, cx + padX + btnW + 18, y, btnW, btnH, {
                label: '交给宗师',
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX + btnW + 18, y, w: btnW, h: btnH }, () => {
                app.sound('step');
                if (c.onOk) {
                    c.onOk();
                }
            });
        },

        /** 关号补零成三位（001 / 042 / 150），和小程序的 levelPad 一致 */
        pad(n) {
            return String(n).padStart(3, '0');
        },

        /**
         * 对局页分享文案：带关号与关名（对应 game.vue 的 onShareAppMessage）。
         * 落地页仍是游戏首页——对方多半没解锁这一关，直接进来会被弹回去。
         */
        shareTitle() {
            const name = (this.level && this.level.name) || '';
            return '一步一箱第 ' + this.pad(this.levelId) + ' 关「' + name + '」，你能过吗？';
        },
    };
}

export { createPlayScene };
