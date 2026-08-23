## Purpose

技能与专家在界面上的脸来自资产清单，不是 app 里写死的表。`AgentIcon` 仍是唯一「键 → Lucide」映射。

## ADDED Requirements

### Requirement: 资产身份来自清单

斜杠、加号、技能选择器、资料库资产卡 MUST 用清单条目上的 `icon` / `tone` / `label` 决定身份。MUST NOT 再维护一份与 `assets/experts/*.json` 平行的专家常量表。缺 `icon` 时技能 MUST 为 `puzzle`、专家 MUST 为 `bot`。缺 `tone` MUST 按名字哈希（与既有 `toneOfName` 同口径）。缺 `label` MUST 显示 `name`，MUST NOT 在 app 里编中文名。清单里的 icon 键若 app 不认识，MUST 回落到该类别兜底键，MUST NOT 把 undefined 交给图标组件。

资料库技能卡 MUST 经 `AgentIcon` 渲染，MUST NOT 为技能脸直接渲染 `Puzzle` 组件。插件入口的拼图图标不在本要求范围内。

色调闭集 MUST 与 core 的 `ASSET_TONES` 为同一份（re-export），MUST NOT 两套字面量。

#### Scenario: 清单上的 ppt-master 用 presentation

- **GIVEN** `skill.list` 返回 `{ name: 'ppt-master', icon: 'presentation', tone: 'rose' }`
- **WHEN** 渲染技能选择器或资料库技能卡
- **THEN** 该行使用键 `presentation`，AND 不是 `puzzle`

#### Scenario: 没有 icon 的手写技能

- **GIVEN** 清单条目只有 `name`
- **WHEN** 渲染该技能
- **THEN** 图标键为 `puzzle`

#### Scenario: 无清单时专家只做兜底

- **WHEN** 只给定专家名 `researcher`、没有清单条目
- **THEN** 显示名为 `researcher`，AND 图标键为 `bot`

### Requirement: 转录按当前清单认人

子代理行与成员行只有专家名时，界面 SHALL 用当前工作区的专家清单查找身份。命中 MUST 用该条目的 icon / tone / label。未命中（专家已删、历史会话）MUST 走兜底。MUST NOT 为了图标去改 `subagent.started` 或其它协议事件。

#### Scenario: 清单命中则用资产脸

- **GIVEN** 当前工作区专家清单含 `researcher` 且 `icon` 为 `telescope`
- **WHEN** 转录出现 `kind=subagent` 且名为 `researcher`
- **THEN** 该行图标键为 `telescope`

#### Scenario: 清单未命中不编中文名

- **GIVEN** 专家清单没有 `sre-oncall`
- **WHEN** 转录出现该名的子代理行
- **THEN** 显示名为 `sre-oncall`，AND 图标键为 `bot`
