# 提示词分节成本

> 2026-10-17 按 `topos-prompt-copy-discipline` 改写后重算。此前的数字是 2026-08 的快照：
> 那时能力节还住在 core 里（order 24–36），之后随 `topos-pluggable-core` 搬进各插件包、
> order 挪到 [50, 89]，旧表已不对应任何一份现存文件，因此整表替换。

## 口径

- 字符数是**节正文**（去掉 frontmatter、首尾空白）的码点数，**未做变量展开**：
  `{{runtimeInventory}}`、`{{skillRoster}}` 一类按占位原文计。装配后的长度另加变量展开与
  节间分隔 `\n\n`。
- 「改写前」取 main @ 3ccaff74e，「改写后」取本次改写的结果。加粗按 `**…**` 计数。
- 计数脚本与门禁同源：`tools/eslint-plugin-topos/prompt-copy-patterns.cjs` 的
  `sectionBodyOf` / `charCountOf` / `boldCountOf`。

## 各节

| order | id                 | 所在包                | when                                 | 改写前 | 改写后 | 加粗   |
| ----: | ------------------ | --------------------- | ------------------------------------ | -----: | -----: | ------ |
|     0 | identity           | core                  | —                                    |    195 |    178 | 1 → 0  |
|     5 | persona            | host                  | —                                    |    203 |    190 | 1 → 0  |
|    10 | loop               | core                  | —                                    |    362 |    319 | 4 → 0  |
|    20 | tools              | core                  | —                                    |    261 |    220 | 6 → 0  |
|    22 | errors             | core                  | —                                    |    193 |    187 | 3 → 0  |
|    29 | workspace          | core                  | —                                    |    147 |    142 | 1 → 0  |
|    40 | safety             | core                  | —                                    |    307 |    266 | 6 → 0  |
|    41 | mode               | core                  | `readOnly`                           |    147 |    140 | 0 → 0  |
|    50 | work               | plugin-work           | `plugin.topos_plugin_work`           |    414 |    412 | 0 → 0  |
|    51 | work-approval      | plugin-work           | `plugin.topos_plugin_work`           |    162 |    165 | 0 → 0  |
|    52 | memory             | plugin-memory         | `memory`                             |    389 |    390 | 0 → 0  |
|    54 | wiki               | plugin-wiki           | `plugin.topos_plugin_wiki`           |   1103 |   1030 | 4 → 0  |
|    56 | skills             | plugin-skill          | `plugin.topos_plugin_skill`          |    373 |    363 | 1 → 0  |
|    58 | automation         | plugin-automation     | `plugin.topos_plugin_automation`     |   1178 |    119 | 0 → 0  |
|    60 | workflow           | plugin-workflow       | `workflowCatalog`                    |    230 |    154 | 0 → 0  |
|    61 | workflow-authoring | plugin-workflow       | `plugin.topos_plugin_workflow`       |      — |     84 | — → 0  |
|    62 | artifacts          | plugin-artifact       | `artifacts`                          |    597 |    596 | 8 → 2  |
|    64 | team-admin         | plugin-team           | `teamAdmin`                          |    669 |    644 | 8 → 0  |
|    66 | subagent           | plugin-subagent       | `plugin.topos_plugin_subagent`       |    640 |    658 | 2 → 0  |
|    67 | subagent-ask       | plugin-subagent       | `subagentAsk`                        |    151 |    163 | 0 → 0  |
|    68 | team-subagent      | plugin-team           | `teamSubagent`                       |    135 |    142 | 0 → 0  |
|    68 | team               | plugin-team           | `teamLeader`                         |   1470 |   1498 | 3 → 0  |
|    69 | team-member        | plugin-team           | `teamMember`                         |    217 |    216 | 1 → 0  |
|    70 | context            | plugin-context        | `compaction`                         |     70 |     73 | 0 → 0  |
|    75 | external-agent     | plugin-external-agent | `plugin.topos_plugin_external_agent` |    324 |    324 | 0 → 0  |
|    90 | language           | core                  | —                                    |    233 |    229 | 2 → 0  |
|       | 合计               |                       |                                      |  10170 |   8902 | 51 → 2 |

- 恒启用的核心与宿主节（identity、persona、loop、tools、errors、workspace、safety、language）：
  改写前 1,901 字符，改写后 1,731 字符。
- `60-workflow` 拆成两节：「先调 `workflow_list`」那一节（154）改挂 `workflowCatalog`，一份流程都没
  登记时不装；写模板的方括号标记规则拆进 `61-workflow-authoring`（84），仍挂插件在场标志——写第一份
  模板时恰好是 0 份。0 份时每轮从 230 降到 84。
- `58-automation` 压到一段，用法以 `automation_create` 的说明为唯一出处；节省下的 1,059 字符里有
  一部分搬进了工具说明，见下。

## 节以外、同样每一轮都发的文字

| 位置                                                                | 改写前 | 改写后 |
| ------------------------------------------------------------------- | -----: | -----: |
| 称呼节正文（`topos-host/src/user-prompt.ts`，不含名字本身的长度差） |    101 |     95 |
| 运行时清单的前言与结语（`agent-env.ts`）                            |    106 |     99 |
| 清单缺席时的那一句（`RUNTIME_INVENTORY_UNKNOWN`）                   |     78 |     69 |
| 定时任务四件工具的描述与 schema（`JSON.stringify(inputSchema)` 计） |  6,897 |  7,573 |

定时任务一侧净变化：节 −1,059、工具 +676，合计每轮少约 380 字符。工具涨出来的部分是从节里搬过去的
三种触发形态示例、`once` 过期日期、一周多天、`prompt` 的全新会话与自检、重名不覆盖、建完告诉用户的
三件事；`automation_update` 与新建侧共用 `trigger` 那一格，示例因此在两件工具里各出现一次。

## 相对 eval 基线（只报成本，不声称质量）

本次只改措辞与一处启用条件，**没有重跑** `eval/` 那套真端点对照。基线（`eval/baseline.md`，
2026-08-14）的结论不受影响：入 token 中位数 topos/default 747，claude-sdk/default 20059。
