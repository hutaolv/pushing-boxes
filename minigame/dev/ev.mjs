/**
 * 单次求值小工具（仅本地验收用）：在浏览器测试壳里跑一段 JS 并把结果打出来。
 * 用法：node dev/ev.mjs "http://...url" "表达式"
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [, , url, expr] = process.argv;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'ev-'));
const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--remote-debugging-port=9225',
    `--user-data-dir=${profile}`,
    'about:blank',
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = false;
for (let i = 0; i < 50; i += 1) {
    try {
        await (await fetch('http://127.0.0.1:9225/json/version')).json();
        ok = true;
        break;
    } catch (error) {
        await sleep(120);
    }
}
if (!ok) {
    console.error('Chrome 没起来');
    process.exit(1);
}

const targets = await (await fetch('http://127.0.0.1:9225/json/list')).json();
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

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
    width: 375,
    height: 812,
    deviceScaleFactor: 2,
    mobile: true,
});
await send('Page.navigate', { url });
await sleep(1200);
const res = await send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
});
if (res.result && res.result.exceptionDetails) {
    console.log('EXCEPTION', JSON.stringify(res.result.exceptionDetails).slice(0, 500));
} else {
    console.log(JSON.stringify(res.result.result.value, null, 2));
}
ws.close();
chrome.kill();
process.exit(0);
