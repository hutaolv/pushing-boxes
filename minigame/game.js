/**
 * 小游戏入口。
 * 微信小游戏只认根目录的 game.js（对应小程序的 app.js），
 * 真正的代码全在 bundle.js 里（由 build.cjs 用 esbuild 从 src/ 打出来）。
 *
 * 为什么不直接写业务代码在这个文件：src/ 里复用的是 src/utils 那套 ESM 模块，
 * 小游戏不支持 import 语法，必须先打包。另外 src/ 在 project.config.json 里
 * 被排除出包，最终上传的只有 game.js + bundle.js + game.json 三个文件。
 */
require('./bundle.js');
