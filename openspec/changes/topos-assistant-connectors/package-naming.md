# 助理消息通道与工具连接器的包名边界

## 2026-09-07 核对与调整

助理消息通道接收外部消息、路由任务、回答交互并把结果投递回原会话。工具连接器让运行中的模型调用文档、表格、日程等外部服务。二者的授权、生命周期与职责不同，不能仅用同一个 connector 包名前缀表达。

| 原包名 / 目录                                        | 当前包名 / 目录                                                        | 职责                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| `@topos/plugin-connectors` / `topos-connectors`      | `@topos/plugin-assistant-channels` / `topos-plugin-assistant-channels` | 助理消息通道协议、提供方注册、收件任务路由、发件投递状态       |
| `@topos/connector-weixin` / `topos-connector-weixin` | `@topos/assistant-channel-weixin` / `topos-assistant-channel-weixin`   | 微信助理消息收发提供方                                         |
| `@topos/connector-wecom` / `topos-connector-wecom`   | `@topos/assistant-channel-wecom` / `topos-assistant-channel-wecom`     | 企业微信消息通道实现；包存在不代表产品重新展示企业微信助理入口 |

`@topos/plugin-mcp` 仍负责工具连接器执行。飞书业务接入的控制与认证目前在 `topos-host/src/connectors/lark-cli`，经 MCP 配置与工具通路接入。飞书助理的消息适配器目前在 `topos-host/src/connectors/feishu-*`，经助理消息通道提供方接入；没有独立的飞书通道包。宿主 `connectors` 目录仍包含这两类实现，本次包名调整不声称已经完成目录拆分或飞书包提取。

## 兼容性

更新源码导入、工作区依赖、测试别名、依赖边界检查和桌面 sidecar 打包清单。锁文件仅更新包名与工作区链接，不升级依赖。

现有 `topos.connectors` 能力标识、`connectors` 注册键、RPC 名称、连接提供方 ID、DocStore 路径、绑定 ID、会话 ID 和凭据键继续保留。这些是已有协议与持久化身份，不因产品命名调整而重建，避免使存量绑定、待投递消息或用户开关失效。旧设计文件保留历史包名，本说明是当前包名映射。

## 同步主干后的微信修复

PR #88 在 #85 合入后重新基于主干整理。保留主干的共享助理会话归属校验和助理启用/工作区校验，避免远程输入接管本地未决问题；同时保留新任务取消旧确认、批量新消息重分类及并发认领保护。远程答复处理抽取到宿主 `connectors/remote-interaction.ts`，由原调度入口调用。

共享会话中的远程新任务只调用 `abortCurrentRun` 中断旧运行，不调用会清空整个输入队列的 `interruptSession`。本地已排队的后续输入继续保留。该场景已有回归，恢复旧的整会话中断调用会使保留队列的断言失败。
