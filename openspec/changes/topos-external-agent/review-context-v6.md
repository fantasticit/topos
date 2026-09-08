# v6 对话历史共享独立审查

日期：2026-09-08。基线：`69432de8`，审查同一任务工作树的未提交增量。审查者未修改产线源码；以下结论来自当前代码、最小错误注入和定向测试，不以作者测试报告替代证据。

最终判断：R1、R2 均已修正并独立复验关闭，当前增量没有未关闭的实质问题，可以继续正常提交与推送门禁。同步中心仓后的 `a7d9cd3c` 另做了冲突复查，见末尾。

## 范围与任务对账

本轮满足用户提出的同一对话 `@Codex → @Claude Code → @Codex` 历史共享范围。新增逻辑位于外部插件服务与执行链路，没有界面改动，没有改变授权策略、工作树合入策略或两个 CLI 的内部历史协议。v6 沿用 v5 UX，不需要补录新界面图片。

| v6 任务                                  | 代码或测试证据                                                                                                                                                                                                        | 审查判断                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 对照旧交付链路并复现只发送本轮正文       | 基线 `task-execution.ts:executeInstruction` 直接使用 `instruction.text`；新增宿主切换用例要求后续输入出现前一个执行者的回复                                                                                           | 原缺口可由基线与新增断言证伪；没有把参考实现本身当作正确性依据 |
| 执行前读取父对话，独立复用 Provider 会话 | `service.ts:createExternalService` 使用 `workspaceId + ownerSessionId` 开会话；`task-execution.ts:executeInstruction` 在独占目录执行内读取；`conversation.ts:submitConversation` 与 Provider 精确恢复接口保持原有匹配 | 证据成立                                                       |
| 分离历史、本轮输入并过滤/截断            | `conversation-context.ts:conversationPrompt` 与 `visibleMessages`；`conversation-context.test.ts` 的角色、隐藏字段、旧事件、截断与 JSON 边界用例                                                                      | 证据成立；旧结果没有 `inputText` 时只共享已有回复，文档已明确  |
| 先记录交付文本、先投递结果再通知完成     | `input` 事件与 Provider 使用同一个 `prompt`；`finish` 在 `resultReady` 之后发终态                                                                                                                                     | 成功与失败路径均已复验；R1、R2 已关闭                          |
| 回归、变异、独立审查与推送门禁           | 任务仍为未勾选，作者正在执行后续验证                                                                                                                                                                                  | 没有提前勾选；本报告不代替推送门禁与真实 CLI 验收              |

v1–v5 为本轮未改动的历史任务记录，沿用其独立审查与验收文档；本轮不重复声称审查或运行了整个外部 Agent 功能的历史验收。

## 发现

### R1：完成通知先于结果投递，立即切换对象可能漏掉刚完成的回复（Major，已关闭）

原增量在 `task-execution.ts:executeInstruction` 中先执行 `options.notify(current, terminal)`，再进入 `finish` 写结果与投递收件箱。`external-conversation.ts:routeConversationInput` 在已有外部运行时允许再次提交；同一任务由 `ExternalManager.next` 等待上一轮 `active.done`，不同任务没有这个等待。因此用户看见回复终态后立即切换对象，下一任务可能先读取尚未包含该结果的父日志。

本轮实跑作者新增的结果投递门闩用例：`resultReady` 已进入但未放行时，`terminals` 实际为 `['completed']`，应为 `[]`。三个定向文件共 8 条，7 通过、此 1 条失败。

作者已将终态通知移到 `finish` 的 `await options.resultReady?.(task)` 之后。该修正保护成功路径，错误路径另列 R2，不把两者混成同一结论。

最终复验：结果投递门闩用例通过；宿主顺序切换对象与停止后立即继续两个定向用例通过。实际交付既包含上一执行者的回复，也没有带入撤销队列项。

### R2：结果持久投递失败时丢失回复终态（Major，已关闭）

修正前代码证据：`task-execution.ts:finish` 在结果写入和 `resultReady` 后才执行 `options.notify(task, { kind: 'terminal', ... })`。前述任一步抛错会越过该通知，落到 `task-manager.ts:ExternalManager.executor.start` 的 `.catch`；该处理只把任务索引改为 `failed`，没有发送 Provider 错误或终态事件。

宿主 `external-conversation.ts:emitConversationTask` 的普通状态分支只更新状态和收束会话；只有 `event.kind === 'terminal'` 才发送 `externalMessageEvent(..., done=true)`。界面 `transcript-external-message.ts` 使用 `payload.done` 冻结这条回复，因此任务会失败并释放会话，但最后一条回复仍缺少结束事件。

最小复现没有修改源码：通过 Vite SSR 加载当前 `managerFixture` 和 `createExternalManager`，仅令 `resultReady` 抛出 `Error('REVIEW_DELIVERY_FAILURE')`；正常 dispatch 后等待任务结束。实际输出：

```json
{
  "status": "failed",
  "error": "Error: REVIEW_DELIVERY_FAILURE",
  "terminals": [],
  "work": ["pending", "in_progress"]
}
```

本轮修正的是新增的终态丢失：`finishWithNotification` 捕获投递前失败，明确发送错误及 `failed` 终态；成功终态仍由 `finish` 在投递之后的回调发送。已经投递的终态不会在后续账本错误时重复发送。新增投递失败用例在本轮独立执行中通过，核对了错误通知、失败终态及不存在错误的完成终态。

复现中的工作项未结算是旧错误路径同时暴露的现象，不将其冒充本次顺序调整新引入的问题；本轮未声称根除整个持久化系统的故障恢复。

## 核对后成立的部分

- `conversationPrompt` 只装入明确允许的可见事件正文，不读 reasoning、系统提示词或工具结果；从同工作区父会话读取，新增宿主用例用同名异工作区、异会话的标记验证隔离。
- 当前 `instruction` 与历史 JSON 分开；原始 `@agent{...}` 用户事件不直接进入历史，旧结果不猜测已执行输入，队列未执行正文不会借历史绕过取消。
- 同一个任务后续轮次等待上一轮完整结束，再读取最新历史；入队内容仍是原指令，没有将共享包装持久回父对话形成递归膨胀。
- 两个 Provider 的会话精确恢复实现未改动；历史文本共享不会把两者的工作树内容合并。
- `input` 的完整实际交付文本先写入任务日志，大事件继续通过原有 BlobStore 机制保存，投影不临时拼接未记录内容。

## 本轮验证与限制

执行命令：

```powershell
pnpm --filter @topos/plugin-external-agent exec vitest run test/conversation-context.test.ts test/conversation-context-execution.test.ts test/domain-neutral.test.ts
pnpm --filter @topos/plugin-external-agent exec vitest run test/conversation-context.test.ts test/conversation-context-execution.test.ts test/domain-neutral.test.ts test/conversation.test.ts
pnpm --filter @topos/host exec vitest run test/external-conversation.test.ts -t '无主模型的同一对话|停止当前对话'
git diff --check
```

首次结果：8 条中 7 通过、R1 用例 1 条失败；R2 使用上述独立错误注入实跑复现。最终定向结果：插件 4 文件、11 条通过；宿主选定 2 条通过、同文件另外 7 条未运行，两个命令退出码均为 0。`git diff --check` 退出码 0。

新增变异脚本 `assets/mutations-context-v6.mjs` 已静态审查：按明确文本接点破坏实现，要求至少一条行为断言失败，在 `finally` 中逐字节恢复并核对 SHA-256。作者保存的结果为宿主历史接线 2 条失败、排队隔离 1 条失败、先投递后终态 2 条失败；本轮没有重复运行变异，但独立计算当前三个文件的 SHA-256，均与结果文件中的恢复值完全一致。

| 文件                      | 最终核验 SHA-256                                                   |
| ------------------------- | ------------------------------------------------------------------ |
| `service.ts`              | `ede6775625840f7275a9285e64209580710866b29e3bd8ffa8971f8118048333` |
| `conversation-context.ts` | `52ac806d265dc9b77e33f0e3166fadad2f24e7490f16267b04414dbb69aa07ce` |
| `task-execution.ts`       | `c929a2a658c4e793b8e55ca898d8925cdc817508cd44033957f6a68206737580` |

没有运行全仓测试、重复整包覆盖率，也没有把模拟 Provider 用例称为真实 Claude Code 兼容性验收。当前没有未关闭的 must-fix。

## 同步中心仓后的冲突复查

最终 HEAD `a7d9cd3c559874c02ea6fb29f2ba945771977e09` 已同步中心仓 `27031fdd`。本轮复核 `host.ts` 的 import 与 `dispatchInput`：保留主干 `defaultDriver`、`reserveAuditedRun`，外部队列继续通过 `publicQueueItems` 投影；已移走的原生排队/审计 import 没有剩余消费者。`run-dispatch.ts` 与 `origin/main` 没有 diff；外部路由仍先于主模型校验，返回原生路径后才进入主干预算预留和治理审计。没有发现冲突处理改变这两条路径。

rebase 后再次核验上表三个源码摘要，与已通过定向测试的字节完全一致。上述行为命令在 rebase 前运行；本轮对 rebase 仅做所述代码与摘要复查，不冒充重新运行了 rebase 后的宿主测试。
