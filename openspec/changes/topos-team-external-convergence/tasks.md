# 任务：团队成员与外部 Agent 的调度合流

## UX 初稿与 spec

- [x] **UX 初稿已就绪**：`assets/ux-team-transcript-v1.html` / `.png`
      （屏幕编号 T-1 ～ T-6，v1，2026-09-10，状态 **已确认**，2026-09-10 由用户确认）。
      基线是 `topos-external-agent/assets/ux-transcript-ia-v2`（已确认），三档密度、
      不折叠、Motion 参数与状态词一字不改。
- [x] **裁决已写进 spec**：`design.md` 的「UX：同一段转录里有多个执行者时，身份怎么表达」
      一节（D8 身份写在段头 / D9 状态判据只有一处）。
- [x] **一次改稿已记录**：v1 头一版给每位成员配了一条通体色带，被
      `tokens.css`「语义色调只给图标、标记与细边用」与 v2「轮次去掉边框、彩带与内边距」
      两条既有裁决同时否掉；改为段头四格 + 既有执行者卡边界。**旧方案没有留在文档里。**
- [x] **用户已确认这一版**（2026-09-10）。此前这一行写的是「未决」——它现在被划掉是因为
      用户明说了确认，不是因为图画完了：**「初稿已生成」永远不等于「用户已确认」。**

## 实现与对照验收

- [x] 实时那一路：成员任务的展示帧不再被 `states(host)` 那道闸丢掉
      （`topos-host/src/external-conversation.ts`）。
- [x] 成员名随任务存下并一路带到界面
      （`plugin-external-agent/src/task-types.ts` · `task-manager.ts` →
      `topos-host/src/member-external-delegate.ts` · `external-agent-runtime.ts` →
      `topos-app` 的 `ExternalExecutionLookup`）。
- [x] 段头四格 + `data-turn-owner` / `data-member-turn` / `data-turn-state`
      （`topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx` 的 `TurnHead`）。
- [x] 主 Agent 与外部 Agent 共用同一枚状态胶囊，缺省档不摆。

## 那份样式表解除避让之后补的四件（2026-09-10）

- [x] **状态胶囊改名**：`.externalState` → `.turnState`，胶囊上的钩子 `data-external-status`
      → `data-turn-state`（与段根同名同值）。**两边一起换，没留半边**：旧名字在
      `@topos/app` 的 `src/` 与 `test/` 里零命中（守门用例
      `test/features/conversation/ui/transcript/turn-state-style.test.ts`）。
      同一轮里 `.status` 改名 `.via`——状态合流之后那一格摆的是产品名，
      名字跟着职责走；顺带去掉它那条对行内元素无效的 `min-height`。
      **与初稿的一处偏差（如实记）**：`ux-team-transcript-v1.html` 的机检把手表把
      `data-external-status` 列为「已有属性，不动」。实现改了它，因为**这枚胶囊现在两边
      共用**，名字只说一边会把读代码的人引去找一套不存在的主 Agent 分支；判据仍是同一个
      （段根与胶囊同名同值）。初稿正文未改。
- [x] **八档色从组件搬回样式表**：删掉 `TURN_TONES` 与 `style={{ '--tone': … }}` 的内联
      注入，改由 `.turnState[data-turn-state='…']` 挑（`control/rules/frontend-theming.md` 方式 B）。
      **判据仍然只有一处**：`turnStateOf` 算出闭集值 → 写进段根与胶囊 → 样式表按它挑色，
      组件那边一个字都不再判。`needs-input` 的琥珀是**新增的一条**（旧样式表里只有
      running / completed / failed 三条），八档一档不少，由用例按 `TURN_LABELS` 的键穷举。
- [x] **删掉三条死代码**：`.status[data-assistant-status='running'|'queued'|'needs-input'|'error']`
      那三条相位着色规则。**先核实再删**：全仓（`src` + `test`）没有任何一处再写出
      `data-assistant-status` 这个属性——`data-assistant-status-line` 是另一个属性，
      属性选择器 `[data-assistant-status='…']` 匹配不到它。用例钉住"没有生产者"。
- [x] **缩进层级**：成员段整段缩进一级（`margin-inline-start: min(38px, 10%)`），
      团长段与直接 `@` 段都留在外层。一级 = 头像画布 28px + 段头间距 10px，
      成员段的头像因此正对团长的名字；`min()` 的第二段保证窄列里缩进不吃正文。
      **一点颜色都没花**：不是色带、不是左边框、不是底色——用户明确否过左侧彩带，
      `control/rules/ux-design-principles.md` §2.3 也写着颜色留给状态、不同时表达身份。
- [x] **第五件，顺带补的，理由说清楚、用户可以否**：`.externalTurn` 此前只有 `background` 一条，
      底色从正文左边缘平铺到列的右端、字贴着边、四角是直角——加上缩进之后这块底色的
      左边缘被推出来，那道直角就更明显。补了 `border-radius: var(--radius-card)` 与
      `padding: var(--card-padding-compact) 14px`，让它真的是一张卡（已确认初稿里那张
      成员卡就是圆角 + 内边距）。**没有加边框**：初稿那张卡有一条 1px 中性描边，实现
      没有跟——用户对轮次加边框这件事有过明确否定，这一条留给用户定。
- [x] **实测（无头 Chrome + 静态夹具，非实机验收）**：数字与截图见下面「缩进实测」一节。
- [x] `@topos/app` 全量用例、`tsconfig.build.json` 类型检查、`eslint src test --max-warnings=0`
      三样全绿（`@topos/app` 由 vite 直接吃 src，不需要 build；本轮没有改到别的包）。
- [ ] **对照验收仍未做**：用户已确认初稿，但**初稿与实现的逐项比对没有做**——要在真实
      宿主里跑出一轮成员并行的会话，按 T-1 ～ T-6 逐屏比对并留「实现验收」截图（亮 / 暗 /
      窄窗三档、多成员并行、成员失败与已停止两态）。**下面那张表里的数字是静态夹具量的，
      不是实机验收**，两者不能互相冒充。

### 缩进实测（静态夹具 + 无头 Chrome）

夹具把真实的 `tokens.css` 与 `app-transcript.module.css` 拼成一页
（生成器 `assets/nest-indent-probe.mjs`，**颜色零字面量**），量到的是：

| 列宽（`.list` 内容宽） | 团长段 left | 成员段 left | 缩进       | 说明                   |
| ---------------------- | ----------- | ----------- | ---------- | ---------------------- |
| 842px（880 列，宽窗）  | 58.0        | 96.0        | **38.0px** | `min()` 取 38px 那一段 |
| 764px（1000 视口）     | 49.0        | 87.0        | **38.0px** | 同上                   |
| 284px（400 列，窄窗）  | 58.0        | 86.4        | **28.4px** | 退让到 10%，正好一成   |
| 204px（320 列，极窄）  | 58.0        | 78.4        | **20.4px** | 同上                   |

同一次测量证明**颜色确实由样式表解析出来**（组件已不再注色）：亮色
`awaiting-member` / `running` = `rgb(15, 93, 189)`、`needs-input` = `rgb(174, 97, 9)`、
`completed` = `rgb(27, 126, 80)`；暗色同三档 = `rgb(110, 172, 247)` / `rgb(247, 182, 69)` /
`rgb(89, 207, 148)`——**亮暗两档各解析出一套**，且 `settled` 那一轮胶囊节点不存在。

截图：`assets/probe-nest-indent-light-v1.png` / `assets/probe-nest-indent-dark-v1.png`。
**这是样式表实测，不是实机验收截图，也不是 UX 初稿**，三者不许互相冒充。

### 变异检验（各改坏一处 → 记红了几条 → SHA-256 逐字节还原）

| 变异                                                                  | 红了几条 |
| --------------------------------------------------------------------- | -------- |
| ① 改名只改一半（样式表回到 `.externalState`，组件仍写新名）           | **3 条** |
| ② 胶囊色搬回 TSX（`TURN_TONES` + 内联 `--tone`，删掉八条色规则）      | **2 条** |
| ③ 缩进层级整块删掉                                                    | **2 条** |
| ④ 缩进换成左侧彩带（`border-left: 3px solid hsl(var(--tone-blue))`）  | **3 条** |
| ⑤ 三条死规则加回来（`.status[data-assistant-status='running']` 那条） | **1 条** |

五处均按 SHA-256 逐字节还原（`AppTranscript.tsx` = `5677ebfb…c289`，
`app-transcript.module.css` = `65278e17…b6ca`）。

## 已知口子

- ~~**缩进层级没进实现**~~ **已做**（2026-09-10，避让解除之后）：实测数字见上一节。
- **历史回放里成员段仍会沉到转录末尾**：`transcript-rows.ts` 的 `insertRow` 按运行标识
  回插，而团长整条历史共用一个回放运行标识。本轮只修了实时那一路。
- ~~`.status[data-assistant-status=...]` 三条相位着色规则成了死代码~~ **已删**
  （2026-09-10）：核实过没有生产者，且补了守门用例。
- **缩进只守得住"规则在不在"**：几何量在 jsdom 里量不到（不做布局），像素数字来自静态
  夹具的无头 Chrome 实测，写在上一节里。**这不是用例**——夹具改了、样式表改了，没有任何
  一处会自动红。

## 补裁二的落地（2026-09-10 晚，D10 ～ D14）

用户实测原话：「应该把图 2 的信息渲染到图 1 所在的卡片内，而不是渲染两份，而且图 2
有 padding 导致 UX 错乱。」初稿 `assets/ux-team-member-merge-v1.*`（**已确认**，2026-09-10）。

- [x] **吸附那一层是纯函数**：`model/transcript/member-turns.ts` 的 `splitMemberTurns`
      ——输入是块序列与任务表，输出是「摘剩的块 + 成员名 → 执行流 + 有主的工作项」。
      判据是**有没有落点**（名册上有没有这位成员），不是"是不是历史回放"：成员的身份
      三帧不落盘、执行帧落盘，回放时名册卡不在场而执行段照样回来，那时它退回顶层
      自己画（D14）。
- [x] **画法只有一套**：名册卡里那条导轨的行由 `AppTranscript` 的 `groupNode` 把
      `assistantSurface` 递进去（`renderTrail`），与转录里那一段逐像素相同。**递函数
      而不是让 `TeamBoard` 自己 import**——那会绕成 `AppTranscript → TeamBoard →
AppTranscript` 的环。
- [x] **成员卡拆成自己的文件**（`TeamMemberCard.tsx`）：四档密度（身份 / 领的是什么活 /
      动作导轨 / 结论），`TeamBoard.tsx` 只剩板级逻辑，两份都在 500 行以内。
- [x] **名册竖排全宽**（`team-board.module.css` 的 `.roster`：grid → flex column）。
- [x] **留言区的判据反过来**（D13）：只画**不属于名册里任何一位**的主题。有主的工作项
      按**整条转录**数（`ownedWorkItems`），不按某一张卡——一次会话可以派好几拨人，
      只按本卡的名册判，第二张卡会把第一拨人的主题当成无主的画出来，而主题就是工作项
      标识，屏幕上一个字符都不该有。
- [x] **`.assistant[data-turn-owner='member']` 那条缩进规则连同 `--turn-nest-step` 一起删掉**
      ——成员不再单独成段，它没有作用对象了。`external` 与团长段一格未动。
- [x] **实机渲染验收**（不是初稿，也不是静态夹具）：新增 `gallery/team-board-preview.*`，
      走的是 app 里那个 `TranscriptPane`。亮暗两张截图
      `assets/impl-team-member-merge-light.png` / `…-dark.png`。

### 实机截图当场揪出来的三处（初稿与用例都没拦住）

| 症状                                         | 根因                                                             | 处置                                   |
| -------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------- |
| 跑砸那张卡上同一段字出现两遍                 | `member.status` 只带状态与原因、不带结论，`preview` 仍是任务原文 | `bodyOf` 第一条闸：与标题同文就不摆    |
| 卡头吐出 `local-claude-code` / `local-codex` | 专家表认不出就原样返回标识，而本机那一档的标识长这样             | 认不出 + 本机执行 → 那一格整格不摆     |
| 导轨与结论一样大，三档密度只剩两档           | 导轨的行是转录里原样搬来的，字号跟着那边                         | `.trail` 就地把两档字号 token 各降一档 |

**这三处在 jsdom 用例里一条都红不了**（前两条是"多摆了一段文字"，第三条是字号）——
实机截图是它们唯一的出口。这也是这一轮为什么要留下 gallery 那一页。

### 已知口子（如实记）

- **同一位成员被派两拨时整体退回顶层**：吸附的键只有成员名（任务表答不出工作项标识），
  两张卡会各画一遍同一条流并串台。分不出就不吸——要让多拨也进卡，得让 `ExternalTaskView`
  带上工作项标识。
- **成员那一轮的用量读数与执行详情抽屉没有入口了**：`externalTurnActions` 只在顶层段的
  脚注里调用，而 `ExternalTasks` 又按 `delivery !== 'conversation'` 把成员任务排除在外，
  于是 `ExternalTaskDetails` 对成员任务全产品无入口。同段丢掉的还有那一段的耗时、收场
  时刻与复制按钮。补入口是另一件事，本轮没做（独立评审点名）。

- **状态词仍是两套**：成员卡走 `processState`（「运行中」/「已完成」/「失败」），
  转录段头走 `TURN_LABELS`（「执行中」/「已完成」/「执行失败」）。合并之后同一位成员
  一屏只出现一处，不再自相矛盾；**但产品里仍有两份词表**，并成一份要动 `processState`
  的全部调用点（工具行、任务卡、活动浮坞），不在这一轮里。胶囊的**形状**已经对齐
  （圆点 + 文字 + 色）。
- **初稿画的「同类相邻动作并成一行」没有落地**（`执行命令 a · b · c`）：它要改
  `ProcessCard`，而那是 `@` 那条路共用的组件，改动面与风险都超出这一轮。导轨因此是
  一行一条。
- **产物这一条此前写错了，已订正并修掉**。原文写着「实时那一路不受影响（产物行跟着
  执行流进了导轨）」——**恰恰相反**：产物行从来不是 `assistantSurface` 画的，是段尾那个
  棚子画的；成员段被摘掉之后它不再成段，而导轨这一路又把产物行 `continue` 掉了，于是
  两条路都不画，成员产出的每个文件在屏幕上凭空消失且无人报错（独立评审实测）。
  现在导轨那一路显式画产物（`shelfless`），并由「成员产出的文件画在导轨里」钉住。
  **仍然留着的口子**：历史回放那一路的产物按块查（`artifactRowsByBlockOf`），而被吸走的
  块不在顶层，那一路的历史产物仍不出现。
- **名册竖排、导轨限高滚动这两条在 jsdom 里测不到**（不做布局）。样式规则本身由
  `turn-state-style.test.ts` 那类源码审计守着一部分，几何量只有实机截图说得出。

### 变异检验（各改坏一处 → 跑用例 → 记红了几条 → SHA-256 逐字节还原）

| 变异                                                            | 红了几条 |
| --------------------------------------------------------------- | -------- |
| ① 吸附无视落点（`anchored.names.has` 恒真，名册卡不在场也吸走） | **5 条** |
| ② 吸附整个不做（任务表传 `undefined`，两份都留着）              | **5 条** |
| ③ 正文不再躲开标题（跑砸那张卡把任务原文再摆一遍）              | **1 条** |
| ④ 认不出的专家标识照吐（`local-claude-code` 上屏）              | **1 条** |
| ⑤ 留言区判据翻回去（成员结论在两处各画一份）                    | **8 条** |
| ⑥ 有主的工作项只数本卡那几位（另一拨人的工作项标识上屏）        | **3 条** |
| ⑦ 导轨不再降一档密度（`.trail` 那两行字号 token 重定义删掉）    | **1 条** |

七处均按 SHA-256 逐字节还原。**③④⑦ 的两个文件在那之后又过了一遍 prettier**，因此
这里记的是最终那一版的指纹（`TeamMemberCard.tsx` = `85e9f3de…fb30`、
`team-board.module.css` = `ae7abda5…9e90`，格式化之后原样复验过一轮，红的条数一条不差）；
其余三份没被格式化碰过，指纹即当轮那一版（`AppTranscript.tsx` = `9d831661…bf0a`、
`TeamBoard.tsx` = `7c10647b…08df`、`member-turns.ts` = `8c9b6bc9…0bdf`）。

**③④⑦ 第一轮全是 0 条**——它们正是实机截图揪出来的那三处，当时一条用例都没守。
按纪律把断言补到有区分力的那一层，而不是放宽它：③④ 落在 `team-member-merge.test.tsx`
的两条新用例上（判据是节点在不在 / 文本里有没有那个内部标识，一个文案都不断），
⑦ 落在新的 `team-card-density.test.ts` 上——jsdom 不解析 CSS 模块，字号在 DOM 上量不到，
所以判据挪到**规则在不在**这一层（与 `turn-state-style.test.ts` 同一口径），
几何观感仍由实机截图说。
