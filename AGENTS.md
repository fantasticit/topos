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
共**八个面、九份用例**（第一个面被两份各扫一遍）：`@topos/core` 的内置提示词节
（`test/prompt/builtin-sections.test.ts` + `test/composition/prompt-audits.test.ts`）、
`@topos/core` 的内置专家（`test/composition/builtin-assets.test.ts`）、`@topos/plugin-skill`
的内置技能（`test/builtin-skills.test.ts`）、`@topos/plugin-wiki` 的内置提示词节与缺省
`SCHEMA.md`（`test/domain-neutral.test.ts`）、`@topos/plugin-automation` 的内置提示词节
（`test/domain-neutral.test.ts`）、`@topos/plugin-team` 的内置提示词节
（`test/domain-neutral.test.ts`）、`@topos/plugin-document-render` 的工具描述与整棵源码树
（`test/domain-neutral.test.ts`；它刻意不写任何具体格式名，格式表在 `@topos/document-render`）、
`@topos/cli` 的整棵源码树
（`test/package/layer-boundaries.test.ts` 的「领域无关」一节）。**`@topos/host` 不在这张表上。**

**每一份都硬绑在自己那个包的目录常量上，没有一份是跨包扫描的形态**（vitest 按包跑、
测试 import 走 `@/` 别名，跨包读别人的目录常量本身违反包边界）。因此给一个包加内置
资产时，「进现有用例」物理上做不到——**新立一份，词表从既有那几份逐条搬来**。

**插件与平台的双向边界**（平台不含插件的 id / 显示名 / 领域词，插件不读平台内部、不自拼存储布局）另有按 manifest 枚举的一组门禁，住在 `@topos/plugin-acceptance`，细则见 `control/rules/plugin-boundary.md`。

**`@topos/experts` 也不在此列**——那个包是照抄进来的第三方资产（里面有大量演示文稿
领域的正文），它是素材不是运行时，别拿它去证伪或证实上面这条。

### 包与组合根

二十一个包，但**组合根只有两个**——这个区别比包的数量重要得多：

- `@topos/core`（`packages/topos-core`）——协议、地基与运行时。**它自己不 `new` 任何接缝实现。**
- `@topos/cli`（`packages/topos-cli`）——**组合根之一**，命令行宿主，协议的第一个真实消费者。
- `@topos/host`（`packages/topos-host`）——**组合根之二**，桌面宿主（sidecar 进程）。
- `@topos/app`（`packages/topos-app`）——桌面界面（React，跑在 webview 里）。
- `topos-desktop`（`packages/topos-desktop`）——Tauri 薄壳，领域 API 一律走 sidecar。
- `@topos/doctor`（`packages/topos-doctor`）——**不是宿主**，是自己不具体化任何接缝的共享库（`ProcessContext` 由调用方传入）。切成 `.` 与 `./node` 两个入口，好让 webview 里的 app 也引得动纯函数那一半。
- `@topos/document-render`（`packages/topos-document-render`）——与 doctor 同类的共享库：探测本机 LibreOffice、在只读沙箱 + 私有作业目录里转 PDF、PDFium wasm 逐页光栅化、`<home>/cache/document-render/` 内容寻址缓存。**唯一的依赖方是 `@topos/plugin-document-render`**：插件从平台已交给所有插件的 `ProcessContext`（运行贡献的 `workspace.process`、control 的 `runtime`）按插件代惰性造一个实例，平台包（core / host / cli / app 与插件公共 API）一个都不依赖它；格式知识只在这个包里（裁决见 `openspec/changes/topos-office-render` 的「平台侧重做」）。
- `@topos/model-catalog`（`packages/topos-model-catalog`）——与 doctor 同类的共享库：模型资料库。`assets/snapshot.json` 由 `tools/update-model-catalog.mjs` 从 models.dev 投影生成（MIT，署名在 `LICENSE-models-dev`），解析器逐字段给出能力与来源。**唯一的依赖方是 `@topos/host`**，不进 webview、不进 core：运行时只读写进模型档案的快照值，资料库升级不会静默改变运行行为。联网更新由桌面组合根显式装上（`enableModelKnowledgeUpdates`），缺省不接（裁决见 `openspec/changes/topos-model-center-redesign`）。
- `@topos/experts`（`packages/topos-experts`）——预制专家与专家团**资产**，没有运行时代码。**照抄进来的第三方内容**，因此上面那几条领域无关跳闸用例一条都不扫它；随仓分发的可执行脚本也在这里（README「已知欠账」记着）。
- **插件包**（`topos-pluggable-core`，全集以发行清单为准，下面列的是核心十四个）：`@topos/plugin-work`（工作项树，另外几块的地基）、`@topos/plugin-subagent`、`@topos/plugin-team`、`@topos/plugin-workflow`、`@topos/plugin-memory`、`@topos/plugin-context`、`@topos/plugin-artifact`、`@topos/plugin-skill`、`@topos/plugin-app-theme`、`@topos/plugin-image-understanding`、`@topos/plugin-image-generation`、`@topos/plugin-mcp`（用户级 MCP 服务器，stdio 与 Streamable HTTP）、`@topos/plugin-wiki`（知识库：工作区里由模型维护、由人阅读的 wiki）、`@topos/plugin-document-render`（`render_document`：文档逐页渲染成图片；没有 LibreOffice 时不装工具，原因经插件自报就绪状态写在「插件」页卡片上，见 `openspec/changes/topos-plugin-readiness-status`）。**装哪些插件只看发行清单 `distribution/topos-plugin-bundles.json`（统一插件边界硬切后 `CAPABILITY_BLOCKS` 已退役，平台五包不点名任何插件；缺省全开、界面上关得掉，钉死项永远开启），启用判定只有一处：`@topos/plugin-runtime` 的 `resolvePluginEnablement`。** MCP 缺省开启但在没有已启用的服务器时不贡献工具（已添加却全部停用时经就绪自报在「插件」页卡片上说明），配置住在用户级 `config.json` 的 `topos.mcp` 命名空间，由两个组合根共用。图像那两块从前是一个 `@topos/plugin-vision`、在表上占一格；拆成两个包是因为**能不能、哪个模型、哪个端点是三件各不相同的事**（Claude 全系不生图；GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点），而一格的「还差一件配置」只能写成「尚未指定视觉**或**生图模型」——一个只配了看图的用户看到一行「已启用」，而 `image_generate` 不在模型手里，没有任何一处说得出为什么。**「这一块用哪个模型」现在由插件自己声明、在「插件」页那张卡片上配**（`ModelBindingSlot` + `ModelProfileDoc.bindings` + `plugin.set-model`，裁决见 `openspec/changes/topos-plugin-model-binding`；`capability.*` 三条 RPC 已并入 `plugin.*`），不再占用主模型配置的格子。**它们与 core 同进程、同信任级**，经 `toposPlugin` manifest 与统一 runtime entry 激活，工具、提示词、拦截器、control、surface 等贡献进入通用 registry，由组合根经 registry 物化装配（control 必须是平台契约形状，否则激活即拒；裁决见 `openspec/changes/topos-unified-plugin-boundary` design §23）。横向依赖**三条**，都是单向的：`{subagent,team,workflow,context} → work`（工作项是它们的账本）、`team → subagent`（「成员不许派子代理」这条规矩的主人是团队）、`workflow → subagent`（`instantiate.ts` 要 `subagentAssignee` 这个指派键）。**运行期比这更松**：启用级联读 manifest 的 `capability.requires` 与 `capability.dependencies` 中 `required: true` 的那些（`required: false` 是可选依赖，缺了只降级）——照抄 `package.json` 会得到一张比事实更严的图；钉死项的必需依赖不允许被停用。删包终验 `tools/verify-plugin-removal.mjs` 则按 workspace 包依赖图（生产 / 开发 / 可选三类）算闭包。

可选扩展槽 owner 关系不等于静态包依赖：`image-understanding` 通过 manifest 的
`capability.dependencies(required:false)` 与 `consumedSlots` 向 Wiki 拥有的可选槽贡献可用性，
槽标识从自己的 manifest 读取，不 import Wiki；Wiki 缺席或停用时图像理解仍可独立运行。这类关系也
不得抄进 `requires`，否则会把可降级能力误写成硬运行依赖。

**两个组合根装的东西本来就不一样**（例如命令行没有上下文管理、团队管理面与工作项执行体，桌面端没有预览提供方）。这不是缺陷，是宿主自己的装配决定。

### 骨架概念（改任何东西之前先弄懂这几条）

- **四层作用域**：用户 → 工作区 → 会话 → 运行。**生命周期挂在作用域上**，引用只许向上。
- **能力接缝**——**组合根是唯一把接缝具体化的地方**。别处 `new` 一个实现，配置项就成了摆设。真正用 `defineService` 注册的是**十个键**（唯一真相在 `composition/seams.ts`，改这里之前先去核对）：

  `store.docs` · `store.blobs` · `path.resolver` · `prompt.fs` · `exec.sandbox` · `preview.seam` · `tools.workspaceFs` · `exec.runner` · `exec.searchRunner` · `model.transport`

  **子进程是两个接缝不是一个**（`exec.runner` 穿沙箱、`exec.searchRunner` 不穿），存储同理。
  **`approval` / `memory` / `spill` / `subagent` 不是接缝**——`approval` 是 `AgentConfig` 上的配置字段，其余三个已经是**插件自己配置口袋里的键**（`extensions['topos.memory']` 一类）。有一个 `SubagentSeam` 类型，但**从未被注册、零实现零消费者**。把它们当接缝会导致"换个实现就行"这种错误判断。
  **`preview.seam` 是本仓唯一一个把"能力块外置"做对了的样板**：定义在 core、提供方由宿主传、**缺省一个都不接**、不接的结果是明确的降级而不是错误。要找参照，是它。

- **三个事件域**：会话事件（持久事实）、agent 事件（瀑布式拦截点）、能力事件。
- **「模型可见即已记录」**：凡是进入模型请求的东西，都必须能从会话日志重建。**投影不得凭空拼接**——包裹文本必须写在事件里，不能在投影时拼上去。
- **存储三个面**：`EventStore`（只追加）、`BlobStore`（内容寻址）、`DocStore`（可变的具名小文档，原子写）。
- **协议 v2**：会话日志与线上帧共用一个主版本（`protocol/version.ts`）。主版本拒收——帧在 codec 拒收；
  会话日志没有版本字段，断代靠目录：会话目录名随主版本派生（`scope/home.ts` 的 `SESSIONS_DIRNAME`，
  v2 是 `<ws>/sessions-v2/`），两个组合根只经布局取路径，旧主版本目录不再被列出、读取或写入，也不删除。
  次版本照收；未知事件走逃生舱。加东西只准抬次版本。v1 已于 2026-10 断代（design §23.3），不再为历史
  回放保留冻结 codec、canonical fallback 或 compat 物化。
- **工作项树**是清单、后台作业、跨会话任务的**同一个机制**，不是三套。它住在 `@topos/plugin-work`；`assignee` 是 `self | job | user | ExtensionAssignee`，能力块自带的执行者一律走信封，`dispatchKeyOf` 是执行体注册表的键空间。

设计的完整论证在 `openspec/changes/topos-core-foundation/design.md`（这是总体架构，改动之前先读它）。

## 顶层约定

- 本仓已接入 `@fantasticit/sumi@0.12.0`。统一使用 `node ./node_modules/@fantasticit/sumi/dist/bin.js`；开发前用 `context <路径...>` 查询约束，改动后用 `run check` 检查 Sumi 接线。`control/rules/development.md` 是项目原则的入口，规范正文由 `control/rules/` 纳管，架构裁决仍在相应 change。Sumi 的日常检查不启动全量测试；包级验证继续按 `control/rules/general-guidelines.md` 和现有推送门禁选择影响范围。

- 所有回复使用简体中文，包括代码注释、commit message、PR 描述等文字内容（代码本身、变量名、函数名保持英文）。
- 用户指令始终高于本文件与 `control/rules/` 下的所有规则。
- 通用工作方法与效率准则见 `control/rules/general-guidelines.md`，本文件不再重复。
- `openspec/changes/topos-*` 是**设计决策的唯一载体**（`proposal.md` / `design.md` / `tasks.md` / `specs/*/spec.md`）。**不再走九阶段 OpenSpec 流程**，新工作直接写代码 + 测试；但若要留下提案、裁决或任务清单，必须写成该目录下一份 change。禁止 `docs/superpowers/` 或其它平行 spec/plan 树。改动碰到某条既有裁决时，去对应 change 里读它当初为什么那么定。
- 修复 bug / 调查测试失败或非预期行为时，**优先使用 `systematic-debugging` 技能**（先定位根因再动手，未完成根因调查不得提出修复）。本仓库两次 flaky 都是靠它挖到根因的，而两次的第一个假设都被实验证伪了。
- 声称"完成 / 已修复 / 通过"或提交、创建 PR 之前，**使用 `verification-before-completion` 技能**（先跑验证命令确认输出，再下结论）。
- 打桌面端安装包（macOS dmg / Windows 安装版与免安装版）时，**使用 `desktop-packaging` 技能**。交叉编译最容易安静打出一个"装得上、起不来"的包——那里记着三样必须换成目标平台的料，以及每次都要做的 `file -b` 校验。
- 项目级 skill 的唯一完整正文、名称与触发描述都在 `.agents/skills/`：Codex 与 Cursor 直接读取；Claude 通过 `tools/project-skills.mjs` 确定性生成的 `.claude/skills/<skill-name>/SKILL.md` 薄入口发现后读取同一正文。**禁止手改生成入口或在工具目录复制正文**。组织与维护说明见 `.agents/skills/BOOTSTRAP.md`；Codex 执行门禁见 `.codex/hooks.json`。

## 关键约束（速览，权威细则见 `control/rules/`）

- 文件命名 kebab-case（React 组件 PascalCase 例外）
- 函数有圈复杂度、单函数行数上限，**单文件有效代码行数 ≤ 500（`max-lines` 强制）**
- 统一使用 Vitest；测试放 `test/` 子目录，**镜像 `src/` 的结构**
- 测行为不测表现层：禁止断言文案 / CSS 颜色（`topos/no-presentation-assertion` 机检）
- 测试 import 用 `@/` 别名，禁止相对路径
- TDD：Red → Green → Refactor → **Wire**，**Wire 未完成不算完成**（真出现过：`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）
- **涉及界面的修改必须先出 UX 初稿图片，写入对应 change 的 design/spec，再进入界面实现**；PR 内嵌关键图并链接 spec，存量补录不得冒充事前设计（细则见 `control/rules/ux-design-workflow.md`）。**初稿该画成什么样另有一份原则**（`control/rules/ux-design-principles.md`）：三档信息密度、不许用折叠解决「多」、缺省态不摆标记、状态判据只有一处且不只靠颜色、Motion 三帧与减少动态效果版、同一份内容同一时刻只出现一次、不许把内部标识吐给用户。界面任务从 `impeccable` 技能起步。
- **变异检验是标准动作**：改坏一处实现 → 跑用例 → 记录红了几条 → 逐字节还原。杀不死要如实说，且正确反应是**把断言挪到有区分力的那一层**，不是放宽它
- **固定墙钟 sleep 不算等待**：测试里 `setTimeout` 只许当轮询 tick 或刻意制造交错，不许「睡 N 毫秒然后直接断言」
- 每项新增功能或 bug 修复必须新建独占 worktree；默认基于最新中心仓 `main`，明确依赖未合并分支时可基于该依赖分支；任务、worktree、分支、PR 一一对应，同一任务续作复用自己的 worktree
- **派子代理做长任务（超过约 100 轮）时，诊断与实现分成两个代理**：第一个只定位根因、产出写进文件的诊断结论，第二个从零上下文读结论去实现（细则与实测数据见 `control/rules/llm-as-dev.md` §6）
- AI 严禁用 `--no-verify`（及 `-n`、`HUSKY=0`、`--no-hooks` 等）绕过 commit/push 钩子门禁
- 业务代码（含注释/字符串）禁占位域名邮箱，改用 `127.0.0.1`/`localhost`、字面量 `ip:port`、`***@***`（`topos/no-placeholder-domain` + `check:no-placeholder` 双重落地）
- 代码风格 11 条由 ESLint + Prettier 强制；提交前 husky/lint-staged 校验不通过不允许提交
- 组件样式禁未经主题判断的颜色字面量（细则见 `control/rules/frontend-theming.md`）
- **插件与平台双向不越界**（细则与门禁见 `control/rules/plugin-boundary.md`，门禁住在 `@topos/plugin-acceptance`）：平台包（含测试、注释、CSS、gallery、md）不得出现任何插件的 id、显示名、领域词或其同义改写，也不得按插件分支；插件不得读平台内部路径、依赖宿主包、深引用 `@topos/ui` 内部目录、自拼 `users/<uid>` 一类存储布局、直写别的插件的键空间，插件间调用必须声明依赖并走 `peers`。判别方法只问一句：**这个词 / 这段代码在没装该插件时还成立吗**。守卫拦下时不许改守卫去放行，豁免必须写理由且要求仍命中。
- **面向用户的文字必须是企业级产品的措辞**（细则见 `control/rules/user-facing-copy.md`）：不许把内部标识（`team` / `work` / `subagent`）当名词抛给用户，不许用口语（"派活"、"干活"、"点一下就好了"），不许用调侃或卖萌。**判据是：一个第一次打开这个产品的企业用户，读完这句话知不知道下一步该做什么。**

## 已知欠账

- **CI 只守 PR 报告，不跑测试**。`.github/workflows/` 下有桌面端发版流水线（`desktop-release.yml`）与 PR 报告门禁（`pr-report-gate.yml`：核对 PR 当前 head 有结论通过的 `sumi pr-report` 评论、界面改动带真机附件、例外留痕；判定在 `tools/check-pr-report.mjs`）。后者要成为合并的必需检查，还需用户在仓库设置里把 `pr-report-gate` 加进 branch protection（命令见 `openspec/changes/topos-review-device-evidence/tasks.md`「需要用户执行」）——工作流文件已有，必需检查未必已开。typecheck / test / lint 仍全是本地钩子，一个 `--no-verify` 就能绕过；受影响测试的回执（`pnpm verify:affected`）只证明本机跑过。这是明知的欠账，不是可以默认的假设。
- **本机的 macOS SDK 比链接器新，冷编译必炸**。`/Library/Developer/CommandLineTools/SDKs/MacOSX27.0.sdk`
  里的 `.tbd` 声明了 `arm64e.x1`，而本机 `ld-1267`（2026-06 构建）不认这个架构，于是
  Foundation / AppKit / libSystem / libiconv 全部 `tapi error: malformed file`。它不是偶发：
  凡是要链接的地方都会撞上——`pnpm --filter topos-desktop dev`、`cargo build`，以及
  `topos-desktop` 那两条用 `rustc` 现编原生代码的用例（`window-rescue.test.ts` /
  `native-glass-protocol.test.ts`）。
  **绕法**：`SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`（那一份的
  `.tbd` 只有 `x86_64` 与 `arm64e`，链接器认）。这是环境欠账不是代码欠账，所以没有写进
  任何脚本——写进去会把一台机器的临时状况固化成全项目的配置。
- 其余口子逐条记在各 `openspec/changes/topos-*/tasks.md` 的「已知口子」小节里（写锁没有调用者、插件出网后端不存在、附件不回收等）。

## 规则（唯一真相来源）

| 文件                                    | 职责                                                         |
| --------------------------------------- | ------------------------------------------------------------ |
| `control/rules/general-guidelines.md`   | 通用工作方法、效率                                           |
| `control/rules/coding-standards.md`     | 文件命名、复杂度、测试规范、强制执行层                       |
| `control/rules/tdd-workflow.md`         | TDD 完整工作流（Red → Green → Refactor → Wire）              |
| `control/rules/git-workflow.md`         | Git worktree、分支与 commit 规范                             |
| `control/rules/llm-as-dev.md`           | LLM 编码护栏（先想后写、简单优先、外科手术式、长任务拆代理） |
| `control/rules/llm-as-judge.md`         | 方案 / 设计 / PR 评审方法论                                  |
| `control/rules/frontend-theming.md`     | 前端主题适配（亮/暗）、颜色 token 集中                       |
| `control/rules/ux-design-workflow.md`   | 界面实现前的 UX 初稿、spec 归档、PR 展示与对照验收           |
| `control/rules/ux-design-principles.md` | 界面设计原则：信息层级、状态、运动、一致性、降级与文字       |
| `control/rules/user-facing-copy.md`     | 面向用户的措辞：术语表、禁用词、错误消息三段式               |
| `control/rules/plugin-boundary.md`      | 插件与平台双向不越界：禁令、判别方法、正确出口、豁免与门禁   |

**`control/rules/` 是规范的唯一真相来源，不要创建或依赖其他地方的副本。**
