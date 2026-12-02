# P2 Claude 回执：P2-3（Claude 部分）清单与进程端口、P2-4 每会话持久 Query、P2-5 实时输出

2026-12-01 · 实现代理 · 工作区 `codex-ux6-engine-p2c`（已含 P0、P1-a/b/d/e、P2-1/2、P3-A）。依据 `slices/p2-plan.md` §2.2、§3.3「Claude 每会话持久 Query」、§3.4「Claude」、§3.6、§4（P2-3/P2-4/P2-5）、§5；`specs/engine/boundary.md`（全部补充裁决与「P1/P2 取舍」）；`slices/p1-e.md`、`slices/p2-1-2.md`；`research/verification.md` V04、V06 第二批。未提交。没有运行任何会调用 Codex 的命令。路径相对仓库根。

## 0. 结论

- **P2-3（Claude）**：SDK 经本插件的同步启动桥、由平台进程监督启动本机 `claude`；`pathToClaudeCodeExecutable` 只给命令名，SDK 自带启动与随包二进制一律不走。p2-plan 列出的两项未实测行为**均实测通过**（§2），没有回落到 SDK 自带启动。清单执行请求为 SDK 参数单列一条前缀；平台**零改动**，不需要新原语。
- **P2-4**：引擎会话每会话一个持久 Query（流式输入），同一会话多轮一个进程；中断只打本轮、不停进程；进程意外退出后下一句新建 Query 并 `resume`、不重放；空闲 10 分钟关闭、下一句透明续接；原生会话无法续接且能重建上下文时沿用重建上下文新建原生会话。原生会话标识只走「绑定 → 任务 → `providerSessionId`」一条（§3.6 第一种），绑定上不存第二份。
- **P2-5**：前台命令运行中按 250 ms 调 SDK 未声明的 `getTaskOutput`，按锚点取增量送进 P2-2 的输出累加/节流管线（进既有 ProcessShell 工具行）；方法缺失、调用报错或应答形状不认识即整会话降级为结束后整段显示，**不加任何文字**。真机两次实测首段先于命令结束出现，完成去重后原文恰好一份。
- 没有新增任何界面文字或元素。

## 1. 改动

均在 `packages/topos-plugin-external-agent/`，另有发行上限一处（`distribution/`）与本回执、一份脱敏录制。

| 文件                                                                               | 改动                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/providers/claude-spawn.ts`（新）                                              | SDK `spawnClaudeCodeProcess` 的同步桥：同步返回 Writable/Readable 代理，内部异步走 `ProcessSupervisor.launch`；**只用档案命令名**，忽略 SDK 传来的 `command`；写入逐笔回调（反压）；启动失败时原始错误（带平台拒绝码）挂在 `launchFailure` 并以 `error` 事件交给 SDK，挂起写入一并失败；`kill` 与 SDK 转发的中止都停进程树（只停一次）                                                                                                                                                             |
| `src/providers/claude-session.ts`（新）                                            | `ClaudeSessions`：每会话键一个 `Query` + 持久输入队列；回合以 `result` 结算；中断 `query.interrupt()`（5 s 未交回终态即本地按取消结算，迟到消息丢到下一个 `result`，下一句来时 30 s 仍未交回才重建）；进程退出 → 本轮「结果未知」失败、会话作废，下一句新建并 `resume`；续接失败判据（S4 实测）→ 观察 `continuity-fallback` 后新建原生会话；档位/模型/思考档位/执行目录变化 → 带 `resume` 换进程；空闲 `CLAUDE_SESSION_IDLE_MS`（10 分钟）关闭；`dispose` 关闭全部并确认进程退出；SDK 按需动态加载 |
| `src/providers/claude-task-output.ts`（新）                                        | `getTaskOutput` 轮询：触发条件、每任务一个在途请求、`total_bytes` 不涨不送、`completionRest` 锚点增量、`task_notification`/工具结果/回合结束/中断即停、迟到应答丢弃；会话级降级通道                                                                                                                                                                                                                                                                                                                |
| `src/providers/claude-events.ts`（新）                                             | 从 `claude.ts` 原样迁出 `ClaudeEvents` 与 `settleClaude`（两条执行路径共用）；兜底失败句抽成 `claudeFallbackFailure`（既有文字，逐字未改）                                                                                                                                                                                                                                                                                                                                                         |
| `src/providers/claude.ts`                                                          | 适配器 `persistentSession = isEngineProfile`；带会话键且非摘要的轮次进 `ClaudeSessions`，其余仍是 `claude -p` 每轮进程；`dispose`；再导出 `ClaudeEvents`                                                                                                                                                                                                                                                                                                                                           |
| `src/providers/arguments.ts`                                                       | 导出 `claudePermission`（两条路共用同一档位映射）                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/ports.ts`                                                                     | `ProviderTurn.sessionKey`；`ProviderAdapter.persistentSession`、`dispose`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/provider-execution.ts`                                                        | 适配器持有会话时：轮次带 `sessionKey = task.id`，**不开每轮消息桥**                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/adapters.ts`、`src/node/host-runtime.ts`、`src/node/standalone-runtime.ts`    | `disposeExternalAdapters`，在进程作用域关闭之前收场（桌面宿主与命令行两个组合根都接上）                                                                                                                                                                                                                                                                                                                                                                                                            |
| `package.json`                                                                     | `external-task-runtime` 的 `claude` 增加前缀 `--output-format stream-json --verbose --input-format stream-json`（仍可尾随、上限不变）。**清单权限变化，插件升级后需重新授权**                                                                                                                                                                                                                                                                                                                      |
| `distribution/topos-plugin-bundles.json`                                           | 桌面发行进程上限与清单逐项对齐（`external-agent-process-deployment` 门禁要求逐项相等）：执行请求加同一前缀；检查请求补上 P1-e 已在清单里加、但发行上限漏同步的同一前缀与 `maxCount 5`（该门禁在本分支基线上已因 P1-e 而红）                                                                                                                                                                                                                                                                        |
| `test/fixtures/engine/fake-claude-cli.ts`（新）                                    | 线协议层假 Claude Code：让**真实 SDK** 跑在假进程上（控制请求应答、用户输入回放）                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `test/fixtures/engine/recording.ts`、`test/providers/engine-events-replay.test.ts` | `claudeShape` 挪进夹具共用（逻辑未改）                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 测试（新）见 §4                                                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `openspec/.../research/recordings/claude-session-smoke-1796146510068.jsonl`（新）  | 5 次冒烟的结构摘要（类型、计数、布尔、毫秒），无自由文本、路径、标识                                                                                                                                                                                                                                                                                                                                                                                                                               |

## 2. p2-plan §2.2 两项未实测行为（先测后写，S1）

经本插件启动桥 → 平台 Node 监督器，环境按声明式端口的规则过滤（只放行清单 `inheritKeys` 且与宿主逐值相同的键），不发任何消息，只做初始化握手：

1. **命令名无扩展名、无存在性预检**：`pathToClaudeCodeExecutable: 'claude'` + 自定义启动，SDK 直接把 `claude` 与参数交给钩子（参数 8 个 / 140 字节，前五个即清单前缀），没有找随包二进制、没有存在性预检。读 `sdk.mjs` 也一致：只有未给该选项时才去解析随包二进制。
2. **SDK 自加环境变量被过滤后仍可握手**：被丢弃的 SDK 自加键为 `CLAUDE_CODE_ENTRYPOINT`、`CLAUDE_AGENT_SDK_VERSION`、`CLAUDE_CODE_SDK_READS_SESSION_STATE`、`BUN_ENABLE_CRASH_REPORTING`；握手 204 ms 成功，初始化应答 25 个键、14 个模型，Query 实例上 `getTaskOutput` 是函数。

因此不需要往清单 `inheritKeys` 加任何键，也不需要平台新原语。

## 3. 真实冒烟（共 5 次，均在临时目录、极短提示、`haiku` 模型）

| #   | 内容                                                                                                | 结果                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | 无消息握手（§2）                                                                                    | 通过                                                                                                                                                                                                                            |
| S2  | 同一适配器同一会话键 5 句：回复 → 两段输出命令（首段、6 s、次段）→ 命令中中断 → 回复 → 杀进程后回复 | 前四句**同一个进程**；两段命令：工具开始 1.2 s、首段 11 字节 5.9 s、结束 8.6 s（首段先于结束）；中断以取消结算、进程不停，下一句同进程完成。第五句失败：本次杀的是**监督器引导进程**而不是 CLI（见 §7 第 1 条），不算 P2-4 验收 |
| S3  | 正确地结束 CLI 进程后下一句；续接一个不存在的原生会话                                               | 结束 CLI 后下一句**新起进程并 resume 原会话**完成；续接不存在的会话首版判据不成立（失败，未新建）                                                                                                                               |
| S4  | 诊断：续接不存在的原生会话时 SDK 交出什么                                                           | 唯一一条消息就是带 `errors` 的错误终态（`error_during_execution`），没有 `system/init`，随后进程退出。据此改了续接失败判据并补用例                                                                                              |
| S5  | 复测续接失败 + 新会话里两段输出命令                                                                 | 续接失败 → `continuity-fallback` → 新原生会话完成（`unknown`→`fresh`）；同进程跑两段命令：首段 5.4 s、结束 8.0 s，最终输出以已显示部分开头，去重后显示原文恰好一份                                                              |

冒烟后核对无残留 CLI 进程。摘要见 `research/recordings/claude-session-smoke-1796146510068.jsonl`。

## 4. 用例与结果（先红后绿）

| 文件                                               | 条数 | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/providers/claude-session.test.ts`            | 12   | 真实 SDK + 线协议假进程：三轮一个进程、每轮只送新的一句；中断发 `interrupt` 控制请求、进程不停、下一句同进程；进程退出 → 本轮失败、下一句 `--resume` 新进程、只送一句；续接失败（S4 形状）→ 新建原生会话、各送一次、发 `continuity-fallback`；续接后已开始处理再失败 → 不新建不重送；平台拒绝启动 → 原样抛出带拒绝码的原始错误；档位变化 → 带 resume 换进程，只有完全放行带跳过权限开关；空闲 10 分钟（可注入计时器，无墙钟）关闭、下一句 resume；无会话键 / 摘要轮次仍走 `-p`；清单：三种档位 × 模型 × 思考档位 × resume × 附加目录，SDK 实拼参数均落在执行请求前缀内（与平台 `argsAllowed` 同判据） |
| `test/providers/claude-task-output.test.ts`        | 8    | 假时钟：首段在结束前送、之后只送新增、任务通知后停、间隔 250 ms；同一任务一个在途请求；后台任务 / 非本轮命令 / 非命令工具不轮询；字节不涨不送、工具结果后迟到应答丢弃；尾部窗口滑动 + 多字节字符按锚点不重复；超出窗口补新尾部不插标记；方法缺失降级；报错后同会话后续命令不再轮询                                                                                                                                                                                                                                                                                                                    |
| `test/providers/claude-live-output-replay.test.ts` | 2    | 回放 `claude-stream-1796133520809.jsonl`（sha256 锁定）经真实 SDK：假进程收到 `get_task_output` 后才放出命令结束，首段（录制第 36 行形状，28 字节）先于工具结束；投影后工具行原文恰好一份；读取被拒绝 → 执行中不送、结束整段一次、同会话第二句不再读取                                                                                                                                                                                                                                                                                                                                                |
| `test/providers/claude-spawn.test.ts`              | 3    | 只用档案命令名、参数原样、写入有序、退出事件；平台拒绝 → `launchFailure` + `error` + 挂起写入失败；`kill` 与中止都只停一次                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/engine/p2-engine-session-wire.test.ts`       | 3    | 从任务管理器真实入口：两句同一会话键 = 任务标识、第二句原生标识取自任务记录、不开消息桥；对照：适配器不持有会话时照旧开桥、无会话键；引擎会话可重建上下文、续接失败后新建那一次输入来自会话记录、轮次只记一条                                                                                                                                                                                                                                                                                                                                                                                         |

TDD：会话、轮询、回放、接线四份用例先跑为红（模块不存在 / 断言失败），实现后转绿。**`claude-spawn.test.ts` 是先写实现后补的用例**（为了先做 S1 实测），它的区分力靠下面的变异与真实 SDK 用例间接覆盖，如实记录。断言只看事件种类、callId、字节、次数、参数与状态，不断言文案；import 走 `@/` 与 `@test/`；没有固定墙钟 sleep（轮询用假时钟，空闲用注入计时器，其余用 `vi.waitFor` 轮询条件）。

## 5. 变异检验（改坏 → 跑受影响用例 → 记录 → 用编辑工具逐字节还原，`shasum -c` 3 个文件 OK）

| #   | 改坏                                 | 对应计划     | 红                                                                                                           |
| --- | ------------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------ |
| M1  | 轮询增量改为按字节差切片（不用锚点） | M7           | 1 条（多字节窗口滑动）                                                                                       |
| M2  | 轮询报错后继续轮询                   | M8           | 1 条（报错后同会话不再轮询）。回放用例那条第二句断言在此变异下没红：命令结束早于首个轮询节拍，区分力在单元层 |
| M3  | 中断改为关闭会话（停进程）           | 中断不杀进程 | 1 条                                                                                                         |
| M4  | 新进程带 resume 时先重送一句         | 恢复不重放   | 2 条（崩溃后续接、续接后失败不重送）。第一版变异写在了不可达分支上、0 条红，已改写后重测                     |
| M5  | 持有会话时仍开每轮消息桥             | 接线         | 1 条                                                                                                         |
| M6  | 空闲计时到点不关闭                   | 空闲回收     | 1 条                                                                                                         |

## 6. 按推荐做的取舍（用户授权「全部按推荐」）

1. **§3.6 选第一种**：引擎会话一会话一任务，会话键 = 外部任务标识，原生 id 仍只在任务 `providerSessionId` 上；绑定文档不加字段。摘要变化后的审计（§3.6 第一种的第二件事）未做：本切片不涉及重新授权路径。
2. **持久会话不开每轮消息桥**（p2-plan §1(c)/R6：桥令牌按进程环境下发，常驻进程无法逐轮换令牌）。判定只在适配器 `persistentSession` 一处；目前只有 Claude 引擎会话持有，Codex 引擎会话行为不变，留给 P2-6。
3. **档位变化换进程，不用 `setPermissionMode`**：升到完全放行要求启动时带跳过权限开关，若原地切换就得让较低档进程也带上这一开关；换进程（带 resume）只在档位变化时发生。偏离 §3.3 原文，在此记录。
4. **续接失败时用会话记录重建上下文**（指挥转达用户裁决「沿用现有做法」，追加改动）：`provider-execution.ts` 对引擎会话任务放开 `canRebuildContext`；`task-input.ts` 只在「引擎会话 + 已有原生会话 + 本次要新建（`fresh`）」时用会话记录拼上下文包，平常每一句仍只送这一句；同一句重备一次时轮次记录只留最后一份（否则续接失败会记成两轮）。用例 `p2-engine-session-wire.test.ts` 第 3 条先红（`canRebuildContext` 为假）后绿；变异 M7「重建条件改成 `unknown`」红 1 条、M8「轮次不去重」红 1 条，均已逐字节还原（`shasum -c` OK）。没有新增文字。
5. **系统提示用 `claude_code` 预设**：SDK 不给时是空提示，与 `claude -p` 不一致。
6. **每轮 `--help` 兼容检查保留**（短命进程，与常驻会话进程无关）；P2-4 的「一个进程」指会话进程。
7. **中断等终态 5 s、迟到终态最多再等 30 s** 是内部节流值，不是产品承诺。
8. **发行上限同步补上 P1-e 漏同步的检查前缀**：同一门禁、同一组 SDK 参数，不补则门禁无法转绿、桌面声明式检查请求也会被上限拒绝。

## 7. 未覆盖风险与未解决问题

1. **监督器引导进程意外死亡**（S2 第五句）：平台 Node 监督器先起一个引导进程再起 CLI；只杀引导进程时 CLI 仍持有管道，监督器收不到退出，下一句写入即失败、以失败结算，再下一句才新建续接。真实 CLI 崩溃（S3）路径正常。
2. **命令行组合根（声明式端口）未真实跑通**：S1–S5 用平台 Node 监督器 + 声明式环境过滤模拟；没有拿真实授权台账走 `createExternalTaskProcessSupervisor`。常驻进程意味着该路径的运行附件长期不关（p2-plan §2.5），未验证附件随运行作用域失效时的行为。
3. **随仓打包未验证**：SDK 在适配器里动态加载；`topos-plugin-acceptance` 的 `test/catalog/*` 依赖构建产物，本工作区未构建，全部插件同样红（环境性），未能证明发行目录里 SDK 可加载。
4. **`getTaskOutput` 是未声明方法**：SDK/CLI 升级可能移除，靠降级兜底；首段约 3 秒后才可读，短命令只在结束后显示；8 KiB 窗口外的跳段只能补新尾部。
5. **SDK 自加环境变量在桌面路径（Node 监督器，不过滤）照常传入，在命令行路径（声明式）被丢弃**：S1 证明后者可握手，但两条路径 CLI 看到的入口标识不同，遥测归属可能不同。
6. **Windows 全部未验证**（启动桥、进程树回收）。
7. 会话关闭时不立即关闭 Query（保持现状）：现成的释放回调只有会话输入的 `release`，平台只对召唤代管的会话调用它（`summon-session.ts` 也只处理带 `summoned` 的绑定）；运行时的 `closeSession` 是会话作用域缓存回收，不代表宿主释放持有或会话删除。引擎会话没有「释放持有 / 会话删除」回调，所以只有空闲 10 分钟与运行时收场两处关闭，关闭会话后进程最多再存活 10 分钟。
8. 基线已红、本切片未新增：`platform-neutral-vocabulary`（`online-update.rs -> work`）、`platform-plugin-ownership`（`online-update.rs`、`r35-attach-readiness.test.ts`）；插件 `tsc` 唯一错误在未改动的 `test/engine/p1e-engine-session.test.ts`（P3-A 给 `PluginSessionControl` 加了 `askPermission`，该用例夹具未跟上）。

## 8. 验证

- 插件包 `vitest run`：145 文件通过、1 跳过；785 条通过、3 跳过（含追加的重建上下文用例）。
- `tsc --noEmit`：仅上述 1 处基线错误（未改动文件）。为解析依赖先构建了 core / plugin-contract / plugin-node-api / runtime 的 dist（忽略文件）。
- `eslint src test --max-warnings=0`、`prettier --check src test`、`prettier --check distribution/topos-plugin-bundles.json`：通过（格式差异按 prettier 输出逐处用编辑工具改）。
- `topos-plugin-acceptance` `test/package/`：49 文件中 2 个红，均为上述基线；`external-agent-process-deployment` 由红转绿；`bundled-manifest-contract` 通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS tier=delta`，5 条 info 均为他处 control 变更。
