> 状态：**已同意（2026-08-18）**。未落地。曾误写到 `docs/superpowers/`，已迁回本 change。

## Why

三件事是一条链，不是三个 PR：

1. **core 预制** [hugohe3/ppt-master](https://github.com/hugohe3/ppt-master)（MIT，技能包 `skills/ppt-master`，metadata 4.8.0）。
2. **内置技能只留五份**：`research`、`grill-me`、`plain-writing`、`fireworks-tech-graph`、加上新的 `ppt-master`。其余删掉。
3. **技能 / 专家的图标写在资产里**，app 只做「键 → Lucide」映射。今天专家图标锁在 `packages/topos-app/src/agent-identity.ts` 的 `EXPERTS` 表，技能一律 `puzzle`，资料库技能卡甚至直接 `<Puzzle />`。core 加一份新技能，界面上永远是同一块拼图。

夹具与团章还点着即将删除的技能名（`reviewing`、`diagnosis`、`tmux`……）。团章写幽灵技能，模型会去 `Skill` 一个没有的名字，且今天 `builtin-assets` **不断言**技能存在，这条不会红。

## What Changes

### 内置技能闭集

保留五份。删除整个目录：`tmux`、`test-driven`、`skill-vetting`、`skill-authoring`、`recon`、`handoff`、`diagnosis`、`reviewing`、`fact-check`、`drafting`、`decomposition`。

夹具里用这些名字当「某个内置技能」的，改成闭集里仍在的名字，优先 `research`。用户目录 / 工作区里同名的用户技能**不清**——覆盖规则不变。

### 预制 ppt-master

对照 `fireworks-tech-graph`：目录级副本，不 submodule。收 `SKILL.md` / `LICENSE` / `scripts/` / `workflows/` / `references/` / `templates/` / `requirements.txt`。不收赞助商页、`.env.example`、仓库 README / viewer / examples。

`SKILL.md` 只改两处，不动路线表：加 Topos `SKILL_ROOT` 段；`description` 压成单行（现有 regex 吃不了 `description: >`，fireworks 一起压平，不重写 YAML 解析器）。裁剪后必须仍过 `python3 scripts/attribution_guard.py`。Python 依赖不进 npm。

领域无关跳闸必须改，否则预制立刻红。`nslide` 全仓内置资产仍禁；其余 ppt 词仅允许 `assets/skills/ppt-master/`。

### 三个内置团队仍在，改 skills 名单

| 团队             | 现在                                      | 改成                      |
| ---------------- | ----------------------------------------- | ------------------------- |
| `research-brief` | research, fact-check, drafting, reviewing | `research, plain-writing` |
| `review-board`   | reviewing, fact-check                     | 去掉 `skills` 键          |
| `bug-hunt`       | diagnosis, test-driven, recon             | 去掉 `skills` 键          |

补一条机检：团章 `skills` 里的每个名字必须在内置技能清单里。

### 显示字段外置

技能 frontmatter 可选 `icon` / `tone`；专家 JSON 可选 `label` / `icon` / `tone`。内置资产这些字段必填（专家还必填 label+tone）。core 不认 Lucide，只校验 kebab-case 与 tone 闭集。

`skill.list` / `expert.list` 一条从 `{ name, description? }` 变成加 `icon?` / `tone?` / `label?`。**不抬协议次版本**——控制面可选字段，老端忽略。`asAssets` 继续认纯字符串数组。

抽出 `assetMetaOf(body)`，清单与 host `describedList` 共用。app 删 `EXPERTS` 表，斜杠 / 加号 / 资料库 / 转录走清单身份。转录里只有专家名的行，用当前工作区 `live.experts` 查找；未命中走兜底。不改 `subagent.started`。

## Capabilities

### New Capabilities

- `topos-builtin-assets`：包自带技能闭集、ppt-master 预制、领域词豁免、团章 skills ⊆ 内置技能。

### Modified Capabilities

- `topos-expert`：配置可带可选显示字段 `label` / `icon` / `tone`；非法 icon 与未知 tone 分两个 code。
- `topos-control`：`skill.list` / `expert.list` 带出显示字段；无 meta 的条目仍列出。
- `topos-desktop`：身份从图标表改为清单映射；技能脸走 `AgentIcon`。

## Impact

- 新增：`packages/topos-core/src/protocol/asset-meta.ts`、`assets/skills/ppt-master/`。
- 修改：内置技能目录、三份 `TEAM.md`、八份专家 JSON、`catalog.ts`、`expert/parse.ts`、host `describedList`、app `agent-identity.ts` / `AgentIcon.tsx` / 选择器与资料库。
- 非影响：协议事件形状、协议次版本、Lucide 进 core、用户已装的同名技能。

## Non-goals

- 不删专家、不删团队机制。专家 JSON 八份保留。
- 不把 Lucide 拖进 core。
- 不改协议事件（`subagent.started` 等）。
- 不为 ppt-master 做 GUI 预览器，不把 Python 包装进 sidecar。
- 不在这次做技能 frontmatter 的闭集校验（技能今天本来就不拒未知键）。
- 不把技能正文灌进系统提示词。
