# @topos/plugin-team — 智能体协作

让一次会话由一位团长带领多位成员协作完成任务：团长把任务拆成工作项指派给成员，成员各自执行并把结论写上共享黑板，团长汇总。团队与自建 Agent 以工作区内的配置文件保存；模型也可以在会话中新建专家与团队并召集。成员可以是内置成员（派生会话）、远程 A2A 服务，或由其它插件经成员运行时槽承接的外部运行方式。

## 能力

- **工具**（5 个）
  - `blackboard_write` — 向黑板写一条内容（`topic`、`content`）。团长用它写全团共享的前提；成员用它补充需要全团看到的信息，成员的最终结论由运行时代写。
  - `blackboard_read` — 读黑板，可按 `topic`、`by`（写入成员）、`limit` 筛选。
  - `team_start` — 召集一个工作区里已登记的团队，从下一轮生效。
  - `team_create` — 组建团队：把阵容（`name`、`description`、`charter`、`leader`、`members`，可选团专属 `skills` / `workflows`）写成工作区里的一份配置；不等于召集。
  - `expert_create` — 新建一个专家（工具白名单、文件效果模式、模型档位），写成工作区里的一份配置；工具白名单只能取自调用方当前拥有的工具，同名不可覆盖。
  - 后三者属于延迟加载组 `team-admin`（标题「组建团队」），与提示词节 `team-admin` 同组。
- **提示词节**：`team`（`prompts/68-team.md`，标志 `teamLeader`，团长的指派规则，含团章与成员名单）；`team-member`（`prompts/69-team-member.md`，标志 `teamMember`）；`team-admin`（`prompts/64-team-admin.md`，标志 `teamAdmin`，组队与新建规则）；`team-subagent`（`prompts/68-team-subagent.md`，标志 `teamSubagent`，仅当团长本次运行同时装有子代理配置时出现）。
- **控制方法（control）**（18 个）
  - Agent 档案：`team.agents.list`、`team.agents.save`、`team.agents.remove`、`team.agents.probe`（探测远程 A2A Agent）。
  - 团队配置：`team.save`、`team.read`、`team.remove`、`team.blackboard.read`。
  - 只读视图：`team.mentions.list`（`@` 候选）、`team.cards.board`、`team.activity.read`。
  - 成员卡片折叠状态：`team.cards.collapse.read`、`team.cards.collapse.write`。
  - 定义引用：`team.references.targets`、`team.references.read`、`team.references.add`、`team.references.remove`；`team.definitions.snapshot`。其中 `team.references.add` 为 `peerOnlyControls`，只供插件间调用。
- **提及来源**：`squad-roster`（「当前小队成员」），列表方法 `team.mentions.list`，只列本会话召唤的那一组成员。
- **界面（surface）**
  - `agent-collaboration`（「智能体」）— slot `route`，整页，嵌入式执行（`dist/surface-app/embedded.js`）。
  - `member-cards`（「成员卡片」）— slot `transcript-card`，在转录中成组呈现成员卡片。
  - `team-activity`（「团队」）— slot `conversation-tab`，`order: 300`，`visibleWhen: when-active`。
- **事件**：`plugin.p_QHRvcG9zL3BsdWdpbi10ZWFt.member-wakeup` — 成员结束时唤醒团长的会话事件。
- **拦截器**：`team-agent-extension`。
- **派生会话**：标记 `member`，`attested: false`。
- **召唤目录**：`summonProviders` 声明 `workspace-roster`（工作区写的小队与自建 Agent）；`expertPackageProjections` 声明 `package-members`（为带成员名单的专家包补名单）。
- **后台服务 / 诊断**：`team.definition-references`（按用户运行的定义引用服务及其诊断项）。
- **生命周期**：`team-session`（会话级在飞成员名册）。
- **运行接线**：`team-runtime`。
- **扩展槽**
  - provided：`@topos/plugin-team.member-runtimes`（`cardinality: 'many'`，`scope: 'process'`）— 成员档案指定外部运行方式时，任务交给向本槽贡献了同一 `kind` 的插件执行；内置运行方式与远程 A2A 由本插件自己承担。
  - consumed：`@topos/plugin-work.executors` — 承接 `assignee` 为成员的工作项。
- **存储**：工作区级，数据目录 `teams/`。手写或 `team_create` 写入的团队位于 `teams/<name>/TEAM.md`；定义引用位于 `teams/definition-references/<id>.json`。

## 启用与依赖

- 能力键 `team`，`defaultEnabled: true`；部署方环境变量 `TOPOS_TEAM`（显式设置即锁定界面开关）。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires`：`@topos/plugin-work`。
- `dependencies`：
  - `@topos/plugin-work`（`^0.0.1`，`required: true`）— 未启用时本插件不启用。
  - `@topos/plugin-subagent`（`^0.0.1`，`required: false`）— 本次运行装有子代理配置时，团长额外获得 `team-subagent` 提示词节；成员的派生配置不保留子代理配置。
- 无 `modelSlots`；专家的模型档位在专家配置中设置（`expert_create` 缺省 `balanced`）。

## 配置

- 团队与专家：工作区 `teams/` 目录下的配置文件，可由用户编辑，或经 `team_create` / `expert_create` 与「智能体」页写入。
- 运行配置（组合根写入，不是用户配置项）：
  - `extensions['topos.team']`（`TEAM_CONFIG_KEY`）— 本轮召集的团队；不给即单人会话，不做编排权判定，也没有黑板。
  - `extensions['topos.team.admin']`（`TEAM_ADMIN_CONFIG_KEY`）— 是否具备召集与组建能力。

## 限制与注意事项

- 同一位成员一次只承接一项工作项。
- 标「不可写」的成员不能修改工作区中已有的文件，指派需要改文件的任务会在执行时失败。
- 成员没有团队调度工具，也不能派子代理。
- 成员运行时槽中同一 `kind` 存在多个贡献时一律不选，成员当场失败；没有插件贡献该 `kind` 时成员同样失败。
- 单个成员默认不设墙钟上限（`MemberRegistryPoolOptions.timeoutMs` 不给即不设）。
- 黑板与成员最后一段回复都受单次输出上限约束，长内容应交付为产物。

## 开发

- 构建：`pnpm -F @topos/plugin-team build`（含 surface 的两次 vite 构建）；测试：`pnpm -F @topos/plugin-team test`
- 相关设计裁决：`openspec/changes/topos-team-runtime/`、`openspec/changes/topos-team-orchestration/`、`openspec/changes/topos-team-activity/`、`openspec/changes/topos-team-lifecycle/`、`openspec/changes/topos-unified-plugin-boundary/`
