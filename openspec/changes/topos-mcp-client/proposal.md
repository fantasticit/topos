# MCP 客户端接入

> 后续产品入口修正：[topos-assistant-connectors](../topos-assistant-connectors/proposal.md) 将 MCP 管理纳入统一外部连接器入口，替代本文的独立「MCP 服务」主页签位置。配置所有权、运行时、审批、秘密保护与测试后启用约束保持有效。

## 动机

Topos 目前只能使用随运行时装配的一方工具，用户无法把本机或远端 MCP 服务器接入同一套
审批、会话审计和派生运行白名单。桌面端与 CLI 也没有共享的 MCP 配置入口。

## 变更

- 新增一方能力包 `@topos/plugin-mcp`，支持 stdio 与 Streamable HTTP。
- 在用户级 `config.json` 的 `extensions['topos.mcp']` 保存独立版本配置。
- 顶层运行建立一次 MCP 连接池并冻结工具快照；派生运行只通过既有专家白名单取得工具。
- 将 MCP 调用纳入 `host.tool` 审批、失败预算、BlobStore 附件和会话审计。
- 桌面宿主提供结构化 RPC，CLI 与桌面「插件 → MCP 服务」共同读写同一份配置。

## 不在本次范围

resources、prompts、sampling、roots、logging、tasks、MCP Apps、OAuth、HTTP+SSE、运行中热更新，
以及把二进制工具结果直接注入模型多模态上下文。
