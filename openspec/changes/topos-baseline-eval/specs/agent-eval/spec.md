## ADDED Requirements

### Requirement: 可重复的 agent 评测任务集

系统 SHALL 提供一份版本受控的黄金任务集，每个用例包含提示词、起始文档状态与一组**客观可判定**的校验项；同一任务集 MUST 能被重复执行并产出可比较的结果。

#### Scenario: 用例只含客观校验项

- **WHEN** 审查 `eval/cases.jsonl` 中任一用例的 `checks`
- **THEN** 每一项都能由程序在不调用 LLM 的前提下判定通过与否（如页数区间、是否存在空页、ops 是否落库、终止原因）

#### Scenario: 重复执行产出可比结果

- **GIVEN** 同一份 `cases.jsonl` 与同一组引擎参数
- **WHEN** 连续执行两次评测
- **THEN** 两次结果文件的字段集合一致，且每例都带 `passed` / `wallMs` / `turns` / token 计数 / `stopReason`

### Requirement: 终止原因必须被记录并参与判定

系统 SHALL 为每次评测运行记录 `stopReason`；因达到最大轮数而结束的运行 MUST NOT 被计为通过，即使其余校验项全部满足。

#### Scenario: 撞上最大轮数不算通过

- **WHEN** 一次运行以「达到最大轮数」终止，但产出的文档恰好满足全部内容校验
- **THEN** 该例的 `passed` 为 false，且结果中 `stopReason` 明确标识为最大轮数终止

#### Scenario: 正常结束记录终止原因

- **WHEN** 一次运行以模型主动结束收尾
- **THEN** 结果中 `stopReason` 标识为正常结束，并参与通过判定

### Requirement: 控制变量的环境一致性断言

评测运行器 SHALL 在启动时断言参与对照的各引擎使用相同的模型端点与模型名；不一致时 MUST 拒绝执行并给出可读原因。

#### Scenario: 端点或模型不一致时拒绝运行

- **WHEN** 配置中任意两条引擎解析出的 baseUrl 或模型名不同
- **THEN** 运行器不发起任何模型调用，退出并说明哪两项不一致

#### Scenario: 一致时正常执行

- **WHEN** 各引擎解析出的 baseUrl 与模型名完全相同
- **THEN** 运行器按用例顺序串行执行

### Requirement: 基线报告

系统 SHALL 产出一份基线报告，记录各引擎在对照两组参数下的指标，并明确回答「对齐推理预算后质量差距是否显著收窄」。

#### Scenario: 报告包含两组对照

- **WHEN** 查阅 `eval/baseline.md`
- **THEN** 报告同时含现状参数组与推理预算对齐组的数字，且标注若因端点能力限制而只做了单侧对齐

#### Scenario: 不利结论同样记录

- **WHEN** 实验结论显示质量差异主要来自推理预算而非 harness 结构
- **THEN** 报告如实记录该结论，并据此要求修订后续 change 中关于自研收益的表述
