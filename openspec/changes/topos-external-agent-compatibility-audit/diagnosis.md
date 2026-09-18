# 外部 Agent 兼容性与错误交付排查

> 本文保留修复前的诊断快照；用户随后授权修复，最终改动与验证见 [verification.md](verification.md)。下文“未修改生产代码”与红色用例均描述排查阶段。

日期：2026-09-18。审计基线：中心仓 main `d19942ed`。

## 范围与结论

本次按用户报告的 `@` 外部 Agent 故障，检查 main 中全部三家本机接入：Claude Code、Codex、Gemini CLI；检查桌面 `@`、独立外部会话、模型工具委派、团队成员和 CLI 宿主共用的执行链路；补查团队远程 A2A 错误处理。

不包括原生模型 API、MCP、未合并分支上的新 provider。未调用真实模型生成任务或远程 A2A 服务。

**Claude 确实存在“检测不足 + 失败原因未交付”的完整缺陷链，Codex 有同类诊断丢失。Gemini 对本次 stderr 故障的处理正确，但三家共同受到入口不消费检查状态的问题影响。**

本次是排查交付：未修改生产代码，新增期望行为测试仍为红色。未提交、推送或创建 PR。

## 已确认发现

### P1：Claude 启动失败没有错误原因

- `packages/topos-plugin-external-agent/src/providers/claude.ts:245` 把 stderr 仅作为 observation 发送。
- 同文件 `:285` 的错误来源只有解析异常、协议错误、进程 error，没有 stderr，也没有失败兜底。
- CLI 只向 stderr 写错误并退出 1 时，实际返回 `{ status: 'failed' }`，`error` 为 undefined；不产生 error 事件。
- `packages/topos-host/src/external-presentation.ts:95` 将 observation 交给工具投影，stderr 不产生用户错误正文；`:104` 只有 error 事件才生成错误消息。
- `packages/topos-plugin-external-agent/src/task-execution.ts:186` 只有 result.error 存在时才补充失败正文。

因此错误原文保存在任务日志，但没有进入对话错误正文或任务 error 字段。失败状态本身仍然存在，不能称为“所有日志都丢失”。没有 stderr 的异常退出同样缺少兜底原因。

团队调用复用同一适配器，拿不到具体原因后，会退到成员层的泛化说明。桌面与 CLI 宿主也共用这份适配器。

### P1：Claude 检测参数与执行参数不一致

- `check.ts:83` 只检查 `--include-partial-messages` 与 `--resume`。
- `providers/claude.ts:187` 实际每次都传 `--permission-prompts none`，还会传输出格式、权限模式等参数；配置 effort 后还会传 `--effort`。
- 注入一个帮助中只有前两个参数、认证成功的程序，检测实际得到 ready。

这证明检测可错误放行不支持执行参数的程序。用户现场具体是哪一个参数、哪一版 CLI 触发，尚无原始 stderr/版本证据，不能断言。数字版本在当前实现中只用于记录，没有最低版本比较。

### P1：共同入口没有使用已知不兼容状态

- `packages/topos-host/src/external-agent-rpc.ts:46` 的 list 返回配置，包括已保存 checks。
- `packages/topos-app/src/features/external-agent/application/use-external-recipients.ts:40` 只保存 profiles，`:71` 只按 enabled 过滤候选。
- `NewEngineSession.tsx:26` 的独立会话入口也只按 enabled 过滤。
- `packages/topos-plugin-external-agent/src/task-manager.ts:75` 只验证启用状态，派发前不检查兼容性。
- `packages/topos-plugin-team/src/node/local-agent-discovery.ts:87` 的自动发现只调用 `--version`，成功拿到一行文本就成为候选，并不验证执行能力。

所以“安装发现”“配置启用”“执行兼容”是三件独立事实，目前入口未把它们衔接。即使配置页已有 incompatible，也仍能在 `@` 中选择并启动。该项为调用链静态确认，未运行浏览器端到端复现。

### P2：Codex 启动 stderr 丢失具体原因

- `providers/codex.ts:120` 只把 stderr 记录为 observation。
- `:132` 异常退出改用 exit.error 或通用退出码文本。
- 故障注入实际返回“外部程序在轮次结束前退出（1）。”，遗漏注入的具体原因。

与 Claude 的区别是 Codex 会产生错误事件，并非完全没有错误提示。配置损坏、运行环境问题、旧程序启动失败等只写 stderr 的情况都可能失去关键诊断信息。

### P2：Codex 协议不兼容被归为认证未知

- `check.ts:68` 把第二阶段所有抛出的异常一律归为 auth-unknown。
- 注入 initialize 返回 JSON-RPC `-32601 Method not found`，实际状态为 auth-unknown，而不是 incompatible。
- 检测子进程的 stderr 回调在 `check.ts:161` 为空，连检测结果也无法保留这部分原文。
- 初始化和 account/read 成功也没有验证 thread/start、thread/resume、turn/start 的实际请求能力。此为检测边界，不意味着所有旧版本都必然失败。

## 各接入检查结果

| 接入        | 安装/兼容检测                  | 本次启动错误原文                                                  | 结论                                           |
| ----------- | ------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------- |
| Claude Code | 必需参数覆盖不足，能误报 ready | 未进入 result.error/error 事件                                    | 已用故障注入复现                               |
| Codex       | 有握手，但协议错误归类错误     | 被通用退出提示替代                                                | 已用故障注入复现                               |
| Gemini CLI  | 检查四个参数；认证明确为未知   | stderr 尾部进入错误结果与事件                                     | 本次对照用例通过，不能外推全部版本兼容         |
| 远程 A2A    | Agent Card 请求与字段检查      | HTTP 非成功、JSON-RPC error、任务 failed/canceled/rejected 均抛错 | 静态路径未发现同一种静默吞错；未做真实服务联调 |

Gemini 还有检测覆盖边界：实际执行可带 `--model`、`--include-directories`，检查只验证四个固定参数名，不验证全部参数值。这是后续兼容契约应覆盖的部分，尚未用真实旧版 Gemini 证明失败。

## 验证记录

新增 `packages/topos-plugin-external-agent/test/providers/compatibility-audit.test.ts`，使用可控 ProcessSupervisor 注入进程退出、stderr、帮助内容和 RPC 错误，不依赖网络、账号或固定 sleep。

| 期望行为                               | 实际结果                 |
| -------------------------------------- | ------------------------ |
| Claude 返回 stderr 原因                | 失败：error 为 undefined |
| Codex 返回 stderr 原因                 | 失败：只有通用退出码提示 |
| Gemini 返回 stderr 原因及错误事件      | 通过                     |
| Claude 缺少执行必需参数应 incompatible | 失败：ready              |
| Codex initialize 不支持应 incompatible | 失败：auth-unknown       |
| Claude 无输出失败应有兜底原因          | 失败：error 为 undefined |

原有 `test/check.test.ts` 8 条全部通过。总计 14 条：9 通过、5 失败，退出码 1。这些失败就是未修复缺陷的证据，不是完成修复的证明。

工作树未具备可执行的 Vitest 依赖，常规 pnpm exec 报命令不存在。为避免改业务依赖，在该 worktree 的临时目录 `out/agent-audit` 安装 Vitest 2.1.9 并配置源码别名后执行：

```powershell
node out/agent-audit/node_modules/vitest/vitest.mjs run --config out/agent-audit/vitest.config.mjs
```

依赖完整的环境可在插件包目录运行：

```powershell
pnpm exec vitest run test/providers/compatibility-audit.test.ts test/check.test.ts
```

本机只读命令确认版本：Claude Code 2.1.263、codex-cli 0.153.4、Gemini CLI 0.59.0；本机 Claude 帮助包含 permission-prompts。没有安装、切换或实跑历史版本，故不推断最低兼容版本号。

## 修复顺序建议

1. 首先让所有失败都有可交付的原因：优先保留结构化协议错误，进程失败时使用有界 stderr 尾部，再退到退出码/缺失终态说明；正常运行的 stderr 警告不应使成功任务失败。
2. 使兼容检测与实际执行能力一致，覆盖必需及已配置的可选参数，区分协议不兼容与认证未知，不猜最低版本号。
3. 将同一兼容判据接到调用入口；检查结果要绑定实际程序/配置并考虑失效，不能永久信任历史检测。未知认证不能直接等同不可运行。
4. 给公共执行结算层增加失败缺少原因的防线，补测结果落盘、实时显示、历史回放和团队成员错误传递。

若下一步改变候选或错误界面，需按仓库约定先完成 UX 初稿与设计归档。本次未进行界面实现，也未以诊断替代事前设计。
