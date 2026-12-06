# @topos/plugin-assistant-channels — 助理消息通道

管理外部消息通道的收发、路由与投递状态：把外部聊天会话绑定到桌面端的助理会话，外部消息作为任务输入进入绑定会话，运行过程中的提问、审批与结果再发回原通道；同时为 agent 提供 `connector_send` 工具，向当前工作区已绑定的收件目标主动发送消息。具体的通道实现（如扫码登录或凭据登录的聊天平台）不在本包内，由其它插件通过本插件提供的扩展槽贡献。

## 能力

- **工具**：`connector_send`（显示名「发送消息」）— 向当前工作区已绑定的收件目标发送文字或文件（参数 `target`、`text`、`files`，`files` 最多 10 个）。只在当前工作区存在绑定时出现在工具列表中；发往非当前会话所绑定的目标时，先向用户确认再发送。
- **控制方法（control）**，共 21 个：
  - 助理（`src/assistant-control.ts`）：
    - `assistant.local` — 取得或创建本地助理（缺省名称「本地助理」，权限 `read-only`），并确保其会话存在
    - `assistant.open` — 打开指定助理的会话
    - `assistant.list` / `assistant.save` / `assistant.remove` — 列出、保存、删除助理；助理的权限只能是 `read-only` 或 `workspace-write`
  - 通道连接（`src/connector-control.ts`）：
    - `connector.list` — 返回通道目录、连接、绑定、投递状态与工作区列表
    - `connector.auth.begin` / `connector.auth.status` / `connector.auth.cancel` — 发起、轮询（可带验证码 `code`）、取消通道授权
    - `connector.configure` — 保存连接配置（名称、助理、工作区、模型档案、权限、收发开关、允许的发送者等）
    - `connector.update` — 修改连接的 `receive` / `send` 开关
    - `connector.remove` — 删除连接
    - `connector.test-send` — 向指定绑定发送一条连接测试消息
    - `connector.retry` — 重试投递；结果不确定（`uncertain`）的投递须带 `confirmed: true`
  - 结果摘要（`src/summary-control.ts`）：`connector.summary.list`、`connector.summary.save`、`connector.summary.remove` — 管理「任务完成 / 失败后向某个绑定发送状态摘要」的策略
  - 仅供插件间调用（`peerOnlyControls`）：
    - `delivery.register` / `delivery.cancel` — 其它插件登记或撤销「某次输入结束后把结果发往某个通道会话」（参数 `sessionId`、`workspaceId`、`bindingId`、`inputId`）
    - `connector.credentials.read` / `connector.credentials.write` — 按调用方插件与命名槽读写通道凭据，凭据键按调用方插件隔离
- **界面（surface）**：
  - `assistants`「消息通道」，slot `settings`，`layout: page`，`settingsPlacement: plugin`。
  - `assistant-channel-settings`「助理设置」，slot `conversation-overlay`，`layout: panel`，`conversationVisibility: pinned`。
- **目录（`catalogs`）**：`connectors`，内容即 `connector.list` 的返回值。
- **会话投影（`sessionProjections`）**：`assistant-channels.sessions`。绑定到通道连接的会话以连接名称为标题、使用通道图标、固定显示（`pinned: true`），不发送等待输入通知。
- **会话策略（`sessionPolicies`）**：`assistant-channels.sessions`。助理会话与通道会话提交任务时，权限与模型档案取自所属助理的设置；助理已停用、对话已归档或工作区已变化时拒绝提交。
- **运行贡献（`runs`）**：`assistant-channels.outbound`。当前工作区存在绑定时，把通道清单交给本轮运行，用于装配 `connector_send`。
- **后台服务（`backgroundServices`）**：`assistant-channels.runtime`。持有通道适配器与连接管理器，负责收消息、派发任务、投递结果与摘要、转发提问与审批。
- **扩展槽（provided）**：`@topos/plugin-assistant-channels.connectors`，`cardinality: many`，`scope: process`。其它插件在此槽中贡献通道提供方（`ConnectorProvider`：`version`、`definition`、`createAdapter`）；本插件在使用前校验提供方定义（标识、名称、说明、授权方式 `qr` / `credentials`、能力声明、可选图标与凭据字段表），校验不通过的贡献不会进入目录。
- **存储**：用户数据文档，命名空间 `assistants`（助理）、`connectors`（连接、绑定、投递、摘要策略、待投递结果）、`channels`（通道运行时文档）。

## 启用与依赖

- 能力键 `connectors`；`activation: immediate`（「更改立即生效；停用时保留已有连接与投递记录。」）；`defaultEnabled: true`。
- 发行：同时出现在 `cli` 与 `desktop` profile，均为 `removable: false`，不申请本机原生能力（`nativeCapabilities` 为空）。
- 不声明 `requires`、`dependencies` 与 `modelSlots`。未安装任何通道提供方时，通道目录为空。

## 配置

- 助理与连接均在设置页「消息通道」中配置，数据存于上述用户数据文档。
- 连接字段（`Connection`）：`name`、`assistantId`、`workspaceId`、`modelProfileId`、`sandboxMode`（`read-only` / `workspace-write`）、`receive`、`send`、`allowedSenders`、`allowedGroups`，可选 `targetSessionId`（指定共享任务会话，不指定时各外部聊天彼此隔离）。
- 发送者校验方式取自通道定义的 `setup.senderMode`（`authenticated-account` / `allowlist`）；未声明时扫码类通道按 `authenticated-account`、凭据类通道按 `allowlist`。`allowedSenders` / `allowedGroups` 为空表示不限制；通道定义声明 `setup.requireAllowlist: true` 时，空名单则拒收。`allowedGroups` 非空时，群消息须来自名单内的群且提及本账号才会被接收。
- 摘要策略字段：`workspaceId`、`bindingId`、`enabled`、`events`（`completed` / `failed`），`content` 固定为 `status-only`。

## 限制与注意事项

- 结果摘要只发送结构化终态（「任务已完成。」或「任务执行失败，请在应用中查看运行记录。」及结束时间），不读取结果正文、附件或任务标题。
- 投递状态取值 `pending`、`sending`、`accepted`、`uncertain`、`failed`、`waiting-user`、`cancelled`、`paused`；结果不确定的投递不会自动重试，须用户核对收件端后确认重试，因此不保证恰好一次。
- 连接配置、授权与测试发送等操作要求后台服务已启动。
- 外部消息正文超过 32768 字节、或既无正文也无附件与系统说明时不被接收；同一消息标识不重复接收。
- 未用真实第三方账号完成授权与收发验收；本地机器关机或休眠时无法执行（见 `openspec/changes/topos-connectors/tasks.md`「已知口子与上线门槛」）。

## 开发

- 构建：`pnpm -F @topos/plugin-assistant-channels build`
- 测试：`pnpm -F @topos/plugin-assistant-channels test`
- 相关设计裁决：`openspec/changes/topos-connectors/`、`openspec/changes/topos-assistant-connectors/`、`openspec/changes/topos-assistant-settings-channel-catalog/`、`openspec/changes/topos-desktop-ux-v6/`
