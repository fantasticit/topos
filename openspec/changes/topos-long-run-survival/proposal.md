## Why

一次真实的长任务（Windows 上读一本 PDF 书、产出摘要、再生成一套 SVG）跑到一半被掐断，用户逐条记下了 12 次工具失败。把它们追到代码里之后，暴露的**不是十二个孤立的毛病，而是同一条裂缝的两侧**：

> **能力有边界是对的，但每一条边界都得有旁路；而这几条边界一条旁路都没有。**

- 子代理产出太大 → 撞模型输出上限 → `truncated` → **被判成失败**，一份读完全书的详实摘要当垃圾丢掉。它写不了文件（只读专家，设计如此），而设计好的落盘通道 `locator` **全仓零生产者**。
- 主 agent 写长文件 → `Write` 只收「完整新内容」、没有追加模式 → JSON 撞输出上限被截断 → 模型只好退回 PowerShell 分块写，而 Windows 上 shell 写文件的编码坑正是工具描述里白纸黑字警告过的。
- 装依赖要跑十分钟 → 命令工具的 `timeoutMs` **只能往下调不能往上调**（默认值 `120_000` 同时被当成硬上限，且两个宿主谁都没配过那一格）→ `pip install PyMuPDF` 撞两分钟被 SIGKILL，重试仍是两分钟，必然再撞。
- 探索性失败（脚本名记错、参数试错、**质检脚本以非零退出报告发现了问题**）与真故障同档计费 → 12 次撞满 `DEFAULT_MAX_TOOL_FAILURES`，运行终止。

外加几处「机制是对的、但模型不可能知道」的信息缺口：专家清单不摆沙箱模式与工具表、根层的 `layer-busy` 给出一条根层做不到的建议、`assignee: job` 与派子代理的区别没点破、PowerShell 工具描述细到写了 5.1 的 BOM 编码坑却漏了 5.1 没有 `&&` / `||`。

## Intent

给每一条边界补上旁路，并让失败预算按**性质**收费而不是按次数。

**不放宽任何安全边界**：只读专家仍然只读，沙箱可写根一个字不动，`never-ran` 仍然立即终止。

## Scope

- `@topos/plugin-subagent`：`truncated` 不再判失败；接通 `locator`。
- `@topos/core` 的 `loop/failure.ts`：拆开 `command-failed` 那一档。
- `@topos/core` 的 `tools/`：`Write` 追加模式；`Bash` 的超时与非零退出语义；三处工具说明。
- `@topos/core` 的 `composition/catalog.ts`：专家清单摆出模式与工具表。
- `@topos/plugin-work`：根层的拒绝理由；状态机转换写进工具说明。
- 两个宿主：失败预算与轮数预算取同一量级。

## Approach

**分类机制已经存在，不重造。** `loop/failure.ts` 的三档（`invalid-call` 不计预算 / `never-ran` 立即终止 / `ran-and-failed` 计预算）设计是对的，工作项的拒绝也**确实**已经落在 `invalid-call`（`plugin-work` 的 `tools.ts` 统一包成 `invalid-input`）。要改的只有一处：`command-failed` 这一格里混着三种处置方式完全不同的东西。

**落盘通道也已经存在，不重造。** `locator` 的类型、传递、展示文案（「（完整产出：locator=…）」）全都在，缺的只有 `child.ts` 那一处生产。**由运行时替子代理落盘**，而不是给只读专家开写权限——只读语义一个字不破。

## What Changes

- 子代理收场从 `result.status === 'ok'` 的二分改为认 `truncated`：有产出就是有产出。
- 子代理的长结论由运行时落进 blob，报告带 `locator`，父代理用 `blob_read` 回读。
- `command-failed` 按退出码分流：`127`（命令不存在）/ `126`（不可执行）归 `invalid-call`；`timeout` 单独一档。
- `Bash` 入参加一格声明「非零退出是预期内的」——质检、测试、`grep` 无匹配都靠它。
- `Write` 加追加模式。
- 命令工具的默认超时与超时上限拆成两个数：模型能给一条已知的长命令更长的墙钟，但仍越不过部署方封的顶。
- 专家清单每行带上沙箱模式与工具表。
- 根层的 `layer-busy` 不再建议「在父项上标记 parallelChildren」。

## Capabilities

### New Capabilities

- （无独立新能力名）行为落在既有 `topos-subagent` / `topos-agent-loop` / `topos-tools` / `topos-work` 上，见 `specs/`。

### Modified Capabilities

- `topos-subagent`: 截断不再等于失败；长产出经 `locator` 传递；专家清单披露模式与工具。
- `topos-agent-loop`: 失败预算按性质收费。
- `topos-tools`: `Write` 追加；`Bash` 的非零退出语义与超时；工具说明补齐。
- `topos-work`: 根层拒绝理由可执行；状态机转换写进说明。

## Impact

- 改 `packages/topos-core`、`packages/topos-plugin-subagent`、`packages/topos-plugin-work`、两个宿主的装配。
- 非影响：协议主版本、沙箱可写根、只读专家的沙箱模式、`never-ran` 的立即终止。

## Non-goals

- **不给只读专家开写权限**。落盘由运行时代劳，这是本 change 的前提而不是可选项。
- **不放宽沙箱边界**，不动 `extraWritableRoots` / `deniedWritableRoots`。
- 不做子代理的"分段报告"协议（追问通道 `entry.launch.ask` 已存在，要不要用是另一个设计）。
- 不内置「模型名 → 输出上限」表，理由与上下文窗口那条一字不差。
- 不改 `DEFAULT_MAX_TURNS` / `DEFAULT_MAX_TOOL_FAILURES` 这两个**库默认值**——它们保守是对的，该调的是**宿主的装配**。
