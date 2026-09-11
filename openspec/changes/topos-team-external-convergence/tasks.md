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
      注入，改由 `.turnState[data-turn-state='…']` 挑（`rules/frontend-theming.md` 方式 B）。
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
      `rules/ux-design-principles.md` §2.3 也写着颜色留给状态、不同时表达身份。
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
