# 任务

## 1. 契约与汇总

- [x] 1.1 `@topos/plugin-contract`：`declares.deferred` 解析（组名语法、插件内唯一、`tools` 非空去重且 ⊆
      `declares.tools`、一件工具至多一组、未知键拒收）+ 协议门槛 1.10
      （`test/deferred-declaration.test.ts` 7 条）
- [x] 1.2 `@topos/plugin-runtime`：`deferredToolGroupsOfSnapshot`（按启用集合、插件 id 码点序、跨插件组名冲突即拒）
      （`test/deferred-tool-groups.test.ts` 3 条）

## 2. core 原语

- [x] 2.1 `PromptSection.owner`：目录加载与代码注册的插件节盖上所有者（`test/prompt/watch.test.ts` +1）
- [x] 2.2 `activeDeferredGroups`：激活判据（最终工具表 + 所有者）、白名单运行不延迟、组名冲突
      （`test/composition/deferred-groups.test.ts`）
- [x] 2.3 核心索引节 `45-deferred-capabilities.md` + 闭集标志 `deferredCapabilities` / 变量
      `deferredCapabilityIndex`；延迟节剔出系统提示词、同上下文渲染；节 id 不存在时的处置见 §5（D7 已修订为退回常驻）
- [x] 2.4 `load_capability` 工具（入参 enum、`effect: read`、卡片只有标题、已加载 / 未知组名）
- [x] 2.5 循环：广告子集、未展开拒绝（`invalid-input`，不计预算）、展开后全量 `run.tools`（`expandedBy`）+
      `cache.rebase()`（`test/composition/deferred-expansion.test.ts` 7 条，真缓存守卫）
- [x] 2.6 会话级展开状态推导（D2）：纯函数重放 + 三次运行端到端，含压缩后回到未展开
      （`test/composition/deferred-session.test.ts` 3 条）
- [x] 2.7 `toolTableAt` 重建纯函数（`test/observability/tool-table.test.ts`：逐步比对传输层实收）；
      协议次版本 2（`test/protocol/increments.test.ts`）；导出脱敏登记 `expandedBy`
      （`topos-cli/test/report/redact.test.ts` +1）

## 3. Wire

- [x] 3.1 桌面组合根 `pluginWiringOf` 接 `deferredToolGroups`（`topos-host/test/deferred-capability-wiring.test.ts`）
- [x] 3.2 命令行组合根 `pluginWiringOf` 接 `deferredToolGroups`（`topos-cli/test/commands/deferred-capability-wiring.test.ts`）
- [x] 3.3 五个插件声明 `deferred`、协议升 1.10（外部 Agent 的清单版本断言随之改为 1.10）
- [x] 3.4 验收：`test/package/deferred-capabilities-contract.test.ts`（五个插件声明了组、节 id 存在、团队只延迟管理面）；
      `test/host/deferred-capabilities-wire.test.ts`（真插件：首步无组内工具、索引在、延迟节不在；加载后完整定义；
      选了团队后无管理面索引行）
- [x] 3.5 既有验收用例随行为变化改写：凡第一步直接调延迟组工具或断言「首个请求里有组内工具 / 系统提示词里有那一节」的，
      改为先加载、再断言加载之后的那一步（详见「实现与诊断的差异」第 9 条）

## 4. 变异检验（逐字节还原，`shasum` 前后一致）

- [x] 4.1 去掉 `rebase()` → `deferred-expansion` 红 5 条
- [x] 4.2 派发交全集而非已广告子集 → `deferred-expansion` 红 1 条（未展开即调用）
- [x] 4.3 激活不看最终工具表（零工具组也激活）→ `deferred-groups` 红 2 条
- [x] 4.4 D7 校验置空 → `deferred-groups` 红 1 条（fail-closed 初版；修订后的判据见 §5.9）
- [x] 4.5 去掉会话级恢复 → `deferred-session` 红 1 条
- [x] 4.6 两个组合根各删一行接线 → 桌面 Wire 红 1 条、命令行 Wire 红 1 条

## 5. 审查后修订（2026-10-17）

- [x] 5.1 **D7 修订：退回常驻 + 留痕，不让运行失败**。plugin-runtime `resolveDeferredToolGroups`（原
      `deferredToolGroupsOfSnapshot`）返回 `{ groups, fallbacks }`：节 id 不在插件登记的提示词目录里、跨插件组名冲突
      （各方都退）即退回；core `planDeferral` 防御组名冲突与同名加载工具，`demoteMissingSections` 防御「提示词目录被平台剔除」；
      全部经 `session.notice`（`topos.deferred.fallback`）留痕。删除 `DEFERRED_GROUP_KEY_CONFLICT` /
      `DEFERRED_SECTION_NOT_FOUND` 两个组合错误码。用例：runtime 4 条、core `deferred-groups` 5 条、桌面 Wire +1
      （写错节 id 的中性插件：运行照常、工具常驻、日志一条留痕）
- [x] 5.2 保留名：契约拒收工具 id `load_capability`（`RESERVED_TOOL_NAMES`，只拒这一份清单），core 遇同名退回常驻
- [x] 5.3 D2 恢复顺序：恢复的组内工具按上一张 `run.tools` 的顺序排在表尾；`createRunState` 与首条 `run.tools`
      都改为按广告顺序（原先按全集顺序，顺序信息在这两处丢了）。用例断言新运行首步表与上一次最后一步表逐项相同
- [x] 5.4 补测试：`systemPrompt: false` 不延迟；`maxToolFailures: 1` 下未展开调用不计预算；叫停的一步不展开；
      无白名单的派生运行（只带专家正文）照常延迟
- [x] 5.5 装配矩阵：新增「首步工具表 × 留在系统提示词里的节」判据；索引行改用产线 `deferredCapabilityIndexOf`
- [x] 5.6 「已加载」以循环广告集合为准；`substitute` 替换加载结果时不广告（理由见 design §5.3）
- [x] 5.7 D2 推导：历史里有组内工具的 `tool_use` 即算已展开（即使加载结果已被压缩摘掉）
- [x] 5.8 重放条目 `run-tools` 带出 `expandedBy`（类型、校验、字段表同步）
- [x] 5.9 变异检验（逐字节还原，sha1 前后一致）：

| 变异                                        | 结果                                                    |
| ------------------------------------------- | ------------------------------------------------------- |
| 契约不拒保留名                              | contract 红 1                                           |
| runtime 组名冲突不退                        | runtime 红 1                                            |
| runtime 不查节存在                          | runtime 红 1                                            |
| core 组名冲突不退                           | `deferred-groups` 红 1                                  |
| core 同名加载工具不退                       | `deferred-groups` 红 1                                  |
| core 缺节不降级                             | `deferred-groups` 红 1                                  |
| 退回不留痕                                  | `deferred-groups` 红 4                                  |
| `systemPrompt: false` 仍延迟                | `deferred-groups` 红 1                                  |
| 未展开拒绝计入预算（码改 `command-failed`） | `deferred-expansion` 红 2                               |
| 叫停的一步仍展开                            | `deferred-expansion` 红 1                               |
| 替换结果也广告                              | `deferred-expansion` 红 1                               |
| 执行时就记已加载                            | `deferred-expansion` 红 1                               |
| 恢复不按上一张表排序                        | `deferred-session` 红 1                                 |
| 不认组内工具调用                            | `deferred-session` 红 1                                 |
| 重放不带 `expandedBy`                       | `replay` 红 1                                           |
| 有专家正文就不延迟                          | `deferred-groups` 红 1                                  |
| 桌面根不递退回原因                          | 桌面 Wire 红 1                                          |
| 数据变异：核心节提到一件延迟工具            | 装配矩阵红 4（两档发行目录 × 既有工具判据与新首步判据） |

## 6. 第二轮审查修订（2026-10-17）

- [x] 6.1 D2 判据 2 只认配对结果不是错误的组内工具调用；「在表上」与「说明在历史里」拆成两个状态
      （`RestoredExpansions = { advertised, documented }`）。只靠组内调用恢复的组再加载仍送达正文。
      用例：被拒调用不算展开（纯函数）；压缩摘掉加载结果、保留成功的组内调用 → 下一次运行在表上、再加载拿到正文（端到端）
- [x] 6.2 退回留痕改走首条 `run.tools` 的 `deferredFallbacks`（记账事件，不进对话流），不再写 `session.notice`；
      同一会话同组同原因只记一次；只对组内工具在本次最终表上的组记；不延迟的运行不记；组合根层改为交整组
      （`deferredToolGroupRejections`），在场判定统一在 core；派生运行经 `projectDerivedRunConfig` 时摘掉，不照抄。
      导出脱敏、重放条目、重放校验同步登记。没有改 app
- [x] 6.3 「节在本次装配里不存在」用例断言加载工具入参枚举只剩仍激活的组
- [x] 6.4 runtime 删掉读盘的节存在性检查（core `demoteMissingSections` 已覆盖，判据只留一处），只做撞名
- [x] 6.5 runtime 用例断言契约 `RESERVED_TOOL_NAMES` 含 core 的 `LOAD_CAPABILITY_TOOL_NAME`
- [x] 6.6 `expandedBy` 指向被替换调用、后置拦截器改写结果仍广告，记入 design §9
- [x] 6.7 派生运行用例改走真实派生注册点 `projectDerivedRunConfig`，并补反向用例（带白名单不延迟、不留痕）
- [x] 6.8 变异检验（逐字节还原，sha1 前后一致）：

| 变异                     | 结果                    |
| ------------------------ | ----------------------- |
| 被拒的组内调用也算展开   | `deferred-session` 红 1 |
| 在表上即视为说明已在历史 | `deferred-session` 红 1 |
| 入参枚举构造时只算一次   | `deferred-groups` 红 1  |
| 留痕不去重               | `deferred-session` 红 1 |
| 不在场的退回也留痕       | `deferred-groups` 红 1  |
| 派生运行照抄退回         | `deferred-groups` 红 1  |
| 不延迟的运行也记退回     | `deferred-groups` 红 1  |
| 契约保留名与 core 不一致 | runtime 红 1            |

§5.9 里「runtime 不查节存在」「退回不留痕」两行对应的实现已随 6.2 / 6.4 改写，以本节为准。

## 已知口子

见 design §9。

## 实现与诊断的差异

1. **展开判定要拿到这次调用的入参**：诊断写的是 `toolAdvertiser(outcome)`。只给结局时，同一步里两次加载各自
   展开了什么分不清（执行顺序不等于调用顺序，首个结局会被记成展开了全部），用例「同一步展开两组」当场红过。
   改为 `LoopToolDeferral.advertise(outcome, input)`，入参取自本步 `assistant.message` 的工具调用。
2. **循环选项合成一个对象** `toolDeferral = { advertised, advertise, refusal }`，不是两个散字段；拒绝语经派发选项
   `unavailable` 交给 `pipeline.ts`，与未知工具同属「调用不合法」。
3. **系统提示词由宿主自己写（`systemPrompt: false`）的运行不延迟**：没有索引行，模型无从知道能加载什么。诊断未涉及。
4. **D7 的校验位置**（初版，已被 §5.1 的修订取代：现在是退回常驻 + 留痕，校验主要在 plugin-runtime）：
   初版 core 在装配系统提示词时对**全部**配置的组校验（不只激活的那几组）；另在验收包对随仓插件做静态校验。
   这条 fail-closed 在验收里抓到一处既有夹具缺陷：命令行外部委派用例开工作区时没给插件贡献表（产线上两者是同一份），
   插件提示词目录因此不在工作区里——从前是那一节静默缺席，现在装配报错。已修夹具。
5. **索引节 order 取 45**（理由见 design §5.5）。
6. **团队管理面组的标题**取「组建团队」：团队插件的能力标题是整块能力的名字，不适合指管理面这一小组。
7. **加载工具入参 schema 不带 `additionalProperties`**：core 的 `ToolInputSchema` 类型没有这个字段。
8. **装配矩阵不另开一轴**：延迟与否由「有没有白名单」决定，而白名单已编码在角色模型里（成员不延迟，其余延迟），
   延迟格里剔出的节按「全部已加载」那一刻接在系统提示词后面检查。
9. **改写的既有验收用例**（行为本身变了，不是放宽断言）：`host/app-theme-wire`、`host/automation-tools-wire`、
   `host/capabilities`（管理面）、`host/capability-wire`（外部 Agent、定时任务那一节）、`host/team-start-next-run`、
   `host/team-presentation-wire`、`host/wiki-wire`、`host/image-wire`（知识库收图）、`host/external-delegation` 与
   两份外部委派夹具、`cli/automation-wiring`、`cli/wiki-wire`、`cli/external-delegation`、`prompt/assembly-matrix`。
   共同改法：第一步先 `load_capability`，「工具在表上」断言加载之后的那一步，「那一节在」断言加载结果，
   并补一条「加载之前系统提示词里没有那一节」。
10. 诊断 10.1 第 4 条（`run-model-record.test.ts` 改取最后一条）未改：那条用例只跑无展开的运行，首条即唯一一条，
    仍是对的；按步取的规则由 `toolTableAt` 的用例钉住。
11. 诊断里的行号复核：`state.ts:36 / 114-118`、`step.ts:527 / 692-702`、`pipeline.ts:546-547 / 652`、
    `manifest.ts:57-91 / 146-178`、`run-wiring.ts:399-495`、`runtime-plugin-wiring.ts:126-206` 与现状一致。
