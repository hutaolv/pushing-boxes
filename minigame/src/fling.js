/**
 * 滚动惯性（fling）
 * ------------------------------------------------------------------
 * 小程序里整页滚动是 WebView 自带的能力：跟手、松手后有速度衰减。
 * 小游戏的 canvas 没有滚动容器，之前三个列表页都只有「拖动改 scrollY」，
 * 手指一抬画面立刻停住，配上 30fps 的渲染就是「一顿一顿、还停得很硬」。
 *
 * 这里把「松手后继续滑一段」补齐：
 *   1. 拖动过程中采样速度（设计单位/毫秒），带一点平滑，避免最后一帧抖动放大成野速度；
 *   2. 松手时速度超过阈值才起滑，太慢就当作「点住微调」直接停；
 *   3. 每帧按真实时间步进（不是按帧数），所以掉帧时滑行距离不会变短；
 *      速度按时间常数指数衰减，接近停止线或撞到边界就收手。
 *
 * 使用方式：场景对象里展开 `...createFling()`，
 * onDrag 里在改完 scrollY 后调 `this.trackFling(dy)`，
 * draw 开头调 `this.stepFling()`，并把 `isAnimating()` 暴露给主循环（它据此决定要不要继续出帧）。
 */

/** 起滑阈值：设计单位/毫秒。0.12 约等于 375 屏宽下的 90 CSS px/秒 */
const FLING_START = 0.12;
/** 速度衰减的时间常数（毫秒）：260 表示 0.26 秒后速度剩 1/e */
const FLING_DECAY = 260;
/** 停止线：低于这个速度还继续出帧就是白烧电 */
const FLING_STOP = 0.02;
/** 单帧最长计入的时长：掉帧时按 64ms 算，避免一下跳过半个屏幕 */
const FLING_MAX_DT = 64;

function createFling() {
    return {
        /** 当前速度，正数 = scrollY 继续变大（内容继续上移） */
        flingVY: 0,
        /** 上次采样/步进的时间戳，0 表示还没开始 */
        flingT: 0,
        flingActive: false,

        /** 手指按下：上一次的滑行必须立刻作废，否则按住不动画面还在飘 */
        onTouchStart() {
            this.flingVY = 0;
            this.flingT = 0;
            this.flingActive = false;
        },

        /**
         * 拖动中采样速度。
         * @param {number} dy 本次触摸的纵向位移（设计单位，向上为负）
         */
        trackFling(dy) {
            const now = Date.now();
            if (this.flingT) {
                const dt = now - this.flingT;
                // 采样间隔太短（同一毫秒内多次 move）或太长（中途卡了一下）都不参与平滑，
                // 否则会把瞬时抖动当成「甩了一下」
                if (dt >= 4 && dt <= 120) {
                    const inst = -dy / dt;
                    this.flingVY = this.flingVY * 0.6 + inst * 0.4;
                }
            }
            this.flingT = now;
            this.flingActive = false;
        },

        /** 手指抬起：够快才继续滑 */
        onTouchEnd() {
            if (Math.abs(this.flingVY) >= FLING_START) {
                this.flingActive = true;
                // 以抬手这一刻为步进起点，否则第一帧会把「按住不动」的时长也算进去
                this.flingT = Date.now();
            } else {
                this.flingVY = 0;
                this.flingActive = false;
            }
        },

        /**
         * 推进一帧滑行。放在场景 draw 的开头调用：
         * 先算出这一帧该滑到哪，再照常绘制，画面才不会落后一帧。
         * @returns {boolean} 是否还在滑（true 时主循环需要继续出帧）
         */
        stepFling() {
            if (!this.flingActive) {
                return false;
            }
            const now = Date.now();
            const dt = Math.min(FLING_MAX_DT, Math.max(1, now - this.flingT));
            this.flingT = now;

            const before = this.scrollY;
            this.scrollY = this.clamp(before + this.flingVY * dt);
            this.flingVY *= Math.exp(-dt / FLING_DECAY);

            // 撞到顶/底（clamp 后没动）或速度掉到停止线以下就收手：
            // 继续跑只会让画面停在边界上反复重绘
            if (Math.abs(this.flingVY) < FLING_STOP || this.scrollY === before) {
                this.flingActive = false;
                this.flingVY = 0;
            }
            return this.flingActive;
        },

        /** 给主循环看的「还有动画要画吗」 */
        isAnimating() {
            return this.flingActive;
        },
    };
}

export { createFling };
