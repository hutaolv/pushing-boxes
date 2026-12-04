/**
 * 交互自测（仅本地验收用）
 * ------------------------------------------------------------------
 * 用 CDP 在无头 Chrome 里跑浏览器测试壳，直接调场景方法验证行为：
 * 滑动走一步、点击寻路的高亮闪烁/淡出、推演期间的拦截、切后台快进。
 * 都是「截图看不出来」的那一类问题，只能这样点一遍。
 *
 * 用法：node dev/drive.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8123/web/index.html';
const profile = mkdtempSync(join(tmpdir(), 'drive-'));

const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--remote-debugging-port=9224',
    `--user-data-dir=${profile}`,
    'about:blank',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let version = null;
for (let i = 0; i < 50; i += 1) {
    try {
        version = await (await fetch('http://127.0.0.1:9224/json/version')).json();
        break;
    } catch (error) {
        await sleep(120);
    }
}
if (!version) {
    console.error('Chrome 没起来');
    chrome.kill();
    process.exit(1);
}

const targets = await (await fetch('http://127.0.0.1:9224/json/list')).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
    }
});
await new Promise((r) => ws.addEventListener('open', r));

function send(method, params) {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve) => pending.set(id, resolve));
}

async function evaluate(expr) {
    const res = await send('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: false,
    });
    if (res.result && res.result.exceptionDetails) {
        return { error: res.result.exceptionDetails.text };
    }
    return res.result && res.result.result ? res.result.result.value : undefined;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
    width: 375,
    height: 812,
    deviceScaleFactor: 2,
    mobile: true,
});

const results = [];
function check(name, ok, detail) {
    results.push({ name, ok: Boolean(ok), detail });
}

// ---------------- 1. 滑动走一步 ----------------
await send('Page.navigate', { url: BASE + '?scene=play&unlocked=10&cleared=9&level=1' });
await sleep(900);
let r = await evaluate(`(() => {
    const s = window.__app.current();
    const steps = () => s.game.getState().steps;
    // 找出玩家周围能走的方向（第 1 关四周有空间）
    const dirs = [[0,1],[0,-1],[1,0],[-1,0]];
    let moved = null;
    for (const d of dirs) {
        const before = steps();
        s.onTouchStart();
        s.onDrag(d[1] > 0 ? 60 : d[1] < 0 ? -60 : 0, d[0] > 0 ? 60 : d[0] < 0 ? -60 : 0);
        s.onDrag(d[1] > 0 ? 60 : d[1] < 0 ? -60 : 0, d[0] > 0 ? 60 : d[0] < 0 ? -60 : 0);
        if (steps() > before) { moved = { d, delta: steps() - before }; break; }
    }
    return { moved, steps: steps() };
})()`);
check('滑动走一步，且一次拨动只走一步', r && r.moved && r.moved.delta === 1, r);

// ---------------- 2. 点击寻路：高亮常亮→淡出 ----------------
r = await evaluate(`(() => {
    const s = window.__app.current();
    const g = s.game;
    const p = g.getState().player;
    // 找一个和玩家相邻、可站立、非箱子的格子：一步就能走到
    const cand = [[p.row,p.col+1],[p.row,p.col-1],[p.row+1,p.col],[p.row-1,p.col]]
        .find(([row,col]) => g.inBounds(row,col) && !g.isWall(row,col) && !g.boxAt(row,col));
    if (!cand) return { skip: true };
    s.walkTo(cand[0], cand[1]);
    return { cand, markBlink: !!s.tapMark && s.tapMarkUntil === 0, walking: !!s.walkTimer };
})()`);
check('点击后落点进入常驻闪烁态', r && (r.skip || r.markBlink), r);

// 一步走完约 200ms（间隔下限）+ 320ms 淡出，所以这里取 260ms / 800ms 两个采样点
await sleep(260);
r = await evaluate(`(() => {
    const s = window.__app.current();
    return { mark: s.tapMark, until: s.tapMarkUntil, walking: !!s.walkTimer };
})()`);
check('走完后高亮切到淡出态', r && r.mark && r.until > 0, r);

await sleep(560);
r = await evaluate(`(() => {
    const s = window.__app.current();
    return { mark: s.tapMark };
})()`);
check('淡出结束高亮被清空', r && r.mark === null, r);

// ---------------- 3. 整段撤销只算 1 次 ----------------
r = await evaluate(`(() => {
    const s = window.__app.current();
    const st = s.game.getState();
    const before = { undo: st.undoCount, steps: st.steps, batch: s.walkBatch };
    s.handleUndo();
    return { before, after: { undo: s.game.getState().undoCount, steps: s.game.getState().steps } };
})()`);
check(
    '自动寻路走的一段：撤销一步退回整段，undoCount 只 +1',
    r && r.before.batch > 0 && r.after.undo === r.before.undo + 1 && r.after.steps < r.before.steps,
    r
);

// ---------------- 4. 宗师推演：拦截 + 切后台快进 ----------------
await send('Page.navigate', { url: BASE + '?scene=play&unlocked=10&cleared=9&level=1' });
await sleep(900);
r = await evaluate(`(() => {
    const s = window.__app.current();
    s.askPouch();
    const asked = !!s.confirm;
    s.confirm.onOk();
    const solving = !!s.solveTimer;
    // 推演中按方向键 / 点棋盘：只提示，不改局面
    const steps = s.game.getState().steps;
    s.move(1, 0);
    const tip = window.__app.toastText;
    const stillSame = s.game.getState().steps === steps;
    return { asked, solving, tip, stillSame };
})()`);
check('点宗师先弹确认框', r && r.asked, r);
check('确认后进入推演', r && r.solving, r);
check('推演中操作被拦下并提示', r && r.tip === '宗师正在推演中~~' && r.stillSame, r);

await sleep(400);
r = await evaluate(`(() => {
    const s = window.__app.current();
    const mid = s.solveCursor;
    s.onHide();
    return {
        mid,
        cursor: s.solveCursor,
        total: s.solution.length,
        solving: !!s.solveTimer,
        win: s.showWin,
        grade: s.win && s.win.grade,
    };
})()`);
check(
    '切后台把剩余步骤一次走完并结算',
    r && r.solving === false && r.cursor === r.total && r.win === true && r.grade === '宗',
    r
);

// ---------------- 5. 结算弹窗：hint 节流 / 音效开关被遮罩挡住 ----------------
r = await evaluate(`(() => {
    const s = window.__app.current();
    const before = window.__app.sfxOn;
    // 弹窗打开时点 HUD 的 ♪ 应该无效
    const hit = window.__app.hits.find((h) => h.w < 80 && h.h < 80 && h.y < 120);
    if (hit) hit.fn(hit.x + 1, hit.y + 1);
    return { before, after: window.__app.sfxOn, hasSfxHit: !!hit };
})()`);
check('结算浮层打开时 ♪ 不会被误触', r && r.before === r.after, r);

console.log('');
results.forEach((item) => {
    console.log((item.ok ? 'PASS' : 'FAIL') + '  ' + item.name + (item.ok ? '' : '  →  ' + JSON.stringify(item.detail)));
});
console.log('');
const failed = results.filter((i) => !i.ok).length;
console.log(failed ? failed + ' 项失败' : '全部通过（' + results.length + ' 项）');

ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
