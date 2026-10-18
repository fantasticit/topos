# 设计：延迟加载能力

> 来源：只读诊断（main @ 3ccaff74e，2026-10-17）+ 主代理裁决。诊断里的「文件:行号」在实现时逐条复核过，
> 差异记在 §10。本文是这项能力的唯一设计载体。

## 1. 背景与目标

实测基线（一次真实桌面会话的 `system.prompt` / `run.tools`）：系统提示词 9,228 字符；工具定义 61 件
34,353 字符。场景性内容：

| 插件       | 节字符 | 工具字符 | 现启用条件   |
| ---------- | -----: | -------: | ------------ |
| 知识库     |  1,105 |    1,252 | 插件启用即装 |
| 定时任务   |  1,180 |    7,640 | 插件启用即装 |
| 应用主题   |      0 |    3,636 | 插件启用即装 |
| 团队管理面 |    847 |    1,972 | 未选团队时装 |
| 外部 Agent |    326 |    1,606 | 插件启用即装 |

目标：这些内容在没用到的回合里不再常驻；用到时模型自己展开，展开后拿到的是**真实工具定义**（不经网关），
且每一步发出的工具表都能从会话日志重建。

## 2. 关键事实（复核后）

- 工具表在运行开始时定死：`loop/state.ts` 的 `createRunState` 从 `options.tools` 映射出 `toolSchemas`，
  `loop/step.ts` 的 `callModel` 每步原样发出。执行查找表每次派发现建（`loop/pipeline.ts` 的 `dispatchToolCalls`）。
- 审批闸门、工具类别、展示回执、展示物化恢复都在运行开始时**按工具名快照**（`composition/agent.ts`）。
  因此最小改动是：**延迟工具一开始就在可执行全集里**，只让「广告给模型的那张表」成为可变子集。
  上述快照全部无需改动。
- 追加式缓存守卫（`model/cache.ts`）把工具表摘要算进第 0 段；运行中途改工具表即抛
  `MODEL_CACHE_PREFIX_MUTATED`，该码归 `fatal`、不重试（`model/retry.ts`）。**展开点必须显式 `rebase()`**。
- `run.tools` 是记账事件，不进模型历史；消费者（重放条目、导出脱敏、上下文用量、桌面会话检视、轨迹插件）
  对同一 `runId` 多一条都不出错（上下文用量本来就取最后一条）。
- 系统提示词每次运行装配一次（`recordPrompt`），投影里 `system` 槽后来者顶替。

## 3. 数据流

```
manifest declares.deferred ──parse(contract)──► ToposPluginManifest.declares.deferred
        │
        ▼ plugin-runtime: deferredToolGroupsOfSnapshot(snapshot, enabledIds)
AgentConfig.deferredToolGroups: DeferredToolGroup[]   （两个组合根各接一次，随 ...base 下传）
        │
        ▼ core createAgent（白名单裁剪之后）
planDeferral(最终工具表, 组, 是否白名单运行)  →  激活组 + 延迟工具名
        ├─ 可执行全集 += load_capability（审批 / 卡片 / 类别快照照旧）
        ├─ recordPrompt：激活组的节剔出系统提示词，按同一份装配上下文渲染留存；核心索引节一组一行
        ├─ 会话级已展开集合：从投影后的模型历史推导
        ├─ recordRunTools：只记已广告的工具（首条）
        └─ runLoop：toolDeferral（初始广告集合、展开判定、未展开拒绝语）
                  │
     step N：模型调 load_capability{names:[…]}
                  │ tool.result.output = 节正文 + 「可用工具：…」
                  ▼ step.ts（分流之后）
     广告集合 ∪= 组工具 → 重算 toolSchemas（新工具追加在末尾）
     → log.append(run.tools{全量, expandedBy: callId}) → model.cache?.rebase()
                  ▼
     step N+1：工具表含组内完整 JSON Schema
```

## 4. manifest（`@topos/plugin-contract`）

```jsonc
"declares": {
  "deferred": [
    {
      "id": "<组名>",            // ^[a-z][a-z0-9-]{0,31}$，插件内唯一；load_capability 的入参用它
      "title": "<标题>",          // 可选，缺省取 capability.title
      "summary": "<一句话>",      // 必填，进索引行
      "tools": ["<工具 id>", …],  // 非空、去重、⊆ declares.tools[].id；一件工具至多属于一组
      "prompts": ["<节 id>", …]   // 节 id（md frontmatter 的 id），可为空数组
    }
  ]
}
```

协议门槛 **1.10**（1.8 为 `storage` / `internalTerms`，1.9 已被 `brandIcons` 占用）。

## 5. 平台原语（`@topos/core`）

### 5.1 组与激活

`DeferredToolGroup = { key, title, summary, owner, toolNames, sectionIds }`，纯数据、与来源无关。

激活判据只有一条：**该组在本次运行最终工具表里至少还有一件工具**（按 `tool.owner === group.owner` 且名字在
`toolNames` 里）。零工具即不激活，连索引行都不出现——「已选团队即不装管理面」这类条件由插件不贡献工具自动成立，
延迟机制不读任何插件标志。

组名在一次装配内必须唯一，冲突即拒（`DEFERRED_GROUP_KEY_CONFLICT`）；plugin-runtime 汇总时先拒一次，
core 收到的配置再校验一次（`AgentConfig` 是公开配置面，来源不止一处）。

### 5.2 节

- `PromptSection.owner`：目录加载时对插件来源的节盖上 `origin.plugin`；代码注册的插件节同理。
- 激活组引用的节从系统提示词装配面剔出，**用与系统提示词同一份标志与变量**渲染，`when` 为假的不渲染、不送达。
- **D7 裁决（fail-closed）**：组里引用的节 id 在该插件自己的提示词目录中根本不存在 → 装配当场报错
  （`DEFERRED_SECTION_NOT_FOUND`）。区分：「节存在但 `when` 为假」是正常状态，只是这一节不送达。

### 5.3 平台工具 `load_capability`

- 入参 `{ names: string[] }`，`items.enum` = 激活组的组名（保住约束解码），`minItems: 1`。
- 描述一句：加载索引里列出的能力；加载后其工具从下一步起可用，使用说明随结果返回。
- `kind: 'other'`；`security.effect: 'read'`（不出审批卡）。
- 卡片：`uiPresentation = { title: '加载能力', icon: 'package-open', tone: 'slate' }`，**不配 `summary`**（D4）。
- 输出：每组 `## <标题>` + 渲染好的节正文 + `可用工具：<名字表>`；已加载过的组只说已加载，不重复广告。
- 未展开即调用延迟工具：不执行，结果 `invalid-input`（不计失败预算），措辞指明先用 `load_capability` 加载哪一组。

### 5.4 循环

- `LoopRunOptions.toolDeferral = { advertised, advertise(outcome), refusal(name) }`，缺省即全部广告，
  行为与今天逐字相同。
- 派发只交已广告的工具；在全集里但未广告的名字走专门拒绝语。
- 分流之后（结果已落日志）：本步每个使广告集合变大的结局 → 重算 `toolSchemas`（新增的追加在末尾）→
  追加一条全量 `run.tools`（`expandedBy` = 触发展开的 `callId`）。本步有任何展开 → `model.cache?.rebase()`。
- 写入顺序因此是：展开调用的 `tool.result` → 新 `run.tools` → 下一步的 `assistant.message`。

### 5.5 核心索引节

`prompts/45-deferred-capabilities.md`，`when: deferredCapabilities`，正文一句机制说明 + `{{deferredCapabilityIndex}}`
（一组一行：`- <标题>（<组名>）：<摘要>`）。标志与变量进入核心闭集（`PROMPT_FLAG_NAMES` / `PROMPT_VAR_NAMES`），
由 `recordPrompt` 从激活组算出；零激活组时标志为假、变量为空串。

**order 取 45 的理由（D5）**：必须避开插件区间 [50, 89]；它要排在安全约束（40）与运行模式（41）之后——
索引说的是「还有哪些能力可以加载」，读者应先读完边界；它又应紧挨插件区间之前，因为它替代的正是本该出现在
那一段里的内容。9x 留给语言一类收尾节，那一档的语义是「最后说」，不是「还有什么」。

### 5.6 会话级展开状态（D2）

新运行开始时，从**投影后的模型历史**推导已展开集合（纯函数 `expandedGroupsOf(messages, activeKeys)`）：
历史里存在 `load_capability` 的 `tool_use` 且有配对的非错误 `tool_result`，并且该组本次仍激活 → 该组从第一步起
即广告（节正文已在历史里，不再送达）。压缩把那条结果摘掉 → 投影里没有它 → 自动回到未展开。

### 5.7 事件与协议

- 不新增事件类型。`RunToolsEvent.expandedBy?: string`；同一 `runId` 可多条，后者自下一步起生效。
- 重建规则：**某一步发出的工具表 = 该步 `assistant.message` 之前最近的一条 `run.tools`**（核心循环在一个会话日志里
  串行写入，一次运行的首条 `run.tools` 先于它的第一条 `assistant.message`）。纯函数 `toolTableAt(records, seq)`。
- 会话 / 线上协议次版本 1 → 2；老端把第二条 `run.tools` 当作又一份清单，符合「老端忽略即可」。
- 导出脱敏登记 `expandedBy: 'scalar'`。

## 6. 主代理裁决（2026-10-17）与理由

| 编号 | 裁决                                                                                               | 理由                                                                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1   | `declares.deferred` 组数组，门槛 1.10                                                              | 唯一能表达「只延迟团队管理面、不延迟黑板与团长 / 成员节」的形态；整插件布尔做不到                                                                                                                                          |
| D2   | 会话级，从投影后的模型历史推导；压缩后自动回到未展开；纯函数并有重放用例                           | 跨运行保住同一张扩展后的表，恢复前缀命中；历史里的旧调用不会指向一件当前未广告的工具；推导只读投影，可重放                                                                                                                 |
| D3   | 有 `expert.toolNames` 白名单的运行不延迟                                                           | 白名单本来就窄，延迟只多一步与一次缓存失效；白名单点名了延迟工具即专家明确要它                                                                                                                                             |
| D4   | 展开工具卡片不配 `summary`，只显示标题，标题不含内部标识；组名仍用插件取的短词                     | 卡片摘要会把组名这种内部标识吐给用户（`rules/user-facing-copy.md`）；不配摘要最简且不外露；组名用短词是为了日志稳定、不随显示名改字而变                                                                                    |
| D5   | 系统提示词里一个核心节；order 避开 [50, 89]                                                        | 用户原话即「系统提示词里一行索引」；order 理由见 §5.5                                                                                                                                                                      |
| D6   | R1：展开后显式 `model.cache?.rebase()`，用例钉住不抛 `MODEL_CACHE_PREFIX_MUTATED`；R4 记入已知口子 | 守卫的既定哲学是「合法的前部变更必须是一行显式代码」，与历史裁剪、自动压缩同一个口子；`rebases` 计数进遥测，频繁展开会被看见。R2（工具表移出守卫）会让守卫看不住运行中途偷改工具表；R3（展开即关守卫）整次运行失去缓存计划 |
| D7   | **fail-closed**：组引用了不存在的节 id 即报错；「节存在但 `when` 为假」正常不送达                  | 静默忽略会让一次拼错永远无声；`when` 为假是运行状态，不存在是配置错误，二者必须分开                                                                                                                                        |
| —    | MCP 网关本次不迁                                                                                   | 粒度不同（组是用户配置的服务器，运行期动态），且迁移要另处理服务器级审批、白名单别名收窄、`describe` 只读放行三处语义                                                                                                      |
| —    | 零界面改动                                                                                         | 卡片走既有回执通道；会话检视多一行件数仍成立                                                                                                                                                                               |

关于 D7 的并行分支：`fix/prompt-copy-discipline` 会删除或压缩定时任务那一节。本 change 按 main 上的现状声明
（定时任务组 `prompts: ["automation"]`）；**谁后合并，谁在 rebase 时对齐该组的 `prompts`**——若那一节被删，
fail-closed 会在装配处当场报错，不会静默。同一分支还会给流程加「0 份不装节」的动态标志并改写多份节的文风，
本 change 不改这些节的正文。

## 7. 与派生运行的交互

- 有白名单的运行不延迟（D3），所有组按今天的方式装。
- 无白名单的派生运行照常延迟；它的会话日志是新的，展开状态不从父运行继承。
- `load_capability` 在白名单裁剪之后追加，不会被白名单裁掉，也不出现在白名单校验词表里。
- 系统提示词由宿主自己写（`systemPrompt: false`）的运行不延迟：没有索引行，模型无从知道有什么可以加载。

## 8. 前缀缓存

仓里唯一的生产传输层是 OpenAI Chat Completions 形状，请求体不带任何缓存字段，缓存由端点对稳定前缀自动施加。
工具定义在端点内部渲染到哪个位置本仓无法验证；按常见实现推断，任何工具表变化都会让其后的前缀失效。
因此每次展开约等于一次全前缀未命中 + 一步额外请求；会话级保留展开状态让下一次运行从同一张扩展后的表起步。

## 9. 已知口子

- **R4 未做**：`rebase()` 清空整条基线，展开那一步不再校验「只有工具表变了、历史仍是追加」。更严的
  `rebaseTools()` 要改 `CacheBaseline` 接口与 `ModelClient.cache` 转出面，留作后续加固。
- **MCP 网关未迁**：仍是 `describe` / `call` 两动作网关，丢约束解码。迁移路径：运行贡献追加组（每台延迟服务器一组），
  另处理服务器级审批、白名单别名收窄、`describe` 只读放行。
- **展开不跨会话、不跨派生运行继承**：子代理的新会话里需要重新加载。
- **每次展开一次前缀未命中**：端点侧无法避免（§8）。
- **定时任务节与并行分支的对齐**（§6 末段）。
- **`toolTableAt` 的重建规则依赖「同一会话日志里核心循环串行写入」**：核心 `assistant.message` 不带 `runId`；
  若将来一个会话日志里并发跑两个核心循环，规则需要升级为按运行标识关联。

## 10. 与诊断文件的差异（复核记录）

见 tasks.md「实现与诊断的差异」。
