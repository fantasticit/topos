# @topos/plugin-skill — 技能

按需发现、加载和安装可复用技能。技能是一套写好的操作指引（目录内的技能正文及其子文件），模型按名称加载，用作完成当前任务的指引。本插件维护多层技能来源、用户的启用与停用状态、在线技能源的浏览与安装，并提供「技能」页与输入框中的技能选择。

## 能力

- **工具**（2 个）
  - `Skill` — 按 `name` 加载一份技能正文；不给 `name` 返回可用技能清单（名字与各自的适用时机）；`file` 读取该技能目录下的子文件（路径相对于技能根，如 `references/x.md`）。名称拼错时同样返回可用清单。
  - `skill_install` — 从本地目录、压缩包（`.zip` / `.tar.gz` / `.tgz` / `.tar`）或 git 地址（https / ssh / `git@`）安装技能到用户级技能目录，对所有工作区生效；源中有多份技能时全部安装，此时不能用 `as` 指定名字。每次都需用户当场同意（选项顺序为「暂不安装」在前），被拒即失败；只读运行中直接拒绝，不询问用户。
- **提示词节**：`plugin.topos_plugin_skill`（`prompts/56-skills.md`）— 插值本轮技能名称索引（`{{skillRoster}}`），说明 `@skill{name}` 的显式选择语义。
- **控制方法（control）**（50 个），按前缀分组：
  - 安装与归档上传：`skill.install-archive`、`skill.install-dir`、`skill.archive-upload.begin` / `.append` / `.finish` / `.preview` / `.abort`。
  - 列表与状态：`skill.list`、`skill.composer.list`、`skill.avatar`、`skill.read`、`skill.write`、`skill.remove`、`skill.dormant`、`skill.set-enabled`、`skill.state`。
  - 目录与导入：`skill.catalog.list`、`skill.local.list`、`skill.import.preview`、`skill.import.discard`、`skill.catalog.import`、`skill.copy.create`、`skill.operation.status`、`skill.operation.list`。
  - 文档与阅读器：`skill.document.list` / `.read` / `.write`、`skill.reader.get` / `.put` / `.discard`。
  - 智能体引用：`skill.reference.targets` / `.read` / `.add` / `.remove` / `.resolve`。其中 `skill.reference.resolve` 为 `peerOnlyControls`，只供插件间调用。
  - 提案：`skill.proposal.snapshot` / `.preview` / `.apply`。
  - 在线技能源：`skill.hub.categories`、`skill.hub.sources`、`skill.hub.sources.save`、`skill.hub.secret`、`skill.hub.list`、`skill.hub.detail`、`skill.hub.versions`、`skill.hub.preview`、`skill.hub.install`、`skill.hub.installed`、`skill.hub.uninstall`、`skill.hub.test`。
- **提及来源**：`composer-skills`（「技能」）— 列表方法 `skill.composer.list`，斜杠触发（`trigger: slash`），插在消息开头，头像经 `skill.avatar` 读取。
- **输入变换**：`skill-mention` — 把消息中的 `@skill{name}` 转换为外部运行时可读的技能正文路径；一次最多引用 8 份技能，技能不存在时拒绝发送并提示。
- **界面（surface）**：`skills`（「技能」）— slot `route`，整页，`collectionPlacement: resources`，嵌入式执行。
- **应用动作**：`skill-command-reservations` — 把工作区、用户级与内置技能名登记为保留命令名。
- **命令行命令**：`skill`（「技能」）— 子命令 `list`、`add <目录或 git 地址> [--as <名字>] [--force]`、`remove <名字>`、`enable <名字>`、`disable <名字>`。
- **诊断**：`skill-catalog` — 报告工作区可见的技能数量与名单。
- **运行接线**：`skill-runtime` — 每轮按停用集过滤后的技能来源（含所召唤专家包带来的技能）生成名称索引，并把 `Skill` 登记为专家可选工具。
- **专家包**：投影 `catalog-skills`（把专家包内的技能目录以带命名空间的技能名列出）；迁移 `legacy-skill-directories`（入口 `dist/expert-package.js`）。
- **生命周期**：`skill-proposal-recovery` — 技能提案事务的恢复。
- **网络**：manifest 声明出网主机 `api.skillhub.cn`、`skillhub-1388575217.cos.accelerate.myqcloud.com`、`clawhub.ai`。

## 技能来源

本轮可见的技能由五层叠加，同名时前者覆盖后者，再按用户的停用集过滤（次序唯一定义在 `src/skill-layers.ts`，模型、「技能」页与输入框共用）：

1. 工作区技能：`<工作区目录>/skills/`。
2. 工作区外部技能：`<工作区文件夹>/.agents/skills/`（只读）。
3. 用户级技能（`skill_install` 与 `skill add` 的安装目标）。
4. 用户外部技能：`~/.claude/skills/`（只读；`~` 取进程上下文的用户主目录）。
5. 随应用提供的内置技能（`assets/catalog.json`，当前包含 `create-topos-plugin`）。

两个外部目录只读：本插件不在其中写入、删除或改名，列举时认指向目录的符号链接；其中的技能不可删除、正文不可编辑。生效的是外部目录里的那一份时，本插件管理的同名副本也不可删除（删掉它生效的那一份不变）。

另外，会话召唤的专家包所带的技能按命名空间并入本轮来源。

## 启用与依赖

- 能力键 `skill`，`defaultEnabled: true`；未声明 `environmentKey`。
- 固定启用：manifest 带 `pinnedReason`（「技能」页、技能安装与模型对技能的装载依赖此项），用户偏好无法停用。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires` 为空；`dependencies`：`@topos/plugin-team`（`^0.0.1`，`required: false`）— `skill.reference.*` 经 `peers` 转发给它的 `team.references.*`，把公开技能以快照形式引用到智能体定义中。它不可用时这组方法报「智能体引用能力当前不可用」，阅读技能与创建本地副本不受影响。
- 无 `modelSlots`。

## 配置

- 在线技能源：保存在用户数据 `skill-catalog/hubs.json`，经 `skill.hub.sources` / `skill.hub.sources.save` 读写；未保存时使用两个预置来源——「腾讯 SkillHub」（`tencent-skillhub`，`https://api.skillhub.cn`）与「ClawHub」（`clawhub-compatible`，`https://clawhub.ai`）。最多 20 个来源；地址须为 HTTPS，`localhost` / `127.0.0.1` / `[::1]` 可用 HTTP，且不得包含凭证、查询或片段。
- 来源凭证：仅 `clawhub-compatible` 来源可经 `skill.hub.secret` 配置，存入系统凭证存储；配置了凭证的来源不能直接更换地址或协议。
- 启用状态：用户级停用集，经 `skill.set-enabled` 或 `skill enable` / `skill disable` 修改。
- 存储（manifest 声明）：用户级 `skills/`（技能资料）、`skill-catalog/`（技能目录快照）、`skill-proposals/`（提案事务与恢复）；工作区级 `skills/`（工作区技能副本）。
- 运行配置 `extensions['topos.skill']`（`SKILL_CONFIG_KEY`）由本插件运行贡献写入，不是用户配置项。

## 限制与注意事项

- 技能归档上传上限 256 MiB（`MAX_SKILL_ARCHIVE_BYTES`）。
- 一条消息最多引用 8 份技能。

## 开发

- 构建：`pnpm -F @topos/plugin-skill build`（含 surface 的两次 vite 构建）；测试：`pnpm -F @topos/plugin-skill test`
- 相关设计裁决：`openspec/changes/topos-skill-catalog-refresh/`、`openspec/changes/topos-skills-page-redesign/`、`openspec/changes/topos-skill-archive-upload/`、`openspec/changes/topos-skill-folder-install/`、`openspec/changes/topos-skill-slash-picker/`、`openspec/changes/topos-builtin-skills/`
