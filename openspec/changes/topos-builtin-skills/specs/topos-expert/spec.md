## Purpose

专家是工具面 / 提示词分节 / 模型档位 / 文件效果模式的命名组合。本 change 只给配置增加可选的显示字段，不改变实例化语义。

## ADDED Requirements

### Requirement: 专家配置的可选显示字段

`parseExpertConfig` SHALL 识别可选字段 `label`、`icon`、`tone`。三者缺席 MUST 仍解析成功。`icon` 若出现 MUST 匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，否则 MUST 以 `expert-invalid` 失败。`tone` 若出现 MUST 属于闭集 `slate / blue / violet / teal / amber / green / rose / cyan / indigo`，否则 MUST 以 `expert-unknown-capability` 失败。`label` 若出现 MUST 为非空字符串，否则 MUST 以 `expert-invalid` 失败。解析结果 MUST NOT 把显示字段写进 `ResolvedExpert`。

#### Scenario: 三项都写了则读得出

- **GIVEN** 一份含 `label` / `icon` / `tone` 的合法专家 JSON
- **WHEN** `parseExpertConfig`
- **THEN** 配置对象带有这三项，AND 工具面与模式字段与今天一致

#### Scenario: 非法 icon 格式

- **WHEN** `icon` 为 `Telescope` 或含下划线
- **THEN** 抛出 `expert-invalid`，AND 不产出配置

#### Scenario: 未知 tone

- **WHEN** `tone` 为闭集之外的字符串
- **THEN** 抛出 `expert-unknown-capability`

#### Scenario: 缺显示字段仍能实例化

- **GIVEN** 一份只有 name / description / tools 的专家 JSON
- **WHEN** 解析并 resolve
- **THEN** 成功，AND `ResolvedExpert` 没有 icon / tone / label 字段
