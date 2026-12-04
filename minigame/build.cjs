/**
 * 小游戏打包脚本
 * ------------------------------------------------------------------
 * 小游戏没有 WXML / WXSS，也没有 uni 运行时，所以不能复用 dist/build/mp-weixin。
 * 但玩法逻辑（引擎、关卡数据、存档、称号、宗师）本来就是纯 JS，一行不用改，
 * 这里只做一件事：把 src/utils 那套 ESM 打成小游戏能 require 的 CommonJS 单文件。
 *
 * 几个关键决定：
 *   - alias '@level-data' → prod 数据：和 vite.config.js 保持同一套约定，只打生产 150 关；
 *   - define '__APP_UNLOCK_MODE__'：app-config.js 靠这个常量决定是否严格解锁，
 *     小游戏运行时没有 process.env，只能编译期写死；
 *   - format 'cjs'：小游戏支持 CommonJS，game.js 里 require 一下就能跑；
 *   - platform 'neutral'：不要 esbuild 注入浏览器/Node 的垫片，wx 是全局变量。
 *
 * 用法：node build.cjs            （开发，不压缩，生产关卡 + 严格解锁）
 *      node build.cjs --minify   （发布包）
 *      node build.cjs --open     （生产 150 关 + 全部开放，验收关卡用）
 *      node build.cjs --test     （全量 665 关 + 全部开放，等于小程序的 build:mp-weixin:test）
 *
 * 两个开关的组合方式和小程序的 tools/uni-profile.js 一致：
 *   「数据范围」（prod / test）和「解锁策略」（strict / open）是两个独立维度，
 *   不显式指定解锁策略时跟随数据：prod → strict，test → open。
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = __dirname;
const argv = process.argv.slice(2);
const minify = argv.includes('--minify');
const PROFILE = argv.includes('--test') ? 'test' : 'prod';
const UNLOCK = argv.includes('--open')
    ? 'open'
    : argv.includes('--strict')
      ? 'strict'
      : PROFILE === 'test'
        ? 'open'
        : 'strict';

/**
 * 音效：小游戏的 wx.createInnerAudioContext 只认「相对游戏根目录」的本地路径，
 * 不能像小程序那样用 /static/... 的绝对路径。这里把 src/static/sfx 原样搬到
 * minigame/audio/，并在 shim.js 里把 '/static/sfx/x.wav' 改写成 'audio/x.wav'。
 * 文件是 tools/gen-sfx.cjs 合成的，不在仓库里手工改，所以每次构建都重拷一遍，
 * 保证小程序与小游戏听到的是同一批音色。
 */
function copyAudio() {
    const from = path.join(root, '..', 'src', 'static', 'sfx');
    const to = path.join(root, 'audio');
    if (!fs.existsSync(from)) {
        console.warn('[build] 缺少 src/static/sfx，跳过音效拷贝（先跑 node tools/gen-sfx.cjs）');
        return;
    }
    fs.mkdirSync(to, { recursive: true });
    const files = fs.readdirSync(from).filter((f) => f.endsWith('.wav'));
    files.forEach((f) => fs.copyFileSync(path.join(from, f), path.join(to, f)));
    console.log(`[build] 音效 ${files.length} 个 → audio/`);
}

copyAudio();

/**
 * 小人贴图：小程序里是 <image src='/static/player.png'>，小游戏要自己 drawImage。
 * 同样搬到根目录下的 images/，路径写 'images/player.png'（相对游戏根目录）。
 */
function copyImages() {
    const dir = path.join(root, '..', 'src', 'static');
    const to = path.join(root, 'images');
    // tile-wall.png 是从 App.vue 里 .tile-wall 的 base64 原样解出来的，
    // 保证两端砖墙是同一张图（手绘复刻的砖缝粗细总会差一点，一眼能看出来）
    const files = ['player.png', 'tile-wall.png'];
    const exists = files.filter((f) => fs.existsSync(path.join(dir, f)));
    if (!exists.length) {
        console.warn('[build] 缺少 src/static 下的贴图，跳过图片拷贝');
        return;
    }
    fs.mkdirSync(to, { recursive: true });
    exists.forEach((f) => fs.copyFileSync(path.join(dir, f), path.join(to, f)));
    console.log(`[build] 贴图 ${exists.join(' / ')} → images/`);
}

copyImages();

// 三种组合的产物路径完全相同（都是 bundle.js），后构建的会覆盖前一次。
// 和小程序一样，把当前组合打出来，避免把「全部开放」的验收包当成发布包上传
console.log(`[build] profile=${PROFILE} unlock=${UNLOCK}${minify ? ' minify' : ''}`);

esbuild
    .build({
        entryPoints: [path.join(root, 'src', 'main.js')],
        // 输出到根目录：小游戏只有根目录的文件会被打包，src/ 已在 project.config.json 里忽略
        outfile: path.join(root, 'bundle.js'),
        bundle: true,
        format: 'cjs',
        platform: 'neutral',
        target: 'es2018',
        minify,
        sourcemap: false,
        legalComments: 'none',
        // 关卡数据：默认只有 prod（150 关）进包；--test 换成全量 665 关，用于验收后面几百关
        alias: {
            '@level-data': path.join(root, '..', 'src', 'utils', `level-data.${PROFILE}.js`),
        },
        define: {
            // 解锁策略必须在编译期写死：小游戏运行时读不到 process.env，
            // app-config.js 靠这个常量决定 isLevelLocked 的行为
            __APP_UNLOCK_MODE__: JSON.stringify(UNLOCK),
        },
        logLevel: 'info',
    })
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
