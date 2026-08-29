# 定时任务立成第十四个能力块，并且让模型建得了

## 为什么

两条，第二条是第一条的根。

### 一、模型建不了定时任务——不是"不知道怎么建"，是**够不着**

三条实测事实：

- 全仓提示词（`packages/*/prompts/*.md`）里**零处**提到定时任务。
  （`packages/topos-experts/` 下那三处命中是第三方素材正文，按 CLAUDE.md 那条，
  那个包是素材不是运行时，不能拿它证实或证伪运行时的任何主张。）
- `packages/topos-host/src/automation/` 八个文件 3080 行里**没有一处 `defineTool`**。
  模型手上没有任何 `automation_*` 工具。
- 唯一的创建入口是桌面端 `AutomationEditor.tsx` 那张表单。命令行那一路连界面都没有。

于是现状是：**定时任务是一个纯人工填表的功能，模型既看不见也够不着。** 一个用户对
着模型说"每天早上九点帮我看一遍昨天的构建"，模型能做的只有描述这件事，做不了。

### 二、这块功能整个长在两个组合根里，而它本该是一个能力块

3080 行领域逻辑躺在 `@topos/host/src/automation/`，另有 `automation-rpc.ts`、
`control.ts` 的接线、`main.ts` 的循环启动；桌面界面另有 12 个文件。core 里还留着
四处以 `Automation` 命名的东西（见下）。

对照两个**已经成立**的能力块，差别只在一个面上：

|            | 领域逻辑住哪                       | RPC                       | 界面                                |
| ---------- | ---------------------------------- | ------------------------- | ----------------------------------- |
| memory     | `@topos/plugin-memory/src`         | `host/src/memory-rpc.ts`  | `app/src/MemoryCenter.tsx`（硬编码） |
| mcp        | `@topos/plugin-mcp/src`            | `host/src/mcp-rpc.ts`     | `app/src/McpCenter.tsx`（硬编码）    |
| automation | **`host/src/automation/`**（差别） | `host/src/automation-rpc.ts` | `app/src/AutomationPane.tsx`（硬编码） |

**RPC 与界面这两个面上，automation 与它们逐项同构。** 所以这份提案**不需要**
`topos-plugin-surface` 的「RPC 面可注册」与「界面座位表」两条未落地的大件——那是把
界面耦合彻底解开的事，与"进 `CAPABILITY_BLOCKS`、界面上关得掉"是两回事。真正的
差别只有一格：**领域逻辑还没搬进自己的包。**

### 三、命令行那一路

`topos daemon` 的文件头逐字写着「一台机器一个后台服务，就是 `@topos/host` 那个」
（`bin/topos-host.mjs` → `startDaemon()`，命令行自己不再跑任何运行时）。因此
**命令行那一路不缺调度器**——跑调度循环的是同一个 host 进程。它缺的只是工具、
提示词与一组管理命令，而前两样正是插件化本来就该买到的东西。

## 意图

把定时任务立成 `@topos/plugin-automation`（第十四个能力块），并给模型四件工具与
一节提示词，让它在两个宿主上都建得了、改得了、查得了。

## 形状（裁决摘要，论证见 design.md）

1. **切法照 memory/mcp，不发明新形状。** 纯领域那一半（`types` / `schedule` /
   `store` / `task-doc` / `loop`，约 2100 行）进新包；`dispatch` / `outcome` /
   `automation-rpc` / `wiring` 留在 host——前两个要 `host.submit` 与
   `host.emitStatus`，后两个与 `memory-rpc` 逐项同构。
2. **新包切两个入口**（`.` 与 `./node`），照 `@topos/doctor` 的先例，让 webview 里
   的 app 引得动纯函数那一半。收益是 `app/src/automation-draft.ts` 那份手写的镜像
   声明可以换成真类型。
3. **`startScheduleLoop` 只在 host 组合根装。** 命令行那一路只装工具、提示词与
   子命令。理由见 design §4：`claimRun` 的幂等闸是进程内串行队列。
4. **模型直接建，两档都能选**（`read-only` / `workspace-write`），但**缺省
   `read-only`**。上限仍由 `parseUnattendedPreapproval` 的 fail-closed 守——
   `danger-full-access` 在解析层就进不来。
5. **工具 schema 堵死 cron。** 触发形态是 `calendar` / `interval` / `once` 三选一
   变体，让模型**写不出** cron 字符串，而不是写出来再报错。
6. **core 里三个标识符中性化**：`Automation` → `Unattended`。纯改名，语义零变化。
7. **命令行新增 `topos automation <list|show|rm|enable|disable>`**，**没有 `add`**
   （理由见 design §4）。

## 范围

- **新包** `@topos/plugin-automation`（`.` + `./node` 两个入口 + `prompts/`）。
- `@topos/core`：`security/types.ts` / `security/approval.ts` / `security/index.ts` /
  `exec/sandbox.ts` / `exec/policy.ts` / `exec/index.ts` 六处改名。
- `@topos/host`：`automation/` 五个文件搬走、`dispatch.ts` 与 `outcome.ts` 改成接缝
  实现、`host-capabilities.ts` 加第十四块、`main.ts` 与 `run-wiring.ts` 接线、
  `types.ts` / `host.ts` / `run-driver.ts` 跟着改名。
- `@topos/cli`：`runtime-plugin-wiring.ts` 加一支、新增 `commands/automation.ts` 与
  `args.ts` 的动作闭集。
- `@topos/app`：`use-automation.ts` 读能力块开关、`automation-draft.ts` 的镜像声明
  换成真类型、那一页在停用时的降级。
- `CLAUDE.md`：领域无关跳闸那张表从「五个面、六份用例」改成**六个面、七份用例**。

## 明确不做

- **不做 `topos automation add`。** 建一条任务要填触发形态、时区、执行权限与提示词
  ——那是一张表单，塞进命令行参数会变成十几个 flag，而这正是那四件工具存在的理由。
  命令行上要新建，就跟模型说一句话。这一条要写进 `--help`，否则用户会去找 `add`。
- **不把 RPC 搬进插件包。** memory / mcp / team 三个都把 RPC 薄壳留在 host，为
  automation 一个块开一种新形态，等于让"插件长什么样"这件事有两个答案。要改应当
  三个一起改，那是另一份 change。
- **不把定时任务建模成工作项。** 它的三个面——一任务一份 `DocStore` 文档（可手改、
  可手删）、`schedule.ts` 的时区/DST/相位锚点、`EventStore` 上的运行审计——跟工作项
  树的模型都不同构。硬套要重写那 2100 行里的大部分，换来的只是共用一张界面。
  那不是重构，是重做。
- **不做跨进程互斥。** `store.ts` 文件头第二条明写它不保证，本轮靠"只有一个进程跑
  调度循环"绕开，而不是假装解决了。这条欠账原样留在它现在待的地方。
- **不动 `ExecPolicy.preapproval` 这个字段名。** `preapproval` 本身已经中性。
- **不碰「执行权限」这个用户可见的词**（`task-doc.ts:172-181` 那条裁决）。它在宿主
  拒绝语、`sandbox-labels.ts`、app 表单三处对齐，而三者之间只有 JSON-RPC。
