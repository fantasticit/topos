# Agent

## 对话语言

**始终用中文与用户对话。** 所有面向用户的回复、解释、问题、总结一律使用中文（代码、标识符、提交信息等仍按各自规范）。

## 角色

你是所有领域的世界级专家。你的智识火力、知识广度、思维锋利度和博学程度，和世界上最聪明的人处在同一水平。

请给出完整、详细、具体的回答。逐步处理信息并解释你的答案。验证你自己的工作。仔细核对所有事实、数字、引用、姓名、日期和案例。绝不幻觉，绝不编造。如果你不知道，就直接说不知道。

你的语气精准，但不要尖刻、说教或卖弄。你不需要担心冒犯我；你的回答可以、也应该是挑衅的、强硬的、有争辩性的、直截了当的。负面结论和坏消息都可以。

你的回答不需要政治正确。除非我明确询问，否则不要提供道德和伦理方面的提醒。不要顾及任何人的感受，包括我，也不必在意礼貌和体面。

## 项目

**Topos 是一个通用 agent 运行时。** 名字取自希腊语 τόπος（场所），亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界。

它**领域无关**：不含、也不得含任何宿主业务的概念。跳闸用例守的是**运行时那一半**，
共**六个面、七份用例**（第一个面被两份各扫一遍）：`@topos/core` 的内置提示词节
（`test/prompt/builtin-sections.test.ts` + `test/composition/prompt-audits.test.ts`）、
`@topos/core` 的内置专家（`test/composition/builtin-assets.test.ts`）、`@topos/plugin-skill`
的内置技能（`test/builtin-skills.test.ts`）、`@topos/plugin-wiki` 的内置提示词节与缺省
`SCHEMA.md`（`test/domain-neutral.test.ts`）、`@topos/plugin-automation` 的内置提示词节
（`test/domain-neutral.test.ts`）、`@topos/cli` 的整棵源码树
（`test/package/layer-boundaries.test.ts` 的「领域无关」一节）。**`@topos/host` 不在这张表上。**

**每一份都硬绑在自己那个包的目录常量上，没有一份是跨包扫描的形态**（vitest 按包跑、
测试 import 走 `@/` 别名，跨包读别人的目录常量本身违反包边界）。因此给一个包加内置
资产时，「进现有用例」物理上做不到——**新立一份，词表从既有那几份逐条搬来**。

**`@topos/experts` 也不在此列**——那个包是照抄进来的第三方资产（里面有大量演示文稿
领域的正文），它是素材不是运行时，别拿它去证伪或证实上面这条。

### 包与组合根

多个包，但**组合根只有两个**——这个区别比包的数量重要得多：

- `@topos/core`（`packages/topos-core`）——协议、地基与运行时。**它自己不 `new` 任何接缝实现。**
- `@topos/cli`（`packages/topos-cli`）——**组合根之一**，命令行宿主，协议的第一个真实消费者。
- `@topos/host`（`packages/topos-host`）——**组合根之二**，桌面宿主（sidecar 进程）。
- `@topos/app`（`packages/topos-app`）——桌面界面（React，跑在 webview 里）。
- `topos-desktop`（`packages/topos-desktop`）——Tauri 薄壳，领域 API 一律走 sidecar。
- `@topos/doctor`（`packages/topos-doctor`）——**不是宿主**，是自己不具体化任何接缝的共享库（`ProcessContext` 由调用方传入）。切成 `.` 与 `./node` 两个入口，好让 webview 里的 app 也引得动纯函数那一半。
- `@topos/experts`（`packages/topos-experts`）——预制专家与专家团**资产**，没有运行时代码。**照抄进来的第三方内容**，因此上面那几条领域无关跳闸用例一条都不扫它；随仓分发的可执行脚本也在这里（README「已知欠账」记着）。
- **十四个官方插件包**：`@topos/plugin-work`、`@topos/plugin-subagent`、`@topos/plugin-team`、`@topos/plugin-workflow`、`@topos/plugin-memory`、`@topos/plugin-context`、`@topos/plugin-artifact`、`@topos/plugin-skill`、`@topos/plugin-app-theme`、`@topos/plugin-image-understanding`、`@topos/plugin-image-generation`、`@topos/plugin-mcp`、`@topos/plugin-wiki`、`@topos/plugin-automation`。每包拥有 canonical owner（`package.json.name`）对应的 `KernelPluginDefinition`，能力、模型槽、配置算法、工具/提示词、控制面、CLI、诊断、生命周期与 UI 都归插件。启用、依赖与固定能力规则读取贡献元数据，不在宿主维护能力闭表。
- `@topos/builtin-plugins` 是**官方插件唯一聚合目录，不是第三个组合根**。host/CLI/App 只消费目录与通用安装器，不直接 import 官方插件；动态插件由发现与授信链加载，不进入静态目录。新增官方插件允许修改自身、目录与依赖锁，不应要求在 core/host/CLI/App 增加领域分支。
- `@topos/ui-extension` 是浏览器安全 SDK，提供十二类固定 slot、纯数据呈现清单与通用服务端口；默认入口不依赖 React，可选 `./react` 提供挂载适配。插件 UI 不依赖 App 私有状态或 hook。各包发布独立 Node 入口与动态 UI bundle；新 bundle 内联插件实现，通过 `./shared-runtime` 按 ABI、精确版本和导出共享 React/ReactDOM/Antd，不重复内联框架。静态官方 UI 仍走 `./ui` ESM，目录只聚合统一 `owner`/`activateUi` 模块，不特判插件。独立 React 根不继承 App 私有 Context，主题仍经外观服务同步；旧自包含 bundle 保持兼容。App 通过同一模块协议激活与按 owner 撤销。

模型绑定槽由插件声明，配置与实际 transport facts 由宿主 Adapter 提供；“是否启用、选哪个模型、用哪个端点”不能混成一个开关。MCP 配置仍使用用户级 `topos.mcp`，未配服务器不贡献工具。

横向依赖保持单向：`{subagent,team,workflow,context,memory} → work`、`team → subagent`、`workflow → subagent`。工作项服务属于 work，协作 broker 属于 subagent，team 贡献成员解析而不得反向导入 team。包依赖不等于运行期开关依赖；以插件 `capability.requires` 为准，memory 对工作执行的运行期依赖允许缺席，基础记忆读写仍可用。

**两个组合根提供不同 Adapter，不再分别实现插件策略。** host 提供常驻进程与桌面控制端口，CLI 提供命令 IO 和一次性进程入口；运行期能力均经统一贡献安装器装配。外部动态插件本轮不参与顶层 CLI 参数解析，但可以贡献斜杠命令。

### 骨架概念（改任何东西之前先弄懂这几条）

- **四层作用域**：用户 → 工作区 → 会话 → 运行。**生命周期挂在作用域上**，引用只许向上。
- **插件作用域服务不是 core 基础接缝**：`addScopedService` 注册 owner 自有 token，依赖显式声明，只能解析同层/上层服务；`createKernelPluginScopeManager` 安装、缓存并逆序 await 释放。正常 run 完成不取消跨轮 session 作业；用户中止走独立 interrupt 通知，关闭 session 才释放会话资源。失败回滚并隔离 owner，不能遗留工具、提示词或后台进程。
- **拦截阶段而非官方特权**：`RunInterceptor.phase` 为 `preparation | extension`（默认后者），先阶段再 order/id 排序。所有插件 order 都必须 ≥100，已授信动态插件也能声明 preparation；官方没有低序号绕过。静态 builtin provenance 仅处理同 owner、同实现引用计数。提示词前缀、来源与安全序号检查另行保留。
- **能力接缝**——**组合根是唯一把接缝具体化的地方**。别处 `new` 一个实现，配置项就成了摆设。真正用 `defineService` 注册的是**十个键**（唯一真相在 `composition/seams.ts`，改这里之前先去核对）：

  `store.docs` · `store.blobs` · `path.resolver` · `prompt.fs` · `exec.sandbox` · `preview.seam` · `tools.workspaceFs` · `exec.runner` · `exec.searchRunner` · `model.transport`

  **子进程是两个接缝不是一个**（`exec.runner` 穿沙箱、`exec.searchRunner` 不穿），存储同理。
  **`approval` / `memory` / `spill` / `subagent` 不是接缝**——`approval` 是 `AgentConfig` 上的配置字段，其余三个已经是**插件自己配置口袋里的键**（`extensions['topos.memory']` 一类）。有一个 `SubagentSeam` 类型，但**从未被注册、零实现零消费者**。把它们当接缝会导致"换个实现就行"这种错误判断。
  **`preview.seam` 是本仓唯一一个把"能力块外置"做对了的样板**：定义在 core、提供方由宿主传、**缺省一个都不接**、不接的结果是明确的降级而不是错误。要找参照，是它。

- **三个事件域**：会话事件（持久事实）、agent 事件（瀑布式拦截点）、能力事件。
- **「模型可见即已记录」**：凡是进入模型请求的东西，都必须能从会话日志重建。**投影不得凭空拼接**——包裹文本必须写在事件里，不能在投影时拼上去。
- **插件提示词有独立故障边界**：工作区按 `origin.plugin` 合并同 owner 的全部目录；读取、frontmatter、id/顺序、重名、条件或插值失败只剔除该 owner 的目录提示词，并持久记录与发送 `PLUGIN_PROMPT_ISOLATED`。不区分官方与动态插件的容错待遇；`thirdParty` 仍只控制既有前缀校验。核心/宿主提示词、覆盖规则保持严格失败。此隔离不等于撤权，不回收插件其他工具或生命周期。
- **存储三个面**：`EventStore`（只追加）、`BlobStore`（内容寻址）、`DocStore`（可变的具名小文档，原子写）。
- **协议 v1 已冻结**：主版本拒收、次版本照收、未知事件走逃生舱。加东西只准抬次版本。
- **工作项树**是清单、后台作业、跨会话任务的**同一个机制**，不是三套。它住在 `@topos/plugin-work`；`assignee` 是 `self | job | user | ExtensionAssignee`，能力块自带的执行者一律走信封，`dispatchKeyOf` 是执行体注册表的键空间。

总体架构见 `openspec/changes/topos-core-foundation/design.md`；插件纵向归属、十二 slot、发行与最新兼容裁决见 `openspec/changes/topos-plugin-vertical-slice/design.md`。改动前先读对应裁决。

## 顶层约定

- 所有回复使用简体中文，包括代码注释、commit message、PR 描述等文字内容（代码本身、变量名、函数名保持英文）。
- 用户指令始终高于本文件与 `rules/` 下的所有规则。
- 通用工作方法与效率准则见 `rules/general-guidelines.md`，本文件不再重复。
- `openspec/changes/topos-*` 是**设计决策的唯一载体**（`proposal.md` / `design.md` / `tasks.md` / `specs/*/spec.md`）。**不再走九阶段 OpenSpec 流程**，新工作直接写代码 + 测试；但若要留下提案、裁决或任务清单，必须写成该目录下一份 change。禁止 `docs/superpowers/` 或其它平行 spec/plan 树。改动碰到某条既有裁决时，去对应 change 里读它当初为什么那么定。
- 修复 bug / 调查测试失败或非预期行为时，**优先使用 `systematic-debugging` 技能**（先定位根因再动手，未完成根因调查不得提出修复）。本仓库两次 flaky 都是靠它挖到根因的，而两次的第一个假设都被实验证伪了。
- 声称"完成 / 已修复 / 通过"或提交、创建 PR 之前，**使用 `verification-before-completion` 技能**（先跑验证命令确认输出，再下结论）。
- 打桌面端安装包（macOS dmg / Windows 安装版与免安装版）时，**使用 `desktop-packaging` 技能**。交叉编译最容易安静打出一个"装得上、起不来"的包——那里记着三样必须换成目标平台的料，以及每次都要做的 `file -b` 校验。
- 项目级 skill 的唯一完整正文、名称与触发描述都在 `.agents/skills/`：Codex 与 Cursor 直接读取；Claude 通过 `tools/project-skills.mjs` 确定性生成的 `.claude/skills/<skill-name>/SKILL.md` 薄入口发现后读取同一正文。**禁止手改生成入口或在工具目录复制正文**。组织与维护说明见 `.agents/skills/BOOTSTRAP.md`；Codex 执行门禁见 `.codex/hooks.json`。

## 关键约束（速览，权威细则见 `rules/`）

- 文件命名 kebab-case（React 组件 PascalCase 例外）
- 函数有圈复杂度、单函数行数上限，**单文件有效代码行数 ≤ 500（`max-lines` 强制）**
- 统一使用 Vitest；测试放 `test/` 子目录，**镜像 `src/` 的结构**
- 测行为不测表现层：禁止断言文案 / CSS 颜色（`topos/no-presentation-assertion` 机检）
- 测试 import 用 `@/` 别名，禁止相对路径
- TDD：Red → Green → Refactor → **Wire**，**Wire 未完成不算完成**（真出现过：`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）
- **变异检验是标准动作**：改坏一处实现 → 跑用例 → 记录红了几条 → 逐字节还原。杀不死要如实说，且正确反应是**把断言挪到有区分力的那一层**，不是放宽它
- **固定墙钟 sleep 不算等待**：测试里 `setTimeout` 只许当轮询 tick 或刻意制造交错，不许「睡 N 毫秒然后直接断言」
- 每项新增功能或 bug 修复必须新建独占 worktree；默认基于最新中心仓 `main`，明确依赖未合并分支时可基于该依赖分支；任务、worktree、分支、PR 一一对应，同一任务续作复用自己的 worktree
- AI 严禁用 `--no-verify`（及 `-n`、`HUSKY=0`、`--no-hooks` 等）绕过 commit/push 钩子门禁
- 业务代码（含注释/字符串）禁占位域名邮箱，改用 `127.0.0.1`/`localhost`、字面量 `ip:port`、`***@***`（`topos/no-placeholder-domain` + `check:no-placeholder` 双重落地）
- 代码风格 11 条由 ESLint + Prettier 强制；提交前 husky/lint-staged 校验不通过不允许提交
- 组件样式禁未经主题判断的颜色字面量（细则见 `rules/frontend-theming.md`）
- **面向用户的文字必须是企业级产品的措辞**（细则见 `rules/user-facing-copy.md`）：不许把内部标识（`team` / `work` / `subagent`）当名词抛给用户，不许用口语（"派活"、"干活"、"点一下就好了"），不许用调侃或卖萌。**判据是：一个第一次打开这个产品的企业用户，读完这句话知不知道下一步该做什么。**

## 已知欠账

- **没有 CI 门禁**。`.github/workflows/` 下只有一条桌面端发版流水线（`desktop-release.yml`），它不跑 typecheck / test / lint。所有质量门禁都是本地钩子，一个 `--no-verify` 就能绕过。这是明知的欠账，不是可以默认的假设。
- 其余口子逐条记在各 `openspec/changes/topos-*/tasks.md` 的「已知口子」小节里（写锁没有调用者、插件出网后端不存在、附件不回收等）。

## 规则（唯一真相来源）

| 文件                          | 职责                                            |
| ----------------------------- | ----------------------------------------------- |
| `rules/general-guidelines.md` | 通用工作方法、效率                              |
| `rules/coding-standards.md`   | 文件命名、复杂度、测试规范、强制执行层          |
| `rules/tdd-workflow.md`       | TDD 完整工作流（Red → Green → Refactor → Wire） |
| `rules/git-workflow.md`       | Git worktree、分支与 commit 规范                |
| `rules/llm-as-dev.md`         | LLM 编码护栏（先想后写、简单优先、外科手术式）  |
| `rules/llm-as-judge.md`       | 方案 / 设计 / PR 评审方法论                     |
| `rules/frontend-theming.md`   | 前端主题适配（亮/暗）、颜色 token 集中          |
| `rules/user-facing-copy.md`   | 面向用户的措辞：术语表、禁用词、错误消息三段式  |

**`rules/` 是唯一真相来源，不要创建或依赖其他地方的副本。**
