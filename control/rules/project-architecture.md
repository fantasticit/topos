# Topos 项目架构

**Topos 是一个通用 agent 运行时。** 名字取自希腊语 τόπος（场所），亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界。

它**领域无关**：不含、也不得含任何宿主业务的概念。跳闸用例守的是**运行时那一半**： [rubric:architecture#R1]
`@topos/core` 的内置提示词节（`test/prompt/builtin-sections.test.ts` + `test/composition/prompt-audits.test.ts`）
与内置专家（`test/composition/builtin-assets.test.ts`）、`@topos/plugin-skill` 的内置技能
（`test/builtin-skills.test.ts`）、`@topos/cli` 的整棵源码树（`test/package/layer-boundaries.test.ts`
的「领域无关」一节），以及每个带模型可见资产的插件包各自的 `test/domain-neutral.test.ts`
（全集以 `ls packages/*/test/domain-neutral.test.ts` 为准；`@topos/plugin-document-render` 那份
连整棵源码树一起扫，它刻意不写任何具体格式名，格式表在 `@topos/document-render`）。
**`@topos/host` 只有一份窄词表扫描**（`test/package/layer-boundaries.test.ts` 的「宿主业务词汇」一条，
词表只有五个词，`src/office-preview.ts` 作为格式适配豁免），不与上面几份共用词表。

**每一份都硬绑在自己那个包的目录常量上，没有一份是跨包扫描的形态**（vitest 按包跑、
测试 import 走 `@/` 别名，跨包读别人的目录常量本身违反包边界）。因此给一个包加内置
资产时，「进现有用例」物理上做不到——**新立一份，词表从既有那几份逐条搬来**。

**插件与平台的双向边界**（平台不含插件的 id / 显示名 / 领域词，插件不读平台内部、不自拼存储布局）另有按 manifest 枚举的一组门禁，住在 `@topos/plugin-acceptance`，细则见 `control/rules/plugin-boundary.md`。

**`@topos/experts` 也不在此列**——那个包是照抄进来的第三方资产（里面有大量演示文稿
领域的正文），它是素材不是运行时，别拿它去证伪或证实上面这条。

### 包与组合根

`packages/` 下有数十个包（全集以 `pnpm-workspace.yaml` 为准），但**组合根只有两个**——这个区别比包的数量重要得多。平台包名单是 `PLATFORM_PACKAGES`（见 `plugin-boundary.md`「平台与插件各指什么」）。下面只列组合根与几个需要说明定位的包：

- `@topos/core`（`packages/topos-core`）——协议、地基与运行时。**它自己不 `new` 任何接缝实现。**
- `@topos/cli`（`packages/topos-cli`）——**组合根之一**，命令行宿主，协议的第一个真实消费者。
- `@topos/host`（`packages/topos-host`）——**组合根之二**，桌面宿主（sidecar 进程）。
- `@topos/app`（`packages/topos-app`）——桌面界面（React，跑在 webview 里）。
- `topos-desktop`（`packages/topos-desktop`）——Tauri 薄壳，领域 API 一律走 sidecar。
- `@topos/doctor`（`packages/topos-doctor`）——**不是宿主**，是自己不具体化任何接缝的共享库（`ProcessContext` 由调用方传入）。切成 `.` 与 `./node` 两个入口，好让 webview 里的 app 也引得动纯函数那一半。
- `@topos/document-render`（`packages/topos-document-render`）——与 doctor 同类的共享库：探测本机 LibreOffice、在只读沙箱 + 私有作业目录里转 PDF、PDFium wasm 逐页光栅化、`<home>/cache/document-render/` 内容寻址缓存。**唯一的运行时依赖方是 `@topos/plugin-document-render`**（`@topos/plugin-acceptance` 验收包另行依赖它）：插件从平台已交给所有插件的 `ProcessContext`（运行贡献的 `workspace.process`、control 的 `runtime`）按插件代惰性造一个实例，平台包（core / host / cli / app 与插件公共 API）一个都不依赖它；格式知识只在这个包里（裁决见 `openspec/changes/topos-office-render` 的「平台侧重做」）。
- `@topos/model-catalog`（`packages/topos-model-catalog`）——与 doctor 同类的共享库：模型资料库。`assets/snapshot.json` 由 `tools/update-model-catalog.mjs` 从 models.dev 投影生成（MIT，署名在 `LICENSE-models-dev`），解析器逐字段给出能力与来源。**唯一的依赖方是 `@topos/host`**，不进 webview、不进 core：运行时只读写进模型档案的快照值，资料库升级不会静默改变运行行为。联网更新由桌面组合根显式装上（`enableModelKnowledgeUpdates`），缺省不接（裁决见 `openspec/changes/topos-model-center-redesign`）。
- `@topos/experts`（`packages/topos-experts`）——预制专家与专家团**资产**，代码只有资产目录常量 `BUILTIN_EXPERT_PACKAGES_DIR` 与把它交给 core `collectExpertPackages` 读出来的 `builtinExpertPackages`。**照抄进来的第三方内容**，因此上面那几条领域无关跳闸用例一条都不扫它；随仓分发的可执行脚本也在这里（README「已知欠账」记着）。
- **插件包**（`topos-pluggable-core`）：所有带 `toposPlugin` manifest 的包，**全集与每个宿主装哪些只看发行清单 `distribution/topos-plugin-bundles.json`**（按 `cli` / `desktop` 两个 profile 分列；统一插件边界硬切后 `CAPABILITY_BLOCKS` 已退役，平台包不点名任何插件；缺省全开、界面上关得掉，钉死项永远开启），**启用判定只有一处：`@topos/plugin-runtime` 的 `resolvePluginEnablement`。** `@topos/plugin-work`（工作项树）是另外几块的地基。`@topos/plugin-document-render` 在没有 LibreOffice 时不装工具，原因经插件自报就绪状态写在「插件」页卡片上（见 `openspec/changes/topos-plugin-readiness-status`）。`@topos/plugin-mcp`（用户级 MCP 服务器，stdio 与 Streamable HTTP）缺省开启但在没有已启用的服务器时不贡献工具（已添加却全部停用时经就绪自报在「插件」页卡片上说明），配置住在用户级 `config.json` 的 `topos.mcp` 命名空间，由两个组合根共用。图像那两块（`@topos/plugin-image-understanding` 与 `@topos/plugin-image-generation`）从前是一个 `@topos/plugin-vision`、在表上占一格；拆成两个包是因为**能不能、哪个模型、哪个端点是三件各不相同的事**（Claude 全系不生图；GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点），而一格的「还差一件配置」只能写成「尚未指定视觉**或**生图模型」——一个只配了看图的用户看到一行「已启用」，而 `image_generate` 不在模型手里，没有任何一处说得出为什么。**「这一块用哪个模型」现在由插件自己声明、在「插件」页那张卡片上配**（`ModelBindingSlot` + `ModelProfileDoc.bindings` + `plugin.set-model`，裁决见 `openspec/changes/topos-plugin-model-binding`；`capability.*` 三条 RPC 已并入 `plugin.*`），不再占用主模型配置的格子。**它们与 core 同进程、同信任级**，经 `toposPlugin` manifest 与统一 runtime entry 激活，工具、提示词、拦截器、control、surface 等贡献进入通用 registry，由组合根经 registry 物化装配（control 必须是平台契约形状，否则激活即拒；裁决见 `openspec/changes/topos-unified-plugin-boundary` design §23）。插件间的横向依赖以各包 `package.json` 与 manifest `capability.dependencies` 为准，都是单向的；典型的设计理由：`{subagent,team,workflow,context} → work`（工作项是它们的账本）、`team → subagent`（「成员不许派子代理」这条规矩的主人是团队）、`workflow → subagent`（`instantiate.ts` 要 `subagentAssignee` 这个指派键）。**运行期比静态包依赖更松**：启用级联读 manifest 的 `capability.requires` 与 `capability.dependencies` 中 `required: true` 的那些（`required: false` 是可选依赖，缺了只降级）——照抄 `package.json` 会得到一张比事实更严的图；钉死项的必需依赖不允许被停用。删包终验 `tools/verify-plugin-removal.mjs` 则按 workspace 包依赖图（生产 / 开发 / 可选三类）算闭包。 [rubric:plugin-boundary#platform-neutrality] [rubric:plugin-boundary#runtime-dependencies]

可选扩展槽 owner 关系不等于静态包依赖：`image-understanding` 通过 manifest 的
`capability.dependencies(required:false)` 与 `consumedSlots` 向 Wiki 拥有的可选槽贡献可用性，
槽标识从自己的 manifest 读取，不 import Wiki；Wiki 缺席或停用时图像理解仍可独立运行。这类关系也
不得抄进 `requires`，否则会把可降级能力误写成硬运行依赖。 [rubric:plugin-boundary#runtime-dependencies]

**两个组合根装的东西本来就不一样**。这不是缺陷，是宿主自己的装配决定。

### 骨架概念（改任何东西之前先弄懂这几条）

- **四层作用域**：用户 → 工作区 → 会话 → 运行。**生命周期挂在作用域上**，引用只许向上。
- **能力接缝**——**组合根是唯一把接缝具体化的地方**。别处 `new` 一个实现，配置项就成了摆设。真正用 `defineService` 注册的是**十个键**（唯一真相在 `composition/seams.ts`，改这里之前先去核对）：

  `store.docs` · `store.blobs` · `path.resolver` · `prompt.fs` · `exec.sandbox` · `preview.seam` · `tools.workspaceFs` · `exec.runner` · `exec.searchRunner` · `model.transport`

  **子进程是两个接缝不是一个**（`exec.runner` 穿沙箱、`exec.searchRunner` 不穿），存储同理。
  **`approval` / `memory` / `spill` / `subagent` 不是接缝**——`approval` 是 `AgentConfig` 上的配置字段，其余三个已经是**插件自己配置口袋里的键**（`extensions['topos.memory']` 一类）。`SubagentSeam` 是 `@topos/plugin-subagent` 内部的接口，不经 `defineService` 注册，不是平台接缝。把它们当接缝会导致"换个实现就行"这种错误判断。
  **`preview.seam` 是本仓唯一一个把"能力块外置"做对了的样板**：定义在 core、提供方由宿主传、**缺省一个都不接**、不接的结果是明确的降级而不是错误。要找参照，是它。

- **三个事件域**：会话事件（持久事实）、agent 事件（瀑布式拦截点）、能力事件。
- **「模型可见即已记录」**：凡是进入模型请求的东西，都必须能从会话日志重建。**投影不得凭空拼接**——包裹文本必须写在事件里，不能在投影时拼上去。 [rubric:behavior#end-to-end-wire]
- **存储三个面**：`EventStore`（只追加）、`BlobStore`（内容寻址）、`DocStore`（可变的具名小文档，原子写）。
- **协议 v2**：会话日志与线上帧共用一个主版本（`protocol/version.ts`）。主版本拒收——帧在 codec 拒收；
  会话日志没有版本字段，断代靠目录：会话目录名随主版本派生（`scope/home.ts` 的 `SESSIONS_DIRNAME`，
  v2 是 `<ws>/sessions-v2/`），两个组合根只经布局取路径，旧主版本目录不再被列出、读取或写入，也不删除。
  次版本照收；未知事件走逃生舱。加东西只准抬次版本。v1 已于 2026-10 断代（design §23.3），不再为历史
  回放保留冻结 codec、canonical fallback 或 compat 物化。
- **工作项树**是清单、后台作业、跨会话任务的**同一个机制**，不是三套。它住在 `@topos/plugin-work`；`assignee` 是 `self | job | user | ExtensionAssignee`，能力块自带的执行者一律走信封，`dispatchKeyOf` 是执行体注册表的键空间。

设计的完整论证在 `openspec/changes/topos-core-foundation/design.md`（这是总体架构，改动之前先读它）。
