/**
 * 推箱子核心规则引擎（纯逻辑，不依赖任何小程序 API，方便单独测试）
 *
 * 三条硬规则都在 move() 里实现：
 *   1. 只能推，不能拉：玩家不能把箱子拉向自己，只能从箱子后方顶出去；
 *   2. 一次只能推一个：箱子后面还有箱子时，这一步直接失败；
 *   3. 推入死角不设限制（允许玩家踩坑），但引擎会把「推不动」和「走不动」区分开，
 *      页面据此给出不同反馈，避免玩家以为是操作失灵。
 */

const DIRECTIONS = {
    up: { dr: -1, dc: 0 },
    down: { dr: 1, dc: 0 },
    left: { dr: 0, dc: -1 },
    right: { dr: 0, dc: 1 },
};

function createGame(level) {
    const rows = (level && level.map) || [];
    let width = 0;
    rows.forEach((row) => {
        if (row.length > width) {
            width = row.length;
        }
    });
    const height = rows.length;

    const walls = [];
    const goals = [];
    const boxes = [];
    let playerRow = 0;
    let playerCol = 0;
    let goalTotal = 0;

    for (let r = 0; r < height; r += 1) {
        const row = rows[r];
        for (let c = 0; c < width; c += 1) {
            const ch = row[c] || ' ';
            const i = r * width + c;
            walls[i] = ch === '#';
            goals[i] = ch === '.' || ch === '*' || ch === '+';
            if (goals[i]) {
                goalTotal += 1;
            }
            if (ch === '$' || ch === '*') {
                boxes.push({ id: boxes.length + 1, row: r, col: c });
            }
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

    const history = [];

    function index(row, col) {
        return row * width + col;
    }

    function inBounds(row, col) {
        return row >= 0 && row < height && col >= 0 && col < width;
    }

    function isWall(row, col) {
        if (!inBounds(row, col)) {
            return true;
        }
        return walls[index(row, col)] === true;
    }

    function boxAt(row, col) {
        for (let i = 0; i < state.boxes.length; i += 1) {
            const box = state.boxes[i];
            if (box.row === row && box.col === col) {
                return box;
            }
        }
        return null;
    }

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

    function move(dr, dc) {
        const nextRow = state.player.row + dr;
        const nextCol = state.player.col + dc;

        if (isWall(nextRow, nextCol)) {
            return { ok: false, reason: 'WALL', pushed: false };
        }

        const box = boxAt(nextRow, nextCol);
        if (box) {
            const beyondRow = nextRow + dr;
            const beyondCol = nextCol + dc;
            if (isWall(beyondRow, beyondCol)) {
                return { ok: false, reason: 'BLOCKED', pushed: false };
            }
            if (boxAt(beyondRow, beyondCol)) {
                // 两个箱子连在一起，推不动
                return { ok: false, reason: 'TWO_BOXES', pushed: false };
            }
            snapshot();
            box.row = beyondRow;
            box.col = beyondCol;
            state.player.row = nextRow;
            state.player.col = nextCol;
            state.steps += 1;
            state.pushes += 1;
            return { ok: true, reason: '', pushed: true };
        }

        snapshot();
        state.player.row = nextRow;
        state.player.col = nextCol;
        state.steps += 1;
        return { ok: true, reason: '', pushed: false };
    }

    function undo() {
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
        state.undoCount += 1;
        return true;
    }

    function isGoal(row, col) {
        return inBounds(row, col) && goals[index(row, col)] === true;
    }

    function boxOnGoalCount() {
        let count = 0;
        state.boxes.forEach((box) => {
            if (isGoal(box.row, box.col)) {
                count += 1;
            }
        });
        return count;
    }

    function isWin() {
        return goalTotal > 0 && boxOnGoalCount() === goalTotal;
    }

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

    // 记录箱子初始位置，便于重玩
    boxes.forEach((box) => {
        box.startRow = box.row;
        box.startCol = box.col;
    });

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
        undo,
        isWin,
        boxOnGoalCount,
        restart,
        canUndo() {
            return history.length > 0;
        },
    };
}

export { createGame, DIRECTIONS };
