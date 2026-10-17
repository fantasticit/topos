# 提案：插件声明、平台汇总——受保护目录提示与「不对用户暴露的内部词」

## 缘起

用户裁决（2026-10-16）：**平台不得含插件知识。** 存量里有两处越界，都是平台把某几个插件的概念
写成了自己的字面量：

1. `packages/topos-core/src/scope/runtime-access.ts` 的 `CRITICAL_DIRS` 里 `['users']` 那条理由：
   「这里是会话日志、资料库、工作项与自动化任务定义的存放处，不可写。」——点名了 artifact（资料库）、
   work（工作项）、automation（自动化任务定义）三个插件。
2. `packages/topos-host/prompts/05-persona.md` 第 10 行：「不要……把内部结构（子代理、工作项、事件流、
   工具名）端到用户面前当话题」——点名了 subagent、work 两个插件。

## 现状勘查（结论）

- **受保护目录提示**：只出现在文件工具/路径闸的**拒绝回执**里（`tools/guard.ts` →
  `runtimeCriticalReason(context.agentHome, target)`），经 `tool.result` 事件进入会话日志；
  **不在系统提示词里**。`users/` 之下按「继承」整棵保护（`CRITICAL_DIRS` 注释钉死：先列先胜，嵌套条目是
  死规则），所以理由句必须把整棵树里的东西都说进去，这正是它点名插件的原因。
- **`dataDir` 今天并非「插件声明」**：`UserPaths/WorkspacePaths.dataDir(name)` 是运行期调用，只过
  `assertDataDirName`（形状 + `CORE_RESERVED_DATA_DIR_NAMES` 保留名）；manifest 里没有任何一格
  声明它。实际调用方只有 memory（`memory`）与 team（`teams`）；artifact / work / automation 的落点是
  各自包内自己拼的路径（如 automation `types.ts` 的 `USERS_DIRNAME/AUTOMATION_DIRNAME`），**不经
  `dataDir`**。因此「用途说明」不能挂在 `dataDir(name)` 的调用上，必须是 manifest 的静态声明。
- **内部词清单共三类，运行期只有一处**：
  - 运行期给模型的：仅 `host/prompts/05-persona.md` 那一句（唯一一处插件词）。
  - 开发期词表：`tools/eslint-plugin-topos/internal-jargon-patterns.cjs` 的 `INTERNAL_JARGON_WORDS`
    （14 个词：装配/宿主/接缝/本项目/本进程 + 三条辩解 + 四条变迁叙事 + 两条第三人称谈模型）。**全是
    平台/工程词与行文禁式，没有一个插件词**——#241/#259 的「统一取一处」没有把插件词带进去。它被
    ESLint 规则 `no-internal-jargon-in-model-text`、acceptance 的 `assembly-matrix.test.ts`，以及
    core / host / artifact / context / automation / assistant-channels 等包的卫生用例共用；各包追加
    的词（`模型`、`运行时`、`这不是`……）写在各包自己的用例里，也不含别的插件的词。
  - 各包「领域无关」用例的 `DOMAIN_WORDS`（nslide/ppt/幻灯/画布……）：是「宿主业务」历史词表，与插件概念
    无关，不在本次范围。
- **平台自有词**（留在平台）：会话、运行、工具、事件流、工作区、审批/沙箱、提示词节、数据根。
  **插件词**（必须由插件声明）：子代理（subagent）、工作项（work）、资料库/产物（artifact）、自动化任务
  （automation）、团队（team）、记忆（memory）、技能（skill）、知识库（wiki）等。
- **附带发现（需用户拍板，不在本变更默认范围）**：`core/prompts/00-identity.md` 与 `10-loop.md` 各有一处
  「产物」，是 artifact 插件的概念。

## 方案摘要

manifest 的 `declares` 新增两格（插件协议次版本 1.0 → 1.1，只加不改）：

- `declares.storage[]`：`{ scope: 'user' | 'workspace', purpose: string, dataDir?: string }`——插件数据落点的
  用途名词短语，供受保护目录提示汇总；`dataDir` 可选，写了就在解析期过 `assertDataDirName`。
- `declares.internalTerms[]`：插件的内部词（不得对用户暴露的名词），供人设汇总。

平台只汇总**本轮已启用插件**的声明：受保护目录提示改成「会话日志、{各 purpose}」的拼接，人设里的清单改成
变量 `{{pluginInternalTerms}}`。没有声明时降级为中性文案。停用插件后下一轮两处都不再出现它的词。
开发期词表保持「平台词」一张，不加插件词；插件自己的词住在自己的 manifest，由一条 acceptance 跳闸用例
断言平台资产里不出现任何已声明的插件词。

详见 `design.md`；切片见 `tasks.md`。
