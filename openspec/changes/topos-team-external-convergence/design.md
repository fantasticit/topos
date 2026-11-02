# 设计：团队成员与外部 Agent 的调度合流

## 上下文

用户实测里的一句话：「单独 @ 外部 agent 可以看到明确的消息和使用轨迹，但是 team 里看不到，
这里 team 里也要统一，也要能看到，**调度方式要和 external-agent 实现一致，不要写两套逻辑**。」

### 两套此刻各是什么

|               | `@topos/plugin-external-agent`                                                   | `@topos/plugin-team`（成员）                                                           |
| ------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 调度          | `ExternalManager.executor`（`WorkExecutor`），工作项 `assignee.kind='extension'` | `createMemberStarter`（另一个 `WorkExecutor`），`assignee.extKind='topos.team.member'` |
| 记账          | 每次派活一个 `ExternalTask`：turns、usage、logs、git diff、可取消可恢复          | 只有一句 `member.progress` 的 note + 最终 `summary`                                    |
| 展示          | 执行卡 + 执行详情弹窗（消息增量、用量、日志、文件差异）                          | 团队黑板卡上一行任务标题                                                               |
| 与 CLI 的接线 | `ProviderAdapter`（stdin 交付、分片解析、进程树）                                | **同一份**（本仓 `member-external-delegate.ts` 已经改成调它）                          |

**执行层已经统一了**（本分支第一个提交）：team 的成员不再自建 argv 与流式读者，改调
external-agent 的 provider。剩下没统一的是**任务层**——谁记账、谁展示。

### 为什么现在能合

`task-manager.ts` 早就把 external 的执行做成了**工作项执行体**：

```
public readonly executor: WorkExecutor = { start, cancel }   // assignee.kind === 'extension'
```

也就是说两者本来就是同一个机制（`@topos/plugin-work` 的 dispatch）的两个实例，
并列在同一张执行体注册表里。合流不需要新造调度，只需要让 team 的成员把**执行那一段**
交给 external 的任务，而不是自己跑一遍 provider。

## 裁决

### D1. team 的成员执行体不消失，它交出去的是「跑 CLI」这一段

保留 `topos.team.member` 这一支执行体。它继续负责四件 team 独有的事：

1. **谁领这件活**（成员名 → Agent 档案 → 授权档位）；
2. **结论上黑板**（`postToBoard`），这是团长唤醒后取结论的唯一通道；
3. **唤醒团长**（`memberAwareClaim` 的名册票据）；
4. **工作项落终态**（`ticket.settle` → 宿主的 `settleMember`）。

**不把成员项的 `assignee` 直接换成 `extension`**：那样成员项就从"某某领的活"变成"某个外部
任务的一条指令"，team 手上再没有一个可以挂黑板与名册的对象，上面四条全部落空。

### D2. 跑 CLI 那一段改成 `manager.dispatch` + `manager.wait`

`member-external-delegate.ts` 现在直接调 `ProviderAdapter.run`。改成：

```
const task = await manager.dispatch({ profile, text, project, ownerSessionId, sessionId, workspaceId }, authorize)
const settled = await manager.wait(task.id, ownerSessionId, ticket.signal)
```

换来的正是用户要的那一半：turns、usage、logs、git diff、执行卡与详情弹窗**一份都不用重写**，
它们本来就是围绕 `ExternalTask` 长的。

### D3. 授权那一格照传，不许自动放行

`AuthorizeTask` 是 external 那条路上"用户点了同意"的闸。团队派活的授权来源不同——用户
组建团队、给成员配 Agent 与档位时就已经授权过一次，而**派活的是团长（一个模型）**。

因此这一格由**宿主装配点**决定，与它给 `@` 那条路的实现同源；team 插件自己不造一个
恒真的回调。少了这条，一个模型就能让本机命令行跑任意目录，而屏幕上不会有任何一处说得出来。

### D4. 结论从 external 的消息流回收，不另开通道

`ExternalTurnSummary.text` 是**指令**不是回复；最终回复走 `ProviderEvent` → `notify`。
宿主装配时已经有 `notify` 出口（`external-agent-runtime.ts` 的 presentation），
合流时在同一处旁路收集这条 task 的文本，交回 team 用于上黑板。

**不让 team 直接订阅 provider**：那就是第二套接线，与本次要消灭的东西同形。

### D5. 中止两条路合成一条

team 的成员中止走会话级名册（`ticket.signal`）；external 的取消走 `manager.cancel`。
合流后：名册信号一到就调 `manager.cancel`，由它去掐进程树——**进程的主人只有一个**。

## 已知口子（如实记）

- 团队里并发多位成员时，每位各起一个 `ExternalTask`，容器工作项因此会多出几条。
  它们是真实存在的执行单位，但团队看板要不要展开它们，本 change 不裁。
- `member-external-delegate.ts` 在 D2 落地后只剩"档位与目录的翻译"，它是否并进
  `manager.dispatch` 的入参构造，留到实现时按行数决定。

## 补裁（实测之后）

完整取证见同目录的 `diagnosis-team-dispatch.md`。落地之后实测出两条，原裁决各差一格：

### D6. 成员任务带 `origin: 'member'`，只做收窄

D2 让成员那一段走 `manager.dispatch`，但没说这条任务在**派活方的对话面**上算什么。
默认答案是「算一条 @ 出来的外部任务」，于是两件坏事同时发生：

- 结论落进团长的收件箱，被 `deliverExternalInbox` 读空并删掉（`finish()` 里写收件箱与
  `resultReady` 之间没有任何人替成员留一份）——**确定顺序，不是竞态**；
- 团长手上的 `external_agent_cancel` 够得着它，实测两次在任务起跑 5 秒与 18 秒后
  把自己派出去的人停掉了。

因此任务上加一格 `origin`。它**只收窄不放行**：不进派活方的对话收件箱、不接受按任务标识
发起的外部 Agent 工具动作。授权、档位、指纹一格未动。

### D4 修正：结论从任务的结果 blob 取，不从收件箱取

D4 原文说「在 `notify` 那一处旁路收集」，实现落成了「`wait` 之后读收件箱」——
而收件箱属于 `@` 那条路，团长的每一步都会把它读空。改成读 `settled.result`：
那是 `finish()` 写收件箱时用的**同一份字节**，不另开流，也不再与任何人抢。

### D7. 失败说明的分工：执行方答「发生了什么·为什么」，团队答「下一步」

两边各写一遍的实测后果：一段话里「重新指派」出现三次，中间夹着一个由两处各收一次尾
拼出来的「。。」，整段还被无条件套进括号——而跑砸时它是这一轮唯一的产出。
`plugin-team/src/member-failure.ts` 是这段话唯一的拼接处。

## UX：同一段转录里有多个执行者时，身份怎么表达

> 用户原话：「同样是调用 Claude Code agent，team 和外部 agent 的 UX 差距太大了，
> **外部 agent 的 UX 更好、更清晰**，请重新设计 team 的 UX。」
>
> 初稿（**T-1 ～ T-6，v1，2026-09-10，状态：已确认**，2026-09-10 由用户确认）：
> `assets/ux-team-transcript-v1.html` / `assets/ux-team-transcript-v1.png`。
> 基线是 `topos-external-agent/assets/ux-transcript-ia-v2`（**已确认**）：三档密度、不折叠、
> Motion 只用在「点一条动作看它的证据」上。v2 覆盖的是**一段转录里只有一个执行者**那一格，
> 这一份补的是它没画的另一格。三档密度、动画参数、状态词一个字不改。

![团队转录：多执行者身份 v1](assets/ux-team-transcript-v1.png)

### 差在哪：四条缺口，全部建立在 `~/.topos` 的字节上

取证路径可自行复核（只读）。

**① 身份段：数据在，画没画出来。** 成员任务在
`~/.topos/topos.external-agent/users/k-local/tasks/*.json` 里逐条带着
`profile.name="Claude Code"`、`directory.project`（实测 `/Users/zhaoxu/Documents/code`，
与 `@` 那条路的工作区根**不同**）、`access.level`、`origin`——四样全在。屏幕上一样都没有。

**② 成员的执行过程实时一帧都不上屏——这是根因。**
团长会话 `~/.topos/users/local/workspaces/custw/sessions/47161a2a-…/events-00000.jsonl`
共 **9839** 条，其中 **9195** 条是 `topos.external-agent.frame`（4 条成员任务分别 3156 /
2994 / 2903 / 142 条）——成员的思考与命令**已经落盘**。
而 `external-conversation.ts` 的 `emitConversationFrame` 第一句是
`states(host).get(task.ownerSessionId)`，那张表**只有 `routeConversationInput` 一个写入点**
（`external-conversation.ts:94`），它要求 `parseAgentAddress(input.text) !== undefined`
——即**用户在这条会话里亲手打了 `@某位外部 Agent`**。团队派活从不走那条路，于是
成员的每一帧当场被丢掉。

同一条日志里 `work.injected` 走的是 `emitWork` 那条**不带这道闸**的出口
（`external-agent-runtime.ts` 的 `emitWork` 直接 `host.emitFrame`），30 条全都上了屏。
**用户看得见「任务列表」、看不见思考，正是这道闸的形状**——这不是"投影里没有这个信息"，
是"有而没画"。

**③ 团长的协调动作与成员的执行动作分不开。**
重开会话时 `history-replay.ts` 会把那 9195 帧放回来（`projectConversationReplay`），
届时它们只说得出 `agent: "Claude Code"`——**没有成员名、没有工作项、没有目录**。
而 `transcript-rows.ts` 的 `insertRow` 按运行标识回插，团长历史那一整条会话共用
一个回放运行标识，成员段因此会整块沉到转录末尾。

**④ 多成员并行时读者认不出谁是谁。**
同一条日志里 `member.started` / `member.status` / `member.report` / `member.progress`
各 **0** 条——它们是纯帧事件、不落盘，团队名册卡因此只活在实时那一次；而名册卡上
本来就没有「在哪个目录」这一格（`TeamBoard.tsx` 的 `runtimeLabelOf` 只说得出
「本机 · Claude Code」）。**两位成员跑在同一个产品上时，屏幕上是同一个人。**

### D8. 身份写在段头，不写在色带上

段头四格与直接 `@` 那一边**一模一样**（品牌标志 / 名字 / 状态胶囊 / 右上执行目录），
新增的只有一格：**成员名**。

- `member` 答「团里的哪个位置」（`复核` / `勘察`），`profile.name` 答「跑在谁身上」
  （`Claude Code`）。**两格都要**——同一个 Agent 产品上并发是常态
  （`@topos/core/protocol` 的 `member.ts`：「成员天生是并发的」），只留产品名，
  两段在屏幕上就是同一个人。
- 段与段的分层用**既有的执行者卡边界**（`.externalTurn`，1px 边框、无阴影、无彩带）。
  它本来就是"这一段是**另一个进程**跑出来的"那句话的写法，成员跑的正是同一种进程。

**不用色带表达身份**（这是 v1 的一次改稿，头一版画过、被否掉）：

1. `tokens.css` 那条：语义色调「**只给图标、标记与细边用，不做大面积底色**」——
   一条从头贯到底的竖条就是大面积用色；
2. v2 那份已确认的初稿把轮次的边框、彩带与内边距整个去掉过，按成员上色等于换个理由
   把彩带加回来；
3. **颜色在这一屏已经有主人——状态**。同一个视觉通道同时表达身份与状态，两件都读不准。

**脸也不是彩色首字母**：两位成员都跑在 Claude Code 上，首字母同为 `C`，
只靠底色区分就是「只靠颜色」，色盲用户读不出区别。用既有 `AgentBadge` / `ProviderIcon`
的品牌标志那一档，区分两位靠**名字**。

**缩进层级已经补上**（用户解除那份样式表的避让之后）：成员段整段缩进一级
（`.assistant[data-turn-owner='member']` 的 `margin-inline-start`），团长段与直接 `@` 段
都留在外层——缩进说的是"被谁派出来的"，而直接 `@` 出来的那一位不从属于任何人。
一级的值不是猜的：头像画布 28px + 段头间距 10px = 38px，成员段的头像因此正对团长的名字。
**它一点颜色都不花**，色带那三条否决理由原样成立。

### D9. 状态判据只有一处，主 Agent 与外部 Agent 共用同一枚胶囊

此前是两处：外部那一位走 `externalExecutionOf`（一枚带圆点的胶囊），主 Agent 走
`assistantStatus`（一行灰字）。同一个屏幕上两种说法，而**漏档只会漏在被遗忘的那一处**
——「团长在等成员」这一档就落在主 Agent 那一支的缺省里：一件事都没办完，屏幕上写着
「已完成」。

合成一个 `turnStateOf(rows, phase)`，返回一个闭集值；段根的 `data-turn-state`、
摆不摆胶囊、胶囊上的字、胶囊的色，四处读的都是它。**档位全集**：

| 输入                                         | `data-turn-state`   | 屏幕上                             |
| -------------------------------------------- | ------------------- | ---------------------------------- |
| `speaker` 有值 · `status === 'failed'`       | `failed`            | 红胶囊「执行失败」                 |
| `speaker` 有值 · `cancelled` / `interrupted` | `cancelled`         | 灰胶囊「已停止」                   |
| `speaker` 有值 · 已定稿                      | `completed`         | 绿胶囊「已完成」                   |
| `speaker` 有值 · 未定稿                      | `running`           | 蓝胶囊「执行中」                   |
| 成员还在跑（相位 idle/running/queued）       | `awaiting-member`   | 蓝胶囊「等待成员」**（本次新增）** |
| 子代理还在跑（同上三档相位）                 | `awaiting-subagent` | 蓝胶囊「子代理运行中」             |
| `running` / `queued`                         | `thinking`          | 蓝胶囊「思考中」                   |
| `needs-input`                                | `needs-input`       | 琥珀胶囊「待确认」                 |
| `error`                                      | `failed`            | 红胶囊「执行失败」                 |
| `idle` 且外面没人在跑                        | `settled`           | **什么都不摆**                     |

顺序上**外部那几档排最前**：`speaker` 有值即"这一段是另一个进程跑出来的"，那时会话
相位说的是**团长**到哪一步了，与这一段无关。**成员排在子代理前**：两者都在跑时哪一句
都成立，取成员——它是团里的具名身份、活得比这一轮长。

**裁决：主 Agent 的「已完成」不摆。** 三条理由，缺一条都会保留它：

1. **它在同一屏里恒为零信息量**：一屏十几轮历史每一轮都是「已完成」，这一格不区分
   任何两轮；升格成绿胶囊只会让十几枚绿点盖过正文；
2. **这一轮收没收场段尾已经说过**：耗时（`data-assistant-duration`）与时刻
   （`data-assistant-at`）只有收场那一轮才摆，摆第三遍不增加任何事实；
3. **外部那一位摆它有不可替代的理由**——那是**另一个进程**，"它收场了没有"用户问不到
   别处；主 Agent 就在眼前。

所以「与外部一致」落在**视觉语言**上（圆点 + 文字 + 色，形状与文字各说一遍，
不只靠颜色），不落在摆法上。`settled` 那一档**不进 `TURN_LABELS`**——它是类型层面的
裁决，不是一句注释。

### 机检把手（不断言文案与颜色）

| 把手                                               | 挂在哪      | 钉住什么                                                     |
| -------------------------------------------------- | ----------- | ------------------------------------------------------------ |
| `data-turn-owner="host" \| "member" \| "external"` | 段根        | 团长段与成员段分不分得开                                     |
| `data-member-turn="<成员名>"`                      | 成员段根    | 这一段属于谁；多成员并行按它区分                             |
| `data-turn-state`                                  | 段根        | 状态判据的唯一出处；`settled` 时胶囊节点不存在，而这个值仍在 |
| `data-external-turn` / `data-external-where`       | 段根 / 段头 | 既有属性，一格未动                                           |

用例：`packages/topos-app/test/features/conversation/ui/team-turn-identity.test.tsx`、
`packages/topos-host/test/external-conversation-member-frame.test.ts`。

### 已知口子（如实记）

- **色带仍然不做**（被否掉，见 D8）；**缩进层级已在 2026-09-10 补上**——那份样式表的
  避让解除之后，成员段缩进一级，实测数字记在 `tasks.md`。
- **历史回放里成员段仍会沉到转录末尾**（缺口③的后半截）：`insertRow` 按运行标识回插，
  而团长整条历史共用一个回放运行标识。本轮只修了实时那一路。
- ~~`.status[data-assistant-status=...]` 那三条相位着色规则成了死代码~~ **已删**
  （2026-09-10）：核实过全仓没有任何一处再写出 `data-assistant-status` 这个属性
  （`data-assistant-status-line` 是另一个属性，属性选择器匹配不到它），由
  `turn-state-style.test.ts` 钉住"没有生产者"。同一轮里那枚状态胶囊的类名从
  `.externalState` 改成 `.turnState`（它两边共用，名字不该只说一边），八档色从组件的
  内联 `--tone` 注入搬回样式表、按 `data-turn-state` 挑。

## 补裁二（2026-09-10，同日实测截图之后）

> 用户原话：「agent team UX 设计有问题，**应该把图 2 的信息渲染到图 1 所在的卡片内，
> 而不是渲染两份**，而且图 2 有 padding 导致 UX 错乱。」
>
> 初稿（**M-1 ～ M-6，v1，2026-09-10，状态：待确认**）：
> `assets/ux-team-member-merge-v1.html` /
> `assets/ux-team-member-merge-v1-light.png` / `…-dark.png`（亮暗两张各是同一份
> 真 `tokens.css` 渲染出来的一次，颜色零字面量）。

### D10. 一位成员在一屏里只画一次：执行流并进名册卡，成员段不再独立成段

D8 把成员的身份写在**段头**上，前提是"成员的执行自成一段"。那个前提本身是错的：
同一位成员此刻有**两个出口**——`member.*` 三帧投影成的名册卡（`TeamBoard` 的
`MemberCard`），与 `delivery: 'conversation'` 落进团长对话流的执行帧（`groupTurns`
按 `(speaker, runId)` 切出来的那一段）。两条通道互不知情，于是屏幕上：

| 说得出                    | 名册卡      | 执行段                        |
| ------------------------- | ----------- | ----------------------------- |
| 他是谁（名字、专家、脸）  | ✓           | ✓ 又一遍                      |
| 跑在什么上（本机 · 产品） | ✓           | ✓ 又一遍                      |
| 到哪一步（状态）          | ✓「运行中」 | ✓「执行中」——同一件事两种说法 |
| 在哪个目录干的            | ✗           | ✓                             |
| 此刻在干什么（执行流）    | ✗           | ✓                             |
| 它得出了什么（结论）      | ✓           | ✗                             |

**两处都不完整，读者得自己把它们拼起来**——而这正是 D8 要解决的那件事换了个形状回来。

裁决：**名册卡是这一位成员在转录里唯一的落点。** 执行帧那一段不再作为顶层段渲染，
它的行吸附进名册里对应的那张卡；段头四格与卡片抬头合成一行（缺的那两格——执行目录与
执行流——补进卡里）。

**`padding` 那条一并解掉**：成员段不存在之后，`.assistant[data-turn-owner='member']`
的 38px 缩进与 `.externalTurn` 的卡内边距在成员这一支上都没有了作用对象。
`external`（用户亲手 `@` 出来的那一位）与团长段**一格未动**——它们本来就不从属于谁。

### D11. 名册改竖排全宽，一位一张

并排网格（`repeat(auto-fit, minmax(240px, 1fr))`）是"卡上只有抬头加一句话"时的排法。
卡里进了执行流之后，**240px 的列逐字符读不了命令与绝对路径**，而这两样恰恰是这一层
唯一不许用省略号的内容（`control/rules/ux-design-principles.md` §4.3：尺寸要有一个说得出来的值）。

"一屏看得出这队人各到哪一步"由**抬头那一行**保住：它定高、永不收缩、永不滚出去
（`flex-shrink: 0`），滚的只有中间那条导轨。

### D12. 一张卡里的三档密度

| 档   | 摆什么                                          | 怎么摆                                               |
| ---- | ----------------------------------------------- | ---------------------------------------------------- |
| 身份 | 脸 · 成员名 · 专家 · 运行方式 · 状态胶囊 · 目录 | 一行，定高，永不收缩                                 |
| 动作 | 执行流（正文、执行命令、思考、读写文件）        | 一条导轨，缩进、降一档字号与对比度、**不挂逐行图标** |
| 证据 | 命令输出、指令原文                              | 默认不存在，点一条就地展开；同时只开一条             |
| 结论 | `member.report` 的正文                          | 满宽、正文字号、行高最松，接在导轨下面               |

> 卡内限高、滚动与贴底已由 `topos-team-card-inline-flow` D1、D3 推翻，卡片现在平铺进对话流。

**完整导轨 + 卡内限高滚动**（复用既有的 `--board-card-max-height: 42vh`），跑的时候
自动贴底跟随最新一条。**不做"只留最近 N 条"**：等待期间唯一有价值的信息就是"它此刻在
干什么"，削一半等于把它拿走（§1.2）。

**指令原文降成一行工作项标题**，原文进证据层。它是**发给另一个进程的原始请求体**，
按 §1.2 的例外条款属于证据——默认不占篇幅，因此收起来不算"用折叠解决多"；展开后整段
降一档字号与对比度、自己限高滚动（§1.4）。

**运行方式那一格在成员名等于产品名时只写「本机」**：否则一行里两遍「Claude Code」，
而那一格答的是运行方式（本机命令行 / 远程服务 / 内置），不是产品名（§1.3）。

### D13. 结论只出现一次：黑板留言区的判据反过来

`groupsOf` 今天**只画属于名册里那几位的主题**（`owned.has(entry.topic)`），而同一份
结论正文此刻也在成员卡上（`member.report` 的 `summary` 覆盖了 `preview`）——同一段文字
一屏两份（§4.1）。

裁决：结论留在成员卡里那一份，**留言区从此只画不属于名册里任何一位的主题**（团长自己
起的那些）。判据整个反过来，不是各删一半。

### D14. 吸附不到落点时，那一段不许消失

成员的身份三帧是纯帧、不落盘（实测团长会话里 `member.*` 各 **0** 条），而执行帧落了盘
（9195 条）。**重开会话回放时名册卡不在场，执行段照样回来。**

那时退回今天的独立段形态，**但不再额外缩进一级**：缩进说的是"被名册里那一位派出来的"，
名册不在场时这句话无从说起。**判据是"找不到落点"，不是"历史回放"**——按落点判，续传、
乱序、插件改名都盖得住；按回放判只盖得住其中一种。

### 机检把手（不断言文案与颜色）

| 把手                                | 挂在哪     | 钉住什么                                                    |
| ----------------------------------- | ---------- | ----------------------------------------------------------- |
| `data-member-turn-merged="true"`    | 名册卡根   | 这张卡吸走了那一段执行流；两处渲染只剩一处                  |
| `data-member-trail-rows="N"`        | 导轨       | 吸进来几条动作；为 0 时导轨节点不存在                       |
| `data-turn-owner="member"` 的顶层段 | 转录       | 合并成功时**一个都不该有**；吸附不到落点时才回退出现（D14） |
| `data-turn-state`                   | 名册卡抬头 | 状态判据仍只有一处，与转录那一枚胶囊同值同词                |
| `data-member-task-expanded`         | 工作项标题 | 指令原文的展开态，默认 `false`                              |
| `data-board-entries`                | 留言区     | 判据反过来之后，成员自己那条结论不再落进这里                |

### 这一版明确删掉的

| 删掉的                                            | 为什么                                                                              |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `.assistant[data-turn-owner='member']` 的缩进规则 | 成员不再单独成段，没有要缩进的那一段了；`external` 与团长段一格未动                 |
| 执行段里的身份四格（脸 / 名字 / 副名 / 状态）     | 搬进名册卡抬头。此前成员名等于产品名时主名与副名逐字相同，屏幕上两遍「Claude Code」 |
| 名册卡里那一大段指令原文                          | 降成一行工作项标题，原文进证据层                                                    |
| 留言区里属于成员工作项的那几条                    | 同一份结论的第二次渲染（D13）                                                       |
