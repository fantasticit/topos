# 本机编程引擎与工具执行：Topos 对 Cindy 差距调研

- 调研对象：Topos `main`（HEAD f32f3ba56）；Cindy 本地副本 `/private/tmp/claude-501/s/904744444592/scratchpad/ref/cindy`。
- 路径约定：Topos 路径相对 `/Users/custw/Documents/code/topos/packages/`；Cindy 路径相对 Cindy 仓库根。`LE` = `topos-plugin-local-engines/src`，`MC` = `packages/maker-core/src/agents`。
- 只读调研：没有运行产品、CLI 或测试。"体感后果"是根据代码机制推出来的，没有经过真机复现。
- 判定口径：缺失 / 有但明显差 / 持平 / Topos 更好。以下按用户体感影响从高到低排序。

---

## 1. 审批卡没有"本会话始终允许"｜缺失

- **用户体感后果**：在默认"越界询问"档，Codex 或 Claude Code 每次越界执行命令、写文件，都要单独点一次"允许"。同一条 `pnpm test` 跑十次就要点十次。用户最直接的感受是"老打断我"，这也是和在 Codex 里直接用差距最大的一点。
- **Cindy 做法与证据**：
  - 卡片的键盘操作是 Enter 允许一次、Ctrl+Enter 本会话始终允许、Esc 拒绝（`apps/desktop/src/renderer/components/new-chat/PermissionPrompt.tsx:10-13`）。
  - 卡片只取 `destination === 'session'` 的建议，把它显示为"本会话始终允许"，并写出具体范围（同文件 `:59-66`、`:126-160`、`:298-324`）。
  - Codex 侧，用户选会话级允许会映射成 `acceptForSession`（`MC/codex/index.ts:9147-9156`）；扩权请求用 `scope:'session'` 回复（`:11163-11165`）。
  - Claude 侧，会话级允许通过 `updatedPermissions` 回给 SDK（`MC/claude-code/index.ts:2977-3001`）。
- **Topos 现状与证据**：
  - Codex 只回 `accept` 或 `decline`，注释写明"不用 acceptForSession"（`LE/providers/codex-permission.ts:17-19`、`:124-126`）。
  - Claude 不回 `updatedPermissions`，也忽略 `suggestions`（`LE/providers/claude-permission.ts:9-11`）。
  - 宿主侧对插件发起的审批固定传 `userOnce: true`（`topos-host/src/plugin-session-permission.ts:172`）。核心见到 `userOnce` 就只生成"允许一次"这一个候选（`topos-core/src/security/approval-policy-gate.ts:436-439`），已保存的允许规则也不会代为放行（`topos-core/src/security/approval-policy.ts:336-337`）。
  - 平台本身已经有 `call | session | workspace` 三档范围和命令模式（`topos-core/src/protocol/requests.ts:225`），界面也能显示范围选项（`topos-app/src/features/conversation/ui/requests/ComposerPermissionAnswer.tsx:115-135`）。只是这条路对引擎被关掉了。
- **改进方向**：给引擎审批开放"本会话"候选，映射到 Codex `acceptForSession` 和 Claude 的会话级 `updatedPermissions`。工作区级持久规则可以先不开。

## 2. 没有"本轮改动"汇总，也不能撤销或重新应用｜缺失

- **用户体感后果**：引擎改坏了代码，用户只能自己去终端执行 `git checkout`。看不到"这一轮改了哪几个文件"，也没有一键撤销。在 Topos 里"回退到这里"只回退对话，不回退文件，用户很容易误以为文件也恢复了。
- **Cindy 做法与证据**：
  - 宿主侧有一套与引擎无关的"本轮变更集"：派发时开始捕获，用写时复制保存改前和改后的内容（`apps/desktop/src/main/turn-change-set/dispatchBoundary.ts:14-28`）。
  - 用 `diff` 库的 `reversePatch` 实现撤销（undo）和重新应用（reapply），并做状态校验（`turn-change-set/store.ts:2`、`:1419-1461`；`shared/turnChangeSet.ts:5-8`）。
  - Codex、claude-code、pi、acp 全部覆盖。对话里有 TurnChangesCard，提供撤销、重新应用、审阅三个按钮（`renderer/components/chat/TurnChangesCard.tsx:155-290`）。
- **Topos 现状与证据**：
  - 历史操作的预览固定 `filesCapability: 'unavailable'`（`topos-host/src/history/history-preview.ts:23`、`:135`），回退只作用于对话记录。
  - 本插件只把产出文件送进资料库做版本链（`LE/file-library.ts:1-16`），这不是"改前快照"。
  - 插件和应用层都没有撤销或回退文件的实现。（已检索 revert、undo、checkpoint，在 local-engines 和 conversation 范围内都没有找到。）
- **改进方向**：在宿主侧按轮捕获工作区改前快照，形成"本轮改动"卡片，提供撤销和重新应用。并发改动无法归属时，明确标为部分可撤销。

## 3. 文件 diff 只是纯文本，没有审阅视图｜有但明显差

- **用户体感后果**：Codex 改了文件，只能在过程卡里展开一段纯文本 `path + unified diff`，没有红绿着色，也不能按文件折叠。Claude 的 Edit 只能看到入参。审改动的成本很高。
- **Cindy 做法与证据**：
  - 订阅 Codex 的 `turn/diff/updated`，转成 `turn_diff` 事件（来源为既有调研 `cindy-cli-dispatch.md` a4，对应 `MC/codex/index.ts:4035-4043`）。
  - 右侧栏有 diff-panel（`renderer/components/diff-panel/DiffPanelShell.tsx`、`FileChangeGroup.tsx`、`useSessionDiffs.ts`），还有会话级审阅入口（`renderer/features/right-sidebar/plugins/review/useReviewSource.ts`）。
- **Topos 现状与证据**：
  - Codex 的 `fileChange` 被拼成 `${path}\n${diff}` 纯文本作为工具输出（`LE/providers/engine-events.ts:143-158`）。
  - 本插件没有订阅 `turn/diff/updated`（在 LE 内检索 `turn/diff` 无结果）。
  - 过程卡只渲染 plain 或 markdown 两种详情（`topos-ui/src/shared/ui/ProcessCard.tsx:193-245`）。
  - `DiffView` 组件已经存在（`topos-ui/src/shared/file-preview/ui/DiffView.tsx:60`），但只被资料库文件预览用到（`topos-app/.../transcript/InlineFilePreview.tsx:199`），没有接到引擎改动上。
- **改进方向**：给 `fileChange` 和 Claude 的 Edit/Write 提供结构化的前后版本，复用 `DiffView`。和第 2 条一起做成一张"本轮改动"卡。

## 4. 同一工作区的所有引擎会话被强制串行｜有但明显差

- **用户体感后果**：同一个项目开两个 Codex 会话（或一个 Codex 加一个 Claude Code），第二个必须等第一个整轮跑完才开始。在用户看来就是"发出去没反应"。原生 Codex 和 Cindy 都可以同时跑。
- **Cindy 做法与证据**：没有工作区互斥，允许多个会话同时在一个目录里改。变更集明确处理"另一会话在同一工作区重叠"的情形，这时归属只做尽力而为，并且不可撤销（`apps/desktop/src/shared/turnChangeSet.ts:20`）。
- **Topos 现状与证据**：
  - 每轮执行都包在 `workspace.exclusive(current.directory, …)` 里（`LE/task-execution.ts:86`）。
  - 锁的键是 cwd，也就是工作区根（`LE/node/workspace.ts:6-13`）。
  - 持锁贯穿整个 `action()`，等待方每 50ms 轮询一次，默认不设超时（`LE/node/execution-lock.ts:22-65`）。
  - 排队期间界面有没有专门的"等待中"提示：**未确认**。
- **改进方向**：取消按目录的整轮互斥（或改为只在必要的原子段加锁），把并发改动交给第 2 条的变更集去处理归属。

## 5. 引擎提问、计划审阅和 MCP 征询被直接拒绝｜缺失（平台能力已有，未接线）

- **用户体感后果**：
  - Claude Code 在计划模式下提交计划（ExitPlanMode）或向用户提问（AskUserQuestion）时，Topos 直接拒绝，模型只收到"无法向用户发起审批"。
  - Codex 的 `requestUserInput` 和 `mcpServer/elicitation/request` 同样被拒，于是需要确认的 MCP 工具在 Topos 里一律失败。
  - 用户会觉得"这个功能在 Codex/Claude 里能用，在这里坏了"。
- **Cindy 做法与证据**：
  - Claude 的 `canUseTool` 分三路：AskUserQuestion 转成 `ask_user_question`，ExitPlanMode 转成 `plan_review`，其余转成权限请求（`MC/claude-code/index.ts:1028`、`:2690-2697`、`:2548-2549`）。
  - Codex 的 requestUserInput 和 MCP elicitation 都有对应的 broker 和表单（`MC/codex/index.ts:9104-9118`、`:11501-11565`；`mcp-elicitation.js` 在 `:288` 引入）。
- **Topos 现状与证据**：
  - `QUESTION_TOOLS`（AskUserQuestion、ExitPlanMode、EnterPlanMode）会被直接 `deny(REFUSED_QUESTION)`（`LE/providers/claude-permission.ts:37-41`、`:48`、`:159`、`:225`）。
  - Codex 的扩权、带 `grantRoot` 的写入、提问、MCP 征询都按协议拒绝（`LE/providers/codex-permission.ts:24-26`；`LE/providers/json-rpc.ts:21-33`）。
  - 宿主已经提供 `ask` 端口（`LE/node/session-input/context.ts:168-181`），但引擎的提问路径没有接上。
- **改进方向**：把 AskUserQuestion、requestUserInput、MCP 征询接到现有的 `ask` 端口；计划审阅复用审批卡，提供"批准 / 修改后批准 / 拒绝"。

## 6. 运行中不能插话纠正（steer）｜缺失

- **用户体感后果**：发现模型跑偏时只有两种选择：停止，或排队等它跑完。原生 Codex 可以在一轮进行中补一句话纠正方向。
- **Cindy 做法与证据**：协议方法 `TurnSteer: 'turn/steer'`（`MC/codex/app-server/protocol.ts:1273`），实际调用在 `MC/codex/index.ts:16029`、`:16080`。中文界面的说法是"插话 / 当前工具结束后纠正"（`apps/desktop/src/renderer/i18n/locales/zh-CN/common.json:6119`、`:12683`），实现在 `renderer/features/cc-agent/CCAgentSessionView.tsx`。
- **Topos 现状与证据**：LE 内检索 `steer` 无结果。中途发送的输入只能进待发队列，等本轮结束（`LE/node/session-input/queue.ts:1-4`）。
- **改进方向**：Codex 走 `turn/steer`；Claude 往持久输入队列里推中途消息。在输入框里区分"排队"和"插话"两种发送方式。

## 7. CLI 一升级就要重新授权，文案还说错了原因；未安装时只能去终端｜有但明显差

- **用户体感后果**：
  - 用户执行 `npm i -g @openai/codex` 升级之后，Topos 里的引擎不能用了，要求重新授权，而提示写的是"安装位置已变化"。用户会以为自己装错了地方。
  - 未安装时只告诉用户"请在终端安装"，没有一键安装。
  - 没有版本门控：最低版本线一律不填，Codex 侧完全不做兼容性检查，CLI 太旧或太新导致协议不兼容时，只会在执行中才暴露。
- **Cindy 做法与证据**：
  - Cindy 自带并锁定 CLI 版本：下载、sha256 校验、打 `.verified` 标记（`apps/desktop/src/main/agent-binaries/local-version-selection.ts`、`manifest.ts`、`download-cache.ts`）。
  - 后台按 manifest 自动更新（`agent-binaries/background-update.ts:14-25`、`startup-update.ts`）。
  - 用户不碰终端，也不会因为升级丢失授权。
- **Topos 现状与证据**：
  - 使用系统 PATH 上的 CLI（`topos-plugin-local-engines/package.json` 中 `executables[].source: "system"`）。
  - 摘要不一致即判为 `program-changed`（`LE/failure-cause.ts:67-71`），文案却写"安装位置已变化，需要重新授权"（`LE/surface/model/engine-view.ts:176-184`）。
  - 未安装时的文案是"请在终端安装后重新检测"（`engine-view.ts:122-131`）。
  - `minimumVersion` 注释写明"实测前一律不填"（`LE/check.ts:39-43`）。Codex 跳过兼容检查（`LE/compatibility.ts:47-50`）。
- **改进方向**：
  - 程序摘要变了但路径没变时，按"程序已更新"处理，降低重新授权的摩擦（比如在卡片里一步确认），文案改成"已更新"。
  - 补上 Codex userAgent 和版本门控。
  - 是否提供内置版本，交由产品裁决。

## 8. 工作目录固定为工作区根，没有附加目录入口｜缺失

- **用户体感后果**：引擎只能在当前工作区根目录里工作。要让它同时读写另一个仓库（比如前后端分仓），用户没有入口；越界访问要么被拒，要么必须切到"完全放行"。
- **Cindy 做法与证据**：
  - 输入框有项目选择器和"添加目录"二级面板，最近目录一点即可加入，也可以打开系统选择器（`renderer/components/new-chat/AddDirectoryPanel.tsx:1-8`、`ExtraDirsButton.tsx`、`FolderPickerPopover.tsx`）。
  - Claude 侧传 `additionalDirectories`，Codex 侧传 `writableRoots`（既有调研 a5）。
- **Topos 现状与证据**：
  - 引擎任务固定 `inPlace`，cwd 等于工作区根（`LE/node/workspace.ts:6-13`；`LE/workspace.ts:1-10`）。
  - `extraDirs` 字段存在，Claude 侧也会透传（`LE/providers/claude-session.ts:177`），但值只来自档案，注释写的是给团队成员那条路用（`LE/node/file-scope.ts:42`）。
  - `topos-app` 里没有任何 `extraDirs` 的写入入口（检索无结果）。
- **改进方向**：在会话头或输入区加"附加目录"，写进会话绑定，再贯通到 `extraDirs` 和 Codex `writableRoots`。

## 9. 默认档位偏保守，加上第 1 条，打断很频繁｜有但明显差

- **用户体感后果**：Topos 的默认档是"越界询问"（人工审），又没有会话级允许，每次越界都会弹卡。Cindy 默认用原生自动审查，只有拿不准的才弹卡。
- **Cindy 做法与证据**：新草稿对 cc、codex、pi 默认都是 `auto`（既有调研 a5，对应 `newMakerDraft.ts:248-269`；该文件在本副本中的行号未复核）。Codex 的 `auto` 映射为 `approvalsReviewer:'auto_review'`。
- **Topos 现状与证据**：四档映射见 `LE/engine/engines.ts:111-122`，`ask-outside` 对应 `on-request` 加 `reviewer:user`（`LE/providers/codex-params.ts:73-77`）。默认档为"越界询问"的依据是 `tasks.md` 的 P1 条目"默认越界询问"；默认值在代码里具体写在哪一处，**未确认**。
- **改进方向**：先做第 1 条。之后评估把默认档改为"自动"（原生审查），这需要产品裁决。

## 10. 命令实时输出｜Topos 更好

- **用户体感后果**：在 Topos 里，长时间运行的 build 或 test 命令结束前就能看到滚动输出。Cindy 要等命令完成后才一次性显示。
- **Cindy 做法与证据**：主动退订 `item/commandExecution/outputDelta` 和 `item/fileChange/outputDelta`（`MC/codex/app-server/host.ts:118-120`），只取完成时的 `aggregatedOutput`。
- **Topos 现状与证据**：
  - Codex 消费 outputDelta（`LE/providers/codex-events.ts:126`），按 100ms 或 4KB 节流成帧，完成时只补上缺的那一截（`LE/providers/output-stream.ts:1-36`）。
  - Claude 轮询 `getTaskOutput`，每 250ms 一次，不可用时自动降级（`LE/providers/claude-task-output.ts:1-25`；接线在 `LE/providers/claude-session.ts:331-335`）。
- **改进方向**：保持现状。

## 11. 中断与子进程收回｜持平

- **用户体感后果**：点"停止"只中断本轮，不杀常驻进程；5 秒内没有终态就在本地按取消结算。体感两边相近。
- **Cindy 做法与证据**：
  - Claude 用 `q.interrupt()`，Codex 用 `turn/interrupt`；Codex 连续两次中断没有回应就退役 app-server（既有调研 a7，对应 `MC/codex/index.ts:9960-9988`）。
  - Claude 有上游静默看门狗，超时会主动中断（`MC/claude-code/index.ts:3661`）。
  - 退出应用时清理 Codex 工具进程树（`apps/desktop/src/main/codex-tool-tree-reaper.ts:1-25`）。
- **Topos 现状与证据**：
  - Codex 只打 `turn/interrupt`，5 秒后本地结算（`LE/providers/codex-thread.ts:56`、`:465-490`）。
  - Claude 调用 `query.interrupt()`（`LE/providers/claude-session.ts:60`、`:371-373`）。
  - Codex 宿主在请求连续超时后退役（`LE/providers/codex-host.ts:29`）。
  - 插件进程以独立进程组启动，收回时整组 SIGKILL（`topos-plugin-node-api/src/node/supervisor.ts:61`、`:76`）。
  - 差异：Claude 没有"上游静默"看门狗。自建进程组的孙进程（比如 xcodebuild）会不会漏收，**未确认**。
- **改进方向**：补一个 Claude 上游静默看门狗。用真机验证"停止"之后长时间运行的命令确实不再执行。

## 12. 会话续接与崩溃重建｜持平

- **Cindy 做法与证据**：Claude 预先绑定 sessionId 再 resume，resume 失效时只重放本轮输入（`MC/claude-code/index.ts:3355-3372`，来自既有调研）；Codex 走 `thread/resume`。
- **Topos 现状与证据**：
  - Claude 意外退出后，下一句话新建 Query 并 resume，已发出的输入不重放；无法续接时用重建的上下文新开会话（`LE/providers/claude-session.ts:1-17`）。
  - Codex 的档位或模型变了就 unsubscribe 再 resume，失败时用重建的上下文新建 thread（`LE/providers/codex-thread.ts:1-13`）。
  - 遇到压缩事件会让原生连续性失效（`LE/native-continuity.ts:6-30`）。
- **改进方向**：只需在真机上验证。机制上没有明显差距。

## 13. 额度显示与撞到上限｜持平（恢复提示上 Topos 略好）

- **Cindy 做法与证据**：Claude 发 `get_usage` 加订阅 `rate_limit_event`；Codex 用 `account/rateLimits/read` 加订阅 updated（既有调研 a3）。
- **Topos 现状与证据**：两路数据源相同（`LE/quota/codex-quota.ts:10-11`、`LE/quota/claude-quota.ts:7-12`、`LE/providers/claude-events.ts:109`）。另外，撞到上限时输入框的恢复行会给出预计恢复时刻（`LE/quota/usage-limits.ts`、`LE/surface/composer/GrantRecoveryRow.tsx`）。
- **改进方向**：保持现状。

## 14. 登录与登录态提示｜持平

- **Cindy 做法与证据**：`claude auth status --json` 区分订阅与非订阅；登录走 CLI 自己的流程，5 分钟超时（既有调研 a6）。
- **Topos 现状与证据**：
  - 应用内代跑 `claude auth login --claudeai` 或 `codex login`，5 分钟超时，可取消（`LE/node/engine-login.ts:1-35`）。
  - 未登录、等待登录、超时、失败各有提示和恢复动作，输入框里也有对应的恢复行（`LE/surface/model/engine-view.ts:107-170`）。
- **改进方向**：保持现状。

## 15. 自带 agent 的工具审批比引擎路径更好用，两条路体验不一致｜Topos 自带路径更好，但不一致

- **用户体感后果**：同一个产品里，用梅莉自己的 shell 或文件工具可以选"本会话或本工作区允许"、按命令模式允许；切到 Codex 或Claude Code 却只能逐次允许。用户会觉得引擎模式"更难用"。
- **Cindy 做法与证据**：对 cc、codex、pi 都用同一张 PermissionPrompt，会话级允许的语义一致（`PermissionPrompt.tsx:126-160`）。
- **Topos 现状与证据**：
  - 自带工具的候选包括 call、session、workspace 三档和命令模式（`topos-core/src/security/approval-policy-gate.ts:440-450`、`command-pattern.ts`）。
  - bash 支持实时输出（`topos-core/src/tools/bash.ts:745-769`）。
  - fs-edit 和 fs-write 不留改前快照（检索 before、snapshot 无相关实现），所以第 2 条同样适用于自带 agent。
- **改进方向**：做完第 1 条后两条路自然对齐；第 2 条的变更集应同时覆盖自带 agent。

---

## 最该先修的三条

1. **第 1 条：引擎审批加"本会话始终允许"。** 改动集中在 `plugin-session-permission.ts` 的 `userOnce:true`，以及两个 provider 的决定映射。平台的范围候选和界面已经现成，投入最小、体感提升最大。
2. **第 2 条加第 3 条："本轮改动"卡片，含着色 diff、撤销和重新应用。** 这是让用户放心交给引擎改代码的前提；`DiffView` 已有，可以复用。
3. **第 5 条加第 4 条：接通引擎提问、计划审阅和 MCP 征询，取消同一工作区的整轮互斥。** 前者让"原生能用的功能在 Topos 里坏掉"的问题消失（宿主 `ask` 端口已在）；后者消除多会话"发了没反应"。

**一行摘要**：Topos 在实时输出、登录恢复和额度上持平或更好；最大差距在审批粒度（只能允许一次）、文件改动不可审也不可撤销、交互式请求被拒、同工作区串行，以及 CLI 升级后要重新授权。
