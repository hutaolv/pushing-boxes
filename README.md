# 推箱子（uni-app + Vue3 + Vite）

经典推箱子：只能推不能拉、一次只能推一个箱子、不能把箱子推进死角（除非那是目标点）。

**关卡严格取自 [gallery.selfboot.cn 的推箱子关卡集](https://gallery.selfboot.cn/zh/games/sokoban/more)**，
地图与顺序都与原站一致（原站共 565 关、约 56 页，每页 10 关）。目前导入**第 1–3 页共 30 关**，
分三辑；每关的 `par`（最优步数）由 A* 精确求出，通关按步数评级，另有 9 个持久荣誉称号。

## 目录说明

```
src/                    # 小程序源码（真正的代码都在这里）
dist/dev/mp-weixin/     # 开发版编译产物（npm run dev:mp-weixin 生成）
dist/build/mp-weixin/   # 发布版编译产物（npm run build:mp-weixin 生成）
tools/                  # 开发期脚本，不参与打包
tools/data/              # 关卡原始数据快照（sokoban-more.json，565 关）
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

## 配置开关

所有影响玩法的开关都集中在 `src/utils/app-config.js`，改一处即可切换行为，不用翻页面。判定入口 `isLevelLocked()`。

```js
const APP_CONFIG = {
    // true  = 正式玩法，必须通关前一关才能解锁下一关（默认）
    // false = 测试模式，全部关卡直接可玩，方便验收后面导入的关卡
    strictUnlock: true,
};
```

改成 `strictUnlock: false` 后重新编译，选关页会顶出 `TEST MODE · 关卡顺序校验已关闭` 角标，
所有关卡都可点；首页「继续」按钮也会自动跳到第一个还没通关的关卡。
判定逻辑统一走 `isLevelLocked(levelId, progress.unlocked)`，选关页和对局页都用它，
所以对局页也无法通过改 URL / 分享卡片跳过未解锁关卡。

## 关键文件

- `src/utils/app-config.js` 全局配置开关（关卡解锁策略）
- `src/utils/game-engine.js` 游戏引擎（移动 / 推箱 / 撤销 / 重玩 / 死角检测）
- `src/utils/level-data.js` 30 关数据（三辑，取自 gallery 原站 1–3 页；`par` 为 A* 求得的最优步数、`pushes` 为最优解里的推箱次数）
- `src/utils/progress-store.js` 本地进度（`uni.setStorageSync`）
- `src/utils/honors.js` 荣誉称号判定
- `src/pages/{index,levels,game,honors}` 首页 / 选关 / 对局 / 称号
- `src/App.vue` 全局主题与四种棋盘贴图（`.tile-wall` / `.tile-floor` / `.tile-crate` / `.tile-goal`）

## 开发期脚本（`tools/`，不参与打包）

```bash
node tools/import-classic.js          # 从 tools/data/sokoban-more.json 导入第 1-3 页，写回 level-data
node tools/import-classic.js --pages=1,2,3,4,5,6   # 导入更多页（每页 10 关，顺序同原站）
node tools/import-classic.js --dry    # 只打印每关的 par/pushes 与耗时，不写文件
node tools/verify-play.mjs            # 用真实引擎回放最优解，抽查 15 关（加 all 跑全量）
node tools/gen-brick.cjs              # 重新生成砖墙贴图（brick-tile.png / brick-tile.txt）
node tools/set-appid.cjs              # 把本机 AppID 写进产物配置（见上文）

# 备用：自研随机关卡生成器（当前关卡不来自它，留作以后做原创关卡时用）
node tools/gen-99.js                  # 生成候选池 tools/pool.json 并按曲线选关
node tools/select-levels.js           # 只重挑 99 关
```

## 关卡来源

原始数据：`https://gallery.selfboot.cn/zh/games/sokoban/more`（数据文件 `more.json`，
镜像自 [selfboot/ai_gallery](https://github.com/selfboot/ai_gallery)），本地快照在
`tools/data/sokoban-more.json`，**顺序即原站展示顺序**，共 565 关。

原站分页是按窗口尺寸算的（`itemsPerRow × rowsPerPage`），用户看到的 56 页对应每页 10 关，
所以导入脚本按 `PER_PAGE = 10` 切页：第 1 页 = 第 1–10 关，第 2 页 = 11–20，第 3 页 = 21–30。

单元格编码换算（原站整数 → 本项目字符画）：

| 原站 | 含义 | 本项目 |
|---|---|---|
| 0 | 地图外空白 | `~`（不可通行、渲染留空，保留不规则轮廓） |
| 1 | 墙 | `#` |
| 2 | 地板 | 空格 |
| 3 | 目标点 | `.` |
| 4 | 箱子 | `$` |
| 5 | 箱子在目标点 | `*` |
| 6 | 玩家 | `@` |
| 7 | 玩家在目标点 | `+` |

导入流程（`tools/import-classic.js`）：

1. 读 `tools/data/sokoban-more.json`，按页切片（只裁掉四周纯空白的行列，不动任何关卡内容）；
2. 查表转成字符画；
3. 用 A*（状态 = 玩家位置 + 箱子集合，代价 = 移动步数）求精确 `par` 与 `pushes`，
   胜利条件写成「每个目标点都被箱子压住」，因此也支持原站「箱子多于目标点」的关卡；
4. 写回 `src/utils/level-data.js`（章节按页分：第一辑 / 第二辑 / 第三辑）。

原站关卡没有名字，`level-data.js` 里的中文名是按地图形态起的，改名字直接改
`tools/import-classic.js` 顶部的 `NAMES` 数组后重跑。

当前 30 关的规模：

| 章节 | 关卡 | 箱子 | 最优步数 | 推箱次数 |
|---|---|---|---|---|
| 第一辑 | 01–10 | 2–4 | 23–83 | 6–23 |
| 第二辑 | 11–20 | 2–4 | 26–178 | 8–52 |
| 第三辑 | 21–30 | 2–4 | 37–125 | 8–40 |

> 原站顺序不是严格按难度排的，所以相邻关的步数会有起伏；这是「严格照原站」的必然结果，
> 想要平滑难度曲线可以自行调换关卡顺序（改 `NAMES` 与切片范围即可，`par` 会重新算）。

## 视觉风格（经典 Sokoban 复古风）

参考 `shenmian.github.io/sokoban-tutorial` 的经典贴图风格：深色底板 + 红砖墙 + 青灰石板地
+ 木质橙边箱子 + 白圈目标点 + 等宽字 HUD + 灰色方块按键。

- 砖墙纹理由仓库内 `tools/gen-brick.cjs` 生成（64×64 PNG，两行错缝砖），base64 内联进
  `App.vue` 的 `.tile-wall`，每格平铺一次，所以整面墙的砖缝天然连续，不依赖任何图片资源。
  想换砖色：改脚本里的 RGB 再 `node tools/gen-brick.cjs`，把 `tools/brick-tile.txt` 的
  base64 回填到 `.tile-wall` 即可。
- 石板地、木箱、目标圈都是纯 CSS（渐变 + 内阴影），跟着格子上限自动缩放，任意分辨率都清晰。
- 搬运工是 CSS 拼的小人（绿帽 / 肤色脸 / 红衣 / 白围裙 / 青鞋），不用切图也能换配色。
