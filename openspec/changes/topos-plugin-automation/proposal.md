# 定时任务立成第十四个能力块，并且让模型建得了

> **本份经过三路只读评审后重写。** 第一版有三条推翻性的错误（`pinned` 语义搞反、
> 五个文件"零阻力搬家"是假的、命令行结构上答不出调度器状态），逐条修正记在
> design.md 各节。**不要照第一版的结论做判断。**

## 为什么

两条，第二条是第一条的根。

### 一、模型建不了定时任务——不是"不知道怎么建"，是**够不着**

三条实测事实（评审逐条复核过）：

- 全仓提示词（`packages/*/prompts/**/*.md`，共 20 份）里**零处**提到定时任务。
  （`packages/topos-experts/` 下没有 `prompts/` 目录，不参与；那个包按 CLAUDE.md
  是素材不是运行时，不能拿它证实或证伪运行时的任何主张。）
- `packages/topos-host/src/automation/` 八个文件 3080 行里**零处 `defineTool`**。
- 唯一的创建入口是桌面端 `AutomationEditor.tsx` 那张表单。命令行那一路连界面都没有。

于是现状是：**定时任务是一个纯人工填表的功能，模型既看不见也够不着。** 一个用户
对着模型说"每天早上九点帮我看一遍昨天的构建"，模型能做的只有描述这件事。

### 二、这块功能整个长在两个组合根里

2449 行领域逻辑躺在 `@topos/host/src/automation/`（五个文件，另三个留守），另有
`automation-rpc.ts`、`control.ts` 的接线、`main.ts` 的循环启动；桌面界面另有 12 个
文件。core 里还留着三个以 `Automation` 命名的标识符与一批点名了桌面页面的注释。

对照两个**已经成立**的能力块，差别只在一个面上：

|            | 领域逻辑住哪                       | RPC                          | 界面                                   |
| ---------- | ---------------------------------- | ---------------------------- | -------------------------------------- |
| memory     | `@topos/plugin-memory/src`         | `host/src/memory-rpc.ts`     | `app/src/MemoryCenter.tsx`（硬编码）   |
| mcp        | `@topos/plugin-mcp/src`            | `host/src/mcp-rpc.ts`        | `app/src/McpCenter.tsx`（硬编码）      |
| automation | **`host/src/automation/`**（差别） | `host/src/automation-rpc.ts` | `app/src/AutomationPane.tsx`（硬编码） |

**RPC 与界面这两个面上，automation 与它们逐项同构**（评审核实：三者都是 host 里一份
`X_METHODS` + `handleX`，由 `control.ts` 一行 `bindMethods` 挂上；界面都是 app 里
硬编码 import 的面板，没有座位表）。所以这份提案**不需要** `topos-plugin-surface`
的「RPC 面可注册」与「界面座位表」两条未落地的大件。真正的差别只有一格：**领域逻辑
还没搬进自己的包。**

### 三、命令行那一路

`topos daemon` 拉起的就是 `@topos/host`（评审验到代码：`daemon-host.ts:40` 的
`ENTRY_IN_PACKAGE` → `bin/topos-host.mjs` → `startFromArgv` → `startDaemon` → 起循环）。
因此**命令行那一路不缺调度器**。它缺的是工具、提示词、一组管理命令，以及**一个它
今天结构上答不出来的问题**：定时任务到底会不会跑（见形状第 6 条）。

## 意图

把定时任务立成 `@topos/plugin-automation`（第十四个能力块），并给模型四件工具与
一节提示词，让它在两个宿主上都建得了、改得了、查得了。

## 形状（裁决摘要，论证见 design.md）

1. **切分判据是「两个组合根需不需要同一份真相」**，不是「它认不认识 `ToposHost`」。
   后者被 `outcome.ts` 证伪（它不认识 host，却只有 host 需要它），且解释不了 RPC
   为什么留在 host。
2. **五个文件进新包**（`types` / `schedule` / `task-doc` / `store` / `loop`，2449 行），
   `dispatch` / `outcome` / `automation-rpc` / `wiring` 留在 host。
3. **`SummonRef` / `SUMMON_KINDS` 上移 `@topos/core`。** 它们今天住在 host 的
   `session-team.ts`，而 `types.ts` 与 `task-doc.ts` 都要它——搬家绕不过。上移之后
   `session-team.ts`、插件包、app 那份手写副本三处一起收敛。
4. **`HostError` 照 memory 的先例**：插件包抛自带 `code` 的 `AutomationError`，
   `automation-rpc.ts` 加一层 `asHostError()` 翻译（`memory-rpc.ts:131` 是现成样板）。
5. **新包切两个入口**（`.` + `./node`），照 `@topos/doctor`——**不是 memory**
   （它的 `.` 入口自己 import `node:path` / `node:url`，不是浏览器安全先例）。
   成立条件写死成机检规矩：`.` 入口对 `@topos/core` **只许 `import type`**、禁
   `node:` import。
6. **健康判定下沉 `@topos/core`**（`health/record|verdict|probe` 三个文件都不认识
   `ToposHost`），两个组合根各装一次探针。否则命令行会对一个正跑着 daemon 的用户说
   「后台服务未运行，请执行 `topos daemon start`」——他已经执行过了。
7. **不给 `pinned`。** 本仓 `pinned` 的语义是**关不掉**（`selfEnabledOf` 里
   `pinned !== undefined` 直接 `return true`，用户偏好根本不看），与"界面上关得掉"
   互斥。连带：调度循环要**每一拍读一次能力开关**，否则用户关掉之后任务照跑到重启。
8. **模型直接建，两档都能选**（`read-only` / `workspace-write`），但**缺省
   `read-only`**；`workspaceId` **必填**。上限仍由 `parseUnattendedPreapproval` 的
   fail-closed 守。
9. **工具 schema 堵死 cron**：三选一变体，让模型写不出来，而不是写出来再报错。
10. **core 三个标识符中性化**：`Automation` → `Unattended`。验收判据是
    `rg '定时任务|automation' packages/topos-core/src` **只许命中 `preapproval` 这个
    词本身**——注释才是"领域无关"真正的载体。
11. **命令行新增 `topos automation <list|show|rm|enable|disable>`**，没有 `add`。

## 范围

- **新包** `@topos/plugin-automation`（两入口 + `prompts/58-automation.md`）。
- `@topos/core`：`SummonRef` / `SUMMON_KINDS` 落户；`health/` 三个文件落户；
  `security/{types,approval,index}.ts` / `exec/{sandbox,policy,index}.ts` /
  **`index.ts` 根入口转出** / **`composition/tools.ts`** 八处改名。
- `@topos/host`：五个文件搬走；`dispatch` / `outcome` 改成接缝实现；`wiring.ts` 拆分；
  `automation-rpc.ts` 加 `asHostError`；`host-capabilities.ts` 加第十四块；
  `session-team.ts` 改为从 core 再导出；`main.ts` / `run-wiring.ts` /
  **`diagnostics/{bundle,targets}.ts`** 接线；`types.ts` / `host.ts` / `run-driver.ts`
  跟着改名。
- `@topos/cli`：`runtime-plugin-wiring.ts` 加一支；新增 `commands/automation.ts` 与
  `args.ts` 动作闭集；`daemon-records.ts` 改用 core 的健康判定。
- `@topos/app`：三道白名单各改一处；`use-automation.ts` 读能力块开关；
  `automation-draft.ts` 与 `automation-time.ts` 的两份镜像；`capability-commands.ts`
  的 `LABELS` 加一行。
- `@topos/desktop`：`build-sidecar.mjs` 的 `SIDECAR_PACKAGES` 登记新包。
- **三张 vitest 别名表**（host / cli / app）。
- `CLAUDE.md`：领域无关跳闸从「五个面、六份用例」改成**六个面、七份用例**。

## 明确不做

- **不做 `topos automation add`。** 建一条任务要填触发形态、时区、执行权限、工作区
  与提示词——那是一张表单，塞进命令行参数会变成十几个 flag，而这正是那四件工具存在
  的理由。这一条要写进 `--help`，否则用户会去找 `add`。
- **不把 RPC 搬进插件包。** memory / mcp / team 三个都把 RPC 薄壳留在 host。
- **不在 host 侧给 `automation.*` RPC 加停用闸。** `mcp` 那个"先例"其实只在 app 侧
  关，host 的 `mcp.*` 照旧无条件注册。照它走。
- **不把定时任务建模成工作项。** 三个面（用户级 `DocStore` 文档、时区/DST/相位锚点、
  `EventStore` 审计）与工作项树都不同构；而且定时任务落在 `users/` 下、继承
  `runtime-access.ts` 的保护，工作项树是工作区级的——套过去连保护名单都要重议。
- **不改 `SCHEDULER_SILENT`。** 它是 `wiring.ts` 与 `health/probe.ts` 两层保险共用
  的那一句，改它要连 `verdict.ts` 那几档一起看。本轮只改 `SCHEDULER_ABSENT`。
- **不改那两段关于 `danger-full-access` 的注释。** 它们的主语是那一档、不是"谁写下
  `approvedMode`"，模型能自建之后**逐字仍然为真**。第一版要改它们，是在修一个不
  存在的矛盾。
- **不动 `ExecPolicy.preapproval` 这个字段名。**
- **不碰「执行权限」这个用户可见的词**（`task-doc.ts:172-181` 那条裁决）。
