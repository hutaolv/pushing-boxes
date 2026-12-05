/**
 * 推箱子核心规则引擎（纯逻辑，不依赖任何小程序 API，方便单独测试）
 *
 * 三条硬规则都在 move() 里实现：
 *   1. 只能推，不能拉：玩家不能把箱子拉向自己，只能从箱子后方顶出去；
 *   2. 一次只能推一个：箱子后面还有箱子时，这一步直接失败；
 *   3. 推入死角不设限制（允许玩家踩坑），但引擎会把「推不动」和「走不动」区分开，
 *      页面据此给出不同反馈，避免玩家以为是操作失灵。
 */

/* 四个方向向量：dr 是行偏移（向下为正），dc 是列偏移（向右为正）。
 * 页面点击方向键 / 滑动时都换算成这两个值再交给 move()，保证「按钮、手势、回放脚本」走同一条路径。 */
const DIRECTIONS = {
    up: { dr: -1, dc: 0 },
    down: { dr: 1, dc: 0 },
    left: { dr: 0, dc: -1 },
    right: { dr: 0, dc: 1 },
};

/**
 * 用一份关卡数据创建一个独立对局。
 * 关卡数据只读，所有可变状态（玩家、箱子、步数）都收在闭包里，
 * 这样同一个 level 对象可以反复 createGame()，互不干扰。
 * @param {{map: string[]}} level 关卡对象，map 为字符画数组
 * @param {object} [savedRun] 上次退出这一关时的局面（serialize() 的产物）。
 *   结构不合法（箱子数不对、坐标在墙里、已经通关）时**静默忽略**，按新局开。
 *   这样存档被改坏最多是「回到本关开头」，不会出现箱子叠在一起或小人卡在墙里。
 */
function createGame(level, savedRun) {
    // 关卡是字符画数组，各行的长度不一定相等（右侧被省略的空格），
    // 所以宽度取最长一行，短行在解析时按空格（地板）补齐。
    const rows = (level && level.map) || [];
    let width = 0;
    rows.forEach((row) => {
        if (row.length > width) {
            width = row.length;
        }
    });
    const height = rows.length;

    // 静态地形：墙壁和目标点在整局里不变，用一维数组（r * width + c）存比二维数组省事
    const walls = [];
    const goals = [];
    // 地图外的空白（'~'）：不可通行，但渲染时不画任何东西，用来还原不规则形状的关卡
    const voids = [];
    // 动态物体：箱子会被推动，玩家位置每步都变
    const boxes = [];
    let playerRow = 0;
    let playerCol = 0;
    let goalTotal = 0;

    for (let r = 0; r < height; r += 1) {
        const row = rows[r];
        for (let c = 0; c < width; c += 1) {
            // 行尾缺失的字符按地图外（'~'）处理：正式关卡的行都是一样宽的
            const ch = row[c] || '~';
            const i = r * width + c;
            walls[i] = ch === '#';
            voids[i] = ch === '~';
            goals[i] = ch === '.' || ch === '*' || ch === '+';
            if (goals[i]) {
                goalTotal += 1;
            }
            // '*' 表示箱子一开始就压在目标点上，'$' 是普通箱子
            if (ch === '$' || ch === '*') {
                boxes.push({ id: boxes.length + 1, row: r, col: c });
            }
            // '+' 表示玩家站在目标点上
            if (ch === '@' || ch === '+') {
                playerRow = r;
                playerCol = c;
            }
        }
    }

    const state = {
        player: { row: playerRow, col: playerCol },
        boxes,
        steps: 0,
        pushes: 0,
        undoCount: 0,
    };

    // 撤销栈：每成功走一步就压一份快照，撤销时整体回退。
    // 只记录「走成功的步」，所以撤销一定是一步一退，不会出现点了没反应的情况。
    const history = [];

    /** 二维坐标转一维下标，和 walls / goals 的存法保持一致 */
    function index(row, col) {
        return row * width + col;
    }

    /** 是否在棋盘范围内（注意：范围外不算墙，墙的判断由 isWall 叠加） */
    function inBounds(row, col) {
        return row >= 0 && row < height && col >= 0 && col < width;
    }

    /**
     * 是否不可通行。
     * 越界、墙、地图外（'~'）都算不可通行：部分关卡是不规则形状，
     * 这些空白格子必须挡人挡箱子，否则玩家能走出棋盘。
     */
    function isWall(row, col) {
        if (!inBounds(row, col)) {
            return true;
        }
        const i = index(row, col);
        return walls[i] === true || voids[i] === true;
    }

    /** 是否是地图外空白：渲染时留空不画（和墙区分开，避免不规则地图被填成大方块） */
    function isVoid(row, col) {
        return inBounds(row, col) && voids[index(row, col)] === true;
    }

    /** 查找某格上的箱子；箱子最多 5 个，线性扫描比维护索引表更简单可靠 */
    function boxAt(row, col) {
        for (let i = 0; i < state.boxes.length; i += 1) {
            const box = state.boxes[i];
            if (box.row === row && box.col === col) {
                return box;
            }
        }
        return null;
    }

    /**
     * 把当前局面压入撤销栈。
     * 只存「坐标 + 步数」，不存整个 state，避免撤销后页面还拿着旧引用；
     * 上限 300 步够任何一关用，超出丢弃最老的，防止长局白占内存。
     */
    function snapshot() {
        history.push({
            player: { row: state.player.row, col: state.player.col },
            boxes: state.boxes.map((box) => ({ id: box.id, row: box.row, col: box.col })),
            steps: state.steps,
            pushes: state.pushes,
        });
        if (history.length > 300) {
            history.shift();
        }
    }

    /**
     * 走一步。
     * @param {number} dr 行偏移
     * @param {number} dc 列偏移
     * @returns {{ok:boolean, reason:string, pushed:boolean}}
     *   reason: ''     成功
     *           'WALL'   前方是墙（撞墙）
     *           'BLOCKED'想推的箱子后面是墙（推不动）
     *           'TWO_BOXES' 箱子后面还是箱子（两个箱子连在一起）
     * 返回 reason 而不是直接 toast，是为了让页面按情况给不同文案，
     * 也方便 tools/verify-play.mjs 回放时判定「这步是否有效」。
     */
    function move(dr, dc) {
        const nextRow = state.player.row + dr;
        const nextCol = state.player.col + dc;

        // 先判墙：撞墙既不算步数也不进撤销栈
        if (isWall(nextRow, nextCol)) {
            return { ok: false, reason: 'WALL', pushed: false };
        }

        const box = boxAt(nextRow, nextCol);
        if (box) {
            const beyondRow = nextRow + dr;
            const beyondCol = nextCol + dc;
            // 箱子被墙顶住：玩家原地不动，这步无效
            if (isWall(beyondRow, beyondCol)) {
                return { ok: false, reason: 'BLOCKED', pushed: false };
            }
            // 两个箱子连在一起，按规则不允许一次推两个，整步作废
            if (boxAt(beyondRow, beyondCol)) {
                // 两个箱子连在一起，推不动
                return { ok: false, reason: 'TWO_BOXES', pushed: false };
            }
            // 合法推箱：先存快照再改状态，保证撤销能回到推之前
            snapshot();
            box.row = beyondRow;
            box.col = beyondCol;
            state.player.row = nextRow;
            state.player.col = nextCol;
            state.steps += 1;
            state.pushes += 1;
            return { ok: true, reason: '', pushed: true };
        }

        // 空格：单纯走一格，只加步数不加推箱数
        snapshot();
        state.player.row = nextRow;
        state.player.col = nextCol;
        state.steps += 1;
        return { ok: true, reason: '', pushed: false };
    }

    /**
     * 从玩家当前位置到目标格的最短路径（BFS）。
     *
     * 为什么必须用 BFS 而不是「行差 + 列差」：墙会把直线距离彻底打乱，
     * 曼哈顿距离在 L 形走廊里能差出十几步，按它走必然撞墙。
     *
     * 只走空地板：墙、地图外、箱子都算障碍 —— 点击移动绝不推箱。
     * 一次误点把箱子推进死角是不可逆的，推箱始终留给玩家手动操作。
     *
     * @param {number} targetRow 目标行
     * @param {number} targetCol 目标列
     * @returns {Array<{dr:number,dc:number}>|null} 方向序列；[] = 已经站在目标格；null = 不可达 / 不可站立
     */
    function findPath(targetRow, targetCol) {
        // 目标本身不可站立：墙、地图外、箱子占着，直接不接这个请求
        if (!inBounds(targetRow, targetCol) || isWall(targetRow, targetCol)) {
            return null;
        }
        if (boxAt(targetRow, targetCol)) {
            return null;
        }

        const startIndex = index(state.player.row, state.player.col);
        const goalIndex = index(targetRow, targetCol);
        if (startIndex === goalIndex) {
            return [];
        }

        // 箱子先转成一维下标集合，BFS 里只做一次 Set 查询；
        // 最大关卡 630 格，四邻居展开也就几万次判断，开单局完全够快
        const blocked = new Set();
        state.boxes.forEach((box) => {
            blocked.add(index(box.row, box.col));
        });

        // prev[i] = 走到下标 i 的上一步下标，-1 表示没访问过；起点用自身标记
        const prev = new Int32Array(width * height).fill(-1);
        prev[startIndex] = startIndex;
        const queue = [startIndex];
        let head = 0;
        let found = false;
        // 方向顺序固定成「上左下右」：同一局面每次算出的路径完全一致，便于测试复现
        const dirs = [DIRECTIONS.up, DIRECTIONS.left, DIRECTIONS.right, DIRECTIONS.down];

        while (head < queue.length) {
            const cur = queue[head];
            head += 1;
            if (cur === goalIndex) {
                found = true;
                break;
            }
            const row = (cur / width) | 0;
            const col = cur % width;
            for (let i = 0; i < dirs.length; i += 1) {
                const nextRow = row + dirs[i].dr;
                const nextCol = col + dirs[i].dc;
                if (!inBounds(nextRow, nextCol) || isWall(nextRow, nextCol)) {
                    continue;
                }
                const nextIndex = index(nextRow, nextCol);
                if (prev[nextIndex] !== -1 || blocked.has(nextIndex)) {
                    continue;
                }
                prev[nextIndex] = cur;
                queue.push(nextIndex);
            }
        }

        if (!found) {
            return null;
        }

        // 从终点沿 prev 回溯，再反转成「起点 → 终点」的逐步方向
        const path = [];
        let cur = goalIndex;
        while (cur !== startIndex) {
            const from = prev[cur];
            const curRow = (cur / width) | 0;
            const curCol = cur % width;
            const fromRow = (from / width) | 0;
            const fromCol = from % width;
            path.push({ dr: curRow - fromRow, dc: curCol - fromCol });
            cur = from;
        }
        path.reverse();
        return path;
    }

    /**
     * 撤销一步的内部实现：只回退局面，不计数。
     * 拆出来是为了让「整段撤销」能复用它 —— 自动寻路走 20 格后按一次撤销，
     * 只该算 1 次撤销，否则「一次成型」称号会被长路径的自动行走直接废掉。
     * @returns {boolean} false 表示没有可撤销的步骤
     */
    function popHistory() {
        if (history.length === 0) {
            return false;
        }
        const prev = history.pop();
        state.player.row = prev.player.row;
        state.player.col = prev.player.col;
        // 原地还原，保持状态里箱子对象的引用不变，方便重玩时回到初始位置
        state.boxes.forEach((box, i) => {
            const saved = prev.boxes[i];
            if (saved) {
                box.row = saved.row;
                box.col = saved.col;
            }
        });
        state.steps = prev.steps;
        state.pushes = prev.pushes;
        return true;
    }

    /**
     * 撤销一步。
     * undoCount 单独计数：它不随撤销回退（撤销越多越大），用来判定「一次成型」称号。
     * @returns {boolean} false 表示没有可撤销的步骤
     */
    function undo() {
        if (!popHistory()) {
            return false;
        }
        state.undoCount += 1;
        return true;
    }

    /**
     * 一次撤销多步，用于「自动寻路走完一整段」的场景。
     * 整段只让 undoCount +1，和玩家「按了一次撤销」的直觉一致。
     * @param {number} count 想回退的步数
     * @returns {number} 实际回退了几步（0 表示没有可撤销的）
     */
    function undoSteps(count) {
        const limit = Math.max(1, Math.floor(Number(count) || 1));
        let reverted = 0;
        for (let i = 0; i < limit; i += 1) {
            if (!popHistory()) {
                break;
            }
            reverted += 1;
        }
        if (reverted > 0) {
            state.undoCount += 1;
        }
        return reverted;
    }

    /** 该格是否是目标点（页面用它决定画白圈 / 箱子高亮） */
    function isGoal(row, col) {
        return inBounds(row, col) && goals[index(row, col)] === true;
    }

    /** 已就位的箱子数量，用于 HUD 或调试时看「还差几个」 */
    function boxOnGoalCount() {
        let count = 0;
        state.boxes.forEach((box) => {
            if (isGoal(box.row, box.col)) {
                count += 1;
            }
        });
        return count;
    }

    /**
     * 通关判定。
     * 必须要求 goalTotal > 0：否则空地图（没有目标点）会被误判为已通关。
     * 判定条件是「就位箱子数 == 目标点数」，箱子数与目标点数在生成阶段已保证相等。
     */
    function isWin() {
        return goalTotal > 0 && boxOnGoalCount() === goalTotal;
    }

    /**
     * 重玩：回到关卡初始局面。
     * 注意 undoCount 也一并清零——重玩算重新开始，不是「继续这一局」，
     * 否则「一次成型」称号会被之前的撤销记录永久污染。
     */
    function restart() {
        // 回到关卡初始局面，统计归零
        state.boxes.forEach((box) => {
            box.row = box.startRow;
            box.col = box.startCol;
        });
        state.player.row = playerRow;
        state.player.col = playerCol;
        state.steps = 0;
        state.pushes = 0;
        state.undoCount = 0;
        history.length = 0;
    }

    // 记录箱子初始位置，便于重玩（必须在返回对局对象前完成，否则第一次 restart 会读到 undefined）
    boxes.forEach((box) => {
        box.startRow = box.row;
        box.startCol = box.col;
    });

    /** 非负整数：存档里的数字可能被改坏（小数、负数、字符串），一律兜到 0 */
    function toCount(value) {
        const n = Math.floor(Number(value));
        return isFinite(n) && n > 0 ? n : 0;
    }

    /**
     * 导出当前局面，供「退出对局后再进来接着走」使用。
     * 只导出纯数据，并且**连撤销栈一起导出**——只存棋盘不存撤销栈，
     * 回来之后按撤销会退到错误的位置（撤销栈里的步数和局面是一一对应的）。
     */
    function serialize() {
        return {
            player: { row: state.player.row, col: state.player.col },
            boxes: state.boxes.map((box) => ({ row: box.row, col: box.col })),
            steps: state.steps,
            pushes: state.pushes,
            undoCount: state.undoCount,
            history: history.map((item) => ({
                player: { row: item.player.row, col: item.player.col },
                boxes: item.boxes.map((box) => ({ row: box.row, col: box.col })),
                steps: item.steps,
                pushes: item.pushes,
            })),
        };
    }

    /**
     * 从存档恢复局面。
     * 任何一项校验不过就整体放弃（返回 false，按新局开），绝不做「恢复一半」：
     * 存档格式变了、关卡改过、被手工改坏，最差的结果也只是回到本关开头。
     * @returns {boolean} 是否真的恢复了
     */
    function restore(data) {
        if (!data || typeof data !== 'object') {
            return false;
        }
        const savedBoxes = Array.isArray(data.boxes) ? data.boxes : null;
        if (!savedBoxes || savedBoxes.length !== state.boxes.length) {
            return false;
        }
        const player = data.player || {};
        if (!inBounds(player.row, player.col) || isWall(player.row, player.col)) {
            return false;
        }
        const seen = new Set();
        const playerIndex = index(player.row, player.col);
        for (let i = 0; i < savedBoxes.length; i += 1) {
            const box = savedBoxes[i] || {};
            if (!inBounds(box.row, box.col) || isWall(box.row, box.col)) {
                return false;
            }
            const at = index(box.row, box.col);
            // 两个箱子叠在一起 / 箱子压在玩家身上：存档已经不自洽，整份作废
            if (seen.has(at) || at === playerIndex) {
                return false;
            }
            seen.add(at);
        }
        // 已经通关的存档没有意义（通关时页面会清掉它），真读到了就按新局走，
        // 免得玩家进来直接看到「箱子都就位但没结算」的怪画面。
        // 注意这里要判 savedBoxes，不能判 state —— 此刻 state 还是开局局面
        if (goalTotal > 0 && savedBoxes.every((box) => isGoal(box.row, box.col))) {
            return false;
        }

        state.boxes.forEach((box, i) => {
            box.row = savedBoxes[i].row;
            box.col = savedBoxes[i].col;
        });
        state.player.row = player.row;
        state.player.col = player.col;
        state.steps = toCount(data.steps);
        state.pushes = toCount(data.pushes);
        state.undoCount = toCount(data.undoCount);

        history.length = 0;
        const savedHistory = Array.isArray(data.history) ? data.history : [];
        // 只认结构完整的快照，坏的那一条直接丢掉（宁可少撤几步，也不能撤到错位局面）
        savedHistory.slice(-300).forEach((item) => {
            if (!item || !item.player || !Array.isArray(item.boxes)) {
                return;
            }
            if (item.boxes.length !== state.boxes.length) {
                return;
            }
            history.push({
                player: { row: item.player.row, col: item.player.col },
                boxes: item.boxes.map((box) => ({ row: box.row, col: box.col })),
                steps: toCount(item.steps),
                pushes: toCount(item.pushes),
            });
        });
        return true;
    }

    if (savedRun) {
        restore(savedRun);
    }

    // 对外只暴露只读查询 + 动作方法，walls/goals 这类内部数组不外泄，避免页面误改地形
    return {
        width,
        height,
        goalTotal,
        getState() {
            return state;
        },
        index,
        inBounds,
        isWall,
        isGoal,
        boxAt,
        move,
        /** 点击寻路：返回最短方向序列，null = 目标不可站立或不可达 */
        findPath,
        undo,
        /** 整段撤销（自动寻路用），整段只记 1 次 undoCount */
        undoSteps,
        isWin,
        boxOnGoalCount,
        restart,
        /** 导出当前局面（含撤销栈），用于断点续玩；见 utils/run-store.js */
        serialize,
        /** 是否还有可撤销的步骤，页面据此把「撤销」按钮置灰 */
        canUndo() {
            return history.length > 0;
        },
        /** 地图外空白判定，渲染层用它决定「不画」 */
        isVoid,
    };
}

// DIRECTIONS 也导出，回放脚本 / 键盘测试可以直接按名字取方向
export { createGame, DIRECTIONS };
