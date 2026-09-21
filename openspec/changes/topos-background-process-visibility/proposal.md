## Why

长驻进程（`Bash` 的 `runInBackground`）今天是这个产品里**只有模型看得见**的东西。

用户报了三件事，它们是同一件事的三个面：

1. **「看不到后台进程明细，要展示后台进程命令」**——转录里那张「查看后台进程」的卡片，
   展开之后只有入参 `{"id": "bg_2"}`。这条进程在跑什么命令、起于何时、现在什么状态，
   一个字都没有。
2. **活动面板上没有它的位置，也没有停止它的入口。**
3. 用户把模型自己在对话里的一句话摘出来当作要解决的功能问题：

   > （chromium 早就装好了，那个后台任务其实在空转，收掉它。）

   **一个空转的后台进程不该只有模型偶然发现。** 它应当是用户一眼看得见、随手停得掉的，
   而不是埋在一次工具调用的入参里。

## 现状的真实形状（先查后改的结论）

| 问题             | 事实                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 注册表住在哪     | `@topos/core` 的 `tools/background.ts`，实例由宿主按**会话**持有（`session-pools.ts` 的 `BackgroundPool`）                                   |
| 谁能列举         | 只有模型（`BackgroundOutput` 不带 `id` 就是那张清单）。`BackgroundPool` 刻意只有 `of / drop / dropAll`，**宿主自己都没有只读的路把它交出去** |
| 谁能停           | 只有模型（`BackgroundKill`）。界面上零入口                                                                                                   |
| 命令在不在事件里 | **在**。两处：`Bash` 那次调用的 `input.command`（`tool.started` 带，重放也带）、以及会话日志的 `tool.result` 正文                            |

**第 1 条的根因与用户的描述不同，如实记下来**：不是「投影把命令丢了」，是
**工具结果从来不进帧流**。`tool.finished` 按协议定义就不带输出（`protocol/events.ts`
那份注释逐字写着「结果落在会话日志的 `tool.result` 里，不上帧流」），而工具输出上屏的
**唯一**载体是 `tool.progress`——在此之前全仓只有前台命令工具一处在发它
（`bash.ts` 合流之后那一行）。所以那张卡片展开只有入参，是结构性的缺口，不是渲染漏画。

同一个缺口还吃掉了另一句话：`Bash` 的后台分支是个早退分支，走不到那条接
`context.progress` 的路，于是「已在后台启动，进程 id 是 …」这段回执也从未上屏。

## Intent

让后台进程从「只有模型看得见」变成「用户看得见、停得掉」，三处各补一刀：

1. **转录**：让后台那三次调用把**已经要返回给模型的那段正文原样**发一份到既有的
   `tool.progress` 通道。发出去的字符串与 `output` 是同一个值——「模型可见即已记录，
   投影不得凭空拼接」要求的正是这个。
2. **宿主**：新开两条控制面方法 `session.background.list` / `session.background.kill`。
3. **界面**：活动面板底部新增「后台进程」一节，命令原样显示，运行中的那几条各带一个
   停止入口（显式确认 + 三段式失败消息）。

## Scope

- `@topos/core`：`tools/background-tools.ts` 与 `tools/bash.ts` 各接一次进度通道。
  **不改协议**、不抬次版本、不改任何既有事件的形状。
- `@topos/host`：新增 `background-rpc.ts`；`session-pools.ts` 的 `BackgroundPool` 补一个
  只读的 `peek`。
- `@topos/ui`：`process-names.ts` 补后台进程状态那张措辞表（措辞一处产出的既有纪律）。
- `@topos/app`：一个纯函数派生、一个数据层、一个拉取 hook、一个组件、两处挂载。
- **不改**：`@topos/cli`、Tauri 壳（领域 RPC 本来就走 sidecar，不经 invoke 白名单）、
  协议包。

## What Changes

- `BackgroundOutput` / `BackgroundKill` / `Bash` 的后台分支：正文同时走 `tool.progress`。
  失败那一档**不发**（失败原因走 `tool.finished` 的 `error`，界面已有一处摆它）。
- `session.background.list` → `{ processes: [{ id, command, status, startedAt, exitCode?, reason? }] }`。
- `session.background.kill` → `{ process: … }`；那条进程已经不在时回
  `BACKGROUND_PROCESS_GONE` 并带一句三段式的话。
- 活动面板（通用形态与团队形态**共用同一个组件**）底部新增「后台进程」一节。

## Capabilities

### Modified Capabilities

- `topos-desktop`：活动面板新增「后台进程」一节，可停止；转录里后台那三次调用的正文上屏。

## Impact

- 改 `@topos/core`（两个文件）、`@topos/host`（两个文件）、`@topos/ui`（一个文件）、
  `@topos/app`。
- 非影响：协议 v1 的版本与事件形状、`@topos/cli`、Tauri 壳、转录既有的行归组与折叠逻辑。

## Non-goals

- **不做推送**。进程落终态发生在任何一次运行之外，那一刻多半没有活着的运行；要在那时
  发帧只能借一个已经 `dropJournal` 掉的 journal——本仓已证实的泄漏形态。代价如实写在
  `design.md` D2：界面看到的是上一次问到的那一份，不是实时的。
- **不在面板里读输出**。`BackgroundOutput` 的增量语义是「读完即清空」，界面跟着读一次
  会把模型下一轮该看的那段抢走。要看输出，转录里那张卡片就是它的位置。
- **不做跨会话的后台进程总览**。注册表本来就挂在会话上（那条裁决与它的代价写在
  `session-pools.ts` 的文件头），面板跟着会话走。
- **不给活动坞的 `DockItem` 加第五档 `kind`**。理由见 `design.md` D4。
