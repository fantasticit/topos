# @topos/assistant-channel-weixin — 微信消息通道

为助理消息通道提供微信 ClawBot 私聊接入：用户用微信扫描二维码完成授权后，本机轮询接收该账号发来的私聊消息（含图片、语音、视频、文件），并把结果回复给绑定的本人账号。本包只负责微信协议的授权与收发；连接实例、会话与投递记录由依赖的 `@topos/plugin-assistant-channels` 管理。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-assistant-channels.connectors` — 激活时向该槽注册一个连接提供方（provider 版本 `1.0.0`，提供方标识 `weixin`，显示名「微信」）。
- **连接（connection）**：清单声明 `connection.kind: "oauth"`，激活时注册通用连接实现。由于本提供方采用扫码授权，该实现的状态在尚无可用连接时、以及连接操作，都返回 `unavailable`，提示到消息通道配置界面完成扫码与路由；断开会经 `peers` 调用依赖插件的 `connector.remove` 删除本提供方名下的全部连接。
- 不声明工具、提示词节、控制方法、界面、事件、拦截器或后台服务。

提供方定义（`src/adapter.ts`）：

| 项                       | 值                                              |
| ------------------------ | ----------------------------------------------- |
| 授权方式 `auth`          | `qr`（扫码），支持输入「微信验证码」            |
| 发送者模式 `senderMode`  | `authenticated-account`（只接受扫码绑定的账号） |
| 接收任务 / 回复          | 支持 / 支持                                     |
| 主动发送 `sendProactive` | `conditional`（见下文）                         |
| 群聊 `groups`            | 不支持                                          |
| 入站附件                 | `image`、`audio`、`video`、`file`               |
| 出站附件                 | `image`、`video`、`file`                        |
| 单条文字上限 `textLimit` | 2000                                            |

授权与收发（`src/auth.ts`、`src/adapter.ts`、`src/media.ts`、`src/http.ts`）：

- 服务地址为 `https://ilinkai.weixin.qq.com`。授权时请求 `ilink/bot/get_bot_qrcode?bot_type=3` 取得二维码，二维码有效期 5 分钟；之后轮询 `ilink/bot/get_qrcode_status`，支持扫码后改址（`scaned_but_redirect`）与验证码（`need_verifycode`）。确认后保存的凭据包含 `token`、`account`、`botId`、`baseUrl`。
- 服务端返回的地址必须是 `https`、主机为 `ilinkai.weixin.qq.com` 或以 `.weixin.qq.com` 结尾、不带用户信息且端口为缺省或 443，否则拒绝并要求重新授权。
- 接收：轮询 `ilink/bot/getupdates`，以服务端返回的 `get_updates_buf` 作为游标。只处理用户消息（`message_type` 为 1）；文字取文字条目，语音取其转写文字。返回码 `-14` 视为令牌失效，进入重新授权。
- 入站附件：每条消息最多处理 10 个附件条目，下载并解密后存入依赖插件提供的媒体存储；单个附件超过 100 MiB 不接收。附件全部下载失败时，消息正文留空，并附上一条系统说明，提示请对方重新发送。
- 回复：调用 `ilink/bot/sendmessage`，文字与每个附件各发一次请求；出站附件同样受 100 MiB 上限约束，加密后上传到微信 CDN。
- `sendProactive: conditional` 的含义：发送必须带上对方最近一条消息的上下文（`context_token`），没有上下文时以 `waiting-user` 状态等待对方先发消息。
- 一次发送中已发出部分条目后再失败，投递结果报为不确定而不是失败，避免重试时重复发送已送达的条目；令牌失效时报重新授权，并标明已发出部分。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-assistant-channels`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现返回 `unavailable`。
- 无 `modelSlots`。

## 配置

本插件没有凭据字段。扫码授权、工作区、接收与发送开关都在消息通道配置界面完成；「插件」页的连接卡片只用于查看状态和断开。

## 限制与注意事项

- 不支持群聊，只处理私聊。
- 出站不支持语音附件。
- 不能在对方未发来消息时主动发起对话。

## 开发

- 构建：`pnpm -F @topos/assistant-channel-weixin build`
- 测试：`pnpm -F @topos/assistant-channel-weixin test`
- 相关设计裁决：`openspec/changes/topos-connectors/`、`openspec/changes/topos-assistant-connectors/`、`openspec/changes/topos-assistant-settings-channel-catalog/`
