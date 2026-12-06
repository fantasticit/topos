# @topos/assistant-channel-wecom — 企业微信消息通道

为助理消息通道提供企业微信智能机器人接入：用户填写智能机器人 API 模式下的机器人 ID 与 Secret，本机通过企业微信官方 SDK `@wecom/aibot-node-sdk` 的 WebSocket 客户端接收私聊消息与群内提及，并以 Markdown 消息投递回复。本包只负责企业微信协议的收发；连接实例、发送者名单、会话与投递记录由依赖的 `@topos/plugin-assistant-channels` 管理。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-assistant-channels.connectors` — 激活时向该槽注册一个连接提供方（provider 版本 `1.0.0`，提供方标识 `wecom`，显示名「企业微信」）。
- **连接（connection）**：清单声明 `connection.kind: "apiKey"`，激活时注册通用连接实现（状态 / 连接 / 断开）。该实现不在本包保存凭据，而是经 `peers` 调用依赖插件的 `connector.list`、`connector.auth.begin`、`connector.configure`、`connector.auth.cancel`、`connector.remove` 完成操作。
- 不声明工具、提示词节、控制方法、界面、事件、拦截器或后台服务。

提供方定义（`src/adapter.ts`）：

| 项                       | 值                                       |
| ------------------------ | ---------------------------------------- |
| 授权方式 `auth`          | `credentials`（填写凭据）                |
| 发送者模式 `senderMode`  | `allowlist`（未设置 `requireAllowlist`） |
| 接收任务 / 回复          | 支持 / 支持                              |
| 主动发送 `sendProactive` | `supported`                              |
| 群聊 `groups`            | 支持                                     |
| 附件                     | 未声明 `media`，仅收发文字               |
| 单条文字上限 `textLimit` | 4000                                     |

收发协议（`src/adapter.ts`）：

- SDK 在首次建立连接时才载入（`createRequire` 延迟加载），未配置本通道时不会加载 SDK 依赖树；`test/startup-imports.test.ts` 校验载入插件入口不会带上重型依赖。
- 同一组凭据只保持一个客户端。客户端需在 15 秒内收到 `authenticated` 事件，否则视为认证超时并断开；收到 `error` 事件视为连接失败。
- 入站只处理 `message.text` 事件：私聊以发送者 `userid` 作为会话；群聊以 `chatid` 作为会话，并视为已提及机器人（官方群回调只包含提及机器人的消息）。
- 回复：调用 `sendMessage` 发送 `markdown` 类型消息。连接未就绪时报可重试；服务端返回非零 `errcode` 时报失败；其它异常报结果不确定。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-assistant-channels`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现的状态、连接、断开均返回 `unavailable`，并提示检查依赖插件、工作区和凭据。
- 运行时 npm 依赖：`@wecom/aibot-node-sdk`。
- 无 `modelSlots`。

## 配置

凭据在「插件」页本插件的连接卡片中填写，字段来自清单 `connection.fields`：

| 键       | 标签          | 机密 | 必填 |
| -------- | ------------- | ---- | ---- |
| `botId`  | 机器人 ID     | 否   | 是   |
| `secret` | 机器人 Secret | 是   | 是   |

连接流程（`createChannelConnectionControl`）：

1. 必须先选择工作区，否则返回「尚未选择工作区」。
2. 凭据经依赖插件验证（即完成一次 SDK 认证）；验证通过后，在当前工作区创建（或更新已有的唯一一条）连接，新连接的初始值为：接收与发送均关闭、发送者名单与群名单为空、沙箱模式 `read-only`。
3. 接收与发送开关、允许的发送者与群需在消息通道配置中另行设置。

断开会删除本提供方名下的全部连接。

## 限制与注意事项

- 入站消息只缓存在进程内存中，等待取走的消息上限为 100 条，超出部分被丢弃；进程退出后未取走的消息不保留。
- 只处理文字消息，不收发附件。
- 同一提供方存在多条连接时，连接卡片不做选择，连接操作返回 `unavailable`，需回到消息通道配置管理。

## 开发

- 构建：`pnpm -F @topos/assistant-channel-wecom build`
- 测试：`pnpm -F @topos/assistant-channel-wecom test`
- 相关设计裁决：`openspec/changes/topos-connectors/`、`openspec/changes/topos-assistant-connectors/`
