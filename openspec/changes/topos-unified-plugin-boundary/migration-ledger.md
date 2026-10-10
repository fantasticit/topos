# 统一插件边界迁移台账

> 本文件是 `tasks.md` 0.1/0.6/0.9 的逐项关闭账本，不是完成声明。当前计数取自
> `2026-10-05` 的整树复扫，包含源码、测试、gallery、fixture、构建配置、类型声明和
> `package.json`；`dist`、`node_modules`、Rust `target` 与 `.gitignore` 排除项不计。包名匹配使用右边界
> `(?![a-z0-9-])`，避免把 `@topos/plugin-workflow` 算进 `@topos/plugin-work`。任何一行只有在平台五包的
> 静态引用归零、对应行为已迁入所有者包、catalog 路径有 Wire 用例且旧文件已删除后才能
> 改成“关闭”。

## 扫描口径

保护集合为 `topos-core`、`topos-host`、`topos-app`、`topos-cli`、`topos-desktop`。基线扫描
命令使用具体 manifest 包名的闭合集合执行 `rg -n`；2026-09-30 基线共命中 **1142** 行，
当前 26 个 manifest 包的聚合复扫为 **400** 行（`66/163/103/67/1`），逐 owner
累加为 **409** 行（`71/163/103/71/1`；同一行同时命中多个 owner 时分别计数）。表中 `C/H/A/L/D`
依次表示 core/host/app/cli/desktop 的命中行数。数字不是工作量估算，只是防止引用在迁移中
被漏掉或改名藏匿；最终验收值必须全部为 `0/0/0/0/0`。
当前状态为 **26 = 23 个关闭 + 3 个待迁出**（2026-10-08 硬切 C1 关闭 Context 行、C2 关闭 Memory 行，2026-10-09 硬切 C3c 关闭 Artifact 行，证据见各行与 design §23.12 / §23.13 / §23.19）。本批 Context 门禁夹具、Artifact 八个
control、Artifact CLI 命令、Workflow 运行贡献、脚手架、owner 路径投影、Host legacy 控制面删除、裸入口浏览器收窄、Core 工作区路径兼容字段删除、App 死路由/通用 fixture 与不可达转录行清理、Workflow 三工具 manifest 展示 descriptor、runtime 权威门禁与 receipt/replay Wire、Work 运行自物化、Team 执行槽协调与 Team
catalog-only 运行投影、External Agent 六工具 manifest 展示 descriptor、通用 AgentExtension 工具物化与
receipt/replay Wire、Artifact 四工具、Context 回读工具与 Desktop Pet 安装工具的 manifest descriptor 及
receipt/replay Wire、Context 用量 owner control 与 Host 专用 RPC 删除、Desktop Pet Host 所有权门禁外迁、Context/Memory 模型窗口运行贡献、Context 专家可选回读工具 owner 化、Memory/Artifact 动态提示词标志与 Artifact 基础运行配置/专家可选工具 owner 化、Artifact 派生运行落点 owner 声明与 Host/CLI 通用物化、Workflow 在 Core/CLI 的最后两处平台点名清理，以及 Work、Subagent、Team、Memory 最后十六件工具的 manifest descriptor 与
receipt/replay Wire、Memory 与 External Agent 的 App 包身份清零、Desktop Pet 的 sidecar 资产策略去 owner 化与失效队列避让通道退役，以及 Work 的 Core 包身份清零与真实提示词 Wire 回归 owner 这些边界切片没有把任何待迁插件整包关闭，因此状态变化仍为
**0 个待迁出 → 关闭**。2026-10-09 硬切 C5 把 Subagent 行的平台包名命中清零，两处可见差异随后按 S-APP-18 关闭，该行仅因 Team 删包闭包仍为「待迁出」，计数不变（表格实数：20 行「关闭」、6 行「待迁出」）。同日硬切 C6 第一阶段把 Team 行的 Host / CLI / core / desktop 命中清零（剩 App 49 行），Subagent 删包闭包里 Host / CLI 的阻塞随之解除，仅剩 App 对 Team 的依赖；Work 行仍被 App 的 `@topos/plugin-work/wire` 过渡入口（33 行）挡住。三行均保持「待迁出」，计数不变（表格实数：20 行「关闭」、6 行「待迁出」）。同日硬切 C6 第二阶段（App，design §23.22）把 Team 行 App 命中清零并关闭 Team 行；Subagent 删包闭包随之重验通过、关闭；Work 行只剩 App 外部 Agent 那一处窄入口（6 行，C8），保持「待迁出」（表格实数：此前 21 行「关闭」、5 行「待迁出」，现为 23 行「关闭」、3 行「待迁出」）。

独立的工具展示 descriptor 完整性审计覆盖 48 件真实 manifest 工具；当前 **48 件全部完整**，
剩余精确 allowlist 为 **0 个 owner、0 件工具**。

状态含义：

- `入口已统一`：已有 `toposPlugin`、统一 runtime entry，贡献可进入通用 registry；
- `运行装配单轨`：非空 catalog 下不再同时追加旧工具/Agent 扩展；
- `待迁出`：平台包仍拥有配置解释、RPC、UI、后台作业、事件 codec 或测试夹具；
- `关闭`：静态引用、影子实现和旧调用点全部删除，并有删包/空 catalog/行为回归证据。

## 18 个业务插件

| 所有者                              | Manifest 贡献摘要                                                                                              |    C/H/A/L/D | 当前已迁原语                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 尚未关闭的旧所有权与删除证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 状态   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | -----------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `@topos/plugin-work`                | 4 tools · 2 prompts · event · 2 interceptors · executor slot · run                                             |    0/0/6/0/0 | 通用 tool/agent/interceptor descriptor；generation 配置、JobManager/store/executor scope 与跨插件 assignee/gate 聚合均由运行贡献自物化；四工具 title/icon/tone 由 manifest 权威声明并有真实 query receipt/revoke/replay Wire；`work.injected` 的 owner descriptor 已与 Core canonical fallback 对账，真实 catalog 的 absent/active/revoke 均保持同一结构化条目，自报 owner 不得覆盖；App 的 gallery、能力行为测试与架构注释已改用中性合成身份，Acceptance 递归门禁要求 App 整包不再保存 Work 包名或目录名；Core 的真实 Work 提示词夹具已迁回 owner，以真实 `plugin.activate → prompt contribution → 文件系统 → createPromptSource` Wire 守住两节提示词，Core 仅保留中性随仓提示词契约且 Work 包身份归零                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | C8-6（2026-10-10）删掉 App 最后那处 `@topos/plugin-work/wire` 过渡窄入口（外部 Agent 任务列表刷新改订 External 自己的监控主题）与其 `package.json` / `tsconfig.json` / `vitest.alias.ts` / 依赖审计放行，Work 归属门禁的过渡允许表删除，App 包内 Work 包名零命中。**关闭仍受阻**：按台账把本行改为「关闭」后，`platform-plugin-ownership` 报出平台包里 Work 的 manifest 稳定标识残留（`work_*` 工具名、`approval` / `work` 等通用词与 runtime 用例里的包名，约百余处），须另起一片清理并逐条举证豁免。团队活动面板 / 名册、过渡期成员行与 live-state 工作项树折叠随 C6 删除。关闭判据中「平台五包静态引用为零」与「删包构建」仍受这一处阻塞                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 待迁出 |
| `@topos/plugin-subagent`            | 3 tools · prompt · event · agent interceptor · run                                                             |    0/0/0/0/0 | 通用 agent/run descriptor；专家事实、提示词变量、预算、生命周期与派生可写根由插件原子物化；Host/CLI 静态 fallback 已删除；三工具 title/icon/tone 由 manifest 权威声明并有真实调用 receipt/revoke/replay Wire；`subagent.report` 的 owner descriptor 已与 Core canonical fallback 对账，真实 catalog 的 absent/active/revoke 均保持同一结构化条目，自报 owner 不得覆盖；硬切 C5（design §23.17）：报告改 `plugin.<key>.report` 扩展事件并内联封存模型投影 / 历史卡 / 作证 / 计量，线上只发 owner 键控卡（吸收派发卡、活动摘要、关联键 = 工作项标识、执行记录入口块），U11 三件原语与 G5 计量随首个生产者落地，真实 catalog 的 Host 与 CLI 两条 Wire（含撤销后回放）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 平台包名与领域字节均归零（派出 / 等待摘要改 owner 同键吸收卡、历史卡卡级 `status`，S-APP-18）；**C6 第二阶段后删包闭包重验通过**：删 {subagent, team, workflow, 验收包} 后全仓 build 与平台五包 typecheck 零错误（随后恢复）；空 catalog 与 owner 用例通过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 关闭   |
| `@topos/plugin-team`                | 5 tools · 3 prompts · surface · event · agent interceptor · run                                                |    0/0/0/0/0 | 工具、Agent 与 surface 由 catalog contribution 提供；prompt flag/vars 与派生可写根由 run contribution 投影；成员 executor/assignee/gate 由同一 Work slot handle 原子贡献；五工具 title/icon/tone 由 manifest 权威声明并有真实 start receipt/revoke/replay Wire；`member.wakeup` 的 owner descriptor 已与 Core canonical fallback 对账，真实 catalog 的 absent/active/revoke 均保持同一结构化条目，自报 owner 不得覆盖；**硬切 C6 第一阶段（2026-10-09，design §23.20）**：成员帧与唤醒事件迁入 owner 命名空间、core 类型删除；团队目录走 `dataDir`；召唤引用开放化（G4 summonProviders）、团队装配由 run contribution 自物化、成员运行时槽（G7）；Host / CLI / core / desktop 领域字节为零（验收门禁 `team-platform-domain-bytes`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | App 的团队活动面板、成员转录卡、启动台 / 输入区 / 斜杠团队分区已迁成 Team 自己的界面（硬切 C6 第二阶段，2026-10-09，design §23.22：实时卡实例 `member-cards`、会话检视分区 `team-activity`、通用 `@` 候选来源），App 对 `@topos/plugin-team` 的依赖、别名与审计放行删除，门禁 `team-platform-domain-bytes` 待迁出名单清空；**关闭证据**：五平台包包名 0/0/0/0/0、领域字节门禁零命中；删 {team, 验收包} 后全仓 build 与平台五包 typecheck 零错误（随后恢复）；空 catalog 4 条与 Team 全量 954 条通过；Wire `team-member-cards-wire` / `team-mention-source-wire`。遗留：执行导轨按 B2 过渡留在转录顶层，B1 归 C8-4 待用户确认                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 关闭   |
| `@topos/plugin-workflow`            | 3 tools · prompt · CLI command · run                                                                           |    0/0/0/0/0 | tool/CLI/run descriptor；三工具 title/icon/tone 由 manifest 权威声明，agent materializer 拒绝未声明自报与两侧不一致，新调用经持久 receipt 封存并在 runtime 撤销后保持 replay/App identity；`list/show` 命令归 owner；run contribution 物化 workspace source/config 与真实 prompt flag；owner 从 `workspace.scope.dir` 派生模板目录；Host/CLI 运行静态装配与 Host legacy RPC 归零；Core 文件名常量与 `WorkspacePaths.workflows` 已删除；App 无消费者的 catalog/RPC/影子状态、死删除链、不可达旧路由、不可达 `GuiRow` 分支与官方通用 fixture 已清除，真实实时/回放帧证明 `workflow_*` 仍走通用工具行；CLI 脚手架停止写入不可发现文件并删除测试依赖/alias；裸入口只保留纯解析/实例化/诊断 API，指派依赖改走 Subagent 的纯 `./assignee` 子入口，插件仍只由 manifest 的 `dist/plugin.js` 激活；最后两处 Core 历史注释与 CLI 内部所有权测试已移到独立 Acceptance 门禁，五平台包名复扫归零                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 无（C7 / G2 U4：`load/start` 摘要改由 manifest `presentation.summary` 声明、封进回执，App 与 CLI 用 core `toolSubjectOf` 从已记录入参计算；平台各包的 Workflow 自检移入 Acceptance；`TOPOS_WORKFLOW` 无消费者已删，门闩由 manifest `environmentKey` 通用读取）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 关闭   |
| `@topos/plugin-memory`              | 4 tools · prompt · 2 events · 2 interceptors · controls · run · background · Work slot                         | 12/12/0/11/0 | tool/interceptor descriptor；配置自读；旧模型用途 claim 与九个 control 由插件迁移；App 经通用 `plugin.call` 调用；四工具 title/icon/tone 由 manifest 权威声明并有真实 search receipt/revoke/replay Wire；裸 v1 `memory.injected` 的 owner descriptor 已与 Core canonical fallback 对账，三态保持结构化条目；当前扩展事件的最小快照随 owner 生命周期降级；主模型窗口与 `memory` 提示词标志由 owner run contribution 从通用运行事实投影，Host/CLI 专用窗口、静态标志与无目录工具 fallback 已删除；辅助向量/文本模型已经仅组合根持有的 access 封装 transport，未授权键缺省拒绝；候选任务的 generation 状态、执行池、租约标识、调度/恢复、最终 WorkStore 绑定与告警已归 owner，Host 的私有 runtime/pool/ready 胶水及 Work 运行时依赖已删除；真实跨 run Wire 验证旧执行随 run 收场取消、持久工作项由下一 run 恢复，Work 缺席时基础 Memory 降级可用；Desktop sidecar 外部依赖验证从真实 catalog 动态发现所有 `proper-lockfile` 消费者，平台测试不再点名 Memory owner；App 的 gallery 与能力行为测试已改用中性合成身份，Acceptance 递归门禁要求 App 整包不再保存 Memory 包名或目录名                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 无。C2（2026-10-08）关闭证据：①平台五包与共享 UI 的领域字节门禁 `memory-platform-domain-bytes` 零命中、待迁出名单为空，台账关闭后 `platform-plugin-ownership` 按 manifest 稳定标识复扫十个受保护包零残留；②一次性 worktree 删除 `packages/topos-plugin-memory` 及其验收用例 / alias 后 `pnpm install --offline`、`pnpm -r build`、`pnpm -r typecheck` 全部通过（已还原）；③空 catalog 用例通过；④owner 包用例全过并有真实 Host Wire（设置一格 surface、control、回放三态、工具摘要）。设置页为 owner 隔离 surface（design §23.13 方案 A），会话事件为 `plugin.<pluginKey>.context` 并内联封存投影                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 关闭   |
| `@topos/plugin-context`             | tool · prompt · 3 events · 3 interceptors · control · popover surface · run                                    |    0/0/0/0/0 | 硬切 C1（2026-10-08）：三条压缩事件改为 `plugin.<pluginKey>.compaction-*` 扩展事件，写入时内联封存模型判定（摘要为通用 `replace`、载荷为空，锁为 `none`）与展示判定（`none`），诊断页由 owner 投影成通用 `presented`（前后截图逐字节一致）；临近提醒改发平台通用 `notice`；输入框用量入口改由 owner 的 popover surface 经通用工具条浮层交付（U13，UX 初稿 S-APP-09）；Core 删除 `Compaction*Event` / `ContextPressureEvent` / 两种专用回放条目与派生重绑特判，App 删除用量组件、提示行特判与诊断专用措辞，CLI 删除脱敏表项与翻译分支，Trajectory 删除专用投影；平台同名异义处改中性名（`WindowUsage`、`pending-coalesce`），owner 通用标识改名（能力键 / 提示词 `context-management`、拦截器 `tool-output-spill`）。关闭证据：① 平台五包整树领域字节扫描为零（`context-platform-ownership.test.ts`，变异 5 处各红 1）；② 删 `packages/topos-plugin-context` 并从发行目录删条目后，除 acceptance 外全仓 build 与 typecheck 通过（一次性 worktree，随后丢弃）；③ 空 catalog / owner 撤销后回放降为通用条目（`session-replay-rpc.test.ts`）、owner 停用后 control fail-closed（`context-usage-control-wire.test.ts`）；④ owner 包 191 条行为用例通过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 无（Trajectory 页压缩记录标题随通用描述改字，待用户确认，见 design §23.12）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 关闭   |
| `@topos/plugin-artifact`            | 4 tools · prompt · interceptor · 8 controls · 2 CLI commands · run                                             |  13/18/5/4/0 | tool/interceptor/control/CLI/run descriptor；四工具 title/icon/tone 由 manifest 权威声明并有真实 search receipt/revoke/replay Wire；App 八项操作只经通用 `plugin.call`；`artifact`/`library` 命令归 owner；运行贡献原子提供缺省配置、`artifacts` 标志与两件专家可选工具，Host/CLI 静态配置、工具 fallback、提示词标志及 Host 专家白名单已删除；owner 经通用 `platformNeeds` 声明派生运行落点，Host/CLI 只物化按沙箱模式分档的通用写根，Core 不再保存目录常量或提示词语义；资料库索引目录由 owner 从通用 workspace `dir` 派生，Core `WorkspacePaths.library` 与布局构造分支已删除，真实 catalog absent/active/revoke Wire 守住不静态创建、不静态复活及撤销不删除既有事实；创建阶段冻结的 workspace/landing identity 沿通用配置传到最终策略，静态外逃与同级改指软链在创建前拒绝，创建阶段并发换链时越界根不发布并尽力回滚本次新建的空目录，策略组装与每次 Bash confine 前再次重验，Write/Edit 每次调用重新解析目标；真实 child Wire、分层竞态用例与 AST 门禁覆盖缺失工作区、已观察到的换链及所有权回流，同时明确保留需要目录句柄才能闭合的最终 I/O 原子性欠账                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | C3a 已迁出：Core 事件类型与错误码、Host/CLI 依赖与 alias、External 文件集成（经 U10 调 Artifact 三个 control）、CLI 事件展示（G2 通用渲染）；C3b 已迁出：转录文件块改读通用 `files` 文件块（U14），App 转录层零命中，通用文件预览迁为 `features/file-preview`；无。C3c（2026-10-09）关闭证据：①五个平台包领域字节扫描零命中（acceptance `artifact-platform-ownership` 残留清单已删除，App 与 Core/Host/CLI/Desktop 同判）；②删除 `packages/topos-plugin-artifact` 及依赖它的验收包、发行目录条目后 `pnpm install --offline`、`pnpm -r build`、`pnpm -r typecheck` 全部通过（External Agent 为可选依赖、只按包名字符串引用，不在闭包内；已还原）；③空 catalog 用例通过；④owner 包用例全过（含「我的文件」隔离界面的 jsdom 与真浏览器用例）并有真实 Host Wire（文件来源）。「我的文件」页为 owner route 槽隔离界面、以 `navPlacement: primary` 留在侧栏原位（design §23.19）。**平台缺陷（非本行残留）**：宿主 `/plugin-surface/` 的 CSP 只许 `style-src 'self'` 且不回 `Access-Control-Allow-Origin`，按现状任一 vite 打包的 antd 隔离界面在真浏览器里加载不出 / 无样式，见 design §23.19 实现记录                    | 关闭   |
| `@topos/plugin-skill`               | 2 tools · prompt · diagnostic · controls · surface · CLI command                                               |    0/0/0/0/0 | 工具、提示词、诊断、控制面、运行投影、命令保留、输入转换、专家包迁移/投影与独立 route surface 均由插件拥有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 五平台历史标识门禁归零；旧专家包/失效信封兼容、真实 Host Wire、当前插件创建资产与根开发文档门禁经独立六审批准                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 关闭   |
| `@topos/plugin-app-theme`           | 4 tools · 3 controls · catalog projection · surface · background service                                       |    0/0/0/0/0 | 工具、主题存取、owner-owned catalog、主视觉媒体识别、目录监听与完整 settings surface 均归插件所有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 平台只按 manifest `projectionTarget` 聚合通用 catalog；公共 API 与平台不保存主题 owner 标识                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 关闭   |
| `@topos/plugin-image-understanding` | tool · consumes wiki image-understanding slot                                                                  |    0/0/0/0/0 | 工具、模型槽、迁移、媒体判断、协议适配器、Wiki 可选槽与全部行为均由插件拥有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 五平台整树 manifest 派生扫描归零；真实 Host/CLI catalog 纵切与禁用降级均在独立验收包                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 关闭   |
| `@topos/plugin-image-generation`    | tool                                                                                                           |    0/0/0/0/0 | 工具、模型槽、迁移、兼容路由、媒体判断与协议适配器均由插件拥有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 公共 contract / Node API 已改用中性合成 fixture                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 关闭   |
| `@topos/plugin-mcp`                 | provider slot · controls · surfaces · CLI command · run                                                        |    0/0/0/0/0 | 服务配置、连接会话、动态工具、运行附件、配置等待、控制面、页面与命令均由插件拥有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 五平台历史标识经 manifest 派生门禁归零；第三方 CLI 协议兼容只留在对应外部执行器测试                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 关闭   |
| `@topos/plugin-wiki`                | 4 tools · prompt · 4 controls · surface · app-action · image-understanding provider slot                       |    0/0/0/0/0 | 工具、提示词、配置、工作区文件 control、动作、隔离 surface 与可选图像服务槽均归插件所有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | plugin-runtime 依赖图已改用中性合成 fixture                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 关闭   |
| `@topos/plugin-automation`          | 4 tools · prompt · controls · surfaces · background service · CLI command                                      |    0/0/0/0/0 | 工具/命令、配置、健康、调度、派发、控制、诊断与后台服务均归插件；真宿主纵切归独立验收包                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 五平台整树 manifest 派生扫描归零；后台生命周期、手动运行、诊断导出与停用降级均有独立验收                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 关闭   |
| `@topos/plugin-trajectory`          | conversation-overlay surface                                                                                   |    0/0/0/0/0 | manifest、会话句柄桥接、独立 surface 构建与目录驱动工作栏入口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 五平台整树 manifest 派生扫描归零；真实 desktop catalog 校验 runtime 与 surface 两个入口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 关闭   |
| `@topos/plugin-assistant-channels`  | provider slot · session projection · session policy · controls · tool · run · background · surfaces · catalog  |    0/0/0/0/0 | 消息通道运行时、助理档案/路由、会话策略、远程分发、投递、主动外发工具、控制面、目录与两个隔离 surface 均归插件所有                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | core / runtime / contract 已改用中性合成 fixture                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 关闭   |
| `@topos/plugin-desktop-pet`         | tool · control · run                                                                                           |   0/0/32/0/0 | tool/run descriptor；安装工具 title/icon/tone 由 manifest 权威声明并有真实 receipt/revoke/replay Wire；目录由 owner control 经通用 `plugin.call` 提供，Host 旧路由、依赖、alias 与内部所有权测试均已删除，所有权门禁由独立 Acceptance 从包外执行；Desktop 原生依赖 Wire 从发行 catalog 与 owner metadata 动态发现 `sharp` 声明和公开 WebP，不再点名插件包或素材路径；sidecar 打包测试从发行 catalog 动态发现所有 `sidecarAssets === false` 的 owner，Desktop 不再保存专用互斥身份；App 已删除失效的专用队列避让变量并由独立门禁防止回流；缩放、快照、阶段、素材解码与视觉投影由 owner browser/surface API 持有，App 只消费公开投影；13 个播放器/编排器/舞台/画面纯行为模块与 7 个测试文件已迁回 owner，App detached atlas/video hooks 真实构造 owner engine，所有权门禁禁止旧定义或 App 私有依赖回流                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | app 仍持有原生窗口通道、companion、preferences/localStorage 等 app-local 状态、composer 剩余接线；desktop 原生窗口/command；signed companion；gallery；通用 composer addon 是正确接缝；更大尺寸与队列避让尚未完成 UX 前置设计，不计入本次 owner 身份清零                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 待迁出 |
| `@topos/plugin-external-agent`      | 6 tools · prompt · 2 events · agent interceptor · 19 controls · topic · background service · CLI command · run |  0/66/0/23/1 | 通用 agent/control/CLI/run/topic descriptor；六工具 title/icon/tone 由 manifest 权威声明，通用 AgentExtension 物化器注入 owner/descriptor，并有真实 list receipt/revoke/replay Wire；双事件 observability `{text}` 解释归 owner descriptor，手工模型投影不再注册进程全局 replay payload，并有真实 catalog 缺席/激活/撤销 Wire；配置五项、`external-agent.binding/check/tasks/inspect/logs/input/cancel/diff/merge/read-conversation/resume-pending/handoffs-pause/continuation-pause/monitor` 均由 owner control 提供，App 经动态目录只走 `plugin.call`；monitor 失效通知由 owner 的 `external-agent.monitor.changed` user-scoped topic 发布，Host 通用 broker 提供有界 ACK/取消/generation drain，App 通用 bridge 动态发现与换代重订阅；任务控制共用 user-scoped facade，在 recovery、归属读取与每次异步操作后复验 epoch/identity，变更操作先 `getTask`，运行/排队状态闸保留旧错误优先级；交付写入以 `mutateOwned` 在任务锁内复验会话、工作区与 manager 所有权；manager 关闭会中止并等待在途 diff/merge 排空；check 与进程级 background service 共用 activation 闭包，缺少受监管进程能力时明确拒绝且不写假记录，关闭同步 fail-closed，同档案序列、旧实例 identity 与 DocStore 写事务内 guard 阻止迟到结果覆盖；Host 已删除对应专用路由；真实 Wire 覆盖 monitor owner control/topic/revoke、`session.create(engine)` 写入、缺省/显式工作区读取、同会话跨工作区隔离、显式 `null`、检查记账、真实任务详情/日志/输入、对话分页、交接/续接暂停、恢复拒绝、运行队列取消与 settlement、真 Git diff+merge、错误作用域、运行中错误优先级、停用/撤销及旧 RPC 拒绝；argv/help/命令归 owner；长进程协议归 node-api；diff/merge 原子执行；Host 规范 WorkStore 租约归 owner provider；普通 CLI run 由真实 catalog 生命周期创建 owner runtime 与最终 WorkStore 执行器，组合根不再手工 bind、activate 或关闭专用 runtime；保留的 `--agent`/replay 边界用精确导出和可达 import 门禁隔离；App 的 gallery、测试与源码注释已改用中性身份，Acceptance 门禁要求 App 整包不再保存 External Agent 包名或目录名 | C8 第一阶段（tasks 10.13.1）已迁回：CLI `run --agent` 兼容轨删除改 owner 子命令、事件命名空间化并内联封存（无全局投影）、展示/文件认领/会话输入/队列经 U18/U19/U20 通用原语归 owner，Host 历史与恢复重放、CLI replay、trajectory 不再点名 owner。C8-4（2026-10-09）已迁回：召唤外部运行方式的会话绑定经召唤 `transition` + G7 `adoptSession` 归 External，`runtimeBinding` 与 Host `summon-external-runtime.ts` / `external-agent-scope.ts` 删除，成员帧带 `correlation.key`。C8-6（2026-10-10）已迁回：App 的页面、设置格、检视分区、轮次脚注、详情面板与输入框扩展全部成为 owner 隔离界面（八块），具名回复改通用 `speech` 帧，`@` 收件人改通用 `@` 来源（insert: recipient），App 领域字节门禁零命中，App 不再读 `engine`/`hasExternalTasks`/`externalProject`。残留：Host `legacy-external-session.ts`（`session.create.engine`、列表 `engine`/`hasExternalTasks`，App 已不读，验收用例仍借它造固定会话）；Host 运行时门面 `external-agent-runtime.ts`、`legacy-external-process-scope.ts`、`external-agent.runtime` 能力、Host/CLI 依赖与 alias、Desktop 测试、`test-host` 装真实 External 的 Host 用例（C8-7） | 待迁出 |

本轮增量：External Agent 提示词只依赖 owner 目录派生的 `plugin.topos_plugin_external_agent` 通用 catalog 标志；Host 已删除 `externalAgent` 手工写入、静态 reserved 名及其装配管道。空 catalog 的真实运行证明 Host 不回填 owner 工具或提示词；合成 caller Wire 仅守住 workspace/run 两处通用标志冲突与撤销恢复，不代表其余 External Agent Host 所有权已经迁出。

收场增量：Host 已删除 `closeExternalRuntime` / `closeExternalAgents` 专名入口，统一经插件数据作用域门闩排空真实 owner runtime；daemon 内外两层都以保序 settle 保证失败后仍释放端点、会话锁、单实例锁与日志接管。该切片只清退生命周期收场的领域命名，`external-agent-runtime.ts` 仍承载队列、会话、展示与审计等真实平台适配，不能据此宣称 Host runtime facade 已迁完。

B1 协议 v2 增量（2026-10，design §23.3）：v2 会话写入 `<ws>/sessions-v2/`，v1 的 `<ws>/sessions/`
不再被列出、读取或写入；Core 的 canonical fallback `legacyNativeEntryOf`、历史投影回执、
`memory.injected`、compat capsule/ownership proof 整条链与 UI 插件工具 legacy v1 展示兜底已删除。
上表"与 Core canonical fallback 对账、absent/active/revoke 均保持同一结构化条目"的记述是删除前的
历史证据：现在 owner 缺席时这些原生事件在回放中降为通用条目，无回执的插件工具原样显示名字。
"冻结 v1"类型改称 v2 当前事件，仍由 core 承载，待 C 阶段各 owner 迁出。

## 8 个 provider

| 所有者                             | Manifest 贡献摘要                       | C/H/A/L/D | 目标槽                                                                         | 尚未关闭的旧所有权与删除证据                                                | 状态 |
| ---------------------------------- | --------------------------------------- | --------: | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ---- |
| `@topos/connector-canva`           | consumes MCP connector slot             | 0/0/0/0/0 | catalog 槽进入 Host 通用 registry；端点行为留在所有者包                        | Host builtin 清单/依赖/alias/具体行为测试已删除；槽 ID 变异可杀死 Wire 用例 | 关闭 |
| `@topos/connector-feishu`          | consumes MCP 与 assistant-channel slots | 0/0/0/0/0 | MCP 与消息通道均由插件入口注册；认证、接收、队列、投递及行为测试已迁回所有者包 | Host 依赖/alias/具体行为测试与 desktop 静态产物引用均已删除                 | 关闭 |
| `@topos/connector-github`          | consumes MCP connector slot             | 0/0/0/0/0 | catalog 槽进入 Host 通用 registry；Host 运行依赖已删除                         | desktop 仅按发行策略生成通用 catalog，不再列举提供方                        | 关闭 |
| `@topos/connector-netease-mail`    | consumes MCP connector slot             | 0/0/0/0/0 | catalog 槽进入 Host 通用 registry；Host 运行依赖已删除                         | desktop 仅按发行策略生成通用 catalog，不再列举提供方                        | 关闭 |
| `@topos/connector-notion`          | consumes MCP connector slot             | 0/0/0/0/0 | catalog 槽进入 Host 通用 registry；Host 运行依赖/alias 已删除                  | desktop 仅按发行策略生成通用 catalog，不再列举提供方                        | 关闭 |
| `@topos/connector-tencent-meeting` | consumes MCP connector slot             | 0/0/0/0/0 | MCP catalog 槽已接线；安装、授权、进程与发行资产测试均在所有者包               | Host 仅以合成 provider 验证通用重授权事务语义；依赖、alias 与专用测试已删除 | 关闭 |
| `@topos/assistant-channel-wecom`   | consumes assistant-channel slot         | 0/0/0/0/0 | catalog 槽进入 Host 通用 provider registry                                     | Host 运行依赖/alias/图标分支已删除；槽 ID 变异可杀死 Wire 用例              | 关闭 |
| `@topos/assistant-channel-weixin`  | consumes assistant-channel slot         | 0/0/0/0/0 | catalog 槽进入 Host 通用 provider registry                                     | Host 运行依赖/alias/图标分支已删除；媒体能力由合成 provider 验证            | 关闭 |

## 横切旧轨

| 旧轨                                              | 当前位置        | 目标原语                                   | 关闭判据                                                                                                                                                      |
| ------------------------------------------------- | --------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toposKernel` loader/trust/commands               | core、host、CLI | 唯一 `toposPlugin` discovery/trust/control | 旧 manifest 拒收，loader 与 wrapper 物理删除，历史迁移有独立 proof                                                                                            |
| `CAPABILITY_BLOCKS`/`host-capabilities`           | 迁移期通用投影  | manifest capability + 通用状态控制面       | Host 已由 active bundled catalog 投影 key/requires/env/pinned/model slots；App 已删除具体 id 的名称、说明、图标与即时生效分支；仍须让能力块兼容控制面最终退役 |
| 静态 prompt 目录与 flags                          | core/host/CLI   | owned prompt contribution                  | 空 catalog 不加载任何插件 prompt；禁用立即影响后续 workspace/run                                                                                              |
| `run-wiring`/`runtime-plugin-wiring` 具体 imports | host/CLI        | registry materializer + 插件配置/slot      | 两个文件不 import 具体插件；删任一插件包仍构建                                                                                                                |
| 专用 RPC 与 DTO                                   | host/app        | generic control/subscription/presentation  | 平台 wire schema 不含插件名、领域类型或错误码                                                                                                                 |
| app `PLUGIN_SURFACES`、lazy route、tool 文案表    | app/ui          | manifest surface/action/presentation       | synthetic fixture 无 app 改动即可出现；官方 gallery 回插件包                                                                                                  |
| Tauri pet/connector commands                      | desktop         | native capability proxy / signed companion | desktop 无插件 command、事件、窗口初始化分支                                                                                                                  |
| Vitest alias/package dependencies/build staging   | 五个平台包      | catalog root + 独立架构 fixture            | 平台 metadata 不解析具体插件；产物仅 catalog root 含插件字节                                                                                                  |

## 行为证据索引

- catalog/discovery/digest：`@topos/plugin-runtime` 的 `workspace-catalog`、`bundled-catalog`、
  `installed-discovery`、`host-runtime` 用例。
- 独立迁移入口：统一 manifest 已支持与 `runtime.entry` 分离的 `migration.entry` 及精确
  `legacySources`；catalog 对 disabled 插件仍保留经过摘要校验的惰性迁移入口，但不会执行行为
  `activate()`。把 disabled 项的迁移入口临时从 catalog 摘掉后，Host runtime 4 条中精确 1 条变红，
  逐字节恢复后通过。通用 coordinator 已在跨进程配置锁内读取声明过的 JSON Pointer、校验写目标、
  原子改写单份文档并落幂等 receipt；发现与激活之间新增 barrier，pending/failed 插件不会执行行为入口。
  CLI 与 Host daemon 的真实 catalog Wire 均验证“先迁移、后激活”。临时允许计划越权写 `/workspaces`
  后，coordinator 3 条中精确 1 条变红；恢复后通过。
- Migration coordinator 恢复闭环：声明过的缺失目标可按根或嵌套 selector 创建；cleanup 以
  declaration 的 `sourceId` 定位来源，只允许精确声明的字段或整文档删除。越权 target/cleanup、原型链
  selector、畸形元素与非 JSON 值均在 journal/目标写前 fail-closed。coordinator 先持久化含 input/plan digest
  的 durable journal，再执行目标写、cleanup 与 receipt；目标写后 cleanup 失败或 cleanup 后 receipt 失败时，
  重跑直接校验并重放 journal，不再次调用插件迁移入口，也不会因 required source 已清除而误报 pending。
  `secretWrites` 仍明确拒绝；跨来源/插件写冲突、共享源 digest/version CAS、source/总 receipt 完整归并与
  retention barrier 尚未闭合，因此 task 3.12/3.12a 保持未完成。
- 通用贡献进入模型：CLI `test/plugin-runtime-wire.test.ts`；切断 tool materializer 会红，令
  `catalogActive=false` 回退双轨同样会红。
- Work 第一段纵切：`@topos/plugin-work` 的公开入口不再靠 import 副作用改写 core 的事件与
  拦截器注册表；`event` 贡献由 plugin-runtime 激活事务统一登记、逆序回收并套用“投影不得
  凭空造字”守卫。Host/CLI 的静态 Work 提示词目录已删除，独立验收包
  `test/{host,cli}/work-wire.test.ts` 穿过真实 catalog 验证四件工具与两节提示词同进同出，
  Host 另验禁用后全部消失。把 `50-work.md` 的 catalog 标志改错后 2/2 Wire 用例变红，
  逐字节恢复后 2/2 通过。执行器、配置口袋、App 活动/转录与 frozen v1 compat 尚未迁完，
  因此 ledger 行和 task 6.1 保持“待迁出”，不以这一段冒充整插件关闭。
- Work 运行附件 ready 闭环：Node API 的通用附件在最终 Agent 与配置形成后、模型请求前收到 `ready`；
  runtime 对多附件串行 ready、逆序 close，并让正常结束、中止、ready 失败回滚与并发 close 共用同一
  终结 Promise。Work 只在 owner 附件中转发 executor scope ready，Host/CLI 删除 `readyWorkRuntime`
  与 `executorScope` fallback，只调用通用 `pluginRun.ready`。真实 Host/CLI Wire 证明 ready 先于模型请求、
  能看到最终 tools/config，失败不会启动 Agent 且完整收场；Core compat、工作项 RPC 与 App 表现层仍未迁完。
- Work 运行自物化：每个 `workRunContribution()` factory 生成一份 generation lifecycle，先由
  `materialize()` 写入唯一 owner base，再由附件从最终 `AgentConfig` 与 ProcessContext 的 runner/blobs/cwd
  自建 JobManager、存储和 executor scope；同 generation 跨 run 稳定，不同 factory 隔离。job 工具 schema
  只在执行者真实注册后出现，附件 generation 不一致在创建任何资源前结构化拒绝。Host/CLI 已删除 Work
  lifecycle、job 端口、工具/Agent/prompt 与空 catalog fallback；Team 的 executor/assignee/gate 由同一
  `WORK_EXECUTOR_SLOT` handle 原子贡献，Host/CLI 静态协调桥归零。Work 对 provider generation、异步 ready、
  dispatch/cancel、coordination parse/fallback/gate 与关闭竞态统一 fail closed。plugin-runtime 同时冻结并逐附件校验 env/shell/bashTool/platform/
  shellDialect，违例逆序回滚且错误不含凭据值。Core compat、Host 工作项 RPC/运行胶水、App 表现层与 Team
  其余平台领域实现仍未迁完，故 Work 与 Team 两行继续保持“待迁出”。
- Work 观察回放 owner 化：`work.injected` 的事件贡献在同一 manifest 声明下同时登记模型投影与
  `replayEntry`，owner 与 Core canonical fallback 逐字段等价。2.3a/3.11b 的签名 ownership proof 与受信
  compat capsule 尚未落地，因此 Core 对裸 v1 历史优先解释，manifest 自报 owner 不得覆盖；空 catalog、
  active 与 revoke 后均保持结构化 `work`。fallback 只在完整 proof 导入后删除。冻结 v1 事件类型/codec、
  Host RPC/运行胶水、App 转录/活动及平台测试仍未迁完，故 Work 行继续保持“待迁出”。
- Work 工作区路径 owner 化：`workRootOf(workspace.scope.dir)` 是既有 `<workspace>/work` 持久化根的唯一
  派生入口，EventStore、mutation coordinator、Team 黑板、External Agent 独立账本与真实 Host/Acceptance
  读侧均消费同一 owner helper。Core 已删除 `WorkspacePaths.work` 及布局构造值；AST 门禁阻止
  `scope.paths.work` 回流、存储与 coordinator 分根及旧路径 fallback。真实 catalog Wire 在重建 Work/Team
  发行入口后通过；冻结 v1 codec、Host 工作项 RPC/运行胶水与 App 表现层仍未迁出，故 Work 行保持“待迁出”。
- Workflow CLI 命令归 owner：插件 manifest 声明 `cliCommands` 并注册 `cli-command`，`list/show` 的 argv、
  help、诊断和工作区读取均在插件包内；CLI 删除具体命令分支，只枚举启用且已注册的通用命令贡献。目录名、
  正文文件名与路径派生由 `@topos/plugin-workflow/node` 统一提供，运行贡献和 CLI 命令都从
  `workspace.scope.dir` 派生，不读取 `scope.root` 或 `WorkspacePaths.workflows`。真实 catalog Wire 覆盖
  启用、缺席、停用、`list/show` 与模型运行链；App 不可达 `GuiRow`/活动面板兼容已清除，实时与历史帧均仍把
  `workflow_*` 投影为通用工具行。三工具的新调用展示由 manifest descriptor 统一声明，真实 Host Wire 从
  activation、`workflow_list` 模型调用、两阶段持久 receipt 穿到插件 runtime 撤销后的 replay/App identity；
  UI 优先级测试以刻意不同的 `row.uiPresentation` 快照证明日志展示优先于 legacy fallback。
  **C7 关闭（G2 U4，2026-10-08）**：`load/start` 的参数摘要由 owner manifest 声明 `summary: {from:'input', fields:['name']}`，
  随 descriptor 进回执与 `descriptorDigest`；runtime 自报规格不一致即拒绝。App 转录与 CLI 视图都用 core 的
  `toolSubjectOf` 从已记录入参计算，回执先到与入参先到两种帧序、持久回放、owner 撤销后的回放均有 Wire。
  App 摘要表里的两行、CLI 无消费者的 `TOPOS_WORKFLOW` 映射已删；Host/App/CLI/UI 包内的 Workflow 自检与样本名
  移入 `plugin-acceptance/test/package/workflow-platform-ownership.test.ts` 或换成中性名，平台整树领域字节为零；
  图标闭集里的 `workflow` 是图标库自身的图标名，在 `platform-plugin-ownership` 门禁中只对两份闭集文件豁免。
- Memory 控制面归 owner：九个 `memory.*` 方法由插件 control 注册，App 按 manifest 发现所有者后只走
  `plugin.call`；Host 删除 `memory-rpc`、旧路由和领域行为测试。真实 catalog Wire 同时覆盖九个方法及
  旧方法 `UNKNOWN_METHOD`；模型端口、后台整理、持久化组合、投影与界面仍未迁完。
- Memory 事件回放边界：`memory.injected` 与 `topos.memory.context` 同时由 Memory
  manifest/event contribution 声明 `replayEntry`，当前快照不再注册进程全局 `replayPayload`。其中裸 v1
  `memory.injected` 在签名 ownership proof 与受信 compat capsule 落地前仍由 Core canonical fallback
  优先解释，空 catalog、active 与 revoke 后结构不变；扩展事件只在 active 时暴露
  `records[].text/degraded`，查询、标识、修订、来源、理由、预算与检索证据均有 denylist。
  Core fallback 待 2.3a/3.11b 完整落地后删除。冻结类型/codec与 App/Trajectory 呈现属于后续独立切片，
  本行仍待迁出。
- 公共入口副作用收口：Artifact、Context、Memory、Subagent、Team 的根入口均不再注册 core
  全局投影或拦截器；行为只由统一 catalog 激活事务登记并撤销，包内行为用例则由各自测试
  组合根显式装配。plugin-runtime 同时支持带 `project`/`replayPayload` 的事件贡献并按事务
  逆序回收。独立验收 `test/catalog/full-activation.test.ts` 从发行策略暂存完整 CLI catalog，
  在同一进程激活全部 17 个插件并要求零诊断、零 degraded。修复前该用例真实暴露 Context、
  Workflow/Subagent 等重复登记与 Memory 事件描述符形状错误；当前 17/17 active。三份尚无
  实际贡献值的 Work executor `consumedSlots` 声明已删除，不用空对象伪造已接线；真实执行体
  仍在 Host，故 task 3.4/3.9/6.1 保持未完成。
- 静态提示词目录收口：Host 的 `HOST_PROMPT_DIRS` 只保留宿主人格目录，CLI 已物理删除
  `CLI_PLUGIN_PROMPT_DIRS`；两端的插件提示词目录只从统一贡献表投影。Skill、Subagent、Team、
  Workflow 的入口已统一直接注册 `{dir, origin}`，完整发行目录验收会拒绝仍用 `directory` 或
  `directoryExport` 的旧形状。修复前 17 插件同进程验收精确报告 6 份畸形贡献，恢复后 17/17
  可激活且全部 prompt 贡献可直接装配。原 Host/CLI 中 12 份官方插件 Wire 已迁到
  `@topos/plugin-acceptance/test/{host,cli}`；平台测试不再为这些用例新增官方插件入口别名或
  静态清单。接入真实目录同时暴露并修复 Memory 重放最小化器收到整条事件而非 payload 的错误，
  并删除 Host 对 External Agent 扩展的第二次专用注册；完整 Host 回归为 688 suite / 1632 test。
- Subagent 运行装配单轨：插件以 manifest `runs` 注册自身运行贡献，原子物化专家来源、专家正文、
  提示词变量与派生可写根，再在附件阶段从 Work 读取 lifecycle 并继承输入通道与运行预算；缺少 Work
  lifecycle 时 fail closed。Host/CLI 已删除 `SUBAGENT_CONFIG_KEY`、提示词变量/标志、静态 agent
  extension 与能力键 fallback，Team 对派生可写根的需求也通过自己的通用 run contribution 声明。
  provider 释放及 Work attachment 收场均会中断在飞子代理。Core 冻结事件兼容、Host 会话胶水与 App
  transcript/UI 仍未迁出，因此 Subagent 行保持“待迁出”。
  将 Memory 事件适配器临时退回“把整条事件直接交给 payload 最小化器”的旧实现并重建真实发行物后，
  会话重放 8 条中精确 1 条以 `Cannot read properties of undefined (reading 'map')` 变红；逐字节
  恢复、重建后 8/8 通过。只改源码而不重建时验收仍绿，证明该验收确实加载 staging 中的发行入口，
  没有靠测试 alias 偷渡源码。
  插件专用 prompt flags 与配置口袋仍在 Host/CLI，App surface 表也未删除，故横切行与 task 8.6
  保持未关闭。
- 发行依赖闭包：catalog staging 现从每个 manifest 包的生产依赖声明起步，按真实消费者位置解析
  pnpm 链接，公共依赖只在 catalog 根铺一份，版本冲突才落到消费者局部；目标平台可选原生包、
  循环依赖、受限 exports 与 workspace 依赖共用同一套算法。共享依赖树有独立摘要，插件摘要覆盖
  自身及局部依赖，loader 在执行入口前逐份复验；每一层 workspace 包自己的
  `topos.runtimeDependencies` 都生效，不再由传递依赖把浏览器包拖入后台目录。原 desktop 私有算法
  已退化为延迟加载兼容入口，13 条复杂布局用例直接验证 `@topos/plugin-runtime` 的唯一实现。最小隔离用例把源
  `node_modules` 移走后仍可由独立 Node 进程加载，篡改共享依赖后精确以
  `PLUGIN_DEPENDENCY_DIGEST_MISMATCH` 拒绝；完整 desktop profile 的 25 个插件入口均从系统临时
  catalog 由独立 Node 逐个直接导入成功，覆盖 `proper-lockfile`、`sharp`、`tar`、
  `@wecom/aibot-node-sdk` 与 `imapflow`，不经过 Vitest alias 或原包 `node_modules`。task 2.3b 已关闭。
  将 loader 的期望摘要临时替换为实际摘要后，workspace catalog 3 条中精确 1 条变红并证明被篡改
  的候选错误进入可执行集合；逐字节恢复后重新拒绝为
  `PLUGIN_DEPENDENCY_DIGEST_MISMATCH`。最终跨宿主验收 23 文件 / 122 条、桌面 sidecar 契约
  9 suite / 42 条全部通过。
- 空目录是权威输入：独立验收包 `test/empty-catalog.test.ts` 分别穿过 CLI 与 Host 的真实模型请求，
  验证已提供但没有记录的贡献表不会回退安装任何官方插件工具；把判据变异回
  `records.length > 0` 后 2/2 精确变红，逐字节恢复后通过。`skill_install` 同时从这条例外轨
  迁为 `@topos/plugin-skill` 自己声明并注册的第二件工具；无通用提问通道时明确降级为不贡献。
- provider 槽进入宿主：Host `test/mcp-connectors/catalog-wire.test.ts`；把 MCP 槽 ID 改错后
  用例在 registry 查询处变红，逐字节恢复后通过。原 `mcp-connectors/builtin.ts` 已物理删除。
- 消息通道 provider 槽：Host `test/connectors/catalog-provider-wire.test.ts` 以合成提供方验证
  通用 registry；飞书入口 `test/plugin-entry.test.ts` 同时钉住 MCP 与消息通道两个槽。把飞书
  消息通道槽 ID 改错后该用例变红，逐字节恢复后通过。飞书、微信与企业微信均不再出现在
  Host 依赖、alias 或具体行为测试中。
- 组合根生命周期：CLI `runCli` 与 host `daemon-lifecycle` 验证激活及逆序撤销。
- 通用 CLI 命令贡献：协议 1.1 新增严格声明式 `cliCommands`，plugin-runtime 在激活事务中核对
  `cli-command:<id>` 注册、校验执行体并拒绝跨插件顶层命令重名；CLI 只提供一次调用的通用进程上下文，
  不再要求新命令进入自己的参数联合或分派表。`test/plugin-cli-wire.test.ts` 从真实临时 catalog 激活一个
  CLI 从未见过的 `hello` 命令，验证参数尾部、用户身份、输出与插件退出码全部穿透。将通用路由故意
  多吞一个参数后，该纵切 1/1 精确变红为 `local:two`，逐字节恢复后重新通过。此项只关闭贡献基础设施；
  具体命令的所有权与迁移证据由各插件子项分别记录，不以通用 seam 的存在替代 owner 迁移。
- Artifact CLI 纵切：插件 manifest 升至协议 1.1 并声明 `artifact`、`library`，命令解析、帮助、
  工作区访问、产物格式和执行体全部归 owner；CLI 删除静态参数联合、帮助正文、分派分支、实现文件及
  领域行为夹具。冻结产物事件只展示已记录事实，不再输出可能失效的命令指引。真实发行 catalog Wire
  发布命名产物后验证 list/show/get/library；缺席、停用或激活失败时两命令与帮助同时消失。
  `library --all` 的跨工作区来源前缀、tombstone、筛选与工作区关闭语义由 owner 行为测试守住。
  Core 类型、Host/CLI 运行配置及 App 展示仍未归零，因此 Artifact 行保持“待迁出”。
- Artifact 资料库路径纵切：`library` 索引命名空间从 Core `WorkspacePaths` 与布局构造器删除，Artifact
  owner 的普通运行、control 与跨工作区检索统一从通用 workspace `dir` 派生同一目录。真实发行 catalog
  Wire 覆盖空 catalog、active owner 的实际 `artifact_publish` + `library.search`、以及 runtime 撤销后的
  新工作区降级；撤销不删除 active 阶段已经持久化的索引。临时恢复 `WorkspacePaths.library` 后 AST
  ownership 门禁 1/1 变红；把 owner 目录名改为 `libraries` 后 active Wire 1/1 变红，恢复后两份源码
  SHA-256 分别回到 `f88a97e384b4c4e0d247da06c9a18694df2003a68ad3cd5a602298bb0ad35a99` 与
  `e06222cf0c7fe0f1938c21d8a77b90197d81eb547a77abf05a5dacfbe5dcd31d`。Artifact 原生事件是
  AgentEvent，不进入 observability SessionEvent fold；冻结 v1.6 wire、Host external-agent 集成与 App/CLI
  presentation 均未在本片迁移，因此 Artifact 行保持“待迁出”。
- External Agent CLI 与工作树审阅：`external-agent` 的 manifest 声明、argv 解析、帮助、命令实现和
  standalone runtime 已迁回插件，CLI 只按“manifest 声明 ∩ 当前活跃注册表”展示和分派命令；停用时命令
  与帮助同时消失，不回退静态路径。`diff` 与 `merge` 统一经任务身份、工作区 exclusive lock 和锁内
  repository 二次校验后才访问 Git，等待锁期间任务重新运行会明确拒绝。普通 CLI run/session 已由 owner
  catalog lifecycle 与 run contribution 物化，平台仅保留显式 `run --agent` 固定会话和 replay 兼容边界；
  Host runtime/RPC/会话与展示、App 页面仍在平台包，因此 External Agent 行保持“待迁出”。
- External Agent 规范工作项存储：插件执行器 provider 在通用 run `ready` 阶段从最终配置取得 `WorkStore`，
  以可恢复的 token 租约交给自身 runtime，并在附件撤销时幂等释放；异步 fallback 与租约进入交错时始终以
  当前租约为准，失败 fallback 可重试且不得击穿新租约。Host 已删除专用 binder、ready fallback 和 facade
  注入口，递归源码门禁阻止换文件回流；真实委派 Wire 证明运行中使用规范存储、收场后才回到自建存储。
  CLI 普通运行的 binder 与手动物化也已删除；Host runtime 与平台展示仍未迁出，因此 External Agent 行
  继续保持“待迁出”。
- External Agent 工具展示纵切：六件工具的 title/icon/tone 已由 owner manifest 完整声明；通用
  AgentExtension 物化器只接受该 owner 声明过的工具，并把 owner 与展示 descriptor 注入真实安装结果，
  interceptor 注册记录不能冒充工具声明。纵切以空档案配置调用真实 `external_agent_list`，验证 receipt
  持久化、运行贡献撤销、会话 replay、App reducer 与 UI identity 全链保持同一份 manifest 展示事实。
  无 receipt 的旧裸 v1 工具记录仍依赖 UI 六项 legacy fallback；App 的外部任务事件与 replay-frame reducer、
  Host runtime/RPC/会话、CLI 的显式 `run --agent`/replay 兼容边界和 Desktop 产物仍在平台包。External Agent 没有专用工具参数
  summary，本片不虚构迁移项，因此该行继续保持“待迁出”。
- External Agent 原生事件回放纵切：`topos.external-agent.message/result` 的 observability 解释已由两类
  event descriptor 共同拥有，只把冻结载荷中模型实际读取的 `text` 投影为 extension payload；任务标识、
  `bodyText`、`displayText` 与其它私有字段均不进入 replay。插件手工模型投影已删除进程全局 replay payload
  注册副作用；真实 Host catalog Wire 验证 owner 缺席、激活与撤销后的中性降级，并以 denylist 守住字段边界。
  删除 `replayEntry`、改读 `bodyText`、恢复全局注册三项变异分别使 Wire、纯 projector、包内回归精确红
  1 条，逐字节还原后的源码哈希一致。冻结事件 wire 未改；Host 历史 replay/presentation recovery、CLI
  replay、App transcript、trajectory 静态展示与模型 projector 手工生命周期均不在本片，因此该行仍为
  “待迁出”。
- Artifact、Context 与 Desktop Pet 工具展示纵切：Artifact 四件工具、`blob_read` 与
  `desktop_pet_install` 的 title/icon/tone 已由各自 owner manifest 完整声明；三条独立真实 Host Wire 分别
  调用 `artifact_search`、`blob_read` 与 `desktop_pet_install`，验证 live/persisted receipt、运行贡献撤销、
  会话 replay、App reducer 与 UI identity。后两件工具的执行结果可以是领域校验失败，但展示事实仍在
  `tool.started` 时封存，不能因结果失败消失。无 receipt 的旧裸 v1 记录继续由 UI legacy fallback 兼容；
  三个插件的其余平台 runtime/UI 债务没有因此关闭。
- Context 原生事件回放纵切：Core 的 replay fold 接受组合根传入的通用 event-entry resolver，不再解释
  `compaction.summary/started/finished` 字段；Context 声明三种冻结事件并注册 owner projector，Runtime 从
  当前 Host contribution registry 捕获完整活动 identity/generation 的不可变 snapshot，不使用进程全局
  native-event map。真实 Host catalog Wire 对同一历史验证 active 的三条 owner 条目、撤销后的三条中性
  fallback，以及同进程另一 runtime 活动时空 catalog Host 仍为三条 `other`。切断 Host snapshot 后目标 Wire
  精确红 1 条并逐字节恢复。Core 深复制 owner 输出并按全部公开 kind 的字段白名单构造新 DTO，拒绝
  `seq`/`at`/`durationMs`，在非法输出/异常时降级；移除信封字段拒绝、绕过白名单规范化、绕过深快照时，
  三个目标用例各精确红 1 条。恢复前后 validator SHA-256 均为
  `7eae881111a6993af6681b7341b14edec5413b7f8a3084ee8f422e9ed8817d3f`。重复活动 generation、跨 owner
  重复 event、未声明 contribution 不进入 snapshot、旧 snapshot 不受后续撤销/换代影响均有定向用例。
  App 的两个 Context 专用 ReplayEntry kind 与 installed manifest 的签名 native-event ownership proof 尚未
  完成，因此 Context 行仍为“待迁出”。
- Subagent 原生事件回放纵切：`subagent.report` 的模型投影与观察回放投影由同一 owner event descriptor
  注册并与 Core canonical fallback 等价；结构化 `locator` 不复制进诊断 DTO，但事件正文里已经持久化的
  locator 文本逐字保留。2.3a/3.11b 尚未建立签名 ownership proof，故 Core 对裸 v1 历史优先解释，
  空 catalog、active、撤销与错误 owner 投影均保持同一 `subagent-report`，fallback 待受信 compat capsule
  导入后删除。冻结 v1 event 类型、Core 会话→AgentEvent 重放投影、Host 会话胶水与 App 专用展示仍未
  迁出，因此 Subagent 行与 task 6.2 保持未关闭。
- Team 原生事件回放纵切：`member.wakeup` 的模型投影与观察回放投影由同一 owner event descriptor 注册，
  并与 Core canonical fallback 等价。2.3a/3.11b 尚未建立签名 ownership proof，故 Core 对裸 v1 历史
  优先解释，空 catalog、active、撤销与错误 owner 投影均保持同一 `member-wakeup`；fallback 待受信
  compat capsule 导入后删除。冻结 member codec、Host team/session/RPC/executor 与 App 实时成员展示仍未
  迁出，因此 Team 行与 task 6.3 保持未关闭。
- Automation CLI 纵切：插件 manifest 升到协议 1.1 并声明 `automation`，动作闭集、argv 解析、
  五个命令行为、格式化与健康探针全部归回插件；CLI 删除专用参数联合、帮助正文、分派分支、
  三个包装模块、运行装配、测试 alias、依赖与依赖审计白名单。插件的通用 tool extension 在
  没有宿主私有配置时自行从进程数据根读取健康记录，不可用用户标识则贡献可解释失败工具，
  不再让整次模型运行在装配期崩掉。`@topos/cli/src` 对 `automation`、`定时任务` 与
  `@topos/plugin-automation` 的扫描均为零，包级具体插件依赖扫描同样为零；原 CLI 的命令与
  格式行为测试迁回插件。独立验收 `test/cli/automation-command-wire.test.ts` 从只含该正式插件的
  真实 catalog 执行成功路径与参数错误路径。将入口贡献类型故意改成
  `cli-command-broken` 并重建发行入口后，纵切 2 条中精确 1 条由退出码 0 变成 2；逐字节
  恢复后重新通过。Automation 在 core/host/app 仍有静态边界，故该行继续保持“待迁出”。
- 能力清单投影：17 个内置插件的 `toposPlugin.capability` 自带 key、运行依赖、环境门控、固定原因与
  模型槽，并自带 title/description/icon/activation；Host `test/capability-manifest-projection.test.ts`
  证明投影不 import 具体插件，
  `capability-blocks`/`capability-wire` 证明依赖拓扑、启停与模型绑定仍走真实控制面。这里仍是迁移期
  兼容层，不改变 design §2 对“能力块”最终退役的裁决。App `capability-pane.test.tsx` 用一个 App
  从未见过的合成插件 id 证明标题、说明、符号与即时生效说明可直接渲染；删除 Host 的标题投影后
  Host 用例精确红 1 条，逐字节恢复后通过。
- automation route：插件包 `standalone-surface` 契约钉住 HTML 入口与 UI API 单轨；app
  `automation-route` 只靠 `plugin.list` 和 `plugin.surface.open` 进入隔离 iframe。把 manifest
  入口改回旧 JS 后契约用例 1 条变红，恢复后全包 554 条通过。
- 轨迹插件平台归零：`conversation-overlay` 作为通用 surface 槽进入协议与 App 容器；插件自带
  runtime 入口、独立 HTML/Vite 构建、会话回放调用与 Monaco 预览，App/Host 不再依赖插件包、
  构建别名或插件 id。桌面发行策略生成的真实 catalog 已核对 `dist/plugin.js` 与
  `dist/surface-app/index.html` 均存在。五平台 manifest 派生门禁纳入该插件后 2/2 通过；向 App
  临时加入包 id 变异时精确 1 条变红并报告唯一文件，逐字节删除后恢复。
- 桌面发行目录：`topos-desktop/test/sidecar-bundle.test.ts` 从唯一发行策略生成独立 catalog，
  校验所选插件入口完整；Tauri 资源与 Windows 免安装包均携带同一目录，Rust 壳只通过
  `TOPOS_PLUGIN_CATALOG_ROOT` 通用环境变量交给 Host。破坏免安装包的 catalog 清单文件名后
  两条用例变红，逐字节恢复后通过。腾讯会议原生归档判据位于所有者包 `test/release.test.ts`。
- 腾讯会议重授权：连接器包的 `setup.test.ts` 验证组件安装、账号检测、取消与凭据目录；Host
  `managed-setup-wire.test.ts` 改用合成 provider，钉住新配置提交后清理旧配置失败也不得回滚。
  Host 中腾讯会议依赖、alias、具体 import 与 `test/connectors/tencent-meeting/` 已物理删除。
- 旧行为基线：各插件包行为测试，以及 CLI/host 现存 wiring 测试。平台 wiring 测试将在
  对应实现迁出时迁回所有者包或独立架构验收包，未迁之前不得删掉以伪造零引用。
- 外观插件 Host 纵切：已迁至独立 `@topos/plugin-acceptance` 的
  `test/host/app-theme-wire.test.ts`；专用 `AppThemeConfig` 与 Host 壁纸读取端口已删除，壁纸
  边界/媒体读取及其行为用例迁回插件，工具只消费 `@topos/plugin-node-api` 的通用客户端外观
  平台能力。Host 不再为主题目录开放专用 `runtimeWritableRoots`。把插件读取的平台能力键改错后
  7 条中 6 条精确变红，逐字节恢复后 7/7 通过。纵切现从 app-theme 与 skill 的真实 manifest/
  runtime 入口激活贡献表；Host `run-wiring` 已删除外观工具静态 fallback。临时把静态工具贡献加回
  Host 后，真实 catalog 与 fallback 重复注册，7 条中 6 条变红并命中
  `DUPLICATE_TOOL_NAME`；逐字节恢复后通过。
- 通用后台服务：`@topos/plugin-node-api` 定义进程级启动、客户端占用与可等待异步关闭契约，Host
  `plugin-background-services` 只按贡献形状和启用插件 id 集合启动、隔离和逆序回收，不含 capability
  key。daemon 开放监听前与 capability 切换后均从唯一状态表投影启用插件集合；关闭复用幂等 Promise，
  生产 unwind 与测试清理不会越过在飞 disposer。原 Host
  `desktop-skin-watch.ts` 及 22 条行为测试物理迁入 app-theme；独立纵切新增手工落入主题目录后
  客户端刷新广播。切断插件的 `background-service` 注册后 8 条中精确 1 条变红，逐字节恢复后通过。
- 通用 Agent 后台端口：`@topos/plugin-node-api` 定义 `PluginAgentAccess`，Host 只把会话状态、提交、
  输入结果投影、待处理请求、作答、取消和状态信封订阅收窄后注入 background/control；同一插件的
  tool/run/control/background 共享状态由一次 activation 闭包持有，不新增全局资源表。后台上下文同时
  取得通用 runtime、用户、工作区、模型与 extension-slot 端口。消息通道已用该闭包接管唯一管理器、
  自动化待投递轮询、全部 control、运行物化和主动外发工具；Host 旧领域实现、专用 RPC、工具装配、
  包依赖与测试夹具已删除，capability 启停走通用后台控制器。整页 route 与固定会话 overlay 已迁入
  插件隔离 surface；跨插件目录经 manifest catalog id 与通用 `{ kind: 'plugin', id }` bridge 读取。
  五个平台不再保存该插件的能力键、目录名、provider 槽或旧领域路由，7.9 已关闭。
- 外观 control：app-theme 声明并注册保存、列出、删除三件私有 control，参数判定、盘上读写、错误码与
  客户端刷新全部留在插件；Host 只向通用 `platform-control.v1` 上下文注入数据根和客户端外观端口。
  App 冷启动只问平台 `appearance.theme-packs`，Host 按当前启用 manifest 的 `projectionTarget` 聚合对应
  catalog，不保存官方插件 id；增删仍由 owning surface 经 `plugin.call` 直达自己的私有 control。Host 已删除
  `desktop.skin.*`、`control-skin-params.ts`、三件实例方法、包依赖、alias 与平台行为测试；跨包验收以
  真实 catalog 覆盖存取删除、刷新通知与 3 MB 壁纸。Host 对该插件的静态命中由 24 降至 0。
  临时切断入口的 control 注册后，10 条纵切中精确 2 条以 `PLUGIN_CONTROL_UNAVAILABLE` 变红，
  逐字节恢复后重新通过。
- 外观 settings surface：原 App `ThemeCenter`、壁纸叠加组件、图片取色、主题包安装与专用测试已物理删除；
  插件隔离 surface 自有主题卡、图片/JSON 安装、删除、叠加预览、字体与动效。平台 bridge 只接受结构化
  appearance DTO；App 不含私有 control、包名、工具名或 capability key。新增主题追加并选中、删除当前主题
  回退原生主题均由插件纯函数用例钉住。五平台整树所有权扫描已把 app-theme 纳入关闭集合；故意反转 Host
  标准提供方筛选后 20 条控制面用例精确 1 条变红，逐字节恢复后通过。
- Desktop Pet 目录控制面：App 外观同步先从通用 `plugin.list` 发现
  `desktop-pet.pets.list` owner，再以 `plugin.call` 读取目录；只有结构化 `PLUGIN_DISABLED` 降级为空表，
  owner/control 缺失与 I/O 错误继续传播。Host 已删除 `desktop.pet.list`、专用 RPC、实例方法、运行依赖
  与 alias，旧路由稳定返回 `UNKNOWN_METHOD`。App composer/preferences/localStorage、gallery 与 Desktop
  原生窗口/command/companion 仍未迁出，因此 Desktop Pet 行保持“待迁出”。
- Desktop Pet 行为内核 owner 化：App 原有 clip player/timeline、director ports/director、DOM surface、
  effects、gestures、stage、video director/player 与 WebGL sampling/shaders/surface 共 13 个纯行为模块，连同
  7 个测试文件迁入 owner browser engine；插件 browser 窄入口统一导出。App detached atlas/video hooks 与
  wrapper 真实构造 owner 的播放器、编排器、surface 和 stage；所有权门禁要求 App 旧定义物理消失、owner
  不反向依赖 App 私有源码并维持 detached Wire。此切片不改变 DOM/CSS/资产/动画参数/可见文案；composer
  剩余接线、preferences/localStorage 等 app-local 数据与原生 window/command/signed companion 仍待迁出，
  因此 Desktop Pet 行与 task 7.10 保持未完成。
- 图像插件 Host 纵切：图像理解/生成的 8 条真实运行接线、两条 Wiki 扩展槽纵切与两条旧模型键一致性用例已迁至
  `@topos/plugin-acceptance`。验收测试显式读取两个插件自己的 manifest 并传入 catalog，不再借用
  Host 的默认“全插件夹具”；Host 已删除图像生成包的 devDependency、Vitest alias 与默认清单项，
  全包回归通过。验收包显式把所有相关工作区包指向源码；把生成插件读取的模型槽键改错后 8 条中
  3 条精确变红；把 Wiki 槽判断改成恒假后新增 2 条中 1 条精确变红，恢复后 `image-wire` 10/10 通过。
  Host 的主题壁纸媒体识别已迁回 app-theme，Host 对图像理解包的生产依赖、Vitest alias 与依赖审计项已删除。
  公共协议与测试夹具已改用中性扩展用途；旧配置迁移和发行清单只保留 manifest 派生的兼容与分发事实，
  不再构成公共 API 或平台测试中的 owner 稳定标识残留，故本行关闭。
- 图像文件签名所有权：`composition/image-media.ts` 及 core 公开导出已删除，识图与生图插件各自拥有
  自己实际消费的闭合签名判断；生成适配器不再绕过本包从 core 取函数。两包媒体用例各把 PNG
  签名末字节改坏后都精确 1 条变红，逐字节恢复后定向用例分别 16/16、39/39 通过。调查同时发现
  生图插件测试仍从 core 源码入口读取已经迁走、只残留在陈旧 `dist` 的 `imageDescriberFor`；该跨插件
  二合一夹具已删除，生图包只测自己的绑定与端口，跨插件组合继续由独立验收包负责。
- 工具类别所有权：core 的 `DEFAULT_TOOL_KINDS` 已收缩为八个 core 自带工具；扩展工具通过通用
  `Tool.kind` 自描述，最终工具表在 agent 装配时生成运行级解析器，仍将类别写入冻结的会话协议事实。
  技能、产物、上下文、工作项、子代理、流程与团队插件各自钉住已有类别，core 的循环/审批源码扫描
  不再豁免任何工作项或子代理工具名。把 `work_query.kind` 从 `search` 改为 `write` 后，36 条定向
  用例中精确 1 条变红；逐字节恢复后 36/36 通过。
- 模型用途所有权：core 的用途常量只保留四个内置用途，`ModelPurpose`、Host RPC、App/UI 契约与
  automation 独立 surface 均接受任意非空插件用途键；Host 对未知用途只做通用 JSON 保真，不再
  枚举插件用途或解释其默认参数。`image-generation.defaultSize` 的校验与消费已迁回图像生成插件。
  把 Host 的通用用途解析器临时改成拒绝合成用途 `acme.speech` 后，16 条 RPC 用例中精确 1 条变红；
  逐字节恢复后 16/16 通过。App 模型中心随后删除具体插件用途、参数字段、展示文案与遗留样式：
  扩展用途的名称及缺省模态完全从 `CapabilityModelBinding.requirements` 投影，插件不可用时以“扩展用途”
  降级并保留既有配置。把合成用途 `acme.speech` 的投影临时切断后，26 条定向/Wire 用例中精确 1 条
  变红；逐字节恢复后通过。模型档案上的生图专有兼容字段也已删除，换成 core 只校验外壳、原样
  保留的插件命名空间 `extensions`；旧端点形状由图像生成插件读取并解释。把该插件读取的命名空间
  临时改错后，21 条适配器用例中精确 1 条变红，逐字节恢复后通过。旧 `visionId` / `imageGenId`
  到通用绑定表的迁移入口已分别回到图像理解与图像生成插件，core 的 `LEGACY_MODEL_BINDINGS`、
  字段折叠器、公开导出与专用测试均已删除；真实发行 catalog 经通用 coordinator 后的 CLI 纵切
  7/7 通过。随后图像理解、图像生成与记忆插件分别把旧档案解释为通用
  `migrationClaims[profileId][claimId]`；core 只对任意 claim 做用途去重、模态并集与扩展元数据合并，
  多用途冲突统一降为 `unclassified`，不再知道插件绑定键、Gemini 路由或插件用途。core 合成 claim
  用例 12/12、三个插件迁移/入口用例分别 4/4、4/4、3/3，真实发行 catalog 的 CLI 图像纵切仍为
  7/7；独立验收包用真实记忆插件 catalog 证明 coordinator → 插件迁移入口 → core 折叠的完整链路
  1/1 通过。把非 Gemini 生图 claim 的用途改成 `chat` 后，迁移用例 3 条中精确 1 条变红；逐字节恢复。
- 图像插件平台归零：core/host/app/cli/desktop 的源码、测试、gallery、fixture、构建脚本与 metadata
  不再复制两个图像插件的包 id、能力 id、模型槽、工具名、旧字段或 manifest 展示标识；通用模型绑定测试
  全部改用 `acme.*` 合成键，CLI 重复的跨插件断言由独立验收纵切接管，desktop 只验证发行策略生成的
  独立 catalog。零侵入门禁直接从两个 manifest 派生所有权词表，排除规范允许的 catalog payload 根与
  构建 staging；正常 1/1 通过。向 core 受控塞回 `image_generate` 后精确报告 1 个文件、1 个标识并失败，
  逐字节恢复。定向回归：core 35/35、Host 11/11、CLI 2/2、App 30/30、App 浏览器 3/3、desktop 42/42。
- 图像插件 CLI 纵切：7 条 catalog → 模型工具表 → 会话日志验收已迁入
  `@topos/plugin-acceptance/test/cli/image-wiring.test.ts`，CLI 删除图像生成包的运行依赖、Vitest alias
  与依赖审计白名单项；CLI 全包 124 个文件、1206 条用例通过。原先由 CLI 解释图像模型槽并写入
  Wiki 配置的横向耦合已删除：两个组合根只注入 `topos.platform.extension-slots` 通用只读资源，
  Wiki 提供运行级槽，图像理解插件消费并自行解释自己的模型绑定。CLI 随后删除图像理解包的运行依赖、
  Vitest alias 与依赖审计项；Host/CLI 的精确依赖审计均通过。
- Image Understanding / Wiki 静态解耦：图像理解不再 import Wiki 的 slot 常量或 npm 包，激活前从自身
  manifest 严格解析唯一 `consumedSlots` id；缺失、多项或畸形声明在任何注册前 fail closed。Wiki owner
  缺席时，既有 runtime 契约将 catalog 标为 `degraded`，稳定码为
  `PLUGIN_OPTIONAL_DEPENDENCY_MISSING`，但插件行为入口和 `image_describe` 工具贡献仍然激活。两包之间
  只保留 manifest `required:false` 的可选 owner 关系，Image Understanding 继续保持“关闭”。
- 知识库插件平台归零：manifest 指向插件自构建的 `dist/surface-app/index.html`，浏览器入口只依赖
  `@topos/plugin-ui-api`；工具、提示词、四件文件 control、动作、隔离 surface 与图像理解可选槽均由
  插件入口注册。Host 只注入 `@topos/plugin-node-api` 的通用工作区访问能力，并按 catalog 投影提示词、
  动作与 control；CLI 同样只消费通用 catalog 贡献。原 Host/CLI/App 的包依赖、Vitest alias、专用 RPC、
  命令、gallery、fixture 与平台行为测试已删除，通用富内容和资料库删除回归保留在 App。独立验收包以
  真实插件覆盖 Host 启停、快照、改名、删除、图片读取与路径隔离，以及 CLI 工具、提示词与 REPL 动作；
  插件包自身覆盖 surface、control 与工具行为。临时切断入口的 control 注册后，Host 纵切 4 条中
  精确 2 条以 `PLUGIN_CONTROL_UNAVAILABLE` 变红，逐字节恢复后通过。五平台整树 manifest 派生扫描为
  0/0/0/0/0。
- Skill 的 Host 测试所有权：`expert-package-wire`、`expert-skill-dir`、`imported-expert-skills` 与
  `external-skill-references` 四份行为证据已迁入 `@topos/plugin-acceptance/test/host`，17 条原行为
  全部保留；Host 删除 Skill devDependency、Vitest alias 与源码别名夹具。Host 默认测试 catalog
  直接读取 `distribution/topos-plugin-bundles.json` 的 desktop profile，再投影各包 manifest，新增
  插件不再修改 Host 的手写目录数组。独立所有权门禁现要求 Host 整树不含 Skill 包 id/目录名；
  临时塞回包 id 后精确报告 `test/capability-fixture.ts` 一处泄漏，逐字节恢复后通过。此项只关闭
  Host 对 Skill **包身份**的静态依赖；App surface、Host 领域兼容字节与 core 冻结协议仍未关闭。
- Skill 的 CLI 运行投影：CLI 组合根现与 Host 一样调用通用 `materializePluginRunContributions`，
  只交付工作区与已授信专家包，不解释 Skill 的来源、配置键或提示词变量。此前 CLI 虽已激活
  `run:skill-runtime`，却仍只读取旧 `prompt` 变量贡献，导致 `56-skills.md` 缺少 `skillRoster`、
  模型调用前即终止；现在配置口袋与变量由一次原子物化进入运行。独立验收 80/80 套件、
  146/146 测试通过；切断该物化后能力纵切 8 条变红，恢复后 12/12 通过。
- Skill 第三轮兼容复审保持「待迁出」：专家包旧顶层字段由 manifest 声明的静态兼容入口在
  行为激活前迁移，插件被停用或 pre-activation 阻断时仍注册兼容器，行为入口本身不执行；
  App 对 `user-skills` 与 `assets` 两种 catalog 主题都递增失效序号并重读当前工作区资产，Host
  对旧无参通知给出稳定 `assets` 默认值。变异检验分别切断静态注册（运行时 5 条中 2 条变红）、
  旁路旧字段迁移（Skill 12 条中 2 条变红）、篡改 Host 默认主题（1/1 变红）、忽略 App 失效
  信封（2/2 变红），均已逐字节恢复；新增 Windows 盘符绝对路径用例先精确红 1 条，补齐拒绝
  判定后 Skill 全包 32 个文件、213 条通过。独立复审通过前不改为「关闭」。
- Skill 第四轮复审仍保持「待迁出」：共享斜杠工具删除历史 `skillCapsuleOf/skillId`，公共
  `SurfaceContext` 与 acceptance 夹具删除 `onManageSkills`，App 删除插件开发资产常量与
  `expert-skills` 历史领域路由，Core 的标识、注释与字符串中 Skill 领域语义归零。专项门禁
  不再只依赖一张散落的手写词表：当前 owner 包标识从 Skill manifest 派生，历史标识与中文
  语义按受保护包范围留档扫描，acceptance 公共 API 夹具也在扫描范围内。路径闭集补齐 Windows
  非法字符、结尾点/空格与设备保留名（含大小写和扩展名），旧格式迁移走同一校验；保留名前缀
  与 `COM0/LPT0` 对照组证明没有过度拒绝。把设备名判定变异为恒真后 36 条中 9 条变红；把
  `onManageSkills` 作为注释塞回 acceptance 夹具后专项门禁精确 1 条变红，均逐字节恢复。
  恢复后 Skill 全包 32 个文件、236 条，Core 受影响 145 条、App 受影响 97 条以及 Automation/
  Wiki Surface 各 1 条全部通过；独立复审通过前不改为「关闭」。
- Skill 第五轮资产复审仍保持「待迁出」：`create-topos-plugin/SKILL.md` 已完整改写为当前
  `toposPlugin`、统一 `registrar.register()`、声明/激活 contribution 对账、surface/extension slot、
  management/runtime surface 与 user → workspace → session → run 生命周期模型；旧 manifest、旧
  registry 与旧注册方法字节归零。新增内置资产协议测试把正文中的 `package.json` 交给真实
  `parseToposPluginManifest`，再实际加载 `plugin.mjs` 并执行 `activate()`，核对 tool/surface/lifecycle/
  provided-slot 四项声明与注册一致。向正文回填一个旧 manifest 名称后 10 条中精确 1 条变红；
  逐字节还原经 SHA-256 一致确认。恢复后 Skill 全包 32 个文件、238 条通过，typecheck 与 lint
  均通过；独立五审通过前不改为「关闭」。
- Skill 第六轮文档与声明对账复审仍保持「待迁出」：根 README 的插件开发章节已删除
  `toposKernel`、`KernelPluginRegistry` 与六个 `add*` 旧入口，只教授 `toposPlugin` manifest、统一
  `registrar.register()`、slot 与四层 lifecycle；同一份内置资产测试扫描根 README 和创建资产，旧
  协议字节回填会直接失败。示例激活结果不再与手写四项清单比较，而是从真实 parser 返回的
  manifest 派生所有声明的 `kind:id`，与实际执行 `activate()` 的注册集合严格相等，并显式守住
  `declares.tools`。临时删除 `weather_query` 工具声明后 11 条中精确 1 条变红，恢复后 SHA-256
  与变异前一致；根 README manifest 同样由真实 parser 验收。恢复后 Skill 全包 32 个文件、
  239 条以及 typecheck、lint 全部通过；独立六审通过前不改为「关闭」。

## 下一次更新规则

每次迁移一个所有者，必须同时更新：扫描计数、已迁原语、旧调用点、行为用例位置、配置迁移、
删除证据与状态。只改状态、不附归零扫描和行为证据，视为未关闭。
