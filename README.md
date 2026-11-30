# 推箱子（uni-app + Vue3 + Vite）

经典推箱子：只能推不能拉、一次只能推一个箱子、不能把箱子推进死角（除非那是目标点）。
20 关由脚本生成并用 BFS 校验过最优步数，通关按步数评级，另有 8 个持久荣誉称号。

## 目录说明

```
src/                    # 小程序源码（真正的代码都在这里）
dist/dev/mp-weixin/     # 开发版编译产物（npm run dev:mp-weixin 生成）
dist/build/mp-weixin/   # 发布版编译产物（npm run build:mp-weixin 生成）
tools/                  # 开发期脚本，不参与打包
```

小程序没有根目录下的 `app.json`，因为 `app.json` 是 uni-app 编译时生成到 `dist/*/mp-weixin/` 里的。

> **不要把项目根目录导入微信开发者工具**，根目录没有 `app.json`，工具会报
> `根目录未找到 app.json` 或 `Cannot read property 'subPackages' of undefined`。
> 要导入 `dist/dev/mp-weixin`（开发）或 `dist/build/mp-weixin`（发布）。

## 开发

```bash
npm install
npm run dev:mp-weixin    # 监听编译，产物在 dist/dev/mp-weixin
```

然后用微信开发者工具「导入项目」，目录选**编译产物目录**：

```
<项目目录>/dist/dev/mp-weixin
```

保存 `src/` 下的文件会自动重新编译，工具自动刷新。

建议项目路径保持纯 ASCII（不含中文、空格）——Windows 版开发者工具在中文路径下偶发读不到
编译器/模拟器，报错看起来很像代码问题，其实和代码无关。

## AppID

仓库里**不包含任何小程序 AppID**，`src/manifest.json` 里的 `appid` 是空字符串。

本机要用自己的 AppID 做真机预览时，在项目根目录建一个 `appid.local.txt`（已在 `.gitignore`
里，不会被提交），内容只写 AppID 一行，然后：

```bash
node tools/set-appid.cjs    # 把 AppID 写进 dist/*/mp-weixin/project.config.json
```

不需要真机预览的话，导入项目时选「测试号」即可，什么都不用填。

## 发布 / 真机预览

```bash
npm run build:mp-weixin
node tools/set-appid.cjs
```

真机预览和上传时，在开发者工具里打开（或切换到）`dist/build/mp-weixin`——那是压缩后的发布版代码。

## 关键文件

- `src/utils/game-engine.js` 游戏引擎（移动 / 推箱 / 撤销 / 重玩 / 死角检测）
- `src/utils/level-data.js` 20 关数据（每关 par 为 BFS 求得的最优步数）
- `src/utils/progress-store.js` 本地进度（`uni.setStorageSync`）
- `src/utils/honors.js` 荣誉称号判定
- `src/pages/{index,levels,game,honors}` 首页 / 选关 / 对局 / 称号
- `src/App.vue` 全局主题与四种棋盘贴图（`.tile-wall` / `.tile-floor` / `.tile-crate` / `.tile-goal`）

## 开发期脚本（`tools/`，不参与打包）

```bash
node tools/gen-brick.cjs        # 重新生成砖墙贴图（brick-tile.png / brick-tile.txt）
node tools/gen-levels.js        # 生成候选关卡并按 BFS 求 par → tools/levels.json
node tools/build-level-data.js  # 合并手写教学关，写回 src/utils/level-data.js
node tools/set-appid.cjs        # 把本机 AppID 写进产物配置（见上文）
```

## 视觉风格（经典 Sokoban 复古风）

参考 `shenmian.github.io/sokoban-tutorial` 的经典贴图风格：深色底板 + 红砖墙 + 青灰石板地
+ 木质橙边箱子 + 白圈目标点 + 等宽字 HUD + 灰色方块按键。

- 砖墙纹理由仓库内 `tools/gen-brick.cjs` 生成（64×64 PNG，两行错缝砖），base64 内联进
  `App.vue` 的 `.tile-wall`，每格平铺一次，所以整面墙的砖缝天然连续，不依赖任何图片资源。
  想换砖色：改脚本里的 RGB 再 `node tools/gen-brick.cjs`，把 `tools/brick-tile.txt` 的
  base64 回填到 `.tile-wall` 即可。
- 石板地、木箱、目标圈都是纯 CSS（渐变 + 内阴影），跟着格子上限自动缩放，任意分辨率都清晰。
- 搬运工是 CSS 拼的小人（绿帽 / 肤色脸 / 红衣 / 白围裙 / 青鞋），不用切图也能换配色。
