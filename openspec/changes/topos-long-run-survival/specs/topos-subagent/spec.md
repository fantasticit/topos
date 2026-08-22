## Purpose

子代理的产出不因为撞上模型输出上限而被当成失败；长结论有一条不经过模型输出通道的落盘路径；派出去之前看得见那个专家能干什么。

## ADDED Requirements

### Requirement: 截断不等于失败

子代理运行以 `truncated` 收场时，若它交出了非空结论，报告 MUST 记成成功，MUST NOT 记成 `failed`。

报告 MUST 同时说明这份结论**被截断了**——父代理要知道它是半截的，才谈得上决定要不要追问或改派。既不许当作完整结论，也不许当作没发生过。

`truncated` 且结论为空时 SHALL 照旧记成失败：那时确实什么都没拿到。

#### Scenario: 读完全书但输出撞上限

- **GIVEN** 一个子代理产出了详实结论，运行以 `truncated` 收场
- **WHEN** 它收场
- **THEN** 报告状态是成功，AND 结论原样带回，AND 报告里说得出它被截断

#### Scenario: 截断且什么都没产出

- **GIVEN** 运行以 `truncated` 收场且结论为空
- **THEN** 报告状态是失败

### Requirement: 长结论由运行时落盘，报告带定位符

子代理的结论超过阈值时，MUST 由**运行时**把完整结论落进 blob 并在报告里带上 `locator`；父代理据它回读。

落盘 MUST NOT 经由子代理自己的写工具——只读专家的沙箱模式一个字都不改。

报告里的 `summary` SHALL 保留一段可直接阅读的摘要：一个只有定位符、没有任何内容的报告，等于逼父代理为每一次派活都多跑一次回读。

#### Scenario: 只读专家产出超过阈值

- **GIVEN** 一个 `read-only` 专家交出了超过阈值的结论
- **WHEN** 它收场
- **THEN** 完整结论落进 blob，AND 报告带 `locator`，AND 该专家的沙箱模式仍是 `read-only`

#### Scenario: 结论不超阈

- **GIVEN** 结论在阈值之内
- **THEN** 报告不带 `locator`，AND 结论原样在 `summary` 里

### Requirement: 专家清单披露沙箱模式与工具

派子代理前给模型看的专家清单，每一项 MUST 带上该专家的沙箱模式与工具名。

理由是可判定的：派一个 `read-only` 专家去"读完然后写个文件"，后半句从一开始就不可能完成，而模型在清单里看不出这件事。

#### Scenario: 只读专家在清单里认得出来

- **GIVEN** 工作区里有一个 `mode: read-only`、工具为 `Read` / `Glob` / `Grep` / `Bash` 的专家
- **WHEN** 模型读到专家清单
- **THEN** 那一行说得出它是只读的，AND 说得出它有哪几件工具
