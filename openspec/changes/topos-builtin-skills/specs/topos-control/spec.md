## Purpose

控制面列出技能与专家时，界面要拿得到显示身份，而不能只有标识符。本 change 只给 list 结果加可选字段，不新增方法、不抬协议次版本。

## MODIFIED Requirements

### Requirement: 技能、专家与工作流是工作区资产

（修正 `topos-desktop-client`：list 不止名字。）`skill.list` 与 `expert.list` 的每一条 MUST 为 `{ name, description?, icon?, tone?, label? }`。某一份正文读不出来时 MUST 仍列出其 `name`。抠不出合法 icon / tone / label 时 MUST 省略该字段，MUST NOT 把该条从清单里拿掉。无 frontmatter 的手写技能 MUST 可以只有 `name`。本字段扩展 MUST NOT 占用 agent 协议 `seq`，MUST NOT 要求抬协议次版本。

清单字段 MUST 由 `assetMetaOf` 从正文抠出，与模型侧 `describeAsset` 同源：JSON 走对象字段，markdown 走 frontmatter 同行键。MUST NOT 在 host 另写一套抠法。

#### Scenario: 内置 ppt-master 带 icon

- **WHEN** 对空工作区调用 `skill.list`
- **THEN** 名为 `ppt-master` 的条目含 `icon` 为 `presentation`

#### Scenario: 手写技能没有 meta 仍列出

- **GIVEN** 用户目录一份无 frontmatter 的 `SKILL.md`
- **WHEN** `skill.list`
- **THEN** 该名字在清单中，AND 该条没有 `icon` / `description`

#### Scenario: 内置专家带 label

- **WHEN** `expert.list`
- **THEN** 名为 `researcher` 的条目含非空 `label` 与 `icon`
