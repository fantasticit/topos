# 任务

通用要求（每片都适用）：TDD（Red → Green → Refactor → **Wire**，Wire 未完成不算完成）；测试放 `test/`
镜像 `src/`，import 用 `@/`；单文件有效代码行 ≤ 500；面向用户文字走 `control/rules/user-facing-copy.md`；
每片结束做**变异检验**（改坏实现 → 跑用例 → 记录红了几条 → 逐字节还原；杀不死要如实写，并把断言挪到有区分力的层）。
每片独占 worktree 或在同一实现 worktree 内按序提交，禁用 `--no-verify`。

依赖图：S1 → S2 → S4；S3 独立；S1 → S5；S4 + S5 → S6 → S7。**S1 与 S3 可并发；S5 内各插件可并发。**

## S1 契约：manifest 两个新字段（`@topos/plugin-contract`）

- 文件：`packages/topos-plugin-contract/src/{types.ts,manifest.ts}`，新建 `storage-declaration.ts`
  与 `internal-terms-declaration.ts`（照 `metric-declaration.ts` 的写法）；`CONTRIBUTION_KEYS` 加
  `storage`、`internalTerms`；`PluginContributionDeclarations` 加两个可选只读字段；协议 1.1 的处理
  （先读 `protocolOf` 与 `rejectUnknown`，把 design §1「协议版本」的降级路径落实并写进测试）。
- `dataDir` 形状规则：二选一并在 PR 里写明——(a) 契约包抄一份常量 + 一条与 core
  `assertDataDirName` 同步的用例；(b) 把 `DATA_DIR_NAME_PATTERN` 下沉到两者都能依赖的地方。倾向 (a)。
- 用例：合法声明解析；缺省为空；每条约束的非法输入各一条（超长、标点、未知 scope、重复、超限、dataDir 形状、
  新键 + protocol 1.0）；冻结性（返回对象 `Object.freeze`）。
- 变异：去掉长度闸、去掉 protocol 与新键的联动检查、去掉去重——各应使对应用例变红；记录红数。
- 可并发：与 S3。

## S2 汇总函数（`@topos/plugin-runtime`）

- 文件：新建 `packages/topos-plugin-runtime/src/declared-internals.ts` 并从 index 导出；若快照无 manifest
  访问器，在 `contribution-generation-snapshot.ts`（或 catalog 层）加只读 `manifestOf`/`manifests()`，
  不让 host 自读 package.json。依赖 S1。
- 用例：空输入；单插件；多插件确定性排序（打乱输入顺序结果相同）；跨插件去重；只含传入集合
  （传入子集 = 停用的消失）；**源码里没有任何具体插件 id 字面量**（扫 `src/declared-internals.ts`）。
- 变异：去掉排序、去掉去重、把「只汇总传入」改成汇总全部——各自应红。
- 不可与 S4 并发（S4 依赖其接口）。

## S3 受保护目录提示（`@topos/core`）

- 文件：`packages/topos-core/src/scope/runtime-access.ts`（`CRITICAL_DIRS` 理由放宽为 `string | fn`，
  `['users']` 改函数，`runtimeCriticalReason` 加 `options`）；`tools/types.ts`（`ToolContext.runtimeStoragePurposes`）；
  `tools/guard.ts`（三处调 `runtimeCriticalReason` 的地方传入）；`composition/tools.ts` 与 `AgentConfig`
  透传；`node/deploy.ts` 的再导出签名随之。**删除源码里「资料库、工作项与自动化任务定义」字面量并改写那段
  注释**（保留「靠继承、不加嵌套条目」的论证）。
- 用例（`packages/topos-core/test/scope/` 与 `test/tools/`）：无声明 → 中性句；两项声明 → 含两项且含
  「插件数据」；超 6 项 → 截断带「等」；`users/<uid>/…` 深层路径、`daemon.json` 中间文件等其他条目回执逐字不变；
  **Wire**：`composition/tools.ts` 把 `AgentConfig` 的值带到 `ToolContext`（经真实工具拒绝回执断言，不只测纯函数）；
  跳闸：`runtime-access.ts` 全文不含 `资料库|工作项|自动化` 。
- 变异：删掉「插件数据」恒保留、删掉截断、让透传丢值（Wire 断点）——各应红，记录条数。
- 可并发：与 S1。

## S4 host / cli 接线 + 人设（`@topos/host`、`@topos/cli`）

- 文件：`packages/topos-host/prompts/05-persona.md`（改为 `{{pluginInternalTerms}}`）；
  `packages/topos-host/src/run-wiring.ts`（`promptContext.vars` 加 `pluginInternalTerms`；构造 `AgentConfig`
  时传 `runtimeStoragePurposes`，用 `facts.enabledPluginIds` 过滤后调 S2 的函数）；cli 的组合点同样接线
  （无插件运行时传空）。依赖 S2、S3。
- 用例：`packages/topos-host/test/host-persona-prompt.test.ts` 追加——零声明时正文无多余顿号且不含
  任何插件词；注入两个启用插件的声明时清单含其词；停用其一后下一次装配不含；插件贡献同名 var 被拒
  （`DUPLICATE_PLUGIN_PROMPT_VAR` 或保留名闸）；cli 装配后受保护回执随声明变化（Wire）。
  `05-persona.md` 原文不含「子代理」「工作项」。
- 变异：漏接 var（应 `MISSING_VAR` 抛错）、把过滤改成不看启用集合、cli 漏接——各应红。
- 不与 S5 冲突，可与 S5 并发（文件不重叠）。

## S5 随仓插件补声明（逐个，可并发）

每个插件一个小提交，只改自己的 `package.json`（`toposPlugin.protocol` 抬到 `1.1`，`declares.storage` /
`declares.internalTerms`）。**先读该插件源码确认落点与用途，再写 purpose**，不得照抄 design §8 的待核对表。
清单：`topos-plugin-artifact`、`-work`、`-automation`、`-subagent`、`-team`、`-memory`、`-skill`、`-wiki`，
其余（workflow/context/mcp/image-*/app-theme/external-agent/assistant-channels/trajectory）逐个核对，
无落点无内部词者不改。

- 用例：每包一条 manifest 解析用例（经 S1 解析器，断言声明合法且 purpose 通过 `scanJargon` 无命中）。
- 变异：把某 purpose 改成含标点的句子 → 对应包用例红。
- 例外：`artifact` 是否声明 `产物` 取决于用户拍板（见下），先不写。

## S6 开发期词表与跳闸（`@topos/plugin-acceptance`，必要时 `tools/eslint-plugin-topos`）

- 文件：新建 `packages/topos-plugin-acceptance/test/prompt/platform-plugin-neutral.test.ts`：收集随仓
  manifest 声明并集 `D`，断言 `INTERNAL_JARGON_WORDS`、core/host `prompts/*.md` 原文、`runtime-access.ts`
  静态理由里不含 `D` 的词；`D` 非空；顺带断言 `INTERNAL_JARGON_WORDS` 与 `D` 不相交。
  （仅当有调用方时）`scanJargon(text, extraWords?)` 加可选参数，`index.test.cjs` 补一条。
  更新 `internal-jargon-patterns.cjs` 文件头注释：写明「平台词一张，插件词住在 manifest」。
- 用例变异：往 `core/prompts/10-loop.md` 塞一个已声明词 → 新用例红；往 `INTERNAL_JARGON_WORDS` 塞一个
  已声明词 → 红；还原。
- 依赖 S4、S5。

## S7 端到端：停用与日志重建（`@topos/plugin-acceptance`）

- 文件：新建 `packages/topos-plugin-acceptance/test/host/declared-internals-wire.test.ts`。
- 用例：同一会话先启用 subagent+work 跑一轮，取 `system.prompt` 事件，再停用 subagent 跑下一轮：
  新事件存在、`promptHash` 不同、`promptHashOf(text, sections)` 复算一致、新正文不含「子代理」；
  受保护路径写入被拒的回执随之去掉对应 purpose。不得用固定墙钟 sleep。
- 变异：让汇总忽略启用集合 → 本用例红；让装配缓存装配结果不随启用集合刷新 → 红。
- 依赖 S6。

## 用户裁决（2026-10-16，已落实）

1. 「产物」是平台通用词，保留；core 两处措辞去掉容器义（design §6）。
2. 内部词按术语表「不要写」一列定，逐插件清单见 design §9：team（3 项）、work（2）、subagent（1）、
   external-agent（3）；审查后去掉 team 的专家类三词与图像两块的 `视觉`（见 design §9）。S5 据此写，不得增删。
3. 接受 `storage[].dataDir` 暂不与运行期 `dataDir()` 对账。

## 已知口子

- `storage[].dataDir` 只是声明，不与运行期实际 `dataDir()` 调用对账（design §7 第一条）；对账需把目录分配改为
  经插件上下文发放，是独立变更。
- `packages/topos-cli/src/commands/dispatch.ts` 的 doctor 帮助里写着「技能发现」：doctor 内置了某插件的诊断项。正确做法是插件向 doctor 贡献诊断项，留待后续；在此之前，领域无关门禁需为其设带理由的豁免。
- 其余见 design §7。

## 实施记录（2026-10-16）

核实结论：

- S1 协议：随仓已用到 1.7，运行期协商只比主版本；旧平台靠 `rejectUnknown` 拒收新键（既有行为）。最低次版本改为
  1.8（`DECLARED_INTERNALS_MIN_PROTOCOL`），design §1 已改写。
- S2 快照：`PluginContributionGenerationSnapshot.registry` 已有 `manifestOf(identity)`，无需新增访问器；
  新增 `declaredInternalsOfSnapshot` 把「快照 + 启用集合」收成一个入口，host 与 cli 共用。

变异检验（红的条数 / 该文件用例总数）：

- S1：去掉用途长度闸 1/25；去掉协议联动 3/25；去掉内部词去重 1/25。
- S2：去掉排序 1/9；去掉去重 1/9；去掉启用集合过滤 2/9。
- S3：去掉恒保留的「插件数据」2/9；去掉 6 项截断 1/7；composition 透传丢值 1/9；guard 丢值 1/9。
- S4：漏接人设变量 1/6（装配矩阵同样红）；cli 漏接 1/2。去掉启用集合过滤在端到端用例里**杀不死**——
  装配快照本身已按启用集合截取，过滤是第二道；有区分力的层是 S2 的快照用例，已在那里杀死（2 条）。
- S5/S6：核心提示词塞入已声明词 1 红；内部词表塞入已声明词 3 红；用途含标点（解析失败，整份用例无法载入）；
  静态理由塞入已声明词 1 红；宿主人设塞入已声明词 1 红。
- S7：host 漏转 storagePurposes 红；写死内部词 红；`manifestOf` 换成全量 manifests 红。

偏离与未做：

- S5 的「每包一条 manifest 用例」改为集中在 `@topos/plugin-acceptance`（部分插件包不依赖契约包，加依赖会动锁文件）。
- 同名变量被拒（`PLUGIN_PROMPT_VAR_SHADOWS_PLATFORM`）抽成 `assertPluginVarsDoNotShadowPlatform`，单测变异 1 红；run-wiring 里调用点本身没有端到端用例（去掉调用杀不死）。
- `scanJargon` 的 `extraWords` 无调用方，未加。
- 平台零侵入门禁保持原样；声明选词收窄后，平台侧命中的注释与退役叫法守卫用例已改写，未加豁免。
- 人设里原先的「子代理、工作项」换成各插件声明的内部标识（`subagent`、`work` 等），非逐字等价。
