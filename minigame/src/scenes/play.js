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
    wallImageReady,
} from '../draw.js';
import { createGame } from '../../../src/utils/game-engine.js';
import { getSolution } from '../../../src/utils/level-solutions.js';
import { recordClear } from '../../../src/utils/progress-store.js';
import { rewardOnClear } from '../../../src/utils/pouch-store.js';
// 每关撤销 / 重玩额度，与小程序共用同一份规则与存档键
import {
    getQuota,
    consumeUndo,
    consumeRestart,
    refillUndo,
    grantRestart,
    SHARE_GRANT,
    todayKey,
} from '../../../src/utils/quota-store.js';
// 断点续玩：退回选关页再进来，人和箱子还在原处（与小程序共用同一份存档）
import { saveRun, loadRun, clearRun } from '../../../src/utils/run-store.js';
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
            // 结算面板上的「下一关」是原地 enter：先把上一关没落盘的步数写掉，
            // 否则下面换掉 this.game 之后就存成新关卡的局面了（persistRun 对通关态有豁免）
            if (this.game) {
                this.persistRun();
            }
            this.levelId = levelId;
            this.level = getLevel(levelId);
            // 断点续玩：这一关有存档就从上次走到的位置接着开局（存档不自洽时引擎会忽略它）
            this.game = createGame(this.level, loadRun(levelId));
            // 记下这一局是哪天开的：onShow 里发现日期变了就把局面作废
            this.runDay = todayKey();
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

            // 本关额度（撤销 5 / 重玩 5，跨天重置）；重玩会把撤销补满
            this.undoLeft = 5;
            this.restartLeft = 5;
            this.quotaUnlimited = false;
            // 已经拉起分享面板、等回到前台再补次数（小游戏拿不到「分享成功」回调）
            this.sharePending = false;
            this.shareTimer = null;
            this.refreshQuota();

            this.showWin = false;
            this.win = null;
            this.confirm = null;
            this.tapMark = null;
            this.tapMarkUntil = 0;
            // 手势与补间状态：换关必须清，否则会拿上一关的位移去插值
            this.dragAcc = { x: 0, y: 0 };
            this.dragDone = false;
            this.anim = null;
            // 静态层 / 精灵缓存按「关卡 + 格子大小」建，换关一律作废
            this.boardLayer = null;
            this.spriteCache = {};
        },

        leave() {
            // 退出对局（返回选关页 / 回首页）：先把局面落盘，再清定时器
            this.persistRun();
            // 定时器必须在离开时清掉，否则退回选关页后小人还在原地走
            if (this.walkTimer) {
                clearInterval(this.walkTimer);
                this.walkTimer = null;
            }
            if (this.solveTimer) {
                clearInterval(this.solveTimer);
                this.solveTimer = null;
            }
            // 分享补发的兜底定时器同样要清，否则会打到已经离开的场景上
            if (this.shareTimer) {
                clearTimeout(this.shareTimer);
                this.shareTimer = null;
            }
        },

        /** 重读本关剩余次数（进关、消耗后、跨天回前台都要调） */
        refreshQuota() {
            const quota = getQuota(this.levelId);
            this.undoLeft = quota.undo;
            this.restartLeft = quota.restart;
            this.quotaUnlimited = quota.unlimited;
        },

        // ---------------- 断点续玩 ----------------
        // 退回选关页再进来，人和箱子要还在原处。存的是引擎的 serialize()（局面 + 撤销栈），
        // 按关卡分开存在 run-store 里，和小程序共用同一份。

        /** 取消攒批定时器 */
        clearRunTimer() {
            if (this.runTimer) {
                clearTimeout(this.runTimer);
                this.runTimer = null;
            }
        },

        /**
         * 立刻落盘。一步没走的局面等于新局，直接清掉存档。
         * 通关态（showWin）直接跳过：handleWin 已经把存档作废了，
         * 这里再存一次会把「箱子都就位」的残局写回去。
         */
        persistRun() {
            this.clearRunTimer();
            if (!this.game || this.showWin) {
                return;
            }
            const state = this.game.getState();
            if (state.steps <= 0 && state.undoCount <= 0 && !this.game.canUndo()) {
                clearRun(this.levelId);
                return;
            }
            saveRun(this.levelId, this.game.serialize());
        },

        /** 攒 200ms 再写：自动寻路每 60~120ms 一步，每步都写存储会拖慢帧 */
        schedulePersistRun() {
            this.clearRunTimer();
            this.runTimer = setTimeout(() => {
                this.runTimer = null;
                this.persistRun();
            }, 200);
        },

        /** 通关：作废本关存档（先停定时器，否则它会把刚清掉的又写回去） */
        clearRunRecord() {
            this.clearRunTimer();
            clearRun(this.levelId);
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

        /**
         * 取补间后的浮点坐标；anim 为空时返回 null，调用方退回静态坐标。
         * 顺手记一下「这一帧还没走到终点」——补间最后一段如果刚好落在两帧之间，
         * 没有这个标记就不会再补一帧，箱子会停在两格中间，直到 250ms 兜底帧才落位。
         */
        animPos(anim, now) {
            if (!anim) {
                return null;
            }
            const raw = (now - anim.start) / ANIM_MS;
            const t = Math.min(1, raw);
            if (t < 1) {
                this.animPending = true;
            }
            return {
                row: anim.fromRow + (anim.toRow - anim.fromRow) * t,
                col: anim.fromCol + (anim.toCol - anim.fromCol) * t,
            };
        },

        drawBoard(ctx, geo) {
            const { cell, x: ox, y: oy } = geo;
            const game = this.game;
            const now = Date.now();
            // 本帧画完再看有没有「没走到终点」的补间（animPos 会把它置回 true）
            this.animPending = false;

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

            // 地板 + 墙：整层烘进一张离屏图，每帧只 blit 一次。
            // 以前是逐格重画：一格一个线性渐变 + 一次 clip + 四个噪点圆，169 格就是
            // 169 次 clip；真机上单帧十几到三十几毫秒，推一步就顿一下。
            const layer = this.ensureBoardLayer(geo);
            if (layer && layer.canvas) {
                ctx.drawImage(layer.canvas, layer.x, layer.y, layer.w, layer.h);
            } else {
                // 离屏不可用（浏览器测试壳早先只给上屏 canvas）：退回逐格画，画面一样只是慢
                this.drawTiles(ctx, geo);
            }

            // 目标点呼吸：对应 .goal 的 goal-breathe（2.4s 一个来回，1 → 0.6 → 1）。
            // 每个目标一张预烘好的小图，只改 globalAlpha，圆环和微光不再每帧重画
            const breathe = 0.8 + 0.2 * Math.cos((now / 2400) * Math.PI * 2);
            const goal = this.goalSprite(cell);
            for (let r = 0; r < game.height; r += 1) {
                for (let c = 0; c < game.width; c += 1) {
                    if (!game.isGoal(r, c)) {
                        continue;
                    }
                    const gx = ox + c * cell;
                    const gy = oy + r * cell;
                    if (goal) {
                        ctx.globalAlpha = breathe;
                        ctx.drawImage(goal.canvas, gx - goal.pad, gy - goal.pad, goal.size, goal.size);
                        ctx.globalAlpha = 1;
                    } else {
                        ctx.save();
                        ctx.globalAlpha = breathe;
                        goalRing(ctx, gx, gy, cell);
                        ctx.restore();
                    }
                }
            }

            // 箱子：压在目标点上就换成金色。投影、渐变、束带都是静态的，用预烘小图
            const anim = this.anim || { player: null, boxes: {} };
            game.getState().boxes.forEach((box) => {
                const pos = this.animPos(anim.boxes[box.id], now) || box;
                const bx = ox + pos.col * cell;
                const by = oy + pos.row * cell;
                const onGoal = game.isGoal(box.row, box.col);
                const sprite = this.crateSprite(cell, onGoal);
                if (sprite) {
                    ctx.drawImage(sprite.canvas, bx - sprite.pad, by - sprite.pad, sprite.size, sprite.size);
                } else {
                    crate(ctx, bx, by, cell, onGoal);
                }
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
         * 离屏小图工厂：按物理像素建画布，绘制时仍用设计稿单位。
         * 小游戏里第二次 createCanvas() 拿到的是不上屏的 canvas；但浏览器测试壳
         * 早先是把上屏 canvas 返回给所有人，拿它当离屏会直接画花屏幕，所以先比对引用，
         * 不是新画布就返回 null，调用方退回「每帧直接画」。
         */
        bake(w, h, draw) {
            const scale = app.pixelScale || 2;
            let canvas = null;
            if (typeof wx !== 'undefined' && typeof wx.createCanvas === 'function') {
                try {
                    canvas = wx.createCanvas();
                } catch (error) {
                    canvas = null;
                }
            }
            if (!canvas || canvas === app.canvas) {
                return null;
            }
            canvas.width = Math.max(1, Math.ceil(w * scale));
            canvas.height = Math.max(1, Math.ceil(h * scale));
            const c2 = canvas.getContext('2d');
            c2.setTransform(scale, 0, 0, scale, 0, 0);
            draw(c2);
            return canvas;
        },

        /**
         * 静态棋盘层：地板 + 墙。
         * 只在「换关 / 格子大小变了 / 墙贴图刚加载好」时重烘一次，之后每帧一次 drawImage。
         */
        ensureBoardLayer(geo) {
            const key = [
                this.levelId,
                Math.round(geo.cell * 10),
                Math.round(geo.w),
                Math.round(geo.h),
                wallImageReady() ? 1 : 0,
            ].join(':');
            if (this.boardLayer && this.boardLayer.key === key) {
                return this.boardLayer;
            }
            const lw = Math.ceil(geo.w);
            const lh = Math.ceil(geo.h);
            const canvas = this.bake(lw, lh, (c2) => {
                c2.translate(-geo.x, -geo.y);
                this.drawTiles(c2, geo);
            });
            this.boardLayer = canvas ? { key, canvas, x: geo.x, y: geo.y, w: lw, h: lh } : { key, canvas: null };
            return this.boardLayer;
        },

        /** 逐格画地板 / 墙：只在烘焙静态层时调；离屏不可用时由 drawBoard 每帧兜底调用 */
        drawTiles(ctx, geo) {
            const game = this.game;
            const { cell, x: ox, y: oy } = geo;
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
                    }
                }
            }
        },

        /** 目标点小图（含 9px 冷色微光）：呼吸只改 alpha，不再每帧重算圆环 + 阴影 */
        goalSprite(cell) {
            const cache = this.spriteCache || (this.spriteCache = {});
            const key = 'g' + Math.round(cell * 10);
            if (key in cache) {
                return cache[key];
            }
            const pad = Math.ceil(px(12));
            const size = cell + pad * 2;
            const canvas = this.bake(size, size, (c2) => goalRing(c2, pad, pad, cell));
            cache[key] = canvas ? { canvas, pad, size } : null;
            return cache[key];
        },

        /** 箱子小图：普通 / 已就位两种。投影、渐变、束带都不变，没必要每帧重画 */
        crateSprite(cell, onGoal) {
            const cache = this.spriteCache || (this.spriteCache = {});
            const key = (onGoal ? 'c1' : 'c0') + Math.round(cell * 10);
            if (key in cache) {
                return cache[key];
            }
            // 投影 blur 14 + offsetY 3 + 深色描边，四周各留 18 设计单位刚好装下
            const pad = Math.ceil(px(18));
            const size = cell + pad * 2;
            const canvas = this.bake(size, size, (c2) => crate(c2, pad, pad, cell, onGoal));
            cache[key] = canvas ? { canvas, pad, size } : null;
            return cache[key];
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

            const canUndo =
                this.game.canUndo() && !this.solveTimer && (this.quotaUnlimited || this.undoLeft > 0);
            this.drawAction(ctx, ax, top + 106, '↺', '撤销', {
                disabled: !canUndo,
                badge: this.quotaUnlimited ? '∞' : String(this.undoLeft),
                badgeTone: 'quota',
                onTap: () => {
                    if (this.showWin) {
                        return;
                    }
                    this.handleUndo();
                },
            });

            // 重玩次数为 0：图标整体换成「分享」（三点连线），标签写「分享得次数」，
            // 点下去弹的是分享卡。不置灰也不留「0」——置灰和 0 都像是在说「没救了」
            const noRestart = !this.quotaUnlimited && this.restartLeft <= 0;
            this.drawAction(
                ctx,
                ax,
                top + 212,
                noRestart ? 'share' : '⟳',
                noRestart ? '分享得次数' : '重玩',
                {
                    disabled: Boolean(this.solveTimer),
                    share: noRestart,
                    badge: noRestart ? null : this.quotaUnlimited ? '∞' : String(this.restartLeft),
                    badgeTone: 'quota',
                    onTap: () => {
                        if (this.showWin) {
                            return;
                        }
                        this.handleRestart();
                    },
                }
            );
        },

        /** 右侧动作键：图标 + 标签，可选金色（消耗品）、青色（分享补充）与角标 */
        drawAction(ctx, x, y, icon, label, opts) {
            const o = opts || {};
            const w = 128;
            const h = 94;
            // 青色调和「重玩次数用完」的分享卡同源（#7fd4e8 / #3d5a63），
            // 一眼就能和金色「道具」、灰蓝「额度」区分开
            const bg = o.disabled ? '#26292d' : o.gold ? '#3c3323' : o.share ? '#28343a' : '#3a3e43';
            const border = o.disabled ? '#2f3338' : o.gold ? '#6a5530' : o.share ? '#3d5a63' : '#4a4f55';
            const shade = o.disabled ? '#1b1d20' : o.gold ? '#241d11' : o.share ? '#1b262b' : '#23262a';
            // 底部实心投影模拟按压前的厚度，禁用态用更暗的一层
            fillRound(ctx, x, y + 5, w, h, 12, shade);
            fillRound(ctx, x, y, w, h, 12, bg);
            strokeRound(ctx, x, y, w, h, 12, border, 2);

            const iconColor = o.disabled ? '#5a6169' : o.gold ? '#e0b062' : o.share ? '#7fd4e8' : C.text;
            const labelColor = o.disabled ? '#5a6169' : o.gold ? '#c9a469' : o.share ? '#a6c9d3' : '#a8aeb5';

            if (icon === 'share') {
                this.drawShareGlyph(ctx, x + w / 2, y + 38, iconColor);
            } else {
                text(ctx, icon, x + w / 2, y + 38, {
                    size: 34,
                    color: iconColor,
                    align: 'center',
                });
            }
            text(ctx, label, x + w / 2, y + 70, {
                size: 19,
                mono: true,
                color: labelColor,
                align: 'center',
            });

            if (o.badge) {
                const bw = Math.max(30, measure(ctx, o.badge, 19, W.bold) + 12);
                const bx = x + w - bw + 6;
                // 宗师角标是金色（道具语义）；撤销/重玩用中性灰蓝，不跟「宗」抢注意力
                const quotaTone = o.badgeTone === 'quota';
                fillRound(
                    ctx,
                    bx,
                    y - 6,
                    bw,
                    30,
                    15,
                    o.disabled ? '#4a4f55' : quotaTone ? '#6f7780' : '#e0b062'
                );
                text(ctx, o.badge, bx + bw / 2, y + 9, {
                    size: 19,
                    weight: W.bold,
                    color: o.disabled ? '#8b929a' : quotaTone ? '#f2f3f5' : '#1b1d20',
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

        /**
         * 分享图标（重玩次数用完后替换 ⟳）：三个圆点 + 两条连线。
         * 用画笔拼、不用 '⤴' 这类字符：安卓上缺字形会直接变成豆腐块，
         * 而 '⟳' '↺' 能显示不代表这个字符也有。
         * 连线先画、圆点后盖：线从圆心连到圆心，交出来的角自然被圆点吃掉了，
         * 省得去算切线交点（几何一错就是「线从圆点边上戳出来」）。
         */
        drawShareGlyph(ctx, cx, cy, color) {
            const r = 5.5;
            const dx = 11;
            const dy = 9;
            const dots = [
                { x: cx - dx, y: cy },
                { x: cx + dx, y: cy - dy },
                { x: cx + dx, y: cy + dy },
            ];

            ctx.strokeStyle = color;
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(dots[0].x, dots[0].y);
            ctx.lineTo(dots[1].x, dots[1].y);
            ctx.moveTo(dots[0].x, dots[0].y);
            ctx.lineTo(dots[2].x, dots[2].y);
            ctx.stroke();

            ctx.fillStyle = color;
            dots.forEach((p) => {
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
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

        /**
         * 有东西在动就必须连续出帧：
         *   1. 落点高亮呼吸闪烁；
         *   2. 位移补间还没走完（ANIM_MS）。
         * 补间这一条以前漏了，手动推一步之后只画了 t=0 那一帧（画出来还在原来的格子），
         * 下一帧要等主循环 250ms 的兜底才发现「哦该重画了」——玩家看到的就是
         * 「按下去没反应，过一下才跳过去」。自动寻路因为带着 tapMark 一直出帧，所以不显。
         */
        isAnimating() {
            if (this.tapMark || this.animPending) {
                return true;
            }
            const anim = this.anim;
            if (!anim) {
                return false;
            }
            const now = Date.now();
            if (anim.player && now - anim.player.start < ANIM_MS) {
                return true;
            }
            const boxes = anim.boxes;
            for (const id in boxes) {
                if (now - boxes[id].start < ANIM_MS) {
                    return true;
                }
            }
            return false;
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
            // 局面变了：存一下，退回选关页再进来能接着走
            this.schedulePersistRun();
            // 立刻要一帧：不能等主循环 250ms 的兜底帧，否则这一步要「迟一拍」才画出来
            app.invalidate();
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
                // 状态是定时器推进的，不在触摸事件里，得自己标脏才会重画
                app.invalidate();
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
            // 本关撤销次数用完了：只提示、不动局面。重玩一次能把 5 次补回来
            if (!this.quotaUnlimited && this.undoLeft <= 0) {
                app.hint('本关撤销次数用完了，重玩一次可恢复 5 次');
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
                app.sound('undo');
                this.schedulePersistRun();
                app.invalidate();
                return;
            }
            if (!this.game.undo()) {
                return;
            }
            this.consumeUndoQuota();
            app.sound('undo');
            this.schedulePersistRun();
            app.invalidate();
        },

        /** 只在「真的退了一步」之后扣，被拦下或没得撤时不能扣 */
        consumeUndoQuota() {
            if (this.quotaUnlimited) {
                return;
            }
            consumeUndo(this.levelId);
            this.refreshQuota();
        },

        handleRestart() {
            if (this.solveTimer) {
                // 停掉推演等于把刚扣的宗师白扔，玩家看到的只是「局面突然回到开局」
                app.hint(SOLVING_TIP);
                return;
            }
            // 重玩次数用完：不直接重开，先弹分享卡换次数
            if (!this.quotaUnlimited && this.restartLeft <= 0) {
                this.askShareQuota();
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
            app.sound('undo');
            // 已经回到开局：这一步会把本关存档清掉，再进来是全新一局
            this.persistRun();
            // 补间要按新位置重算，并且立刻出一帧（否则等兜底帧才看见回到开局）
            this.anim = null;
            app.invalidate();
        },

        // ---------------- 重玩次数用尽：分享换次数 ----------------

        /**
         * 弹分享卡。复用 this.confirm 这个「有浮层就锁住操作」的开关：
         * 全场景十几处 `if (this.showWin || this.confirm)` 的判断自动生效，
         * 不用为分享卡再加一个状态、也不会漏掉某一处。
         */
        askShareQuota() {
            this.confirm = {
                kind: 'share',
                desc: '分享给好友或群聊，可以再获得 ' + SHARE_GRANT + ' 次重玩次数。',
                note: '分享得到的次数马上就能用，重玩一次还会把撤销补满 5 次。不想分享也可以，明天会自动恢复 5 次重玩、5 次撤销。',
            };
        },

        /**
         * 分享给好友 / 群：wx.shareAppMessage 直接拉起面板。
         * 先确认真的拉起来了（测试壳 / 旧基础库没有这个 API 时返回 false），
         * 拉不起来就不发次数、也不关卡片，玩家还能再点。
         */
        doShareQuota() {
            if (!app.share()) {
                return;
            }
            this.confirm = null;
            this.sharePending = true;
            this.scheduleShareGrant();
        },

        /**
         * 朋友圈只能从右上角胶囊菜单进，代码拉不起来。
         * 这里**只提示路径、不发次数**，卡片保持打开让玩家回来还能点；
         * 真正发放挂在 onTimelineShare（wx.onShareTimeline 回调，只在该动作真的发生时来）。
         */
        doShareTimelineQuota() {
            app.toast('点右上角「···」→ 分享到朋友圈，分享后自动到账');
        },

        /** 玩家真的点了「分享到朋友圈」：只有分享卡还开着才发次数 */
        onTimelineShare() {
            if (this.confirm && this.confirm.kind === 'share') {
                this.sharePending = true;
                this.scheduleShareGrant();
            }
        },

        /**
         * 兜底发放。小游戏拿不到「分享成功」也拿不到「面板关闭」，
         * 只能用定时器——4 秒，避免面板刚弹出来就看见次数自己涨；
         * 切回前台（onShow）会更快到账。
         */
        scheduleShareGrant() {
            if (this.shareTimer) {
                clearTimeout(this.shareTimer);
            }
            this.shareTimer = setTimeout(() => {
                this.shareTimer = null;
                this.grantShareQuota();
            }, 4000);
        },

        /** 发放分享奖励：重玩 +5（撤销不动），收起弹层 */
        grantShareQuota() {
            if (!this.sharePending) {
                return;
            }
            // 由定时器/onShow 触发，不在触摸里：自己标脏，按钮角标才会立刻更新
            app.invalidate();
            this.sharePending = false;
            if (this.shareTimer) {
                clearTimeout(this.shareTimer);
                this.shareTimer = null;
            }
            const quota = grantRestart(this.levelId, SHARE_GRANT);
            this.undoLeft = quota.undo;
            this.restartLeft = quota.restart;
            this.quotaUnlimited = quota.unlimited;
            this.confirm = null;
            app.toast('分享成功，重玩次数 +' + SHARE_GRANT);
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
                // 同上：推演由定时器驱动，不标脏画面就停在上一步
                app.invalidate();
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
            // 推演的每一步也要落盘：中途退出/切后台，回来还是走在半路的状态
            this.schedulePersistRun();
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
            // 进后台（可能被杀进程）前把局面落盘，回到前台/重进还能接着走
            this.persistRun();
        },

        /** 回前台：宗师次数、音效开关、本关额度都可能被别处改过，重读一次 */
        onShow() {
            // 从分享面板回来：把挂起的 5 次重玩补上（定时器只是兜底，这条才是主路径）
            if (this.sharePending) {
                this.grantShareQuota();
            }
            // 跨天回到这一页时额度要重读，否则还显示昨天的「剩 0 次」
            this.refreshQuota();
            // 局面同理：存档只在当天有效。小游戏在后台挂一夜再回来时（进程没被杀），
            // 日期变了就把这一关重开——否则会出现「额度回到 5/5、棋盘却还是昨晚那个残局」
            if (this.runDay && this.runDay !== todayKey()) {
                this.startNewDay();
            }
        },

        /**
         * 跨天回到对局页：这一关从头开始。
         * 先把 game 置空——enter 开头的 persistRun 会把「昨晚那个残局」重新写回存档
         * （那份档刚刚才因为跨天被作废），置空后它直接返回。
         */
        startNewDay() {
            const levelId = this.levelId;
            this.clearRunRecord();
            this.game = null;
            this.enter({ levelId });
            app.toast('新的一天，本关从头开始');
        },

        // ---------------- 结算 ----------------

        handleWin(assisted) {
            const state = this.game.getState();
            const steps = state.steps;
            const par = this.par;
            const recordLike = this.parKind === 'none' || par <= 0;
            // 通关即作废本关的续玩存档：再进来应该是全新一局
            this.clearRunRecord();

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
                // 结算面板的「再玩一次」不扣重玩次数（刚通关，不该被要求去分享换次数），
                // 但新的一局要重新拥有 5 次撤销，否则一开局就撤不了
                if (!this.quotaUnlimited) {
                    refillUndo(this.levelId);
                }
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
            // 分享卡复用同一个 confirm 开关，但版式不同（青绿徽章 + 竖排按钮）
            if (c.kind === 'share') {
                this.drawShareQuota(ctx, w, h, c);
                return;
            }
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

        /**
         * 重玩次数用尽的分享卡：青绿徽章 + 说明 + 竖排两个按钮 + 暂不分享。
         * 版式故意和宗师卡分开——宗师是金色「道具」，分享是青色「补充」。
         */
        drawShareQuota(ctx, w, h, c) {
            ctx.fillStyle = 'rgba(0,0,0,0.66)';
            ctx.fillRect(0, 0, w, h);

            const cw = Math.min(w - 88, 620);
            const cx = (w - cw) / 2;
            const padX = 34;
            const innerW = cw - padX * 2;

            const descLines = wrapLines(ctx, c.desc, innerW - 20, 25);
            const descH = descLines.length * 40;
            const noteLines = wrapLines(ctx, c.note, innerW - 36, 22);
            const noteH = 16 + noteLines.length * 35 + 16;
            const btnH = 88;
            const cardH =
                40 + 92 + 18 + 44 + 16 + descH + 14 + noteH + 24 + (btnH + 16) * 2 + 18 + 40 + 30;
            const cy = Math.max(30, (h - cardH) / 2);

            fillRound(ctx, cx, cy, cw, cardH, 20, '#26292d');
            strokeRound(ctx, cx, cy, cw, cardH, 20, '#3d5a63', 2);

            let y = cy + 40;
            const ecx = cx + cw / 2;

            const ed = 92;
            ctx.beginPath();
            ctx.arc(ecx, y + ed / 2, ed / 2, 0, Math.PI * 2);
            ctx.fillStyle = '#2b3a3f';
            ctx.fill();
            ctx.strokeStyle = '#3d5a63';
            ctx.lineWidth = 2;
            ctx.stroke();
            text(ctx, '⟳', ecx, y + ed / 2 + 2, { size: 46, color: '#7fd4e8', align: 'center' });
            y += ed + 18;

            text(ctx, '重玩次数用完了', ecx, y + 16, {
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

            fillRound(ctx, cx + padX, y, innerW, noteH, 10, '#1f2226');
            wrapText(ctx, c.note, cx + padX + 18, y + 16, innerW - 36, {
                size: 22,
                color: '#7f858d',
                lineHeight: 35,
            });
            y += noteH + 24;

            button(ctx, cx + padX, y, innerW, btnH, {
                label: '分享给好友 / 群',
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX, y, w: innerW, h: btnH }, () => {
                app.sound('step');
                this.doShareQuota();
            });
            y += btnH + 16;

            button(ctx, cx + padX, y, innerW, btnH, {
                label: '分享到朋友圈',
                primary: false,
                size: 28,
                radius: 12,
            });
            app.hit({ x: cx + padX, y, w: innerW, h: btnH }, () => {
                app.sound('step');
                this.doShareTimelineQuota();
            });
            y += btnH + 18;

            text(ctx, '暂不分享，明天再来', ecx, y + 14, {
                size: 23,
                color: '#7f858d',
                align: 'center',
            });
            app.hit({ x: cx + padX, y, w: innerW, h: 40 }, () => {
                app.sound('step');
                this.confirm = null;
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
