/**
 * 把本机的小程序 AppID 写进编译产物的 project.config.json。
 *
 * 仓库里不保存任何 AppID：src/manifest.json 的 appid 留空，编译出来的
 * dist 目录里自然也是空的。想在本机用真实 AppID 跑真机预览时，二选一：
 *
 *   1) 在项目根目录放一个 appid.local.txt（已在 .gitignore 里），内容只有 AppID；
 *   2) 或者跑命令时带环境变量：MP_APPID=wxXXXXXXXX node tools/set-appid.cjs
 *
 * 用法：node tools/set-appid.cjs（每次 build 之后跑一次即可）
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const candidates = [
    process.env.MP_APPID,
    (() => {
        const f = path.join(root, 'appid.local.txt');
        return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
    })(),
];

const appid = candidates.find((v) => v && /^wx[0-9a-fA-F]{16}$/.test(v));

if (!appid) {
    console.log('[set-appid] 没有找到有效 AppID（appid.local.txt 或环境变量 MP_APPID），产物保持为空。');
    process.exit(0);
}

const targets = ['dist/dev/mp-weixin/project.config.json', 'dist/build/mp-weixin/project.config.json'];
let touched = 0;

targets.forEach((rel) => {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) return;
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (cfg.appid === appid) {
        touched += 1;
        return;
    }
    cfg.appid = appid;
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
    touched += 1;
    console.log('[set-appid] 写入 ' + rel);
});

if (!touched) {
    console.log('[set-appid] 还没有编译产物，先跑一次 build / dev 再执行本脚本。');
}
