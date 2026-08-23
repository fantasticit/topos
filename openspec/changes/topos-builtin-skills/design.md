# 设计：内置技能闭集、预制 ppt-master、资产身份外置

总体架构见 `topos-core-foundation/design.md`。领域无关铁律见 `topos-prompt-sections` 的核心节机检与 `builtin-assets.test.ts` 那张词表——本 change **改豁免范围，不删词表**。

## Context

技能加载路径已经是 `createBuiltinSkills()`（工作区盖过用户盖过包内置）。界面清单走 host `describedList` → `describeAsset`，只抠 description。专家脸写死在 app；技能脸写死拼图。ppt-master 是通用幻灯片技能，和 fireworks 是通用技术图同一类，不是 nslide 宿主业务。

## Goals / Non-Goals

**Goals:**

- 全新工作区 `skills.list()` 恰好五名，含可 `Skill` 加载、带脚本目录的 `ppt-master`。
- 显示身份（icon / tone / label）住在资产里，经控制面清单到达 app。
- 用户手写、没写 icon 的资产仍列出，走兜底，不从清单消失。

**Non-Goals:** 见 `proposal.md`。

## Decisions

### D1. ppt-master 住 core，不另包

需求是「在 core 中预制」，且 `createBuiltinSkills()` 已经是加载路径。放到 host/desktop 等于第二套内置技能来源，模型与界面会再漂一次。

备选：submodule —— 否决。fireworks 已用目录副本；submodule 让发布物与 git 布局绑死。

### D2. 领域词：路径前缀豁免，不删词表

`nslide` **全仓内置资产仍禁**。`ppt` / `pptx` / `ooxml` / `slide` / `幻灯` / `演示文稿` / `母版` / `版式` 仅允许 `assets/skills/ppt-master/`。其它技能写 `pptx` 仍应红。

备选：从词表删 ppt 词 —— 否决。那会放行专家、团队、其它技能里的宿主泄漏。备选：把 ppt-master 移出 `assets/` 以躲开扫描 —— 否决，等于承认内置技能有两种加载路径。

### D3. `assetMetaOf` 住 `@topos/core/protocol`

`packages/topos-core/src/protocol/asset-meta.ts`：`ASSET_TONES`、`ASSET_ICON_KEY`、`AssetMeta`、`assetMetaOf`。app 生产代码只引 `@topos/core/protocol`，不能引 Node 入口。色调闭集若只住 composition，浏览器只能再抄一份。

`describeAsset` 保留，实现为 `assetMetaOf(body).description`。`catalogOf` 继续只用描述（既有裁决：清单只有名字 + 适用时机）。`catalog.ts` 不得另留一套 regex。

app `AGENT_TONES` **re-export** `ASSET_TONES`，禁止两份字面量。

只认 frontmatter **同行键**。`description: >` 抠不成描述——两份内置（fireworks、ppt-master）压成单行，不写 YAML 解析器。

### D4. 清单从宽，专家 parse 从严

`assetMetaOf`（list 路径）：非法 icon / 未知 tone / 空 label **当没写**。一条坏配置不该让整份清单塌掉。

`parseExpertConfig`（实例化路径）：icon 格式非法 → `expert-invalid`；未知 tone → `expert-unknown-capability`（沿用词汇表那两个 code 的分法）。`ResolvedExpert` **不加**显示字段——运行时身份不是沙箱/工具面的事。

技能 frontmatter 今天不拒未知键，这次也不做闭集校验。

### D5. 显示字段走控制面，不抬协议次版本

`skill.list` / `expert.list` 加可选 `icon` / `tone` / `label`。老 sidecar 纯字符串数组或只有 `name` 的对象，`asAssets` 继续认。

不改 `subagent.started`。转录子代理/成员行只有专家名：用当前工作区 `live.experts` 查找；未命中（历史会话、专家已删）走兜底（label=name，tone=hash，icon=bot）。

备选：把 icon 写进协议事件 —— 否决。那是帧，老端要抬次版本；身份是资产的属性，不是一次运行的事实。

### D6. app 只映射，删 `EXPERTS` 表

`AgentIcon.tsx` 仍是唯一「键 → Lucide」的地方。至少加 `presentation`。未知键回落，避免 `ICONS[key]` 为 undefined。资料库技能卡走 `AgentIcon`，禁止再 import `Puzzle` 当技能脸（`PluginPane` 的 Puzzle 是插件图标，不动）。

`expertIdentityOf(name)` 仅兜底。有清单走 `assetIdentityOf`。身份机检从 `assets/experts/*.json` 读，app 测试不再抄一份 `BUILTIN` 名单。

`label` 进专家 JSON，是为了拆掉 app 里那张中文名表——图标外置却把称呼留在 app，是同一种写死。

### D7. 内置五份技能的键（写进 frontmatter）

| 技能                 | icon             | tone  |
| -------------------- | ---------------- | ----- |
| research             | telescope        | cyan  |
| grill-me             | message-question | amber |
| plain-writing        | pen-line         | amber |
| fireworks-tech-graph | workflow         | cyan  |
| ppt-master           | presentation     | rose  |

专家把现有 `EXPERTS` 表搬进 JSON：researcher/telescope/cyan，planner/list-tree/violet，reviewer/clipboard-check/blue，fact-checker/shield-check/green，writer/pen-line/amber，debugger/bug/rose，implementer/hammer/teal，explorer/compass/indigo。

`research` 技能与 `researcher` 专家同图标同色：同一件事的两个面。

## ppt-master 收件清单

**收：** `SKILL.md`、`LICENSE`（MIT，Copyright Hugo He）、`scripts/`、`workflows/`、`references/`、`templates/`、`requirements.txt`。

**不收：** `SPONSORS.md` / `SPONSORS_CN.md`、`.env.example`（占位域名/密钥样例，撞 `no-placeholder`）、仓库根 README、viewer、examples、projects。

**改 SKILL.md：** Topos `SKILL_ROOT` 段（抄 fireworks 那节，URL 换成 hugohe3/ppt-master）；description 单行；`icon: presentation`、`tone: rose`。路线表不动。缺 Python 依赖就说缺，不许静默降级。

## 层边界

- core 不得 import `lucide-react` 或任何 app 模块。
- 单文件 ≤ 500 行。
- 测行为，不测文案 / CSS 颜色。
- 不 commit，除非用户另行要求。
