# @topos/assistant-channel-welink — WeLink 消息通道

为助理消息通道提供 WeLink 助手接入：用户在 WeLink 中扫描二维码授权创建助手后，本机通过 WeLink 的 WSS 网关接收私聊与群聊任务，并沿网关会话投递助理回复。本包只负责 WeLink 协议的授权与收发；连接实例、发送者名单、会话与投递记录由依赖的 `@topos/plugin-assistant-channels` 管理。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-assistant-channels.connectors` — 激活时向该槽注册一个连接提供方（provider 版本 `1.0.0`，提供方标识 `welink`，显示名「WeLink」）。
- **连接（connection）**：清单声明 `connection.kind: "oauth"`，激活时注册通用连接实现。由于本提供方采用扫码授权，该实现的状态在尚无可用连接时、以及连接操作，都返回 `unavailable`，提示到消息通道配置界面完成扫码与路由；断开会经 `peers` 调用依赖插件的 `connector.remove` 删除本提供方名下的全部连接。
- 不声明工具、提示词节、控制方法、界面、事件、拦截器或后台服务。

提供方定义（`src/adapter.ts`）：

| 项                       | 值                                       |
| ------------------------ | ---------------------------------------- |
| 授权方式 `auth`          | `qr`（扫码）                             |
| 发送者模式 `senderMode`  | `allowlist`（未设置 `requireAllowlist`） |
| 接收任务 / 回复          | 支持 / 支持                              |
| 主动发送 `sendProactive` | `conditional`（见下文）                  |
| 群聊 `groups`            | 支持                                     |
| 附件                     | 未声明 `media`，仅收发文字               |
| 单条文字上限 `textLimit` | 4000                                     |

授权与收发（`src/auth.ts`、`src/gateway.ts`、`src/inbox.ts`、`src/messages.ts`）：

- 环境：凭据中 `environment` 为 `uat` 时使用 `https://api.uat.welink.huawei.com`，否则使用生产地址 `https://api.inner.welink.huawei.com`。
- 扫码：向 `/assistant-api/nologin/we-crew/im-register/qrcode` 申请二维码（携带本机首个非内部网卡的 MAC 地址），二维码有效期 120 秒；之后轮询 `qrcode-detail/<code>`。确认后保存的凭据为 `ak`、`sk`、`environment`。扫码请求超时 15 秒，并拒绝重定向。
- 网关：连接 `<环境地址>/appstore-gateway/ws/agent`（`wss`），握手超时 15 秒、心跳间隔 30 秒；网关停止回应心跳时主动断开。同一组凭据只保持一个正在建立或可用的网关连接。
- 证书：WeLink 内网扫码接口与 WSS 网关使用自签证书，这两条连接各自设置 `rejectUnauthorized: false`；证书例外只作用于这两条连接。
- 入站：群聊消息会去掉开头的 `@提及` 前缀；成员、群与回复会话标识取自网关消息。待确认的接收批次在断线后保留，按游标重交。
- 回复：沿入站消息携带的网关会话发送。`sendProactive: conditional` 的含义是：没有会话上下文时以 `waiting-user` 状态等待对方先发消息。
- 兼容：旧版扫码保存的凭据（含 `gatewayUrl`）继续沿用原有成员及会话标识；拨号仍只使用受信任的环境地址。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-assistant-channels`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现返回 `unavailable`。
- 运行时 npm 依赖：`ws`。
- 无 `modelSlots`。

## 配置

本插件没有凭据字段。扫码授权、工作区、名单、接收与发送开关都在消息通道配置界面完成；「插件」页的连接卡片只用于查看状态和断开。

## 限制与注意事项

- 入站消息只缓存在进程内存中，等待取走的消息上限为 100 条，超出部分不入队；进程退出后未取走的消息不保留。
- 只处理文字消息，不收发附件。
- 不能在没有网关会话上下文时主动发起对话。

## 开发

- 构建：`pnpm -F @topos/assistant-channel-welink build`
- 测试：`pnpm -F @topos/assistant-channel-welink test`
- 相关设计裁决：`openspec/changes/topos-welink-connector/`
