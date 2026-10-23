# 设计：插件声明内部信息，平台汇总

## 0. 原则

1. **平台不含插件词。** 平台代码与平台提示词里出现的名词，要么是平台自有概念，要么来自插件声明。
2. **声明在插件，汇总在平台，汇总只看已启用插件。** 汇总函数对插件 id 一无所知，不做任何特判。
3. **模型可见即已记录。** 汇总结果进入模型请求的部分，必须能从会话日志重建。
4. **协议只抬次版本。**

## 1. 声明位置：manifest `declares`（静态），不是运行时贡献

### 为什么不复用提示词节贡献（`PluginPromptContribution`）

提示词贡献是运行期对象（带 `dir`、`vars()`）。受保护目录提示与提示词无关（它在拒绝回执里），而且
并非每个有数据目录的插件都有提示词贡献；让一个无提示词的插件为了说明数据目录而挂一个空 `dir` 的
贡献，是用错了贡献面。内部词同理：它是静态名词表，不依赖工作区事实，不需要运行 JS。

### 为什么不复用 `dataDir(name)`

见 proposal：`dataDir` 是运行期调用，manifest 无声明；且 artifact/work/automation 的落点不经它。
`users/` 之下按继承整棵保护，所以说明的是「这个插件有数据在这棵树里」，不是「某目录名的用途」。

### 新字段（`@topos/plugin-contract`，`toposPlugin.declares`）

```jsonc
"declares": {
  "storage": [
    { "scope": "user", "purpose": "资料库", "dataDir": "library" }   // dataDir 可选
  ],
  "internalTerms": ["工作项"]
}
```

约束（解析期，`rejectUnknown` 风格，失败抛 `fail(...)`）：

- `storage[].scope` 闭合枚举 `user | workspace`（受保护目录规则只管数据根，`workspace` 先收下，汇总时同样
  计入，因为 `workspaces/<wsid>/` 在 `users/<uid>/` 之下，同一棵树）。
- `storage[].purpose`：1–16 个字符的名词短语，不含 `、` `，` `。` 换行；**不得是句子**（平台负责拼句）。
- `storage[].dataDir`：缺省不写；写了过 `assertDataDirName` 的同一份形状规则（契约包不依赖 core，
  规则抄一份常量并加一条用例钉住两份一致——或把 `DATA_DIR_NAME_PATTERN` 下沉，tasks S1 二选一）。
  它**只是声明**；与运行期实际 `dataDir()` 调用对账是后续（见 §7 已知口子），本变更不做。
- `internalTerms[]`：每项 1–12 字符，不含标点；每插件最多 8 项；去重。
- 两格都缺省 `[]`。数量上限：`storage` 每插件 ≤ 4。

### 协议版本（S1 核实后改写）

核实结论（推翻了初稿的「1.1」）：

- 随仓插件的 `protocol` 已用到 `1.7`，初稿「新字段使 1.1 成为最低版本」早已不成立。
- 运行期协商（`protocol-negotiation.ts`）只比主版本，`SUPPORTED_PLUGIN_PROTOCOL` 虽写 `1.0`，次版本 1.7 的清单照收。
- 旧平台读到新键靠 `rejectUnknown`（`toposPlugin.declares` 未知键）拒收并指出字段路径——这与此前每个次版本新增键的
  既有行为一致，不是本变更引入的新降级；随仓插件与平台同包分发，不存在版本错位。

因此：新键的最低次版本取随仓现有最高之后一位，导出常量 `DECLARED_INTERNALS_MIN_PROTOCOL = 1.8`；解析期**声明了新键
（含空数组）却写低于 1.8 的清单被拒**；没用新键的旧清单照收。随仓插件声明时把 `protocol` 抬到 `1.8`（S5）。

## 2. 汇总：只汇总已启用插件

新增 `@topos/plugin-runtime` 一个纯函数（无 I/O、无插件 id 分支）：

```ts
interface DeclaredInternals {
  readonly storagePurposes: readonly string[]; // 去重、按 (插件 id, 声明序) 稳定排序后的 purpose
  readonly internalTerms: readonly string[]; // 同上
}
function aggregateDeclaredInternals(
  manifests: readonly ToposPluginManifest[], // 调用方只传本轮「已启用」插件
): DeclaredInternals;
```

- **排序必须确定**：按插件 id 字典序，再按声明顺序；跨插件重复的词只留首个。确定性是指纹稳定的前提
  （同一份启用集合在两个进程里得到同一段提示词）。
- **「已启用」的判据复用既有的一份**：host 的 `facts.enabledPluginIds`（`run-wiring.ts` 里已用它过滤提示词
  目录与标志）。不另算第二份。装载失败、降级（degraded）的插件不计入——与提示词目录的口径一致。
- manifest 取得方式：S2 先核对 `@topos/plugin-runtime` 现有出口（catalog / generation snapshot 是否已持有
  已校验的 manifest）；若快照只有 `PluginIdentity`，则在快照上加一个 `manifestOf(id)` 只读访问器，
  **不得**让 host 自己读 package.json。

## 3. 受保护目录提示（core）

core **不依赖** plugin-contract。core 只接受一个普通字符串数组：

- `ToolContext` 新增 `runtimeStoragePurposes?: readonly string[]`（紧邻 `agentHome`），`AgentConfig`
  同名可选字段，`composition/tools.ts` 透传；缺省 `[]`（老装配与单测）。
- `runtimeCriticalReason(home, target, options?: { storagePurposes?: readonly string[] })`：`CRITICAL_DIRS`
  的理由类型放宽为 `string | ((o) => string)`，`['users']` 那条换成函数。**不得**为此新增嵌套条目（先列先胜
  的死规则问题，注释里已写明）。
- 句式（平台自有，写在 core 里）：
  - 无声明：`这里是会话日志与插件数据的存放处，不可写。`
  - 有声明：`这里是会话日志、{p1}、{p2}与插件数据的存放处，不可写。`——「插件数据」恒保留，兜住「声明缺漏」。
    列表上限 6 项，超出写 `等`，防止回执膨胀。
- `credentialReason`、`CRITICAL_FILES` 等其余条目不动。

> 为什么恒保留「与插件数据」：声明是自报的，某个插件漏报不能让提示变成「只有会话日志」从而误导模型
> 以为 `users/` 下其余东西可写。

host 与 cli 两个组合根在构造 `AgentConfig` 时传入汇总出的 `storagePurposes`。**cli 同样要接**（命令行宿主
同样走 `tools/guard.ts`），tasks S4 覆盖；cli 没有插件运行时时传空数组，降级为中性文案。

## 4. 人设里的内部词（host）

`05-persona.md` 改为：

```md
不要自称……也不要把内部结构（{{pluginInternalTerms}}事件流、工具名）端到用户面前当话题。
```

- 变量 `pluginInternalTerms` 由 host 汇总：`terms.map(t => t + '、').join('')`，空集合为 `''`。
  句子在零声明时退化为「内部结构（事件流、工具名）」，语法完整。
- 变量名是平台词（不含任何插件名）；经 `promptContext.vars` 注入（`run-wiring.ts` 现有 `vars: {...pluginRun.promptVars}`
  旁边加一项）。`MISSING_VAR` 会在 host 漏接时当场抛，不会静默输出占位符。
- 必须避开「重名闸」：插件贡献的 `vars` 与平台变量重名会抛 `DUPLICATE_PLUGIN_PROMPT_VAR`；平台变量名
  加进 core 的保留名检查（若无则在 S4 补一条用例：插件提供同名 var 被拒）。

## 5. 模型可见即已记录

- 人设变量展开发生在**装配期**（`renderTemplate`），结果在 `SystemPromptEvent.text` 里，`promptHash`
  覆盖正文 + 各节来源。因此汇总结果进入日志是现成的，**不需要新事件、不需要新字段**。
- 插件停用/启用 → 下一轮装配文本变 → `recordSystemPrompt` 以「与最新一条同指纹则不追加」的既有规则
  自然追加新的 `system.prompt`。S7 用例钉死：停用前后各一条、指纹不同、停用后的正文不含该词。
- 拒绝回执属于 `tool.result`，本来就在日志里；汇总字符串在回执里，无需额外记录。
  但**提示本身依赖启用集合**，所以重放时「当时为什么这么说」可由同一时刻的 `capability.*` / 启用事件
  推出；本变更不新增重建路径，并在已知口子里写明这一点。
- 投影不凭空拼接：汇总只发生在装配期/回执生成期，`session/derive.ts` 不新增任何拼接。

## 6. 开发期词表

- `INTERNAL_JARGON_WORDS` **保持平台词一张**（现状即纯平台词，核对无插件词）。不往里加插件词。
- 各包卫生/领域无关用例里「本表 + 本包追加」的写法不变；包内追加词若属于**别的插件**的概念，禁止，
  由 S6 的跳闸用例兜底。
- **新增跳闸用例（放在 `@topos/plugin-acceptance`，这是唯一合法的跨包观察点）**：
  1. 读取所有随仓 manifest 的 `internalTerms` / `storage[].purpose` 并集 `D`；
  2. 断言以下平台资产的正文里不含 `D` 的任何词：`INTERNAL_JARGON_WORDS`、`core/prompts/*.md`、
     `host/prompts/*.md`（原文，未做变量展开）、`runtime-access.ts` 导出的所有静态理由字符串；
  3. 断言 `D` 非空（防止声明全被删后用例空转）。
     `core/prompts/*.md` 里的「产物」：**已裁决（2026-10-16）为平台通用词，保留**，artifact 不把它声明为内部词。
     理由：这里的「产物」指任务产出的文件，任何插件都不开的运行时里也成立，不暗示资料库一类插件独有的功能。
     核对发现原句「落到工作区或产物里」把「产物」写成与工作区并列的**去处**，会让人读出一个独立的存放处，
     因此措辞改为「作为产物文件落到工作区里」（`00-identity.md`、`10-loop.md` 各一处）：词保留，容器义去掉。
- 领域无关用例的 `DOMAIN_WORDS` 不动。
- ESLint 规则 `no-internal-jargon-in-model-text`：词表来源不变；`scanJargon(text)` 增加可选第二参
  `extraWords`，让插件包在自己的用例里追加自己的词而不改平台表（S6，非必须，若无调用方则不加）。

## 7. 已知口子（如实记）

- `storage[].dataDir` 与运行期实际 `dataDir()` 调用不对账（声明了 `library` 而代码调用 `libary` 不报错）。
  对账需要把 `dataDir` 分配改为经插件上下文发放（平台分配、插件声明名），是独立变更。
- artifact/work/automation 不经 `dataDir`，其 purpose 只能是静态自报，平台无法验证真有数据。
  后果仅是提示文案不准，不涉及安全边界（边界仍是整棵 `users/` 继承）。
- 重放「为什么当时提示这么写」依赖启用集合事件，不另存汇总快照。
- `internalTerms` 是自报的；漏报则人设不覆盖该词，退化为既有行为（模型自己判断），非安全问题。

## 8. 迁移清单（逐个核对后写入各自 package.json，S5）

| 插件                                                                                                                            | storage（purpose，待核对落点）                          | internalTerms（候选）                         |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------- |
| `@topos/plugin-artifact`                                                                                                        | user：资料库（`library`）；workspace 产物目录视核对结果 | 无（`产物` 已裁决为平台通用词，见 §6）        |
| `@topos/plugin-work`                                                                                                            | user：工作项                                            | 工作项                                        |
| `@topos/plugin-automation`                                                                                                      | user：自动化任务定义（现拼路径 `users/…/automation`）   | 自动化任务（若属内部词）                      |
| `@topos/plugin-subagent`                                                                                                        | 无落点则不写                                            | 子代理                                        |
| `@topos/plugin-team`                                                                                                            | workspace：团队配置（`teams`，经 `dataDir`）            | 视 `control/rules/user-facing-copy.md` 术语表 |
| `@topos/plugin-memory`                                                                                                          | user/workspace：记忆（`memory`，经 `dataDir`）          | 无                                            |
| `@topos/plugin-skill`                                                                                                           | user：技能（`skills`）                                  | 无                                            |
| `@topos/plugin-wiki`                                                                                                            | workspace：知识库                                       | 无                                            |
| `@topos/plugin-workflow` / `context` / `mcp` / `image-*` / `app-theme` / `external-agent` / `assistant-channels` / `trajectory` | 逐个核对，无落点不写                                    | 逐个核对                                      |

原则：**只有当前提示里确实会出现的词才声明**。「子代理、工作项」两词从人设迁到 subagent、work 的 manifest，
行为在二者都启用时与现状逐字等价（词序由确定性排序决定，见 §2；若要保持「子代理、工作项」顺序，
等价性用例按集合而非顺序断言——顺序变化会让指纹变一次，属一次性、可接受）。

## 9. 内部词的判据（2026-10-16 裁决）

`internalTerms` 的判据是 `control/rules/user-facing-copy.md` 术语表：**表中给了面向用户说法的那些「不要写」一列的内部写法，
算内部词，由对应插件声明**。「写」一列（工作项、子代理、团队……）是给用户的正式名称，不是内部词。

后果：人设里原先的「子代理、工作项」不再出现，换成各插件声明的内部标识（`subagent`、`work`……）。
这是一次有意的行为变化，不是逐字等价；指纹变一次，可接受。口语类行（派活 / 拨开关 / 挂了 等）与界面指路类行
属措辞规范，不是内部词，不声明。

| 插件                                                     | internalTerms                                              |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| `plugin-team`                                            | `team`、`团队块`、`专家`、`专家团`、`专家包`、`Agent 协作` |
| `plugin-work`                                            | `work`、`工作项块`                                         |
| `plugin-subagent`                                        | `subagent`                                                 |
| `plugin-external-agent`                                  | `外部 Agent`、`本机发现`、`扫描本机`                       |
| `plugin-image-understanding` / `plugin-image-generation` | `视觉`                                                     |

其余插件无术语表条目，不声明。

**审查后收窄（2026-10-16）**：`专家`、`专家团`、`专家包` 是 core 的平台自有概念（expert、summon、roster），
不归 team 声明；`视觉` 是通用词，图像两个插件不声明。选词判据补两条：词必须**属于该插件**，且**平台不该出现**；
术语表里「写」列是给用户的正式名称，「不要写」列里属于平台概念的行（如 `专家`）走用户文案规则，不进插件声明。
`team` / `work` / `subagent` 这类英文内部标识是模型最可能脱口而出的写法，中文的 `团队块`、`工作项块` 同理，一并声明。
ASCII 词按词边界匹配（避免 `work` 命中 `workspace`）。

**选词复核（2026-10-17）**：

- 不得凑词。曾为 web、图像两块、文档渲染、消息通道、外观主题登记的 `web fetch`、`image gen`、`doc render`、
  `msg channel`、`app theme` 一类词模型从不会说，一律删除；这六个插件**已评估无内部词**，声明为 `[]`。
  它们真实的内部写法只有工具名（`web_fetch`、`image_generate`、`render_document` 等带下划线的标识）；
  格式校验按「不含标点」拒收下划线，而平台提示词已有一句「内部结构（事件流、工具名）」统一覆盖工具名，
  逐个登记既重复又超 12 字上限，故不放宽格式、不声明。
- `canva`、`mcp` 是用户可见的产品名，不是内部词，删除。
- `artifact`、`memory`、`skill` 按上表既有裁决不声明，三者均为 `[]`：「产物块」「记忆块」只是仓内开发文档对能力块的叫法，不出现在这两个插件的工具名、提示词或输出里，模型不会脱口而出，不作内部词。
  三词不再进通用词表放行；`bundled-manifest-contract` 里「internalTerms 不含通用词表里的词」是机检。
