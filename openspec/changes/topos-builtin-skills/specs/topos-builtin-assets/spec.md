## Purpose

包自带技能是开箱即用的闭集。工作区 / 用户目录里用户自己装的不受本能力约束。

## ADDED Requirements

### Requirement: 内置技能闭集

全新工作区的包自带技能清单 MUST 恰好为以下五名（排序无关）：`research`、`grill-me`、`plain-writing`、`fireworks-tech-graph`、`ppt-master`。MUST NOT 再内置 `tmux`、`test-driven`、`skill-vetting`、`skill-authoring`、`recon`、`handoff`、`diagnosis`、`reviewing`、`fact-check`、`drafting`、`decomposition`。用户或工作区目录中的同名技能 SHALL 仍按既有覆盖规则可见。

#### Scenario: 空工作区只有五份

- **WHEN** 列出一个没有任何工作区/用户技能的工作区的技能来源
- **THEN** 名字集合恰好是那五个

#### Scenario: 用户自己装的 reviewing 仍在

- **GIVEN** 用户目录里有一份名为 `reviewing` 的技能
- **WHEN** 列出技能
- **THEN** 清单含 `reviewing`，AND 它盖过（而不是合并）任何已不存在的内置同名项

### Requirement: 预制 ppt-master

包 MUST 自带 `ppt-master`，使其可按名 `load`，且 `dirOf` 指向含 `scripts/` 的目录。副本 MUST 含 `SKILL.md`、`LICENSE`、`scripts/`、`workflows/`、`references/`、`templates/`、`requirements.txt`。MUST NOT 含赞助商页、`.env.example`、仓库级 viewer / examples。`SKILL.md` 的 `description` MUST 为单行。裁剪后在技能根运行 `python3 scripts/attribution_guard.py` MUST 退出码 0（环境有 python3 时）。core MUST NOT 把该技能的 Python 包装进 npm。

#### Scenario: 按名可加载且有脚本目录

- **WHEN** 对内置技能源 `load('ppt-master')` 并询问 `dirOf`
- **THEN** 正文非空，AND 目录下存在 `scripts/` 且其中有文件

#### Scenario: attribution_guard 仍过

- **GIVEN** 环境能执行 `python3`
- **WHEN** 在 `ppt-master` 技能根运行 `scripts/attribution_guard.py`
- **THEN** 进程退出码为 0

### Requirement: 领域词豁免仅限 ppt-master 路径

内置资产的领域词表 MUST 仍含 `nslide` 以及 ppt 相关词。`nslide` MUST 在全部内置资产中禁止。其余 ppt 词 MUST 仅允许出现在 `assets/skills/ppt-master/` 下。MUST NOT 通过删除词表条目来放行。

#### Scenario: ppt-master 里的 ppt 词不触发跳闸

- **WHEN** 审计 `assets/skills/ppt-master/` 下含 `pptx` / `slide` 的正文
- **THEN** 这些词不记为违规

#### Scenario: nslide 在 ppt-master 里仍违规

- **WHEN** 审计路径落在 `ppt-master` 且正文含 `nslide`
- **THEN** 记为违规

#### Scenario: 其它技能写 pptx 仍违规

- **WHEN** 审计 `assets/skills/research/` 且正文含 `pptx`
- **THEN** 记为违规

### Requirement: 团章技能名必须存在

每个内置团队解析 MUST 仍成功。若团章声明 `skills`，其中每个名字 MUST 出现在内置技能清单里。MUST NOT 删除 `research-brief`、`review-board`、`bug-hunt` 三个团队。

#### Scenario: 没有幽灵技能

- **WHEN** 解析全部内置团队配置
- **THEN** 任一 `skills` 条目都能在内置技能 `list()` 里找到

### Requirement: 内置资产必填显示字段

每个内置技能的 frontmatter MUST 含合法 `icon` 与属于 tone 闭集的 `tone`。每个内置专家配置 MUST 含非空 `label`、合法 `icon`、属于闭集的 `tone`。icon MUST 为 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。core MUST NOT 校验其是否为某个 Lucide 图标名。

#### Scenario: 五份技能都能抠出 icon

- **WHEN** 对每个内置技能正文运行 `assetMetaOf`
- **THEN** `icon` 与 `tone` 均有值且格式合法

#### Scenario: 八份专家 parse 得出显示字段

- **WHEN** `parseExpertConfig` 每个内置专家
- **THEN** `label` / `icon` / `tone` 均有值
