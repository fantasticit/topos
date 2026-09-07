# 外部 Agent 独立代码审查

审查日期：2026-09-07。范围：本工作树相对 `origin/main` 的外部 Agent 未提交变更。审查者未参与业务实现，未修改业务源码；读取了 AGENTS、Git 工作流、评审规则、总体架构、本 change 的 design/spec，以及插件、两个组合根和桌面公开调用链。以下以复现时的当前代码为准；行号可能随后续修正漂移，应同时按函数定位。

总体判断：**暂不建议交付**。下面四项均有直接复现，其中作用域串用和首次持久化失败后的不可恢复绑定应先修复。没有把既有测试通过作为实现正确的替代证据。

## 1. [P1 / Major] 外部会话索引缺少平台用户与工作区，恢复会串用其他作用域的会话

**代码证据**：

- `packages/topos-plugin-external-agent/src/session-binding.ts:15-16`，`key(sessionId)` 固定返回 `topos.external-agent/sessions/${encodeURIComponent(sessionId)}.json`，不包含用户或工作区。
- `packages/topos-core/src/composition/process.ts:207`，`ProcessContext.docs` 的根是整个 `home`，不是用户目录。
- `packages/topos-cli/src/commands/external-session.ts:224-231`，`resolveBinding` 找到该全局绑定后只比较 agent/project，没有校验当前用户或选中的 workspace；`openExternalSession:61` 直接采用旧绑定的 `workspaceId`。
- `packages/topos-plugin-external-agent/src/task-types.ts:23-25` 没有 `userId`；`service.ts:38`、`:80` 用任务的 workspace/session 标识调用**当前宿主用户**的 `openSession`。任务索引和收件箱同样只有 task/session 维度。

**触发条件与后果**：同一 TOPOS_HOME 下，先以 `TOPOS_USER=user-a / TOPOS_WORKSPACE=workspace-a / --session same-id` 创建外部会话，再以另一个工作区或平台用户恢复 `same-id`。新用户/工作区不会得到自己的会话，也没有归属错误，实际解析到原绑定。已有任务的原任务文本、原项目路径会出现在另一用户的授权请求中；若继续授权，代码会恢复原 Provider 会话，并在当前用户目录下镜像日志。

**本次直接证据**：通过正式 `openExternalSession` 入口，临时数据根中依次得到：

```text
FIRST workspace-a same-id
REQUESTED_WORKSPACE_B_RESOLVED workspace-a
REQUESTED_USER_B_WORKSPACE_B_RESOLVED workspace-a same-id
```

另一个探针先在 `local/default/original` 完成任务 `first`，再以 `other-user/other-workspace` 打开 `original` 并提交追加指令。通过实际客户端帧读到：

```text
CROSS_USER_RESOLVED_WORKSPACE default
OTHER_USER_RECEIVED_ORIGINAL_TASK true
PROMPT_ORIGINAL_DIRECTORY true
```

该探针随后明确拒绝授权，没有启动 Provider。原数据根为系统临时目录，未使用真实用户任务。**已证实，可证伪**：应增加两个不同 user/workspace 使用相同 sessionId 的真实宿主回归，断言读取、授权、恢复和结果投递均不跨作用域。

## 2. [P1 / Major] 首次任务索引写入失败会留下永久失效的会话绑定

**代码证据**：

- `packages/topos-plugin-external-agent/src/task-repository.ts:63-65`，`TaskRepository.save` 先 `journal.append`，再 `docs.write(taskKey(...))`。
- `packages/topos-plugin-external-agent/src/service.ts:38-45`，前一步的 journal mirror 已经将 `taskId` 写入持久会话绑定。
- `packages/topos-plugin-external-agent/src/direct.ts:38-40`，后续提交看到 `binding.taskId` 就直接 `manager.send`，不会处理任务索引不存在。
- `packages/topos-plugin-external-agent/src/task-lifecycle.ts:12` 的恢复只遍历 `repository.list()`；后者只枚举任务索引文档，不从已经追加的任务状态事件重建缺失索引。

**触发条件与后果**：首次提交时，绑定持久化之后、任务索引写入之前进程退出，或只有该次任务索引写入发生临时 IO 失败。日志里已有完整任务状态、绑定里已有 taskId，但索引缺失。即使 IO 恢复或宿主重启，该外部会话之后每次提交都报“找不到指定的外部任务”，恢复逻辑也不会修复，用户只能另建会话或手工改数据。

**本次直接证据**：用生产 `createExternalService`、`createDirectSubmitter` 和 `bindExternalSession`，只让首次 `docs.write('topos.external-agent/tasks/...')` 抛一次错误；其余文档与事件写入成功。恢复后再次提交输出：

```text
ATTEMPT 1 injected one-time task-index write failure
ATTEMPT 2 找不到指定的外部任务。
BINDING ... "taskId":"0fb296f3-4151-47bb-b8b0-3dc248739486"
TASKS []
```

**已证实，可证伪**：应在这个准确的双写断点注入失败，验证重启后可以重建已记录的任务，或者使绑定恢复到可重新提交的状态；不能以正常退出路径覆盖此故障窗口。

## 3. [P2 / Major] 恢复外部会话后执行 `/new` 会复制旧 taskId，新会话无法提交

**代码证据**：`packages/topos-cli/src/commands/external-session.ts:62` 保存完整的 `selected = binding`；`:86` 为新会话绑定 `{ ...selected, sessionId }`；`:105-107` 的 `renew()` 只替换 sessionId。恢复出来的 `selected` 含旧 taskId，因此 `/new` 后仍指向旧任务。`packages/topos-cli/src/repl/commands.ts:156` 是实际 `/new` 调用者。

**触发条件与后果**：完成一条外部会话，退出并用原 sessionId 恢复，执行 `/new` 后发送任意指令。新 sessionId 被持久绑定到旧 taskId，`manager.send` 的会话归属校验拒绝它，后续发送持续失败。直接新建、尚未经过恢复的终端会话不一定触发，因此现有首次执行/恢复用例没有覆盖此问题。

**本次直接证据**：临时 TOPOS_HOME，正式 `openExternalSession → beginTurn → close → openExternalSession → renew → beginTurn`；Provider 使用协议替身。收到真实编码后的客户端帧：

```json
{
  "type": "run.finished",
  "status": "error",
  "error": { "code": "RUN_BODY_FAILED", "message": "外部任务不属于当前会话。" }
}
```

**已证实，可证伪**：从一个已持久 taskId 的恢复会话执行 `/new`，新任务必须取得新的 taskId 和新的 Provider 会话，不沿用旧任务引用。

## 4. [P2 / Major] Windows 下配置有效 `.cmd` CLI 入口无法启动

**代码证据**：`packages/topos-plugin-external-agent/src/node/bootstrap.ts:10-11` 无条件 `spawn(message.command, message.args, ...)`，没有区分 Windows 批处理入口。配置允许用户提供程序路径，默认 Codex 名称也是 `codex`（`src/config.ts:14`）。Windows 上 `.cmd` 不能作为普通可执行文件直接 spawn；Node 官方要求通过 shell 或 `cmd.exe` 启动这类入口，见 [Node.js 官方文档](https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows)。

**触发条件与后果**：用户的 CLI 入口是 `.cmd` 包装脚本，例如通过 Windows 包管理工具安装的命令包装器，或在配置中选择现有 `.cmd` 文件。检测与真实启动共用此监督器，两条路径都会失败；有效 CLI 被报告为不可用。当前机器 PATH 优先找到的是原生 `codex.exe`，所以当前机器的真实 Codex 成功不能覆盖这种安装形态。

**本次直接证据**：在临时目录创建只输出 `codex-cli 0.139.0` 的有效 `codex.cmd`，调用生产 `createNodeProcessSupervisor.launch({command: absoluteCmdPath, args:['--version'], ...})`：

```text
CMD_EXIT {"code":1}
CMD_OUTPUT []
```

**已证实，可证伪**：以实际 `.cmd` 包装器验证检测、stdio 往返和取消，不能把任意命令整体拼入 shell 字符串解决，否则又引入路径/参数转义问题。

## 核对后成立的部分

- 授权拒绝之前仅探测路径/Git 元数据；任务工作树在取得授权后的执行函数内才物化，Provider 也在该处启动。
- 授权快照包括任务文本、档案、路径、Git 基线和权限；应答返回后重新核对指纹与 revision，授权授予仅留在当前管理器内存中。
- Codex 按精确 threadId 恢复并核对返回标识；Claude 按精确 sessionId 恢复并拒绝意外换会话。取消通过独立的任务 AbortController 传入 Provider，不依赖主模型运行信号存活。
- 结果包裹文本先进入扩展事件，投影只读取已记录文本；结果投递在文档互斥下根据 instructionId 检查会话日志，可覆盖“追加事件后、删除收件箱前”重试窗口。
- 两个组合根都实际注册外部工作项执行器、注入六个工具并接通直接外部会话；桌面输入在主模型校验之前分流，CLI 也在原生配置流程之前分流。
- Git 创建、差异指纹复核和合入的主调用链已经接线；未发现使用跳过 hooks 的参数。工作目录锁的等待信号可响应取消。

## 本次验证边界

本次运行了上述四项定向探针，并做了一次任务管理器正常完成的对照探针（输出 `completed`）。没有再次运行全包测试或把作者日志当作新鲜证据。临时探针没有编辑业务源码；临时运行数据保留在系统临时目录以便追查。

Windows Job Object 代码在启动真实程序前分配监督归属，这一顺序成立。Unix 分支只杀原进程组，尚未实测外部程序自行创建新 session/process group 的后代；因此这里不把“任意后代全部回收”写成已经验证成立。Claude 的真实安装与认证不在本次环境中，不能把协议替身当作真实 Claude 验收。

## 第一次修正后的独立复查（2026-09-07）

本节是对修正后代码的新一轮结果，保留前文作为历史问题记录。**第 1、2、3 项在本次复查范围内可以关闭；第 4 项的普通启动已恢复，但特殊字符转义引入了新的执行问题，仍不能关闭。** 本轮未修改业务源码。

### 已确认修复的三项

1. **用户与工作区隔离**：`scope.ts`、`session-binding.ts` 现在按 user/workspace/session 组成键，并校验绑定内容；任务与事件按用户隔离，工作项缓存和结果投递增加 workspace 维度。正式 CLI scope 回归通过。另用一个真实 CLI 外部运行时，在工作区 `a`、`b` 各运行名为 `same` 的会话：各自任务列表和收件箱只有各自的 taskId；`a` 会话用户日志只有 `a-private-task`，`b` 只有 `b-private-task`。另建 `user-b` 运行时后，任务列表长度为 0，按 `user-a` 的 taskId 读取被拒绝为“找不到指定的外部任务”。这验证了执行与结果投递，而非只检查绑定键的字符串。
2. **首次索引写失败恢复**：`TaskRepository.load/repairIndex` 现在从任务追加日志读取最新状态，`list` 也会从已发布绑定发现缺失索引。原单进程故障回归通过。额外运行两个独立 Node 进程：第一进程在首次任务索引写失败后直接退出，不调用 runtime.close；第二进程从同一个临时 TOPOS_HOME 启动。实际输出为 `RESTORED {status:"interrupted",queue:[],inputs:[]}`。重新授权并发送 `new-instruction` 后得到 `FINISHED {status:"completed",sameTask:true,inputs:["new-instruction"]}`。旧的 `must-not-replay` 没有进入 Provider 输入，任务标识保持不变。
3. **恢复会话后的 `/new`**：`newSessionBinding` 显式删除 taskId。正式 `external-renew.test.ts` 已通过完整的首次执行、退出、恢复、renew、再次执行路径；断言两个平台 taskId 和两个 Provider sessionId 各不相同。

### [P1 / Major] 第 4 项仍未关闭：`.cmd` 包装器的 `%*` 转发会把带引号参数中的命令实际执行

**当前代码位置**：`packages/topos-plugin-external-agent/src/node/bootstrap.ts:9-11` 使用 `cross-spawn` 执行解析后的程序和参数；`node/supervisor.ts:37` 选择 cross-spawn 模块。`resolveProgram` 与 Windows Job 的启动顺序没有阻止下面的参数解释问题。

**最小触发条件**：Windows 上存在普通 CLI `.cmd` 包装器，其内容如下；这是新增 windows-entry 回归使用的同一种 `%*` 转发形态。

```bat
@echo off
"<绝对 Node 路径>" "%~dp0program.cjs" %*
```

`program.cjs` 只执行 `console.log(JSON.stringify(process.argv.slice(2)))`。经生产 `createNodeProcessSupervisor` / `capture` 传入两个本应是纯数据的参数：

```js
['--model', 'safe"&&echo SHELL_INJECTION&&'];
```

**本次实际输出**：

```text
code: 1
stdout:
["--model","safe\""]
SHELL_INJECTION
stderr:
'"' is not recognized as an internal or external command,
operable program or batch file.
```

这不是字面参数显示变化：独立一行 `SHELL_INJECTION` 是参数中的 shell 命令被执行。原本的程序收到的 model 值也已被截断。完整探针只在系统临时目录写入包装器和 argv 打印脚本，注入动作只用了无副作用的 `echo`。

**根因核对**：当前安装的 `cross-spawn/lib/parse.js` 只对 `node_modules/.bin/*.cmd` 匹配项启用 `needsDoubleEscapeMetaChars`；一般 `.cmd` 用一层转义。遇到含 `"` 的参数，再经该包装器 `%*` 展开时，剩余元字符进入了命令解释。另一个参数保真探针 `['end\\\\', '&&echo SHELL_INJECTION&&']` 虽未执行额外 echo，却把参数边界合并，说明还存在尾反斜杠保真问题。

**后果与关闭条件**：用户配置的模型参数或 Provider 恢复标识经过 `.cmd` 时，不能保证作为原始参数交付，而可能触发附加 shell 命令。应保证文字原样交付；如果这种包装器无法安全承载某类字符，应在启动之前明确拒绝该类输入。现有 `space value` 和 `a&b` 用例不足以覆盖引号与二次解析组合。

### 本轮实际执行的验证

- `packages/topos-cli`：`pnpm exec vitest run test/commands/external-scope.test.ts test/commands/external-index-recovery.test.ts test/commands/external-renew.test.ts`，3 个文件、3 条用例通过。
- `packages/topos-plugin-external-agent`：`pnpm exec vitest run test/node/windows-entry.test.ts test/node/supervisor.test.ts`，2 个文件、2 条用例通过；覆盖基本 `.cmd` stdio 和停止后后代进程消失。
- `packages/topos-host`：`pnpm run typecheck`，退出码 0。复查途中发现的 `workspace.diff` 多余第三参数已由实现者移除，本次类型检查在移除后运行，故不列为未解决问题。
- 额外定向探针：两个进程的索引丢失恢复、同名会话的真实工作项/收件箱/日志隔离、普通 `.cmd` 的引号/元字符/反斜杠参数保真。前两项符合预期，后一项得到上述失败证据。

实现者另行发现的两轮之间 `wait` 短暂返回 queued 问题不属于此处四项原复现，本轮尚未复查其后续修正。

## 第二次修正后的独立复查（2026-09-07）

本次结论：**原第 4 项及前次复查追加的批处理参数执行问题，在所检查的入口和输入类别内可以关闭；两轮切换时等待调度的修正，经源码复核未发现仍可复现原提前返回路径的缺口。** 连同上一轮结果，原四项发现均已处理。本结论限定于这些发现，不扩展为整个功能或全部平台验收通过。

### 批处理拒绝边界与零启动顺序

`node/batch-arguments.ts:validateBatchArguments` 对 Windows 下不以 `.exe` / `.com` 结尾的入口，检查命令路径和参数中的引号、百分号、感叹号、脱字符、CR/LF、NUL，并另外拒绝末尾反斜线参数。因此，上一轮的引号加命令运算符组合、百分号替换、延迟替换样式文本、脱字符、换行/NUL 和尾反斜线类别均落入拒绝条件。正常原生 `.exe` / `.com` 保持直接参数传递，不受到这项批处理限制。

`node/supervisor.ts:launchManaged` 的顺序现在是 `resolveProgram → validateBatchArguments → programEnvironment → resolve cross-spawn → spawn`。拒绝发生在 bootstrap 监督进程创建之前，而不是先启动程序再尝试取消。路径解析在此前只做文件查找，没有进程启动调用。Windows Job 的归属建立仍早于向 bootstrap 发送 `start`。

### 两轮之间的等待

`task-manager.ts:next` 在前一轮还活着时保存 `scheduled` Promise，该 Promise 覆盖前一轮结束后的任务状态读取以及下一次 `next`；开始工作项派发时，又用 `starting` Promise 覆盖工作项存储读取和 `in_progress` 更新。`scheduled` 在读取最新状态后、调用下一次 `next` 的同一同步继续段中移除；下一次 `next` 在其第一次异步挂起前登记 `starting`，没有原先“active 已移除，而后续派发无人记录”的异步窗口。

`wait` 现在依次观察 `active.done`、`starting`、`scheduled`，等待其中存在的承诺，随后重新读取任务状态并推进尚未派发的队列。前一轮结束后，即使第二轮还没有进入 `active`，上述两个承诺也会让等待继续。已有 `direct.test.ts` 同时断言执行顺序和 `completed` 终态，能够区分“第二轮文本已经进入适配器，但 wait 返回的仍是 queued”的原问题。

### 证据时间边界

本轮开始时按要求进行了动态复查；随后收到“只读复查、不得再执行探针”的追加限制。限制到达时，下列先前已经提交的工具调用已执行完成，不能将它们描述为未发生：

- `pnpm exec vitest run test/direct.test.ts test/task-manager.test.ts test/task-queue.test.ts test/node/windows-entry.test.ts test/node/supervisor.test.ts`：5 个文件、11 条用例通过，退出码 0。包括正常 `.cmd` 版本检测、stdio、停止和后代进程消失。
- 对此前最小注入输入及尾反斜线、百分号、感叹号、脱字符、换行、NUL 类别做拒绝检查，并在宿主进程内计数 `node:child_process.spawn` 调用：每次均为 `rejected: true, starts: 0`，没有为被拒输入启动监督进程或 Provider。
- 正常 `.cmd` 参数保真对照与原生 `.exe` 参数保真对照均输出 `code: 0, exact: true`。

**收到追加限制后没有再执行任何新的动态测试或外部命令**。此后仅依据已读取源码完成上面的静态核对并更新本文；没有运行原计划中人为暂停两轮交接的调度探针。因而两轮交接部分的证据是源码分析和限制前已完成的直接回归，不声称额外受控交错试验已经做过。本轮未修改业务源码。

## Rebase 后的最终增量审查（2026-09-07）

审查起点：分支 `codex/feat-external-agent` 的 `70f63772`，基于最新中心仓 `a8727acb`；并阅读了随后补入的 CLI 直接执行能力开关修正及对应回归。此轮只读源码、Git 差异和文档，没有运行外部 CLI、参数探针、构建或测试；正式构建和门禁由主线程执行，其结果不在这里提前背书。

### 增量核对结果

- `git range-diff b837153f..bdc558af a8727acb..70f63772` 仅显示原 `run-driver.ts` 的等价箭头函数格式变更不再出现在补丁中。没有发现 rebase 改写、丢失外部 Agent 业务改动。
- 桌面正式 `shutdownHost` 仍先停止监听，再等待外部运行时关闭，之后释放会话锁并销毁宿主；外部运行时仍先结束任务、清理监督器，再释放其会话上下文。CLI 的进程/会话收尾与主模型运行层释放保持分离，运行层扩展的结束不会自行取消外部任务。
- 主干新增的事件流锁覆盖序号分配、追加和索引刷新；插件的任务事件追加完成之后才镜像会话事件，没有在同一事件流锁内递归追加。外部任务事件存储没有开启主干的旧重复序号重排选项，因此任务快照游标不会因该兼容恢复被隐式重编。结果投递仍经过其用户/工作区/会话收件箱及独立投递锁。
- App 中的新建入口、首次使用入口、外部输入区、配置页和任务详情仍由实际组合根装配；RPC 端口携带工作区。主干新增资料库删除/预览以及 AppWorkspace import 整理没有覆盖这些连接。
- CLI `tryExternalRun` 的后续修正现在在外部分流之后、读取任务正文与打开外部会话之前同时检查 `work` 和 `externalAgent`，与 CLI 委派及桌面 `requires: ['work']` 一致。新增回归从正式 `runCommand` 入口检查新建零启动，并对已绑定会话检查停用后不产生新 Provider 请求；本轮只核对代码与断言，未执行该回归。

### [P1 / Major] 新发现：跨会话查询失败会沿用旧外部绑定，并改变原生会话提交权限

**代码证据**：`packages/topos-app/src/features/external-agent/application/use-external-tasks.ts:33` 的错误分支执行 `setState(current => ({ ...current, sessionId, error }))`，保留上一会话的 `binding/tasks`，同时把状态归属改成当前 sessionId；`:48` 随后因 sessionId 相等将该旧数据返回。`AppComposerDock.tsx:18-20` 仅判断绑定非空就使用 `ExternalComposer`；后者 `ExternalComposer.tsx:35` 固定提交 `sandboxMode: 'danger-full-access'`。`workspace-commands.ts:handleSend → app-flows.ts:sendLive → session-commands.ts:submitTurn` 将该 payload 的 sandboxMode 传到正式 `session.submit`。

**具体触发**：先打开外部会话 A，使钩子存有 A 的绑定；再切换到已有原生会话 B。B 的 binding/tasks 查询任意一个失败时，错误分支将 A 的绑定保留下来并归入 B。无需修改服务端数据，一次独立的外部任务查询失败就能触发。

**后果**：B 显示 A 的任务信息和外部输入区；从该输入区发送到 B 的指令使用完全访问模式，而非 B 原来选定的权限模式。服务端读取 B 的真实绑定后会按原生会话处理，因此仅在服务端校验任务归属不足以阻断这条错误的权限提交。新 port/工作区沿用相同 sessionId 时，缓存也缺少 port 维度，需一起处理。

**判定与关闭条件**：这是当前代码的确定性状态转移和真实提交链路结论，本轮遵守只读约束，没有做动态复现。需要在会话或 port/工作区身份变化后，失败状态返回空绑定/空任务，且不能把旧数据重新标记成新身份；应补外部 A 切原生 B 后查询失败的回归，检查输入区类型和实际提交权限。此项在本节写入时仍待实现者修正。

### 文档范围

README 与 verification 明确区分了真实 Windows Codex、假 Provider 契约、离线 UI 夹具、未完成的真实 Claude 验收、未实测的 Unix 进程组以及未制作的安装包，未把旧基线失败描述为全仓全绿。对 verification 表中 Git 的“并行隔离”用词提出了证据范围修正：可定位的并行任务用例使用替代 WorkspaceManager，真实 Git/真实 Codex 脚本为顺序执行，应写成“工作树隔离”，并将并行委派注明为契约层证据；实现者已接受此建议，最终文本仍应按实际修改核对。

## 跨会话查询失败问题的关闭复查（2026-09-07）

**状态：上述新增 P1 经当前代码的只读复核可以关闭。** 本轮读取了修正后的 `use-external-tasks.ts`、`ExternalComposer.tsx` 和两处对应测试，没有运行测试、Provider、参数探针或其他执行验证；正式测试结果仍由主线程记录。

- `useExternalTasks` 的缓存现在记录 `port` 与 `sessionId`。成功响应同时写入这两项身份；失败仅在二者都与当前缓存一致时保留同一查询的旧数据，跨身份失败明确写入空 binding/tasks，不再将 A 的数据标记成 B。
- 返回阶段要求传入 port 有效，且与缓存 port、sessionId 同时一致。因此切换会话、切换工作区产生新 port，或停用导致 port 缺席时，在新请求返回之前也不会暴露旧绑定。返回对象只含 binding/tasks/error，没有把内部 port 泄露到公开结果。
- 原有 effect 清理仍把旧请求闭包置为 disposed，并清除其定时器；旧请求晚返回时，成功与失败分支都检查该标记。结合返回阶段的身份检查，未发现旧响应重新暴露到新会话的路径。
- `ExternalComposer` 改为原样提交 `props.state.sandboxMode`，即使未来输入区误分类，也不会自行把原生提交升级为 `danger-full-access`。真实外部会话的任务权限仍由后端冻结授权与 Provider 配置决定，此改动没有把外部任务授权交给前端字段。
- 新增镜像用例 `test/features/external-agent/application/use-external-tasks.test.ts` 分别覆盖 sessionId 变化、工作区 port 变化、停用三种情形，并检查最终空绑定与空任务；`external-controls.test.tsx` 检查实际提交 payload 保留 `workspace-write`。断言针对状态和提交行为，覆盖本次发现的区分点。本轮没有运行它们，故不把实现者报告的红绿结果作为独立执行证据。

此前原四项发现与这次新增的缓存/权限问题，在各自记录的静态或动态复查范围内均已关闭；未发现本次修正引入的新代码缺陷。该关闭结论不替代待完成的正式构建、类型检查和推送门禁，也不扩展到文档中明确未验收的 Claude、Unix 或安装包范围。

## Git 钩子环境污染修正的独立只读审查（2026-09-07）

范围：新增 `test/git-environment.ts`、两处直接 Git 夹具接线、`test/node/git-environment.test.ts`、验收脚本的直接 Git 环境，以及生产环境传递的相关边界。本轮只读文件，未运行测试、Git 命令或执行探针；主仓元数据恢复操作和执行者报告的红绿结果不由本轮独立背书。

### 夹具修正：可以关闭

- `gitTestEnvironment` 使用大小写不敏感的 `^GIT_` 过滤，覆盖仓库、工作树、公共目录、索引和 Git 配置环境变量，同时保留 PATH 等启动需要的普通环境。
- `test/git-fixture.ts` 在任何 Git 调用之前生成净化后的 env，并实际传入其 `execFileSync` 闭包。`test/node/workspace.test.ts` 的直接 `execFileSync` 同样传入该 helper 的结果。检查本包测试目录后，没有发现同类直接 Git 调用遗漏；新回归用于创建诱饵仓库的调用也传入独立净化的环境。
- 回归显式向真实 fixture 注入另一临时仓库的 `GIT_DIR`、`GIT_COMMON_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE`，没有篡改全局 process.env。它检查诱饵 config 字节不变、诱饵 index 在操作前后都不存在，以及 fixture 的实际仓库根和干净状态，既能识别目录重定向，也能识别只遗漏索引变量的污染。后两项 index 断言是本次审查建议后补入，已再次只读确认。
- `assets/live-codex.mjs` 的直接 Git 闭包也单独使用清理过 `GIT_*` 的 gitEnv，处理了验收脚本中的相同调用形态。没有因修复夹具而更改生产 GitCommands；`src/node/git.ts` 仍独立清理 `GIT_` / `TOPOS_`。

### 生产环境传递的后续发现：Provider 仍收到调用者的 Git 绑定变量

`src/providers/shared.ts:providerEnvironment` 当前只删除 Topos/模型凭证和嵌套执行标记，仍保留 `GIT_DIR`、`GIT_COMMON_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE` 等。`providers/codex.ts` 与 `providers/claude.ts` 都将其结果直接传给监督器。生产 `GitCommands` 的清理仅作用于 Topos 自己的 Git 子进程，不能清理这个独立的 Provider 启动环境。

因此，从 Git 钩子环境中启动 Topos 时，工作树准备路径虽然已经净化，随后启动的 Provider 却仍带有指向调用仓库的绑定；若外部 CLI 或其 Git 子进程沿用这份环境，Git 操作会被定向到原仓库或原索引，违背所选执行目录的预期。**已确认的是原始变量实际进入 Provider 启动参数的代码路径；本轮没有执行真实 Codex/Claude 验证其后续环境处理，不将条件性后果冒充动态复现。**

该传递缺口已反馈实现者，建议在 Provider 环境边界也移除 `GIT_*`，并通过既有假 supervisor 的 launch 环境断言验证，不需要再执行带诱饵变量的真实外部 CLI。本节写入时，该后续发现尚未复核关闭。

## Provider Git 环境传递缺口的关闭复查（2026-09-07）

**状态：可以关闭。** 本轮只读核对当前 `providers/shared.ts`、两个 Provider 的启动调用、既有 Codex/Claude 契约用例和 `fake-process.ts`，没有运行测试、外部 CLI 或 Git 环境探针，也没有修改业务代码。

`providerEnvironment` 的统一过滤正则已加入 `GIT_`，继续使用大小写不敏感匹配，覆盖包括小写 `git_index_file` 在内的 Git 绑定及配置环境变量。函数先复制输入再过滤，不修改宿主原始环境；PATH、HOME 等普通配置仍按原值保留。Codex 与 Claude 的 `supervisor.launch` 均继续调用这一共同函数，没有发现绕过该过滤的启动分支。

两个现有恢复契约都向适配器传入 Git 仓库/公共目录/工作树/索引绑定和对应的 Topos/模型凭证；`fakeProcess` 在实际 `launch(options)` 入口记录收到的对象，断言检查的是 `supervisor.launches[0].env` 恰好保留 PATH/HOME。因此这些断言守住了适配器到监督器的实际传递边界，而非仅测试 helper 的孤立返回值。原有精确会话恢复、文本去重和协议请求断言也保留。

实现者报告的先红后绿、三文件十一条通过及插件构建成功，由其正式验证记录承载，本轮没有独立重跑，不将该报告表述为自己的动态证据。静态关闭仅说明已确认的 Git 变量传递路径被切断，不声称新增完成真实 Claude 或外部 CLI 的环境继承验收。此前夹具污染和此处生产传递两个问题，在各自记录的复查范围内均已关闭。
