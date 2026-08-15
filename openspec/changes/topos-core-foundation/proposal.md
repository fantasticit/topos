> **实测修正（2026-08-14）。** 本节最初的立论是「自研能带来质量提升」。**80 次真端点对照运行不支持这个说法**，据此改写如下，原文保留在下方以便对照。
>
> 实测结论（见 `eval/baseline.md`）：四臂通过率 100 / 95 / 90 / 95 全落在 ±2/20 内，按判读纪律无一可解读——**质量在本批任务上与对照持平，唯一测出行为差异的用例还是自研这一侧输了**。
>
> 站得住的收益只有两项，且经控制变量验证**不来自推理预算**（翻转推理开关后比值几乎不动）：**墙钟约 1.6 倍**、**输入 token 约 28 倍**的差距——后者来自系统提示词体量。
>
> 因此本项目的 Why 应当是：**长期自控（质量旋钮在自己手里、可观测、可扩展、可独立发布）+ 更低的上下文成本与更短的墙钟**。「更高的质量」目前没有数据支撑，不要拿它论证。
>
> 还有一条前提被实测推翻：当初引用的「一次生成里思考占 53% 时间」来自一次 18 页长生成，**在本批任务上不成立**（实测约 20%），不可外推。

现有 AI 助手死绑 Claude Agent SDK，Deep Agents / Pi 只是换壳对照。要长期自控——质量旋钮在自己手里、可观测、可扩展、可发布——需要自研 agent 运行时。

但**先做地基，不先做功能**。四件事一旦定错，后面每一个阶段都要返工：

1. **协议**：UI（Web / CLI）与三方插件都靠它说话。定晚了，两端各自长出私有约定。
2. **会话日志**：记忆、压缩、fork、恢复、重放、评测全都是它的投影。定错了，「记忆」永远是玄学。
3. **能力接缝（seam）**：文件系统 / 子进程 / 沙箱共享一个执行世界。分离到位，本地→容器→远程只是换 provider；不到位，是重写全部工具。
4. **作用域四层**（user → workspace → session → run）：`workspaceRoot` 同时是沙箱边界，多租户与安全是同一个事实。

本 change 只做这四件事，外加一个能立刻用起来的命令行入口所需的最小包骨架。**不实现模型循环、不实现工具、不接后端。**

名字取 **Topos**（τόπος，希腊语「场所」；亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界）。这正是本系统的核心抽象：每个工作区是一个自带记忆、技能、专家与沙箱边界的世界。

## What Changes

- 新增 `packages/topos-core`：协议定义 + 运行时地基。纯 TypeScript，Node only，无 agent/graph/chain 框架。
- 协议子模块 `src/protocol/`：版本化的双向帧（event / request / command），零运行时依赖，可被前端与 CLI 直接引入。
- 会话日志：append-only `SessionEvent` 流 + `deriveMessages()` 投影 + **「模型可见即已记录」运行时不变量**。
- 存储接缝 `EventStore` / `WorkStore` / `BlobStore`：本地盘实现，**接口按分片设计**以便后续换对象存储。
- 能力接缝注册表（约 300 行）：Service Definition / Provider / Consumer 三角色 + 可撤销注册 + 三域事件（session / agent / capability）。
- 作用域四层与 `AGENT_HOME` 目录布局。
- 系统提示词分节装配：`prompts/*.md` 独立文件、条件启用、热重载、装配结果入日志。

## Capabilities

### New Capabilities

- `topos-protocol`: 传输无关的双向 agent 协议（UI 与插件共用一套帧）。
- `topos-session-log`: append-only 会话日志与模型历史投影，携带「模型可见即已记录」不变量。
- `topos-store`: 分片式持久化接缝（本地盘实现，可替换为对象存储）。
- `topos-registry`: 能力接缝与三域事件注册表。
- `topos-prompt`: 分节式系统提示词装配。

### Modified Capabilities

- （无）本 change 不修改 `apps/backend` 任何既有行为。

## Impact

- 新增：`packages/topos-core/`（源码、测试、README）。
- 工作区：`pnpm-workspace.yaml` 已含 `packages/*`，无需改结构。
- 依赖：仅 Node 内置 + 类型依赖；禁止引入 LangChain / Deep Agents / Pi / Claude Agent SDK / Vercel AI SDK 等 agent 编排框架。
- 非影响：后端文档 agent、前端面板、`ppt-master` 技能正文。

## Non-goals

- 不实现模型客户端与 tool-calling 循环（见 `topos-agent-loop`）。
- 不实现沙箱（见 `topos-sandbox`）。
- 不实现 WorkItem 树、记忆、插件运行时、多模态（见 design 的路线图）。
- 不接线 `apps/backend`、不改默认引擎。
- 不做浏览器端运行（协议子模块除外，它必须能被前端引入）。
