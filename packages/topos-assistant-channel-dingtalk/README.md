# @topos/assistant-channel-dingtalk — 钉钉消息通道

为助理消息通道提供钉钉机器人接入：用户使用自己在钉钉开放平台创建的机器人凭据（Client ID / Client Secret），本机通过钉钉 Stream 长连接接收发给机器人的文字消息，并通过钉钉机器人接口投递回复。本包只负责钉钉协议的收发；连接实例、发送者名单、会话与投递记录由依赖的 `@topos/plugin-assistant-channels` 管理。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-assistant-channels.connectors` — 激活时向该槽注册一个连接提供方（provider 版本 `1.0.0`，提供方标识 `dingtalk`，显示名「钉钉」）。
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

收发协议（`src/adapter.ts`、`src/envelope.ts`）：

- 鉴权：以 `clientId` / `clientSecret` 请求 `https://api.dingtalk.com/v1.0/oauth2/accessToken` 取得访问令牌。
- 接收：调用 `https://api.dingtalk.com/v1.0/gateway/connections/open` 订阅主题 `/v1.0/im/bot/messages/get`，再连接返回的 WebSocket 端点；端点主机名必须以 `.dingtalk.com` 结尾，否则拒绝连接。每帧回调都回送确认；收到 `SYSTEM` / `disconnect` 帧时关闭连接。
- 入站消息只取带 `msgId`、`senderStaffId`、`conversationId` 与文字内容的回调；`conversationType` 为 `"2"` 视为群聊，`isInAtList` 为真视为提及机器人。
- 回复：群聊调用 `robot/groupMessages/send`（按 `openConversationId`），单聊调用 `robot/oToMessages/batchSend`（按发送者 `userIds`），消息类型为 `sampleText`。
- 已收到的消息先写入依赖插件提供的文档存储（`documentNamespace` 下按凭据摘要分文件）中的持久收件队列，再由依赖插件按游标取走；文档存储不可用时适配器报错 `CONNECTOR_STORAGE_UNAVAILABLE`。

## 启用与依赖

- `defaultEnabled: false`，需用户手动启用。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，`removable: true`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-assistant-channels`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现的状态、连接、断开均返回 `unavailable`，并提示检查依赖插件、工作区和凭据。
- 无 `modelSlots`。

## 配置

凭据在「插件」页本插件的连接卡片中填写，字段来自清单 `connection.fields`：

| 键             | 标签          | 机密 | 必填 |
| -------------- | ------------- | ---- | ---- |
| `clientId`     | Client ID     | 是   | 是   |
| `clientSecret` | Client Secret | 是   | 是   |

连接流程（`createChannelConnectionControl`）：

1. 必须先选择工作区，否则返回「尚未选择工作区」。
2. 凭据经依赖插件验证；验证通过后，在当前工作区创建（或更新已有的唯一一条）连接，新连接的初始值为：接收与发送均关闭、发送者名单与群名单为空、沙箱模式 `read-only`。
3. 接收与发送开关、允许的发送者与群需在消息通道配置中另行设置。由于定义声明了 `requireAllowlist: true`，发送者名单为空时不接收任何消息，群名单为空时不接收群消息。

断开会删除本提供方名下的全部连接。

## 限制与注意事项

- 同一提供方存在多条连接时，连接卡片不做选择，连接操作返回 `unavailable`，需回到消息通道配置管理。
- 只处理文字消息，不收发附件。

## 开发

- 构建：`pnpm -F @topos/assistant-channel-dingtalk build`
- 测试：`pnpm -F @topos/assistant-channel-dingtalk test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`specs/q4-voice-browser/spec.md`「本机自配消息渠道」一节）
