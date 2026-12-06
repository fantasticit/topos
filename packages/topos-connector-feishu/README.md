# @topos/connector-feishu — 飞书

同时提供两项相互独立的飞书能力：一是外部工具连接器「飞书连接器」，用户扫码创建飞书应用并授权后，agent 可在任务中搜索并执行当前飞书用户已授权的业务方法（文档、多维表格、日程、消息等）；二是助理消息通道「飞书集成」，用户扫码创建个人机器人后，可在飞书私聊或群聊中向助理发送任务并接收回复。前者不接收机器人消息，后者不提供业务工具。服务器配置、工具审批由 `@topos/plugin-mcp` 负责；消息通道的连接实例、会话与投递记录由 `@topos/plugin-assistant-channels` 负责。

## 能力

- **扩展槽（consumed）**：
  - `@topos/plugin-mcp.connectors` — 注册 MCP 连接器提供方（连接器标识 `feishu`，显示名「飞书连接器」）。
  - `@topos/plugin-assistant-channels.connectors` — 注册消息通道提供方（provider 版本 `1.0.0`，提供方标识 `feishu`，显示名「飞书集成」）。
- **连接（connection）**：清单声明 `connection.kind: "oauth"`，激活时注册一个通用连接实现，对应 MCP 连接器一侧。已有启用的 `managed-feishu-cli` 或 `managed-feishu` 服务器时状态为已连接；否则状态与连接操作都返回 `unavailable`，提示到依赖插件的连接器配置中完成授权。断开会经 `peers` 调用 `@topos/plugin-mcp` 的 `mcp.remove` 删除这些服务器。
- **工具**：清单不声明工具；通过接入流程创建的 `managed-feishu-cli` 服务器由本包的客户端向 MCP 列出 2 个工具（`src/client.ts`）：
  - `search` — 按关键词（`query`，可留空）分页查找当前飞书用户已授权的业务方法，每页 5 条，返回方法名称、说明和输入 JSON Schema（只读）。
  - `execute` — 执行 `search` 返回的业务方法，参数为完整方法名 `method` 与按 schema 填写的 `input`（`params`、`data`，高风险写操作另需 `yes: true`）。
- 不声明提示词节、控制方法、界面、事件、拦截器或后台服务。

### 外部工具连接器（MCP）

- 使用官方 `lark-cli` v1.0.93。业务方法来自 `lark-cli schema`，只开放三段式业务命令（排除 `auth`、`config`、`schema`、`api`、`event` 等控制命令）、支持用户身份、无文件参数、且所需权限范围都在当前授权范围内的方法；执行时固定以 `--as user --format json` 调用。
- 打开客户端与每次执行前都核对当前飞书身份（应用 ID / 用户 open_id）与保存的 `TOPOS_LARK_IDENTITY` 一致，且权限未变化；不一致时要求重新连接。
- `lark-cli` 子进程只继承 `HOME`、`USERPROFILE`、`PATH`、`SystemRoot`、`TEMP`、`TMP` 与代理相关环境变量，配置、数据与日志目录固定在本次授权的账号目录内。
- 兼容旧配置：服务器 `managed-feishu`（命令占位 `topos-managed:feishu`）使用应用凭据 `APP_ID` / `APP_SECRET`，运行官方 `@larksuiteoapi/lark-mcp`（`mcp` 子命令），令牌模式 `tenant_access_token`，域名 `https://open.feishu.cn`。打开前先向 `open-apis/auth/v3/tenant_access_token/internal` 验证应用凭据（超时 15 秒），因为官方 MCP 的静态工具目录不能证明凭据有效。

### 助理消息通道

提供方定义（`src/channel-adapter.ts`）：

| 项                       | 值                                              |
| ------------------------ | ----------------------------------------------- |
| 授权方式 `auth`          | `qr`（扫码）                                    |
| 发送者模式 `senderMode`  | `authenticated-account`（只接受扫码绑定的账号） |
| 接收任务 / 回复          | 支持 / 支持                                     |
| 主动发送 `sendProactive` | `supported`                                     |
| 群聊 `groups`            | 支持                                            |
| 附件                     | 未声明 `media`，仅收发文字                      |
| 单条文字上限 `textLimit` | 4000                                            |

- 扫码绑定（`src/channel-auth.ts`）：向 `https://accounts.feishu.cn/oauth/v1/app/registration` 发起设备授权流程（`archetype: PersonalAgent`、`auth_method: client_secret`），二维码地址只接受 `accounts.feishu.cn` / `open.feishu.cn` 的 https 地址；有效期取服务端返回值（缺省 600 秒），按服务端间隔轮询并处理 `slow_down`。确认后保存 `appId` / `appSecret`，以扫码用户的 open_id 作为账号；租户品牌不是 `feishu` 时视为失败。
- 接收（`src/channel-transport.ts`）：先请求 `open-apis/bot/v3/info` 验证机器人，再用 `@larksuiteoapi/node-sdk` 建立事件长连接并订阅 `im.message.receive_v1`，15 秒内未就绪视为失败（需在飞书应用中启用长连接模式的事件订阅）。只接收用户发出的文字消息（`p2p` 或 `group`）；群聊按是否提及当前机器人标记，并去掉对机器人的提及占位。
- 收件队列（`src/channel-queue.ts`）：消息写入依赖插件提供的文档存储（`documentNamespace` 下 `feishu/<凭据摘要>.json`），按消息 ID 去重，待取消息上限 100 条，队列满时报错。
- 回复：调用 `open-apis/im/v1/messages`（`receive_id_type: chat_id`，`msg_type: text`）；请求异常报结果不确定，返回码非 0 报失败。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：
  - `@topos/plugin-mcp`（`^0.0.1`，`required: true`，列于 `requires`）。缺席或不可用时，连接实现返回 `unavailable`。
  - `@topos/plugin-assistant-channels`（`^0.0.1`，`required: false`）。仅消息通道一侧使用；连接器一侧不依赖它。
- 运行时 npm 依赖：`@larksuiteoapi/lark-mcp`、`@larksuiteoapi/node-sdk`、`fflate`、`tar`。其中 `@larksuiteoapi/node-sdk`、`fflate`、`tar` 只在用到时载入，`test/startup-imports.test.ts` 校验载入插件入口不会带上它们。
- 无 `modelSlots`。

## 配置

**外部工具连接器**：无需填写字段，在 MCP 连接器管理页面启动接入流程，依次经过四步（`src/setup.ts`）：

1. **安装组件**：从 GitHub 官方发布页下载对应平台的 `lark-cli` v1.0.93 归档（上限 128 MiB），按 `src/release.ts` 中固定的 SHA-256 校验并核对 `--version` 输出后，原子替换到依赖插件分配的连接器凭据根目录下的 `lark-cli/1.0.93/`。
2. **创建应用**：运行 `lark-cli config init --new --brand feishu --lang zh`，界面展示飞书官方创建应用页面的链接或二维码。
3. **账号授权**：运行 `lark-cli auth login --recommend --json`，使用飞书扫码确认账号与授权范围。第 2、3 步各自超时 900 秒；界面只展示 `open.feishu.cn` / `accounts.feishu.cn` 下 `/page/cli` 或包含 `/oauth/` 的 https 链接。
4. **检测连接**：验证用户身份并列出工具，成功后保存服务器 `managed-feishu-cli`（`toolApproval: "ask"`），环境变量 `TOPOS_LARK_PROFILE` 与 `TOPOS_LARK_IDENTITY` 分别记录账号目录 ID 与身份。

每次授权使用独立目录 `lark-accounts/<UUID>`。授权失败、取消或删除连接器时，先用 `lark-cli config remove` 清理该应用引用的凭据，再删除目录。

**消息通道**：无凭据字段。扫码绑定、工作区、接收与发送开关都在消息通道配置界面完成。

## 限制与注意事项

- `lark-cli` 只提供 macOS amd64 / arm64、Linux amd64 / arm64 / riscv64、Windows amd64 / arm64 版本，其他平台报「暂不支持当前系统架构」。
- 首次接入需要访问 GitHub 下载 `lark-cli`。
- 外部工具连接器不开放带文件参数的业务方法。
- 消息通道只处理文字消息，不收发附件。
- `openspec/changes/topos-notion-tencent-connectors/tasks.md`「已知口子」记载：真实账号授权与业务读写、Windows 客户端端到端验收尚未执行。

## 开发

- 构建：`pnpm -F @topos/connector-feishu build`
- 测试：`pnpm -F @topos/connector-feishu test`
- 相关设计裁决：`openspec/changes/topos-notion-tencent-connectors/`、`openspec/changes/topos-assistant-connectors/`、`openspec/changes/topos-assistant-settings-channel-catalog/`
