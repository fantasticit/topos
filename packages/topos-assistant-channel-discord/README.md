# @topos/assistant-channel-discord — Discord 消息通道

为助理消息通道提供 Discord 机器人接入：用户使用自己创建的 Discord 机器人令牌（Bot token），本机通过 Discord Gateway 长连接接收消息，并通过 Discord REST 接口投递回复。本包只负责 Discord 协议的收发；连接实例、发送者名单、会话与投递记录由依赖的 `@topos/plugin-assistant-channels` 管理。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-assistant-channels.connectors` — 激活时向该槽注册一个连接提供方（provider 版本 `1.0.0`，提供方标识 `discord`，显示名「Discord」）。
- **连接（connection）**：清单声明 `connection.kind: "apiKey"`，激活时注册通用连接实现（状态 / 连接 / 断开）。该实现不在本包保存凭据，而是经 `peers` 调用依赖插件的 `connector.list`、`connector.auth.begin`、`connector.configure`、`connector.auth.cancel`、`connector.remove` 完成操作。
- 不声明工具、提示词节、控制方法、界面、事件、拦截器或后台服务。

提供方定义（`src/definition.ts`）：

| 项                       | 值                                       |
| ------------------------ | ---------------------------------------- |
| 授权方式 `auth`          | `credentials`（填写凭据）                |
| 发送者模式 `senderMode`  | `allowlist`，且 `requireAllowlist: true` |
| 接收任务 / 回复          | 支持 / 支持                              |
| 主动发送 `sendProactive` | `supported`                              |
| 群聊 `groups`            | 支持                                     |
| 附件                     | 未声明 `media`，仅收发文字               |
| 单条文字上限 `textLimit` | 4000                                     |

收发协议（`src/adapter.ts`、`src/gateway.ts`）：

- 接口根地址为 `https://discord.com/api/v10/`，请求头为 `Authorization: Bot <token>`。
- 连接时先读取 `users/@me`（机器人自身 ID，同时作为连接账号）与 `gateway/bot`（网关地址）；网关主机名必须为 `gateway.discord.gg` 或以 `.discord.gg` 结尾，否则拒绝连接。网关参数为 `v=10`、`encoding=json`。
- 网关握手：收到 Hello（op 10）后按服务端给出的间隔发送心跳并 Identify，`intents` 为 `37377`；心跳未被确认时关闭连接；收到 op 7 / op 9 时关闭连接；15 秒内未收到 `READY` 视为超时。
- 入站只处理 `MESSAGE_CREATE`：忽略机器人发出的消息和空内容；带 `guild_id` 的消息视为群聊；`mentions` 中包含本机器人时视为提及。
- 回复：向 `channels/<conversation>/messages` 发送文字，`allowed_mentions.parse` 为空（不触发提及通知）；有原消息上下文时以 `message_reference` 引用原消息。
- 已收到的消息先写入依赖插件提供的文档存储（`documentNamespace` 下按凭据摘要分文件）中的持久收件队列，再由依赖插件按游标取走；文档存储不可用时适配器报错 `CONNECTOR_STORAGE_UNAVAILABLE`。

## 启用与依赖

- `defaultEnabled: false`，需用户手动启用。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，`removable: true`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-assistant-channels`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现的状态、连接、断开均返回 `unavailable`，并提示检查依赖插件、工作区和凭据。
- 无 `modelSlots`。

## 配置

凭据在「插件」页本插件的连接卡片中填写，字段来自清单 `connection.fields`：

| 键      | 标签      | 机密 | 必填 |
| ------- | --------- | ---- | ---- |
| `token` | Bot token | 是   | 是   |

连接流程（`createChannelConnectionControl`）：

1. 必须先选择工作区，否则返回「尚未选择工作区」。
2. 凭据经依赖插件验证；验证通过后，在当前工作区创建（或更新已有的唯一一条）连接，新连接的初始值为：接收与发送均关闭、发送者名单与群名单为空、沙箱模式 `read-only`。
3. 接收与发送开关、允许的发送者与群需在消息通道配置中另行设置。由于定义声明了 `requireAllowlist: true`，发送者名单为空时不接收任何消息，群名单为空时不接收群消息。

断开会删除本提供方名下的全部连接。

## 限制与注意事项

- 同一提供方存在多条连接时，连接卡片不做选择，连接操作返回 `unavailable`，需回到消息通道配置管理。
- 只处理文字消息，不收发附件。

## 开发

- 构建：`pnpm -F @topos/assistant-channel-discord build`
- 测试：`pnpm -F @topos/assistant-channel-discord test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`specs/q4-voice-browser/spec.md`「本机自配消息渠道」一节）
