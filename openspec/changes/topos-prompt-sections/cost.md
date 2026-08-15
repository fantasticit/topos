# 提示词分节成本

关闭可选能力：1082 字符；节：identity, loop, tools, errors, safety, language
开启全部能力：2142 字符；节：identity, loop, tools, errors, work, approval, skills, workflow, artifacts, subagent, context, safety, language

| order | id        | 字符 |
| ----: | --------- | ---: |
|     0 | identity  |   96 |
|    10 | loop      |   84 |
|    20 | tools     |  242 |
|    22 | errors    |  179 |
|    24 | work      |  226 |
|    26 | approval  |  116 |
|    28 | skills    |  104 |
|    30 | workflow  |  140 |
|    32 | artifacts |  207 |
|    34 | subagent  |  134 |
|    36 | context   |  119 |
|    40 | safety    |  324 |
|    90 | language  |  147 |

节与节之间的分隔 `\n\n` 不计入上表单节列，因此「全关」装配 1082 = 恒启用六节之和 1072 + 5 处分隔。

`createAgent` 缺省（技能开、产物开、工作项/审批/流程/子代理/压缩关）会多出 skills + artifacts。

## 相对 eval 基线（只报成本，不声称质量）

`eval:test`（68 条，不碰端点）本轮全绿。

**没有重跑** `eval/` 那套 128 次真端点四臂对照——那是一次独立的花钱测量，本阶段装配证据已经落在上表与 `topos.prompt.chars`。任务集仍在天花板以下：128 次里 123 条四臂全绿，它分辨不出质量，重跑也回答不了「加节有没有让模型更对」。

基线（`eval/baseline.md`，2026-08-14）入 token 中位数：topos/default **747**，claude-sdk/default **20059**。系统提示词从三节扩到按能力付费之后，Topos 一侧的入 token 会涨（全开比全关大约 +1060 字符），数量级仍远低于对照 harness。这不是一次评测结论，只是把将要花出去的钱摊开。
