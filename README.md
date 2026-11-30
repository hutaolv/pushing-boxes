# 推箱子（uni-app + Vue3 + Vite）

经典推箱子：只能推不能拉、一次只能推一个箱子、不能把箱子推进死角（除非那是目标点）。
**99 关、七章**，从 1 个箱子的入门关一路推到 5 个箱子的仓库迷宫；每关都用 A* 求出精确最优
步数与最少推箱次数，通关按步数评级，另有 9 个持久荣誉称号。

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

## 配置开关

所有影响玩法的开关都集中在 `src/utils/app-config.js`，改一处即可切换行为，不用翻页面。

```js
const APP_CONFIG = {
    // true  = 正式玩法，必须通关前一关才能解锁下一关（默认）
    // false = 测试模式，99 关全部直接可玩，方便验收后面关卡的难度曲线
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
- `src/utils/level-data.js` 99 关数据（七章；每关 `par` 为 A* 求得的最优步数、`pushes` 为最优解里的推箱次数）
- `src/utils/progress-store.js` 本地进度（`uni.setStorageSync`）
- `src/utils/honors.js` 荣誉称号判定
- `src/pages/{index,levels,game,honors}` 首页 / 选关 / 对局 / 称号
- `src/App.vue` 全局主题与四种棋盘贴图（`.tile-wall` / `.tile-floor` / `.tile-crate` / `.tile-goal`）

## 开发期脚本（`tools/`，不参与打包）

```bash
node tools/gen-99.js            # 生成候选池 tools/pool.json，并自动选关写回 level-data
node tools/select-levels.js     # 只按难度曲线重挑 99 关（改曲线时用，秒出）
node tools/verify-play.mjs      # 用真实引擎回放最优解，抽查 15 关（加 all 跑全量）
node tools/gen-brick.cjs        # 重新生成砖墙贴图（brick-tile.png / brick-tile.txt）
node tools/set-appid.cjs        # 把本机 AppID 写进产物配置（见上文）
```

## 关卡设计

参考 Microban 一类关卡集的形态：**棋盘小、墙体密、目标点常藏在凹槽里**，难度来自「先推哪个、
从哪一侧推」，而不是靠堆箱子。

| 章节 | 关卡 | 箱子 | 最优步数 | 推箱次数 |
|---|---|---|---|---|
| 入门 | 01–09 | 1–2 | 5–9 | 1–3 |
| 上手 | 10–24 | 2 | 9–18 | 3–5 |
| 进阶 | 25–41 | 2–3 | 12–20 | 5–10 |
| 熟练 | 42–58 | 3–4 | 19–36 | 10–15 |
| 困难 | 59–75 | 4 | 32–53 | 16–20 |
| 专家 | 76–90 | 4 | 38–61 | 20–27 |
| 大师 | 91–99 | 4 | 62–81 | 27–34 |

生成流程（`tools/gen-99.js`）：

1. 建房间骨架（厅堂 / 立柱 / 隔断房 / 内环 / 迷宫），地面必须连通；
2. 布目标点（凹槽 / 直线 / 块状 / 散布），箱子先摆在目标点上；
3. **反向拉箱**打散：反向序列倒过来就是一条合法解法，所以不会生成死关；
4. 用 A*（走位距离 + 推箱，带角落死锁剪枝）求精确 `par` 与 `pushes`；
5. 把候选池写到 `tools/pool.json`，再由 `tools/select-levels.js` 按难度曲线挑 99 关：
   前 6 关只用 1 个箱子，之后逐章加箱子，最后 7 关保留全池最硬的关卡压轴。

```bash
node tools/gen-99.js                 # 生成候选池（约 10 分钟）并自动选关写入 level-data
node tools/select-levels.js          # 只重挑关卡（改难度曲线时用，秒出）
node tools/gen-99.js --dry           # 只看候选样本与分布，不写文件
node tools/gen-99.js --tiers=6,7 --diag --scale=0.1   # 只跑高难度档位并看拒绝原因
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
