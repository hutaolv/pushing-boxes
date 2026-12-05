/**
 * 截图脚本（仅本地验收用，不参与打包）
 * ------------------------------------------------------------------
 * 无头 Chrome 的 --window-size 和实际视口对不上（实测给的是 512x714），
 * 截出来的图会和页面布局错位，所以改用 CDP：显式 setDeviceMetricsOverride 定死视口，
 * 再 Page.captureScreenshot。用法：
 *
 *   node dev/shot.mjs "out.png" "http://127.0.0.1:8123/web/index.html?scene=home"
 *
 * 可选环境变量：W / H / DPR（默认 375 / 812 / 2）、WAIT（导航后等待毫秒数，默认 2000）、
 * EVAL（截图前在页面里执行的一段表达式，用来把界面驱动到某个状态，比如弹分享卡）
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [, , out, url] = process.argv;
const W = Number(process.env.W) || 375;
const H = Number(process.env.H) || 812;
const DPR = Number(process.env.DPR) || 2;
const WAIT = Number(process.env.WAIT) || 2000;
const EVAL = process.env.EVAL || '';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'shot-'));

const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--remote-debugging-port=9223',
    `--user-data-dir=${profile}`,
    'about:blank',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(path) {
    const res = await fetch('http://127.0.0.1:9223' + path);
    return res.json();
}

// 等 DevTools 端口就绪
let version = null;
for (let i = 0; i < 50; i += 1) {
    try {
        version = await getJson('/json/version');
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

// 新建 tab 并连上去
const targets = await getJson('/json/list');
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
const events = [];

ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
    } else if (msg.method) {
        events.push(msg);
    }
});
await new Promise((r) => ws.addEventListener('open', r));

function send(method, params) {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve) => pending.set(id, resolve));
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', {
    width: W,
    height: H,
    deviceScaleFactor: DPR,
    mobile: true,
});
await send('Page.navigate', { url });
await sleep(1400);
// 页面里的场景切换是 setTimeout(120) + 主动 render，多等一会儿让贴图与 toast 落定；
// 需要看「推演跑完」这类过程结果时用 WAIT 拉长（宗师整关约 9 秒）
await sleep(WAIT);

// 需要截「某个中间状态」时用 EVAL 驱动（例：把重玩次数扣光弹出分享卡），
// 执行完再等一小会儿让这一帧画出来
if (EVAL) {
    const r = await send('Runtime.evaluate', {
        expression: EVAL,
        awaitPromise: true,
        returnByValue: true,
    });
    if (r.result && r.result.exceptionDetails) {
        console.error('[eval]', JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    }
    await sleep(500);
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
if (!shot.result) {
    console.error('截图失败', JSON.stringify(shot).slice(0, 400));
} else {
    writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
}

// 控制台报错与异常都打出来，方便定位「画面一片空」这类问题
const problems = events.filter(
    (e) =>
        e.method === 'Log.entryAdded' ||
        e.method === 'Runtime.exceptionThrown' ||
        (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
);
problems.forEach((e) => {
    console.error('[page]', JSON.stringify(e.params).slice(0, 600));
});

ws.close();
chrome.kill();
process.exit(0);
