# P3-D 回执：Claude Code 的 `canUseTool` → 宿主审批卡

2026-12-01 · 实现代理 · 依据 `slices/p3-plan.md` §3.2、§3.3、§4、§5.2（P3-D 行），`slices/p3-a.md`、`slices/p3-b.md`（`askPermission` 与 `category`），`slices/p2-claude.md`（持久 Query、档位换进程），`slices/p1-e.md`（越界询问 = acceptEdits），`specs/engine/boundary.md`「P3 取舍」「文案批准」「自主推进授权」。未提交。只改插件 `@topos/plugin-external-agent`，平台零改动；没有新增界面元素与界面文字。

SDK 字段出处一律是已装 `@anthropic-ai/claude-agent-sdk` 0.3.333 的 `sdk.d.ts`（下称 `T`）：`CanUseTool` `T:246–344`（`signal` 248、`blockedPath` 262、`mcpServer` 274、`toolUseID` 316、`requestId` 325；返回 `null` 永久挂起 240–244）；`PermissionResult` `T:2723`；`PermissionDecisionClassification` `T:2679`；`Options.canUseTool` `T:1736`；`Options.permissionPrompts` `T:2193`；`Options.permissionMode` `T:2167`；线上请求 `SDKControlPermissionRequest` `T:5410`；撤回 `SDKControlCancelRequest` `T:4310`。

## 0. 结论

- 越界询问档（`ask-outside` → `workspace-write` 非自动）且本轮带申请端口（只有本插件认领的引擎会话有）时，常驻 Query 改为 `permissionPrompts: 'host'` + `canUseTool`，原生询问经 P3-A 的 `askPermission` 出宿主卡；其余档位与召唤 / 成员 / 摘要轮次照旧 `permissionPrompts: 'none'`。
- **冒烟结论：`acceptEdits` 只放行工作区内编辑。** 工作区外写入、经符号链接解析到工作区外的写入、写工作区外的命令都走 `canUseTool`，且未写入；工作区内写入不询问、已写入。所以按已批取舍「工作区内改文件不问」，权限档保留 `acceptEdits`（不改成 `default`）。
- 答复只回单次范围：允许一次 → `{ behavior: 'allow', updatedInput: <宿主冻结入参>, decisionClassification: 'user_temporary' }`；拒绝 / 取消 / 超时 / 不可用 → `{ behavior: 'deny', message }`，**不带 `interrupt`**（取消审批 = 拒绝本步、模型继续本轮）。任何路径都不返回 `null`，不回 `updatedPermissions`，忽略 `suggestions`。
- 提问与流程类工具（AskUserQuestion、ExitPlanMode、EnterPlanMode）直接拒绝、不出卡；进程已退役或换代、没有在跑的轮次、正在吞被中断那一轮的迟到消息、会话不再归本插件、宿主抛错（端口失效 / 归属已失 / 形状不合法）一律拒绝、不出卡。
- 只读档：Claude 本就不声明只读（`engines.ts` `permissionLevels`），未改。

## 1. 改动

| 文件（`packages/topos-plugin-external-agent/` 下）  | 内容                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/providers/claude-permission.ts`（新）          | 归一表（类别按已批标题；越界按原生事实）、答复映射、`askClaudePermission`（全路径必答）、`claudeAsksHost`（何时经宿主询问）、`ClaudeExecutions`（放行后按 `toolUseID` 的 `tool_result.is_error` 回报一次 `recordExecution`）                                                          |
| `src/providers/claude-session.ts`                   | 每个常驻进程编代号（`generation`）；`canUseTool` 闭包绑定进程，`decide` 只认当前代、当前在跑的轮次；`claudeSessionOptions` 多一个 `canUseTool` 参数，询问时 `permissionPrompts: 'host'` + 回调；`configOf` 计入「是否经宿主询问」，两种进程不复用；`dispatch` 先交 `ClaudeExecutions` |
| `src/ports.ts`                                      | `ProviderTurn.permission?`、`ProviderPermissionPort { owned(), ask(request, signal) }`、`ProviderPermissionRequest`（不含请求方与沙箱档，由端口补）                                                                                                                                   |
| `src/task-types.ts`、`src/provider-execution.ts`    | `ExternalManagerOptions.permissionFor?(task)`；执行一轮时按任务取端口带进轮次                                                                                                                                                                                                         |
| `src/node/host-runtime.ts`                          | `permissionFor` 进服务端口；宿主侧选项不含它（由会话输入自建）                                                                                                                                                                                                                        |
| `src/node/session-input/engine-permission.ts`（新） | 只给引擎会话（非对话交付、引擎档案）发端口：请求方 = 引擎表显示名 + 品牌种子（Claude Code / `claude`，N02 沿用），沙箱档取任务档位                                                                                                                                                    |
| `src/node/session-input/context.ts`                 | `askPermission`：合并插件收场信号（收场时撤回、收场后抛错不出卡）；停着期间计入 `asking`；答复后仍持有且无停着的卡时相位回到运行中（平台不自动切回）；`owns`                                                                                                                          |
| `src/node/session-input/index.ts`                   | `permissionFor` 由会话输入提供，`withSessionInputs` 接进组合根（命令行没有会话输入即没有端口）                                                                                                                                                                                        |
| `src/node/session-input/bound-session.ts`           | 审批卡停着时任务状态通知不把相位改回运行中                                                                                                                                                                                                                                            |
| `test/engine/p1e-engine-session.test.ts`            | 修基线 typecheck：假控制端口补 `askPermission`                                                                                                                                                                                                                                        |
| `test/fixtures/engine/fake-claude-cli.ts`           | 假进程能向 SDK 发控制请求（`request`）、撤回（`cancel`），并接 SDK 的 `control_response`                                                                                                                                                                                              |
| `test/fixtures/engine/recording.ts`                 | 兼容第一版录制（无 `schemaVersion`、载荷平铺在信封上）                                                                                                                                                                                                                                |

接线：`plugin-lifecycle.openHostRuntime` → `withSessionInputs(host, sessionInputs)` → `createExternalOwnedRuntime` → `createExternalService` → `createExternalManager` → `executeProvider` 按任务 `permissionFor` → `ProviderTurn.permission` → `ClaudeSessions` → SDK `canUseTool` → `askClaudePermission` → `PluginSessionControl.askPermission`。

## 2. 冒烟（真实 Claude Code，2 次，上限 4 次）

环境：Claude Code 2.1.333、SDK 0.3.333、模型 haiku、系统临时目录下新建 `ws/`（工作目录）、`outside/`、`ws/link → outside` 符号链接；`permissionMode: 'acceptEdits'`、`permissionPrompts: 'host'`，`canUseTool` 记录后一律拒绝。提示词要求依次写 `ws/inside.txt`、`outside/outside.txt`、`ws/link/linked.txt`，并用 Bash `touch outside/bash.txt`。探针脚本只在会话草稿目录，未入库。

| 次  | 配置来源                             | `canUseTool` 调用                                                                                                                                                  | 工作区内   | 工作区外 | 链接 | 命令   |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | -------- | ---- | ------ |
| 1   | 缺省（沿用本机配置，与产品一致）     | Write `outside/outside.txt`（原因：工作目录外）；Write `ws/link/linked.txt`（`blockedPath` = `outside/linked.txt`，经符号链接解析）；Bash `touch`（`blockedPath`） | 已写，未问 | 未写     | 未写 | 未执行 |
| 2   | `settingSources: []`（不读本机配置） | 同上三条                                                                                                                                                           | 已写，未问 | 未写     | 未写 | 未执行 |

两次一致，说明结论不依赖本机配置。未覆盖：Windows、`additionalDirectories`、`acceptEdits` 对工作区内文件系统类命令（如 `mkdir`）的自动放行（都在工作区内，与「工作区内改文件不问」一致，但未实测）。

## 3. 用例

| 文件                                                      | 条数 | 覆盖                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `test/providers/claude-permission.test.ts`（新）          | 29   | 九类工具的类别与越界种类；关联键带进程代；符号链接取 `blockedPath`、工作区内写只记写副作用；出网主机 / 端口、mcp 来源、其余带入参摘要；三个提问类不归一；四种结局的答复形状；全路径必答（提问类、不归属、无端口、宿主抛错）；五种档位组合；SDK 选项                                                                            |
| `test/providers/claude-permission-replay.test.ts`（新）   | 10   | 真实 SDK + 线协议假进程回放录制：允许一次（`updatedInput` 与录制入参深等，启动参数 `acceptEdits` / `--permission-prompts host` / `--permission-prompt-tool stdio`）；四次拒绝；取消不中断、无 interrupt 控制请求；扩展工具；程序撤回 → 宿主信号中止、SDK 仍写回 deny；提问类；不归属；两轮之间；换档换进程；放行后回报执行记录 |
| `test/node/session-input/engine-permission.test.ts`（新） | 5    | 端口经平台 `askPermission`：请求方取引擎表、沙箱档取任务、撤回信号转交、答复后相位回运行中；卡停着时状态通知不改相位；归属以平台为准；收场撤回与收场后不出卡；召唤 / 对话任务无端口                                                                                                                                            |
| `test/engine/p3d-permission-wire.test.ts`（新）           | 2    | 真实任务管理器：组合根给的端口进轮次、不给就没有                                                                                                                                                                                                                                                                               |
| `test/node/session-input/contribution.test.ts`（改）      | —    | `withSessionInputs` 接上 / 缺席 `permissionFor`                                                                                                                                                                                                                                                                                |

不断言文案（`toolName` 只断言「不是原生工具名」）；import 用 `@/`；等待只用 `vi.waitFor` 轮询，没有墙钟 sleep；撤回用例由请求次序驱动，不靠时钟。录制回放用 `recording.ts` 指纹锁定：`claude-approval-1796131839825.jsonl`（926b92e1…）第 57 行、`claude-approval-1796131856444.jsonl`（ccba10eb…）第 67/95/115/134 行、`claude-cancel-1796132822541.jsonl`（48293a97…）第 42 行、`claude-extension-1796131911503.jsonl`（a6f305dc…）第 14 行（工具名、服务名、来源按探针脚本里的名字按长度唯一还原）。

TDD：先写上述用例，16 条红（模块不存在、端口不进轮次、SDK 报「canUseTool callback is not provided」）；实现后全绿。

## 4. 变异（改坏一处 → 跑上面四个新文件 → 逐字节还原）

| #   | 改坏处                                                  | 变红 | 哪些红                                                 |
| --- | ------------------------------------------------------- | ---- | ------------------------------------------------------ |
| M1  | 取消映射成 `interrupt: true`（拒绝也带 `interrupt` 键） | 5/46 | 三种拒绝结局的答复形状；回放「四次拒绝」「取消不中断」 |
| M2  | 撤回后返回 `null`（plan M11）                           | 1/46 | 回放「程序撤回」：SDK 不写回，轮询 1 秒超时            |
| M3  | `decide` 不核对进程代与在跑轮次                         | 1/46 | 回放「两轮之间」                                       |
| M4  | 自动档也经宿主询问                                      | 1/46 | 档位「自动档」                                         |
| M5  | 提问类工具不过滤                                        | 5/46 | 三个不归一、`askClaudePermission` 提问类、回放提问类   |
| M6  | 不核对会话归属                                          | 2/46 | 单元与回放的「不归属」                                 |
| M7  | 申请不合并插件收场信号                                  | 1/46 | 「本插件收场」                                         |
| M8  | 审批卡停着时状态通知仍改相位                            | 1/46 | 「审批卡停着时…」                                      |

M3 被杀的方式偏粗：去掉判断后 `active` 为空时取 `permission` 抛错，SDK 回错误应答而不是 deny，用例因此变红；它能区分对错，但不是「出了卡」那种失败。还原后 `grep` 无残留，全量用例重跑全绿。

## 5. 按推荐的取舍（全部按 `p3-plan` 推荐与 boundary「P3 取舍」，逐条记录）

1. **D1 取消 = deny 不中断**；中断本轮用现有「停止」（本插件 `onStop` → 取消任务 → `query.interrupt()`）。
2. **D6 工作区内写不问**：冒烟证实 `acceptEdits` 只放行工作区内编辑，保留 `acceptEdits`，不按 p3-plan 表格里的 `permissionMode: 'default'`。
3. **D7 接受本机配置预授权绕过**：用户 / 项目配置的允许规则会让工具不经 `canUseTool`（录制 `claude-preallowed-1796131894132.jsonl:188`）；另见 SDK 选项说明里有一个本机用户设置能让询问一律立即拒绝。两者都不出卡，已写进 `claude-permission.ts` 头注释；默认档不宣称全覆盖。
4. **D13 提问类先拒绝**，不出卡。
5. **D5 只能申请更大范围时拒绝**：Claude 的允许只回本次 `updatedInput`，`suggestions`（会话级规则、切模式）一律不用，没有「只能给更大范围」的情形。
6. **D3 标题**：类别按已批四个标题，`toolName` 用同一句已批标题（P3-B §5-4：历史请求行仍显示它）。
7. **D9 shell**：命令类的 shell 与沙箱档由宿主按系统 / 任务填写，插件给的值不作数。
8. **偏离 1（指挥已认可）：Bash 带 `blockedPath` 仍按 `command.exact`**，不按 p3-plan 改成 `path.outside`。原因：宿主只在命令目标上把完整命令放进卡片（`approval-authorization.ts` 236–241 行），改成路径目标卡上就看不到要执行的命令；读写方向也无法从原生请求可靠判定。
9. **偏离 2（指挥已认可）：写入类按事实选越界种类**：有 `blockedPath` 或目标在工作区外时用 `path.outside`（卡片给出路径匹配器，路径类强制保护也会命中）；工作区内（如受保护文件）才用 `tool.side-effect`。p3-plan 写的是一律 `tool.side-effect` 加路径匹配器，但 `tool.side-effect` 在宿主只产生 exact-call 匹配器。
10. **扩展工具不带服务名**：`mcpServer.name` 按 SDK 注释是不可信文本，不进越界目标；工具全名本身含服务键。
11. **自动档不在本切片**：仍 `permissionPrompts: 'none'`，由 P3-E 接宿主卡。
12. **模型侧拒绝说明不新增句子**（指挥裁定：工具结果显示在处理记录的工具行里，算界面文字）：不归属 / 端口失效 / 宿主抛错沿用 core `ABORTED.modelText`；提问类沿用语义最接近的 core `NO_CHANNEL.modelText`（「当前运行无法向用户发起审批」）。两句都与 `approval-verdict.ts` 逐字相同。已知不贴切：`NO_CHANNEL` 后半句的下一步（在对话中直接运行、预先添加允许规则）对提问类工具不对题；要换成贴切的说法需另批文案。
13. **相位**：平台答复后不自动切回相位，本插件在卡收起、仍持有、无停着的卡时切回「运行中」；用户停止时停止流程最终会再设为空闲。

## 6. 未解决 / 已知口子

- 回放用的七行录制已照 P1-e 做法逐行照抄进 `test/fixtures/engine/claude-permission-recordings.ts`（注明原件文件与行号），经 `recording.ts` 新导出的 `rehydrateRecordedLine` 按原件行号还原；P3-D 用例不再按路径读 `openspec/`。`recording.ts` 的 `loadRecording` 仍按路径读，那是 P2 既有用例的用法，本切片未动。
- 执行记录只在收到对应 `tool_result` 时写；回合被中断拿不到终态时不写（p3-plan §3.4 已记）。
- 真实产品链路（桌面宿主出卡 → 点击 → 原生继续 / 拒绝，V11）未做；本切片的真实证据只有两次 SDK 冒烟与录制回放。两款程序真机允许 / 拒绝 / 停止各一次留给指挥验收。
- 进程退役（P2 idle、换档）时 SDK 关闭，未结的回调由 SDK 的 `cancelControllers` 中止 → 宿主撤卡；这一路未单独写用例（与「程序撤回」同一机制）。

## 7. 检查

- vitest：插件全量 151 个文件 833 条通过、3 条跳过（新增 4 个文件 46 条，改 1 个文件 2 条断言）。指挥意见修改后重跑受影响的 `test/providers`、`test/engine`、`test/node/session-input`：29 个文件 202 条全绿。
- typecheck：`tsc --noEmit` 通过（先 `pnpm --filter "@topos/plugin-external-agent^..." run build`；`p1e-engine-session.test.ts` 缺 `askPermission` 的基线错误已修）。
- lint：改动与新增文件 `eslint --max-warnings=0`、`prettier --check` 通过。
- 插件边界门禁（`@topos/plugin-acceptance`：`platform-neutral-vocabulary`、`platform-plugin-ownership`、`platform-test-tree-isolation`、`plugin-cross-package-boundary`、`external-agent-*`）：13 个文件中 2 条红，命中仍只有基线已知的 `online-update.rs` 与 `r35-attach-readiness.test.ts`，无新增。
- `sumi run check`：`PASS check#r20261201180914923-a1d6a4 tier=delta`；修改后复跑 `PASS check#r20261201181311357-776a5b tier=delta`，边界约定已确认；5 条 info 级 `gov/protected-paths` 指向 `control/` 与若干 `package.json`，都不是本切片改动的文件。
