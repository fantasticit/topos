# @topos/connector-notion — Notion

把 Notion 官方远程 MCP 服务接入为 Topos 的外部工具连接器：用户在浏览器中完成 Notion 官方授权并通过工具检测后，agent 可在任务中调用 Notion 提供的工作区资料搜索与读取、页面及数据库内容创建与更新等工具。本包只提供连接器定义与启动方式；服务器配置、工具发现、调用审批与授权撤销由依赖的 `@topos/plugin-mcp` 负责。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-mcp.connectors` — 激活时向该槽注册一个 MCP 连接器提供方（连接器标识 `notion`，显示名「Notion」，在连接器目录中列出）。
- **连接（connection）**：清单声明 `connection.kind: "oauth"`，激活时注册通用连接实现。已有启用的 `managed-notion` 服务器时状态为已连接；否则状态与连接操作都返回 `unavailable`，提示到依赖插件的连接器配置中完成浏览器授权。断开会经 `peers` 调用依赖插件的 `mcp.remove` 删除该服务器。
- **工具**：本包不在清单中声明工具；可用工具由 Notion 远程 MCP 服务在连接后列出。
- 不声明提示词节、控制方法、界面、事件、拦截器或后台服务。

连接器定义（`src/index.ts`）：

- 托管服务器 ID：`managed-notion`；启动命令占位：`topos-managed:notion`。
- 新建的服务器草稿：`transport: stdio`、`toolApproval: "ask"`（工具调用默认需要审批）、连接超时 180000 ms、调用超时 120000 ms。
- 运行时解析为用当前 Node 进程运行 `mcp-remote` 的 `dist/proxy.js`，代理到 `https://mcp.notion.com/mcp`，并以 `--static-oauth-client-metadata` 传入客户端名称。
- OAuth 凭据目录：通过环境变量 `MCP_REMOTE_CONFIG_DIR` 指向依赖插件分配的连接器凭据根目录下的 `notion/<服务器 ID 的 SHA-256>`，按服务器实例隔离；删除连接器时整目录清除。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-mcp`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现返回 `unavailable`，并提示检查依赖插件、工作区、凭据与网络。
- 运行时 npm 依赖：`mcp-remote`。
- 无 `modelSlots`。

## 配置

无需填写字段。在 MCP 连接器管理页面保存后选择「测试并启用」，在浏览器中完成 Notion 官方授权；授权完成并检测成功后才能使用。

## 限制与注意事项

- `openspec/changes/topos-notion-tencent-connectors/tasks.md`「已知口子」记载：真实账号授权与业务读写、Windows 客户端端到端验收尚未执行。

## 开发

- 构建：`pnpm -F @topos/connector-notion build`
- 测试：`pnpm -F @topos/connector-notion test`
- 相关设计裁决：`openspec/changes/topos-notion-tencent-connectors/`
