# @topos/plugin-companions — 伙伴

为每个工作区维护本机的长期伙伴（具名、带人格快照的 agent 实例）及其独立讨论记录：每位伙伴有一条固定的主对话会话；多位伙伴之间可以建群聊或私聊，对单条消息可以开话题、开评论，也可以把一条请求转交给指定伙伴。每个工作区在首次读取名册时自动创建默认伙伴「梅莉」。伙伴的执行走宿主的会话与召唤（summon）机制，人格正文取自创建时保存的角色快照。

## 能力

- **控制方法（control）**，共 36 个（`src/control.ts`，按用户作用域存储；每次调用都要求可用的工作区，未传 `workspaceId` 时取调用上下文的工作区）：
  - 伙伴档案：
    - `companions.create` — 以 `name`、`definitionId`、`requestId` 创建伙伴（未给 `definitionId` 时使用默认角色 `meyli-default`），可选 `modelProfileId`、`tools`、`instructions`、`avatar`、`greeting`
    - `companions.list` / `companions.get` — 列出 / 读取伙伴
    - `companions.update` — 修改名称、模型档案、可用工具、人格正文、头像、问候语
    - `companions.reset` — 把默认伙伴恢复为初始资料（仅默认伙伴可用）
    - `companions.set-status` — 把伙伴置为 `active`、`paused`、`archived` 或 `deleted`；默认伙伴不能删除，已归档伙伴不能直接恢复为 `active`
    - `companions.ensure-main` — 准备并打开伙伴的主对话会话
    - `companions.roster` — 名册（关注优先，其次按最近活动排序），含未读数与最近一条消息
    - `companions.follow` — 设置关注状态
    - `companions.definitions` — 列出可用于创建伙伴的角色（运行时为 `topos` 的角色）
    - `companions.tools` — 列出当前工作区可选的工具
    - `companions.sidebar` — 侧栏分区数据（默认伙伴入口与「专家」管理入口）
    - `companions.comment` — 针对主对话中的一条消息打开评论会话；同一消息重复打开复用同一会话
  - 伙伴记忆（转发到记忆插件，见「启用与依赖」）：`companions.memory.list`、`companions.memory.create`、`companions.memory.update`、`companions.memory.remove`、`companions.memory.background.get`、`companions.memory.background.update`
  - 资源与连接：
    - `companions.resources` — 返回伙伴的记忆、自动化、技能资源可用性
    - `companions.connection` — 返回连接方式，固定为 `mode: "local-only"`、`remoteAvailable: false`、`syncAvailable: false`
    - `companions.import-availability` / `companions.import` / `companions.transfer` — 导入与迁移入口
  - 讨论：
    - `conversations.create` — 创建 `group`（2–6 位伙伴）或 `direct`（恰好 2 位伙伴；同一组成员复用已有私聊）
    - `conversations.list` / `conversations.get` — 列出对话 / 读取对话（每次最多 100 条消息，可用 `before` 向前翻页，附最近 20 个轮次）
    - `conversations.ensure-thread` — 为某条消息创建或复用话题（话题内不能再嵌套话题）
    - `conversations.send` — 发送消息并推进执行；`responders` 指定应答的伙伴（缺省为全部成员），私聊中指定应答者须带 `confirmTransfer: true`
    - `conversations.read` — 更新阅读位置
    - `conversations.react` — 对消息添加或撤销回应（`active` 决定增删）
    - `conversations.stop` — 停止对话中进行中的轮次
    - `conversations.recover` — 推进或恢复未完成的轮次
  - 转交：
    - `handoff.accept` — 把一条请求转交给对话中的某位伙伴应答
    - `handoff.status` / `handoff.cancel` — 查询 / 取消转交
- **界面（surface）**：`companions-home`「伙伴」，slot `route`，`layout: page`，`headingOwner: surface`；声明侧栏分区 `sidebarSection`，数据来自 `companions.sidebar`，`order: 50`。
- **会话投影（`sessionProjections`）**：`companions.sessions`。属于伙伴的会话投影为隐藏、不可复用、不置顶的会话，标题取伙伴名称（默认伙伴固定为「梅莉」），需要用户输入时通知。
- **运行贡献（`runs`）**：`companions.isolation`。会话属于某位伙伴时，运行开始前校验该伙伴处于可用状态，并核对其记忆隔离（见下文）。
- **召唤提供方（`summonProviders`）**：`companions.snapshots`。按伙伴 ID 解析人格（取伙伴保存的角色快照正文与名称）和可用工具名；只解析处于 `active`、`provisioning`、`needs-attention` 状态的伙伴。
- **后台服务（`backgroundServices`）**：`companions.runtime`。启动时逐工作区为未删除的伙伴准备主对话会话，并恢复未完成的轮次；此后在宿主的非桌面类事件到来时再次执行恢复；关闭时停止本插件发起的各对话执行。
- **存储**：用户级，数据目录 `companions`；每个工作区一份状态文档。

## 启用与依赖

- 能力键 `companions`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`，不申请本机原生能力（`nativeCapabilities` 为空）。不在 `cli` profile 中。
- `requires`：`@topos/plugin-team`。
- `dependencies`：
  - `@topos/plugin-team`（`required: true`）：通过 `peers` 调用其公开 control `team.agents.list`、`team.agents.save`、`team.definitions.snapshot`，用于列出角色、登记默认角色 `meyli-default`、在创建伙伴时取得角色快照。插件间调用端口缺席时，创建伙伴返回 `DEFINITION_UNAVAILABLE`，`companions.definitions` 返回 `available: false`。
  - `@topos/plugin-memory`（`required: false`）：通过 `peers` 调用其公开 control `memory.instances.*`，为每位伙伴使用独立的记忆实例（`scope.kind: "instance"`，`owner: "@topos/plugin-companions"`，`instanceId` 为伙伴 ID）。打开伙伴会话前先绑定该实例；运行开始时核对绑定，未绑定则拒绝运行。记忆插件未安装或停用（对端返回 `PLUGIN_PEER_UNAVAILABLE`）时跳过绑定与核对、照常运行，`companions.memory.*` 返回 `CAPABILITY_UNAVAILABLE`；无法取得插件间调用端口时按隔离失败处理。
  - `@topos/plugin-automation`、`@topos/plugin-skill`（均为 `required: false`）：清单已声明，源码中尚无对应调用；`companions.resources` 中的 `automations`、`skills` 目前固定返回 `available: false`、`reason: "owner-contract-unavailable"`。
- 不声明 `modelSlots`；伙伴可选择 `modelProfileId`，执行前由宿主校验该模型档案。

## 限制与注意事项

- 组合根创建 control 时未接入任何资源适配器：`companions.resources` 的三项资源均返回不可用，`companions.import-availability` 返回 `available: false`，`companions.import` 与 `companions.transfer` 返回 `CAPABILITY_UNAVAILABLE`。
- 远程连接与同步不可用（见 `companions.connection`）。
- 消息与转交不支持附件，带附件时返回 `CAPABILITY_UNAVAILABLE`。
- 同一对话上一轮未结束时不能再次发送（`CONVERSATION_BUSY`）。
- 伙伴执行时，模型收到的输入是当前对话最近 30 条消息组成的背景资料（明确标为非指令）加上本次用户正文。
- 单个工作区的状态文档序列化后不得超过 16 MiB，超出时写入被拒绝（`STATE_LIMIT`）。
- 状态文档 `schemaVersion` 必须为 1，否则拒绝读取（`SCHEMA_UNSUPPORTED`）。
- 写操作以 `requestId` 去重，并以 `expectedRevision` 做修订号比对。

## 开发

- 构建：`pnpm -F @topos/plugin-companions build`
- 测试：`pnpm -F @topos/plugin-companions test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`、`openspec/changes/meyli-product-definition/`、`openspec/changes/meyli-session-engines/`
