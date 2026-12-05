# 一步一箱（uni-app + Vue3 + Vite）

经典解谜：只能推不能拉、一次只能推一个箱子、不能把箱子推进死角（除非那是目标点）。

**关卡模板参考来源于 [gallery.selfboot.cn 的推箱子关卡集](https://gallery.selfboot.cn/zh/games/sokoban/more)**，
共 **665 关**，全部导入到测试版；生产版只放出其中能算出步数的 **150 关**。

> 关卡步数说明：665 关里有 190 关能算出步数（176 关精确最优 + 14 关参考解），其余 475 关因为箱子太多
> （后段动辄几十上百个箱子）算不出最优，没有可比步数，评级和称号都无从判断——这 475 关只存在于测试版。
> 能算出步数的 190 关里，生产版再截掉末尾 40 关（详见下文「关卡规模」），因为那批关平均要 222 步、
> 最长 498 步，手机上走完一关要好几分钟，体验被拖垮。
> 详见下文「两套环境」。

## 操作方式

| 操作 | 效果 |
|---|---|
| 方向键 | 走一步（推箱子也是一步） |
| 在棋盘上滑动 | 按主轴方向走一步 |
| **轻点棋盘某一格** | 自动沿最短可行路径走过去，不推箱子 |
| 撤销 | 手动步退一步；自动寻路走的一整段，一次退回该段起点 |
| 重玩 | 回到关卡初始局面 |

点击寻路的几条约定：

- **只走空地**：墙、地图外、箱子都算障碍。点到箱子不会推，只震动提示——一次误点把箱子推进死角是不可逆的，推箱始终留给手动操作。
- **最短路径用 BFS 算**，不是直线距离。L 形走廊里两者能差十几步，按直线走必然撞墙。
- **可随时改道**：走路途中点别处，会从当前所在格重新算一条；按方向键、撤销、重玩、切后台都会立刻停下。
- **落点一直闪烁**：从点击起，目标格就保持高亮闪烁，直到走到或被手动操作打断才淡出。大地图单格只有 8px，靠这个确认「我要去的是哪一格」、路上有没有点偏。
- **每一步都正常计步**，评级基准不变——想拿 S 还是得自己规划路线，自动寻路只负责「走过去」。

## 音效

七个音效，全部由 `tools/gen-sfx.cjs` **现场合成**，不依赖任何外来素材、没有版权问题，
文件在 `src/static/sfx/*.wav`，合计约 91KB。

| 文件 | 触发时机 | 时长 |
|---|---|---|
| `step.wav` | 走一格（方向键、滑动、点击寻路每一步都算） | 80 ms |
| `push.wav` | 推箱子，且箱子没推到目标点上 | 170 ms |
| `place.wav` | 把箱子推上目标点（清脆铃音，不用看屏幕也知道踩中了） | 400 ms |
| `undo.wav` | 撤销 / 重玩 | 200 ms |
| `block.wav` | 撞墙、推不动、点到走不通的格子 | 110 ms |
| `win.wav` | 通关结算 | 1250 ms |
| `pouch.wav` | 宗师开始推演 | 700 ms |

**开关**在对局页 HUD 右上角（关卡名右边那个 ♪），状态存在 `sokoban:sfx:v1`，默认开启。
这个键不带 `:prod` / `:test` 后缀——它是「这台设备要不要出声」的偏好，不是游戏进度，
换构建不该让玩家重新静音一次。

几个实现上的取舍：

- **用 `uni.createInnerAudioContext` 而不是 H5 的 `Audio`**：小程序里没有 `Audio` 构造函数，只有
  `wx.createInnerAudioContext`，uni 把它抹平成同一套 API，两端一份代码。
- **每种音效轮转一个 1~2 个实例的小池**（`src/utils/sfx.js` 的 `pool`）：`InnerAudioContext`
  没有"原子地从头再放一次"的操作，连续触发时后一次会把前一次掐断成 `AbortError`（真机表现为这个音根本不响）。
- **播放前不要 `stop()`**：`stop()` 内部是 pause + 归零，会把上一次还没落定的 `play()` Promise
  打成 `AbortError`。实测改成只调 `play()` 后，一整关 33 步 28 次播放的 abort 数从 18 降到 0。
- **`minGap` 限流**：撞墙音 220ms、通关音 600ms。贴着墙连按方向键不会变成机关枪。
- **iOS 跟随系统静音键**（`obeyMuteSwitch` 保持默认 true）：手机静音时游戏不出声，这是符合预期的行为。
- **离开对局页 `dispose()`**：音频上下文是原生实例，不释放会随着进出对局页越积越多。
- **音效不参与任何判定**：所有播放都包在 try/catch 里，没声音、播放失败都不影响玩法。

改音色就改 `tools/gen-sfx.cjs` 里对应的合成函数，然后重跑 `node tools/gen-sfx.cjs`。
噪声用固定种子，同样的参数每次生成的文件字节完全一致，不会在 git 里显示成"全部重写"。

## 宗师（卡关代推）

想尽办法都过不去时，操作区右上角的**宗师**会让小人从第一步重来，按离线算好的最优路线把整关推完。
推演期间（约 9 秒）不接受任何操作：棋盘、方向键、宗师、撤销、重玩都只弹一句
「宗师正在推演中~~」，不会改动局面；撤销与重玩在这一阶段置灰——中途打断等于白扣一个宗师。
也没有「跳过」按钮（做过，真机上小按钮命中率差、点下去像没反应，索性去掉，
只保留切后台时的内部快进）。

**次数规则**（`src/utils/pouch-store.js`）：

| 来源 | 数量 | 说明 |
|---|---|---|
| 每日签到 | 1 / 天 | 在首页点「领取」才发放，**不自动补领**；**当天不领不用就作废**，不累积 |
| 某关首次拿到 S | +1 | 按关卡记账，同一关只发一次；**被宗师代劳过的关卡名额作废**，重玩再拿 S 也不补发 |
| 累计通关每 10 关 | +1 | 一次跨多档会一次补齐 |
| 调试构建 | 不限 | 测试版与 `--open` 构建不扣次数，方便验收关卡 |

签到是**显式动作**：`checkIn()` 只在首页点击时写盘，`dailyDate` 也只在那一刻更新。
以前是进对局页 / 切回前台时静默补领，玩家只看到次数「凭空多了 1」，既没有感知，
也不会为了这一次回来——改成签到后，「今天不领就作废」才变成一次玩家看得见的取舍。
对局页的宗师按钮现在只调 `available()` 读存量，不再连带发放。

**代价**：用宗师过关照样计入通关、解锁下一关，但结算评级是「宗」而不是 S，
也拿不到「最优」「一次成型」这类技术称号——想拿得自己再打一遍。
另外，代劳会**永久作废这一关的「首次 S」宗师奖励名额**：之后重玩即使一步不多走拿到 S，
评级、最佳成绩、完美类称号都正常生效，只是不再补发宗师。不堵这一条的话，
「消耗 1 个代劳 → 照最优路线重玩拿 S → 又补回 1 个」会形成闭环，库存永远不见底。
存档层面就是：宗师的步数记在 `assistedSteps`，`bestSteps`（手动最佳）不动，
`perfect` / `noUndo` 一律为假；选关页对这关显示「宗」角标与「宗师代劳」，
亲手通关后角标消失、正常显示成绩。改动过的地方见 `progress-store.js` 的 `recordClear`。

**解法从哪来**：`src/utils/level-solutions.js`，由 `node tools/gen-solutions.js` 离线生成，
覆盖生产版全量 190 关（不是当前开放的 150 关，否则把 `OPEN_LEVELS` 调大就会「有按钮没解法」）。
每关存一条 `U/D/L/R` 走法串，长度等于 `par`——因为生成 `par` 和生成走法用的是同一个求解器。
生成时会用**游戏引擎逐步回放**校验一遍（求解器和引擎是两套独立实现，交叉验证能挡住坐标约定不一致）。
小程序运行时只做「按串回放」，不现算：A* 在大关卡要扩展几百万节点，手机上现算会直接卡死。

测试版里另有 475 关本身算不出步数，它们没有解法条目，对局页的宗师按钮会置灰。

## 撤销 / 重玩额度（每关）

每个关卡每天各有 **5 次撤销、5 次重玩**，小程序与小游戏共用同一套规则和存档键
（`src/utils/quota-store.js`，存储键 `sokoban:quota:v1:prod|test`）：

| 行为 | 结果 |
|---|---|
| 撤销 | 每**真的退了一步**扣 1 次；自动寻路走过的一整段只算 1 次 |
| 撤销用完 | 按钮置灰，点它只提示「本关撤销次数用完了，重玩一次可恢复 5 次」，不动局面 |
| 重玩 | 扣 1 次，并把**撤销补满 5 次**——这就是「每次重玩都有撤销 5 次」 |
| 重玩用完 | 右下角这个键**整块变成「分享」**（青色三点连线图标，标签写「分享得次数」），点它不重开，先弹**分享卡**：分享给好友 / 群，或分享到朋友圈，得 +5 次 |
| 首页分享 | 重玩用完时按钮下方出现提示，分享可得 +5 次（撤销同时补满）；没用完时不显示也不发 |
| 不分享 | 什么都不发生，**第二天自动恢复 5 / 5** |
| 调试构建 | 不限次数，按钮角标显示 `∞` |

几个刻意的取舍：

- **按关卡号记账，整份存档只带一个日期**。额度是「每关」的，所以按 `levelId` 分开记；
  过期是「每天」的，所以只有顶层一个 `date` 字段——读到不是今天就把整表作废，
  所有关卡自动回满。不靠定时任务，也不会因为玩家几天没打开而漏重置。
- **微信拿不到「分享成功」的回调**，只能以「微信确实在走分享流程」为准：
  点按钮只记 `pending`，等 `onShareAppMessage` 真的被回调（`shareSheet`）才开始计时，
  两个条件都成立才发。面板关掉回页面走 `onShow` 立即到账，4 秒定时器只兜底
  面板关闭不触发 `onShow` 的机型——1.2 秒那种会在面板还开着时就把次数发掉。
  小游戏看 `wx.shareAppMessage` 的返回值，转发面板拉不起来就不发。
  **H5 预览和浏览器测试壳里点分享按钮不发次数**（那里没有转发能力），
  只提示「请在微信小程序里分享」。
- **朋友圈没有可直接调用的 API**（只能从右上角胶囊菜单进），所以「分享到朋友圈」那一项
  只给路径提示，**点提示文字不发次数**——以前那样等于没分享也到账。
  发放挂在 `onShareTimeline` / `wx.onShareTimeline` 回调里：微信只在玩家真的点了
  「分享到朋友圈」时才回调它，是能拿到的最接近「分享成功」的信号。
  对局页还要求分享卡仍开着（玩家正在换次数）才发，避免从菜单随手分享也算进额度。
- **结算面板的「再玩一次」不扣重玩次数**，只把撤销补满。那是刚通关的玩家，
  不该被要求去分享换次数；卡关时的重玩仍然照扣，额度不会失去意义。
- **重玩用完时不留「0」，也不置灰**，而是把那个键整个换成「分享」：图标是三点连线
  （`as-dot` ×3 + `as-line` ×2），标签写「分享得次数」。置灰和「0」都在说「这局没救了」，
  而这里恰恰有一条出路。青色（`#7fd4e8 / #3d5a63`）和分享卡同源，
  与金色「宗师」、灰蓝「额度」都不撞色。
  图标两端各画一遍（canvas 的 `drawShareGlyph`、WXSS 的 `.act-share`），
  故意不用 `⤴` 这类字符：能显示 `⟳` `↺` 不代表它也有字形，安卓上会变成豆腐块。
  连线**先画线、后画点**，线从圆心连到圆心再由圆点盖住两头，不用算切线交点。
- **首页分享补给「继续」那一关，不是全关卡**。首页上的主按钮本来就指向这一关
  （`continueLevel`），把次数加在它上面才对得上「分享完就能继续玩」；
  全关卡一起补会让重玩次数失去约束。
  按钮下方那行金色提示**只在重玩次数用完时出现**（「第 N 关重玩已用完 · 分享可得 5 次」），
  没用完时整行不渲染、不占高度——上限就是 5，还剩着的时候分享也补不出更多，
  常驻写「还剩几次」只会让人以为非得分享。没用完时点分享按钮就是普通转发，不发次数。
  同理，点「朋友圈」提示行只是告诉玩家从哪里进，不发次数；
  真从胶囊菜单分享了朋友圈，才会走 `onShareTimeline` 到账。

## 断点续玩（退出对局再进来接着走）

走了几步之后返回选关页、再进同一关，**人和箱子还在原处，步数也接着算**，不会退回开局。
两端行为一致，共用一份存档：

- 引擎侧：`game-engine.js` 的 `createGame(level, savedRun)` 与 `serialize()`。
  存档里存的是**局面 + 撤销栈**，不只是箱子位置——只存棋盘的话，回来按「撤销」
  会退到一个和步数对不上的局面。
- 存档侧：`src/utils/run-store.js`，键是 `sokoban:run:v1:<profile>`，按 `levelId` 分开存，
  只保留最近 6 关（一份存档含最多 300 步撤销栈，体积是几 KB 级）。
- 什么时候写：每一步（含点击自动寻路、宗师推演的每一步）攒 200ms 写一次；
  离开页面时立即落盘（小程序 `onHide` / `onUnload`，小游戏 `leave()` / `onHide`）。
- 什么时候清：**通关**（`clearRunRecord`，先停攒批定时器再清，否则它会把残局写回去）、
  **重玩**（回到开局等于新局）、以及**一步没走**（`persistRun` 里直接 `clearRun`，
  避免以后改了关卡初始布局、旧档还原出不存在开局）。
- 存档不自洽（箱子数不对、坐标在墙里、箱子叠一起、已经通关）时 `restore()` 整体放弃，
  按新局开——最差结果只是回到本关开头，不会出现箱子卡在墙里这种死局。

两边页面侧的实现一模一样，名字也对得上：`persistRun` / `schedulePersistRun` / `clearRunRecord`。

## 称号墙

称号墙共 **25 枚 / 8 组**（`src/utils/honors.js`）。全部由本地进度现算，**不写存档**：
判定规则一改就立刻生效，也不用为「已获得」做数据迁移。数量门槛按比例取，
所以以后把 `OPEN_LEVELS` 从 150 调到 190，各档会跟着上移（下表是按 150 关算的实际值）。

| 组 | 称号 | 条件 | 档 |
|---|---|---|---|
| 里程碑 | 见习搬运工 | 通关 1 关 | 铜 |
| 里程碑 | 熟练搬运工 | 通关 15 关（10%） | 铜 |
| 里程碑 | 高级搬运工 | 通关 50 关（33%） | 银 |
| 里程碑 | 半程旅人 | 通关 75 关（50%） | 银 |
| 里程碑 | 首席搬运工 | 通关 99 关（66%） | 金 |
| 里程碑 | 仓库宗师 | 通关 135 关（90%） | 金 |
| 里程碑 | 推箱子大师 | 通关全部 150 关 | 金 |
| 精度 | 精算师 | 1 关走出最优步数 | 铜 |
| 精度 | 完美主义 | 45 关最优（可评级关卡的 30%） | 银 |
| 精度 | 毫厘必争 | 90 关最优（60%） | 金 |
| 精度 | 分毫不差 | 135 关最优（90%） | 金 |
| 克制 | 一次成型 | 1 关全程不撤销 | 铜 |
| 克制 | 行云流水 | 45 关不撤销（30%） | 银 |
| 克制 | 秋水无痕 | 全部 150 关都不撤销 | 金 |
| 效率 | 一击必中 | 1 关同时做到最优 + 零撤销 | 银 |
| 效率 | 效率至上 | 全通，且手动步数总和 ≤ 最优总和的 1.1 倍 | 金 |
| 自律 | 自力更生 | 通关 75 关，且从未用宗师 | 金 |
| 自律 | 清白之身 | 全通，且从未用宗师 | 金 |
| 挑战 | 知难而进 | 通关 3 关「最优 ≥ 200 步」的长关卡（当前 9 关） | 银 |
| 挑战 | 一气呵成 | 连续 10 关零撤销通关 | 金 |
| 趣味 | 大件搬运 | 通关全部 3 关「≥ 9 箱」的大件关卡 | 银 |
| 趣味 | 回头客 | 累计通关 200 次（同一关重打也算） | 银 |
| 趣味 | 借东风 | 让宗师代劳通关 10 关 | 铜 |
| 趣味 | 签到不辍 | 累计签到 7 天 | 银 |
| 隐藏 | 墙的尽头 | 解锁其它 24 枚中的 22 枚（未达成时连名字都不显示） | 隐藏 |

几条判定上的约定：

- **比例分母**：「最优步数」类按 `par > 0` 的关卡数算，其余按总关数算。
  测试版里那 475 关没有步数，用总关数当分母就永远达不成。
- **手动成绩才算**：宗师代劳的关 `bestSteps` 为 0，不计入「效率至上」的步数总和，
  这样代劳过的玩家不会因为「分母少了」而白捡这枚金章。
- **连续段按关号**：「一气呵成」从 1 号关往后扫，未通关的关也算断点，
  不会把 1~5 和 11~15 拼成 10 连。
- **两枚互斥**：「借东风」要求代劳 10 关，「清白之身」要求从未代劳，玩家只能二选一。
  所以隐藏称号只要求「24 枚里的 22 枚」，否则这堵墙永远差两格。
- **签到天数**存在宗师档里（`pouch-store.js` 的 `totalCheckIns`，只增不减），
  progress 里没有这个维度；老存档缺字段时按 0 处理，不需要迁移。

页面按组折叠（`src/pages/honors/honors.vue`），组头显示该组「已解锁 / 总数」，
整组集齐时数字转金。徽章按铜 / 银 / 金 / 隐藏四档配色，未解锁的仍是灰色。

**结算弹窗一次最多完整展示 3 枚新称号**，其余汇总成「还有 N 枚 · 去称号墙查看」。
原因是称号可以成批解锁：首次完美通关第 1 关就同时拿到 4 枚
（见习搬运工 + 精算师 + 一次成型 + 一击必中），打到后期一次补齐 5~8 枚也常见；
而弹窗卡片是 `max-height: 86vh`，全铺出来会把「下一关」按钮顶到屏幕外，玩家会卡在结算页。

## 两套环境（生产 / 测试）

同一份代码产出两套包，差别只在关卡集：

| | 生产版 | 测试版 |
|---|---|---|
| 关卡数 | **150 关**（能算出步数的前 150 关，可配置） | **665 关**（全量） |
| 编号 | 重新编号 1~150，共 6 辑 | 原始顺序 1~665，共 24 辑 |
| 解锁规则 | 必须按顺序通关 | 全部开放，`TEST MODE` 角标 |
| 存档 key | `sokoban:progress:v4:prod` | `sokoban:progress:v4:test` |
| 编译产物 | 约 290KB | 约 500KB |

两套关卡集编号语义不同（生产版第 5 关在测试版里可能是第 7 关），所以**存档也必须分开**，
否则同一台手机上先装测试版再装生产版，进度会张冠李戴。

切换靠构建命令，见下文「开发」「发布」。

## 关卡规模：为什么默认 150 关，以及怎么改成别的数字

能算出步数的是 190 关，但生产版默认只开放**前 150 关**，末尾 40 关先收起来。这不是随便截的：

| 区间（生产版编号） | 平均 par | 最长 par | 单关最多箱数 |
|---|---|---|---|
| 1–75 | 61 步 | 189 | 8 |
| 76–150 | 133 步 | 290 | 12 |
| 151–190（默认隐藏） | **222 步** | **498** | **17** |

截掉的这 40 关平均要 222 步、最长近 500 步，手机上走完一关要好几分钟，中途失误还得整段重来，
「玩到一半就退出」的概率极高。先把这批收起来，保留「一关能一口气玩完」的节奏。

**想改开放数量，只改一个数字：**

```js
// src/utils/level-config.js
const OPEN_LEVELS = 150;   // 写 170 就开放 170 关，写 0 或非法值 = 全开
```

改完重新编译（`npm run build:mp-weixin`）即生效，**不需要重跑导入脚本**，也不用动
`level-data.prod.js`（那是生成物，重跑 `import-classic.js` 会整份覆盖）。

规则：

- 上限是「能算出步数的关卡总数」，当前 190 关，写超了（比如 300）自动按 190 封顶；
- 编号始终是 1..N 连续，章节按每 28 关一辑重算，最后一辑可能不满 28 关；
- 调大调小只是「截掉尾巴 / 补回尾巴」，老存档的 1..N 编号不会错位，
  被隐藏关卡的历史记录也不会被删（见 `honors.js` 的 `summarize`），调回来就自动复活。

> 实现方式：`level-data.prod.js` 里存全量 190 关（`ALL_LEVELS`），再用 `OPEN_LEVELS` 切片出
> `LEVELS` / `LEVEL_COUNT` / `CHAPTERS`。测试版不受影响，始终是 665 关全量。

## 目录说明

```
src/                    # 小程序源码（真正的代码都在这里）
minigame/               # 小游戏（canvas）源码与产物，玩法逻辑同样来自 src/utils
dist/dev/mp-weixin/     # 开发版编译产物（npm run dev:mp-weixin 生成）
dist/build/mp-weixin/   # 发布版编译产物（npm run build:mp-weixin 生成）
tools/                  # 开发期脚本，不参与打包
tools/data/              # 关卡原始数据（levels.json 100 关 + more.json 565 关）与求解报告
tools/lib/               # 关卡装配、地图求解等被脚本复用的小模块
```

小程序没有根目录下的 `app.json`，因为 `app.json` 是 uni-app 编译时生成到 `dist/*/mp-weixin/` 里的。

> **不要把项目根目录导入微信开发者工具**，根目录没有 `app.json`，工具会报
> `根目录未找到 app.json` 或 `Cannot read property 'subPackages' of undefined`。
> 要导入 `dist/dev/mp-weixin`（开发）或 `dist/build/mp-weixin`（发布）。

## 开发

```bash
npm install
npm run dev:mp-weixin        # 生产版：150 关，必须按顺序通关
npm run dev:mp-weixin:test   # 测试版：665 关，全部开放
npm run dev:mp-weixin:open   # 生产版 150 关，但全部开放（验收生产关卡用）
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
npm run build:mp-weixin         # 生产版：只含 150 关，必须按顺序通关
npm run build:mp-weixin:test    # 测试版：全量 665 关，全部开放
npm run build:mp-weixin:open    # 生产版 150 关，全部开放（真机验收用，不可上传）
node tools/set-appid.cjs
```

真机预览和上传时，在开发者工具里打开（或切换到）`dist/build/mp-weixin`——那是压缩后的发布版代码。
三次构建产物路径相同，**后构建的会覆盖前一次**，上传前确认一下当前是哪个组合
（页面顶部有没有 `TEST MODE` 角标是最直观的判断：有角标就说明关卡顺序校验是关的）。

## 配置开关

影响玩法的开关集中在 `src/utils/app-config.js`，判定入口 `isLevelLocked()`。

**数据范围**（150 关 / 665 关）和**解锁策略**（按顺序 / 全部开放）是两个独立维度，
可以自由组合，分别由 `APP_PROFILE` 和 `APP_UNLOCK` 决定：

| 组合 | 数据 | 解锁 | 用途 |
|---|---|---|---|
| `npm run build:mp-weixin` | 150 关 | 按顺序 | 正式发布 |
| `npm run build:mp-weixin:test` | 665 关 | 全部开放 | 验收全部关卡 |
| `npm run build:mp-weixin:open` | 150 关 | 全部开放 | 验收生产版关卡，不用从头推 |

不显式指定解锁策略时，默认跟随数据 profile：`prod → strict`、`test → open`。

```js
// strictUnlock 的取值优先级（见 app-config.js 注释）：
// 1. 构建时传了 --open / --strict → 以它为准
// 2. 没传 → PROFILE === 'prod'（生产锁顺序，测试全开放）
strictUnlock: UNLOCK_MODE === 'strict' ? true : UNLOCK_MODE === 'open' ? false : PROFILE === 'prod',
```

`APP_UNLOCK` 由 `vite.config.js` 的 `define` 在编译时替换成字符串常量注入代码——小程序运行时
读不到 `process.env`，所以解锁策略只能在构建期确定，切换要重新编译。
测试模式下选关页会顶出 `TEST MODE · 关卡顺序校验已关闭` 角标，所有关卡都可点；
首页「继续」按钮也会自动跳到第一个还没通关的关卡。

判定逻辑统一走 `isLevelLocked(levelId, progress.unlocked)`，选关页和对局页都用它，
所以对局页也无法通过改 URL / 分享卡片跳过未解锁关卡。

## 关键文件

- `src/utils/app-config.js` 全局配置开关（关卡解锁策略，默认值由构建 profile 决定）
- `src/utils/level-config.js` **关卡开放数量**（`OPEN_LEVELS`，改数字重新编译即生效，见「关卡规模」）
- `src/utils/game-engine.js` 游戏引擎（移动 / 推箱 / 撤销 / 重玩 / 死角检测）
- `src/utils/level-data.prod.js` 生产版数据：全量 190 关，实际开放数由 `level-config.js` 的 `OPEN_LEVELS` 决定（默认 150 关 / 6 辑）
- `src/utils/level-data.test.js` 测试版数据：**665 关 / 24 辑**，由 `import-classic.js --profile=test` 生成
- `src/utils/progress-store.js` 本地进度（`uni.setStorageSync`，key 按 profile 分开）
- `src/utils/pouch-store.js` 宗师库存与发放（每日 / 首次 S / 每 10 关，调试构建不限次）
- `src/utils/level-solutions.js` 宗师解法（离线生成，`U/D/L/R` 走法串，键是原始关号）
- `src/utils/honors.js` 荣誉称号判定
- `src/utils/sfx.js` 音效播放器（实例池、开关持久化、限流；音频文件在 `src/static/sfx/`）
- `tools/data/level-names.json` 关卡命名表（键是原始关号，两套 profile 共用，见下文「关卡命名」）
- `src/pages/{index,levels,game,honors}` 首页 / 选关 / 对局 / 称号
- `src/App.vue` 全局主题与四种棋盘贴图（`.tile-wall` / `.tile-floor` / `.tile-crate` / `.tile-goal`）

页面统一 `import { LEVELS } from '@level-data'`，这个别名在 `vite.config.js` 里按 `APP_PROFILE`
指向上面两份文件之一。没被指向的那份不会被任何模块引用，所以不会进包——这是生产包小 200KB 的原因。
每关都带 `par`、`parKind`（`exact` 最优 / `ref` 参考解 / `none` 未算出）、`boxes`、`goals`，
以及记录原始关卡号的 `sourceId`（生产版重编号后靠它回溯）。

## 开发期脚本（`tools/`，不参与打包）

```bash
node tools/full-scan.js               # 求解全部 665 关（8 线程），写 tools/data/solve-report.json
node tools/full-scan.js --resume --exact=8000   # 只重算上次失败的关卡，加大预算续跑
node tools/import-classic.js --profile=prod   # 写生产版数据（全量 190 关，重编号）
node tools/import-classic.js --profile=test   # 写测试版数据（665 关）
node tools/import-classic.js --profile=prod --dry   # 只打印统计，不写文件
node tools/verify-play.mjs            # 用真实引擎回放两份数据的全部解法
node tools/verify-play.mjs prod       # 只校验生产版
node tools/test-path.mjs             # 点击寻路自测：全部关卡抽样落点，与独立 BFS 对照
node tools/gen-level-names.js        # 生成关卡命名表（改名字只改 NAMES 数组后重跑）
node tools/gen-solutions.js          # 生成宗师解法（190 关，并行求解 + 引擎回放校验，约 70 秒）
node tools/gen-solutions.js --verify-only   # 只回放校验已有解法，不重算
node tools/gen-solutions.js --workers=4      # 内存紧张时限制并行数
node tools/uni-profile.js test build  # 带 profile 调 uni（npm script 内部就是它）
node tools/uni-profile.js prod build --open   # 生产数据 + 全部开放（同 build:mp-weixin:open）
node tools/gen-brick.cjs              # 重新生成砖墙贴图（brick-tile.png / brick-tile.txt）
node tools/gen-sfx.cjs                # 重新生成全部音效（src/static/sfx/*.wav，改音色只改合成函数）
node tools/set-appid.cjs              # 把本机 AppID 写进产物配置（见上文）

# 备用：自研随机关卡生成器（当前关卡不来自它，留作以后做原创关卡时用）
node tools/gen-99.js                  # 生成候选池 tools/pool.json 并按曲线选关
node tools/select-levels.js           # 只重挑 99 关
```

## 关卡来源

该关卡集由 Next.js 客户端渲染，HTML 里没有地图，真正的数据在
[selfboot/ai_gallery](https://github.com/selfboot/ai_gallery) 仓库：

| 文件 | 内容 |
|---|---|
| `src/app/[lang]/games/sokoban/levels.json` | 主关卡 100 关 |
| `src/app/[lang]/games/sokoban/more/more.json` | 扩展关卡 565 关 |

本地快照分别存在 `tools/data/sokoban-levels.json` 与 `tools/data/sokoban-more.json`。

该关卡集的 `more/page.js` 装配规则（`tools/lib/level-set.js` 完全照做）：

1. 两个文件合并；
2. 按地图指纹（宽高 + 行内游程编码）去重，本批数据没有重复，合并后 **665 关**；
3. 按面积升序排，面积相同再按目标点数量升序。

**分页是窗口算出来的**，不是固定的：

```js
itemsPerRow  = Math.floor((width - 40) / 200);        // 桌面端按宽度
rowsPerPage  = Math.max(2, Math.floor((innerHeight - 200) / 180));
itemsPerPage = itemsPerRow * rowsPerPage;
```

在 7 列 × 4 行的窗口下就是每页 28 关，665 关正好 24 页 —— 导入脚本按 `PER_PAGE = 28` 切，
第 N 辑 = 第 (N-1)×28+1 ~ N×28 关。换一个窗口尺寸，该关卡集会重新分页，本项目的分辑不会跟着变。

单元格编码换算（该关卡集整数 → 本项目字符画）：

| 该关卡集 | 含义 | 本项目 |
|---|---|---|
| 0 | 地图外空白 | `~`（不可通行、渲染留空，保留不规则轮廓） |
| 1 | 墙 | `#` |
| 2 | 地板 | 空格 |
| 3 | 目标点 | `.` |
| 4 | 箱子 | `$` |
| 5 | 箱子在目标点 | `*` |
| 6 | 玩家 | `@` |
| 7 | 玩家在目标点 | `+` |

### 步数是怎么来的（`par` / `parKind`）

求解器在 `tools/lib/map-solver.js`，状态 = 玩家位置 + 箱子集合，代价 = 移动步数，
启发式是「每个目标点到最近箱子的曼哈顿距离之和」（可采纳下界），所以 `weight = 1` 时结果最优。

求解流程如下（左侧是主循环，右侧是判胜后的出解与校验）：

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

图中每个框对应的代码行号见 [`docs/par-solve-flow.md`](./docs/par-solve-flow.md)，
不方便渲染 Mermaid 的地方可以用静态图 [`docs/par-solve-flow.svg`](./docs/par-solve-flow.svg)。

| parKind | 含义 | 关卡数 |
|---|---|---|
| `exact` | 标准 A\* 求出，**保证是最优步数** | 176 |
| `ref` | 标准 A\* 算不动，用加权 A\*（`weight = 4`）找到的一条可行解，**参考值，可能比最优长** | 14 |
| `none` | 算不出来，`par = 0`，界面显示 `—`，不评级 | 475 |

665 关里能算出步数的有 190 关，集中在前 7 辑：前 6 辑几乎全部算出，第 7 辑还有 6 关。
从第 8 辑开始箱子数普遍在 10~300 个，每辑只剩零星几关（小面积或箱子少的）能在预算内求出——
移动步数最优的状态空间根本穷举不完。这是「按该关卡模板导入」的必然结果，不是求解器写错了：
同规模的经典 Sokoban 谜题，业界也普遍只算「推箱次数最优」而不是「移动步数最优」。

所以产品上做了区分：`exact` 显示「最优 N 步」并按步数评 S/A/B；`ref` 显示「参考 N 步」；
`none` 只显示「N 箱」，通关弹窗评级显示 `—`。玩家仍然能正常通关、记录最佳步数。

导入流程：

1. `node tools/full-scan.js --workers=16` 多线程求解（16 核机器约 12 分钟），结果写 `tools/data/solve-report.json`；
   想给算不出的关卡加时，用 `--resume --max-boxes=8 --exact=30000`（只重跑箱数 ≤ 8 的失败关），
   或 `--only=319,400` 精确点名补跑某几关；
2. `node tools/import-classic.js --profile=prod` / `--profile=test` 读报告 + 原始数据，
   转字符画、按 28 关一辑切分，分别写 `level-data.prod.js` / `level-data.test.js`；
   生产版在这一步过滤掉 `parKind = none` 的关卡并重新编号（开放多少关由 `level-config.js` 决定）；
3. `node tools/verify-play.mjs` 用**真实游戏引擎**回放每条解法，确认能通关且步数等于 `par`。

### 关卡命名

名字存在 `tools/data/level-names.json`，结构是 `{ 原始关号: '名字' }`。**键用原始关号而不是
生产版关号**：生产版把可算出步数的 150 关重编号成 1..150，同一个数字在两套环境里指向不同地图，只有原始
关号是稳定标识——用做键，同一张地图在生产版和测试版里名字才会一致。

名字由 `tools/gen-level-names.js` 里的 `NAMES` 数组生成，改名字只改那个数组再重跑：

```bash
node tools/gen-level-names.js         # 校验并写 level-names.json
node tools/gen-level-names.js --dry   # 只校验打印
node tools/import-classic.js --profile=prod   # 重新生成数据才会生效
node tools/import-classic.js --profile=test
```

脚本会强制校验三条规则，不合格直接退出（避免悄悄写进坏数据）：

1. **2~4 个汉字**——选关卡片是单行 `nowrap`，27rpx 字号，超过 4 字会被裁掉；
2. **全局不重复**——重名会让「继续 / 第 N 关」这类入口指代不清；
3. **数量与生产关卡数一致**——避免漏写或错位。

命名风格按辑分层：第 1 辑是「方寸 / 窄门 / 小院」这类方寸小景，中段变成「回廊 / 田字 /
九宫」的结构意象，第 6、7 辑进入大地图后转向「野 / 原 / 滩 / 围垣 / 界外」。少数关卡用
「数字 + 量词」呼应箱子数量（八阵、九宫、十二环、十七仓），既是提示也是记忆点。

测试版后 475 关没有命名，`import-classic.js` 会回退成地图尺寸（如 `12×10`）——
这些关卡在生产版里不存在，玩家看不到。

## 视觉风格（经典 Sokoban 复古风）

风格：深色底板 + 红砖墙 + 青灰石板地
+ 木质橙边箱子 + 白圈目标点 + 中文标签配等宽数字的 HUD + 灰色方块按键。

- 砖墙纹理由仓库内 `tools/gen-brick.cjs` 生成（64×64 PNG，两行错缝砖），base64 内联进
  `App.vue` 的 `.tile-wall`，每格平铺一次，所以整面墙的砖缝天然连续，不依赖任何图片资源。
  想换砖色：改脚本里的 RGB 再 `node tools/gen-brick.cjs`，把 `tools/brick-tile.txt` 的
  base64 回填到 `.tile-wall` 即可。
- 石板地、木箱、目标圈都是纯 CSS（渐变 + 内阴影），跟着格子上限自动缩放，任意分辨率都清晰。
- 小人是一张透明底贴图 `src/static/player.png`（160×160，23KB），由
  `tools/prepare-player-sprite.cjs` 从角色原图生成。处理顺序：**先按「四边连通白」
  flood fill 抠白底**（图生图服务即使传了 `background=transparent` 也常常返回白底不透明图，
  不处理贴到棋盘上就是个白方块；只删与边缘连通的白，衣服和帽子高光被描边隔开不会被误删），
  再裁到 alpha 包围盒、边缘腐蚀 1px 去毛边，最后等比缩放进正方形画布并底部对齐。
- 角色是**全身 Q 版**（头身比约 1:1.6，脚贴格子下沿）。换图只需重跑一次脚本，不用碰样式：
  `node tools/prepare-player-sprite.cjs <原图.png> [--size=160] [--fade=0] [--white=232]`。
  `--fade` 是底部 alpha 渐隐比例，全身像用 `0`，半身像用 `0.12` 把硬切边淡出去。

## 微信小游戏（canvas 版，`minigame/`）

**小游戏端**：没有 WXML / WXSS / uni 运行时，四屏全部用 canvas 2D 手绘，
状态栏以下自己画一条导航栏。玩法、存档、称号、宗师、音效全部复用 `src/utils`，一行都没重写。

### 构建与预览

```bash
node minigame/build.cjs            # 开发包：生产 150 关 + 严格解锁
node minigame/build.cjs --open     # 生产 150 关 + 全部开放（验收关卡，页头会顶出 TEST MODE 角标）
node minigame/build.cjs --test     # 全量 665 关 + 全部开放（等于小程序的 build:mp-weixin:test）
node minigame/build.cjs --minify   # 发布包
```

`package.json` 里有对应的 `build:game` / `build:game:open` / `build:game:test` / `build:game:min`，
和 `build:mp-weixin*` 那组保持同一套命名习惯。

三个组合产物路径相同（都是 `minigame/bundle.js`），**后构建的覆盖前一次**，
构建日志第一行会打印 `profile=... unlock=...`，上传前对一眼。

**任何启动方式的第一步都是先构建。** `game.js` 只有一行 `require('./bundle.js')`，而 `bundle.js` / `audio/` / `images/`
都不入库；改了 `minigame/src/` 或 `src/utils/` 之后要重新跑一次构建，小游戏端没有热更新。

#### 方式一：微信开发者工具（真机预览、上传走这条）

1. `npm run build:game`
2. 开发者工具 → 导入项目 → 目录选 **`minigame/` 本身**（`game.json` 和 `compileType: game` 都在这一层，别选 `minigame/src`）
3. AppID 填你的小游戏 AppID —— `project.config.json` 里 `appid` 目前是空串，不填工具会拦下来
4. 点「编译」

#### 方式二：浏览器直接看（不装工具，改完刷新即可）

```bash
cd minigame && python -m http.server 8123
# 浏览器打开 http://127.0.0.1:8123/web/index.html
```

`web/index.html` 是一层 `wx` 桩：`createCanvas` / `getWindowInfo` / 存储 / touch 事件都按小游戏的行为模拟，
同一份 `bundle.js` 直接在 Chrome 里跑。`?scene=play&level=3&unlocked=10` 可以直达某一屏。

必须走 http，不能双击用 `file://` 打开 —— `bundle.js`、`audio/`、`images/` 的相对路径会被浏览器拦下。

三个产物都是构建生成、且已被 `.gitignore` 忽略，来源是：

- `bundle.js`：esbuild 把 `src/main.js` 打成 CommonJS 单文件，`@level-data` alias 按 profile 指向 prod / test；
- `audio/`：从 `src/static/sfx` 原样拷（不手工改，保证两端音色一致）；
- `images/`：`player.png` 和 `tile-wall.png` 都从 `src/static` 拷，加载完成前 `draw.js` 会退回矢量/手绘画法。
  `tile-wall.png` 是从 `App.vue` 里 `.tile-wall` 的 base64 原样解出来的 64×64 位图 ——
  砖墙必须和棋盘共用同一张图：手绘复刻的错缝位置和缝宽总差一点，两端一对比就能看出来。

### 滚动与出帧

小程序的整页滚动是 WebView 自己的能力，跑在合成线程上，和 JS 无关；小游戏没有滚动容器，
首页 / 选关 / 称号墙各自维护 `scrollY`，在 canvas 上自己画。这块要复刻「跟手 + 松手还会滑一段」，
只靠 `scrollY -= dy` 是不够的，所以：

- **按需出帧**（`src/main.js`）：`app.needsFrame()` 为真才画 —— 有脏标记、有浮动提示、
  或当前场景 `isAnimating()`（惯性、落点闪烁）时连续出帧，其余时候一帧都不画，
  另有 250ms 兜底帧防止漏标脏。**这里不要再加「每帧只画一次以上」的节流**：
  曾经写成 `now - last > 24`，本意省电，实际因为 rAF 间隔 16.7ms 小于 24，
  直接变成每两帧画一次 = 30fps，滚动看着就是一格一格跳（浏览器实测 31 帧/秒）。
- **惯性滑行**（`src/fling.js`）：拖动时按真实时间采样速度，抬手超过阈值就继续滑，
  按时间常数指数衰减，撞到上下边界立刻收手。三个列表页都用 `...createFling()` 展开，
  场景只要在 `onDrag` 里调 `trackFling(dy)`、`draw` 开头调 `stepFling()` 就行。
- **视口裁剪 + 测量缓存**（`src/draw.js`）：选关页整页展开有 200 张卡、称号墙 100 多张，
  滚动时只画视口内（留 240 余量）的那些；`measure()` 和 `wrapLines()` 都带缓存，
  同一段文案不会每帧重新逐字试宽（原来称号墙一帧 900 多次 `measureText`）。

改完的效果（浏览器同尺寸实测）：拖动时 59 帧/秒，静止时 4 帧/秒（只有兜底帧），
单帧耗时在 4 倍 CPU 降速下从 4~8ms 降到 1.4~2.4ms。


