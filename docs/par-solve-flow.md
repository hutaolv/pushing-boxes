# 最优步数 `par` 的求解流程

`par` 不是估出来的，是构建期离线用 A\* 在「玩家位置 × 箱子布局」的状态空间里搜出来的
**最短移动步数**（走一格算 1 步，推箱一格也算 1 步）。运行时小程序只读 `level.par` 显示，不重算。

求解器：`tools/lib/map-solver.js` 的 `solve()`。

## 流程图

```mermaid
flowchart TD
    A["parseMap()<br/>字符画 → 可通行格、目标、箱子、玩家"]
    B["初始化：箱子位置排序<br/>cost = 0，f = W·h"]
    C["弹出 f 最小的节点"]
    D{"所有目标都被<br/>箱子压住？"}
    I["BFS：不推箱子时<br/>玩家走到每格要几步"]
    J["枚举箱子 × 4 个方向<br/>cost = 走位距离 + 1"]
    K["入堆，回到弹出"]
    X["无解：par = 0<br/>parKind = none"]
    E["rebuild 父链<br/>补全每次推箱前的走位"]
    F["par = 终局节点的 cost"]
    G["引擎回放校验<br/>必须通关且步数等于 par"]
    H["写入 level-data<br/>界面显示「最优 N 步」"]

    A --> B --> C --> D
    D -- 否 --> I --> J --> K --> C
    D -- 是 --> E --> F --> G --> H
    C -. 堆空 .-> X

    classDef ok stroke:#1D9E75,stroke-width:1.5px
    classDef bad stroke:#D85A30,stroke-width:1.5px
    class E,F,G,H ok
    class X bad
```

静态图片版见 [`par-solve-flow.svg`](./par-solve-flow.svg)。

## 图与代码对照

| 图中步骤 | 代码位置 | 说明 |
|---|---|---|
| `parseMap()` | `map-solver.js:113` | `~` 与 `#` 都不可通行；目标点排序后另存一份供判胜和算 `h` |
| 初始化入堆 | `map-solver.js:277` | `f = W · h`，起点 `cost = 0` |
| 弹出 `f` 最小 | `map-solver.js:291` | 用 `seen` 表跳过已用更少步数到达过的状态 |
| 判胜 | `map-solver.js:300` | 判「每个目标都被箱子压住」，不是「箱子集合等于目标集合」 |
| BFS 可达距离 | `map-solver.js:306` | 每弹出一个节点做一次，单次 `O(w·h)`，是主要开销 |
| 枚举推箱 | `map-solver.js:326` | 箱子背后那格必须可达；`dead[target]` 剪掉送进角落的推法 |
| 入堆 | `map-solver.js:346` | `cost = 走位距离 + 1`，`f = cost + W · h` |
| `rebuild` 父链 | `map-solver.js:247` | 还原「推哪个箱子、往哪推」，再把走位补回成完整 `UDLR` 串 |
| `par = cost` | `map-solver.js:303` | 终局节点的 `cost`，与走法串长度天然相等 |
| 引擎回放校验 | `tools/verify-play.mjs` | 用 `src/utils/game-engine.js` 真推一遍，通关且长度等于 `par` |

## 为什么 `W = 1` 就能保证最优

`f = g + h`，其中 `h` 是「每个目标点到最近箱子的曼哈顿距离之和」。
它把「箱子与目标一一配对」放松成「每个目标各自找最近的箱子」（允许重复选同一个箱子），
因此只会低估、不会高估 —— 是可采纳下界，A\* 第一次弹出终局即最优。

`W = 4` 是加权 A\*，贪心倾向，只保证解不超过最优的 4 倍，用在 14 关算不出最优时的兜底。

| parKind | 求解方式 | 关卡数 |
|---|---|---|
| `exact` | 标准 A\*（`W = 1`），保证最优 | 176 |
| `ref` | 加权 A\*（`W = 4`），可行解，可能比最优长 | 14 |
| `none` | 超出节点/时间预算，`par = 0`，界面显示 `—` | 475 |

## 用法

- **想让它跟着主题变**：把上面 ` ```mermaid ` 代码块整段复制进 README 或任意 `.md`，
  GitHub / Gitee 都能直接渲染，深色模式自动适配。
- **想在任何地方都能显示**（编辑器预览、文档、聊天工具）：用图片形式引用

  ```markdown
  ![最优步数 par 的求解流程](./docs/par-solve-flow.svg)
  ```

  静态 SVG 已经把浅色背景写死，深色主题下也能看清。
