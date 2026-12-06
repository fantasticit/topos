# @topos/plugin-mcp — 外部工具集成

把用户配置的 MCP 服务器（stdio 与 Streamable HTTP 两种传输）接入运行，使远程工具与一方工具走同一套审批、会话审计与派生运行白名单。配置保存在用户级 `config.json`，桌面端经「插件」页的配置页管理，命令行经 `mcp` 子命令管理。新添加或连接配置发生变化的服务器缺省处于停用状态，须通过连接测试后再启用。

## 能力

- **工具**：清单不声明固定工具。运行时按已启用服务器报告的工具动态生成：
  - `toolLoading: 'eager'` — 每件远程工具一件工具，名为 `mcp__<服务器 id>__<远程工具名>`；远程名含非常规字符或总长超过 64 时规整并附加摘要后缀（`src/tool-name.ts`）。
  - `toolLoading: 'deferred'`（缺省）— 整台服务器折成一件入口工具 `mcp_<服务器 id>`，入参 `action` 取 `describe`（取工具说明与入参，只读本地已取回的元数据）或 `call`（调用工具）（`src/gateway.ts`）。
  - 清单声明了 `runToolSessionAccess: true`（协议 1.19）：上述运行期工具对认领会话的插件代会话执行方开放，调用仍走同一套审批与边界。
- **控制方法（control）**：
  - 配置管理：`mcp.list`、`mcp.upsert`、`mcp.remove`、`mcp.set-enabled`、`mcp.import`
  - 连接：`mcp.test`（连接测试）、`mcp.activate`（测试通过后启用；测试期间配置若被改动则取消启用）
  - 托管连接器：`mcp.connectors`、`mcp.connector-connect`、`mcp.connector-status`、`mcp.connector-cancel`、`mcp.configure-managed`
  - `mcp.readiness` — 就绪自报（`declares.readiness.status`）。只读用户级配置、不建立连接；判据为「添加过服务器，但全部已停用」。
  - `mcp.connector-read` — 仅限插件间经 `peers` 调用（`peerOnlyControls`），只返回调用方插件自己拥有的连接器的读取结果。
- **界面（surface）**：
  - `mcp`，slot `settings`，`settingsPlacement: plugin` — 工具连接设置页。
  - `setup-request`，slot `input-request` — 运行准备阶段请求用户配置外部服务的内联表单。
- **命令行（cliCommands）**：`mcp` — 子命令 `list`、`add`、`update`、`remove`、`enable`、`disable`、`trust`、`untrust`、`test`、`import [--replace]`（`src/cli-args.ts`）。`add` / `update` 的参数包括 `--name`、`--command`、`--url`、`--arg`、`--cwd`、`--env`、`--header`、`--bearer-env`、`--secret`、`--delete-secret`、`--allow-insecure-http` / `--no-allow-insecure-http`、`--tool-loading`、`--connect-timeout`、`--call-timeout`。`list` 输出的配置已脱敏。
- **运行贡献**：`mcp.runtime`
  - 准备阶段：所选专家包的 `extensions["@topos/plugin-mcp"].services` 声明了所需服务、且该服务未配置或工具不可用时，经 `setup-request` 请求用户配置，连接通过后继续原任务，也可跳过。同一会话只提示一次（`src/preparation.ts`、`src/requirements.ts`）。
  - 挂接阶段：打开已启用服务器的连接，把工具并入本次运行，并为它们装上审批边界；无法连接的服务器被隔离，并发出 `MCP_SERVER_UNAVAILABLE` 警告通知（`src/run.ts`）。
  - 连接诊断落盘：连接测试结果、运行时连不上 / 发现失败 / 撞名隔离、工具调用在连接层失败（调用方取消的除外），都写进当前用户集成目录下的 `mcp-server-status.json`；运行时重新连上只清掉先前的未通过。记录带连接配置摘要，配置一改即不再采信；`mcp.list` 随清单返回 `statuses`，设置页打开时按连接测试结果同样展示（`src/server-status.ts`）。
  - 服务器发起的表单与 URL 两类信息征询（elicitation）转为平台的用户输入请求（`src/elicitation.ts`）。
- **扩展槽（provided）**：`@topos/plugin-mcp.connectors`（`cardinality: many`，`scope: process`）— 供托管连接器提供方登记连接器定义（接入方式为 OAuth、分步流程或凭据表单三种之一）；设置页按通用视图渲染，不识别具体提供方标识（`src/connectors/types.ts`）。

## 启用与依赖

- 能力键 `mcp`，`defaultEnabled: true`。
- 发行：出现在 `distribution/topos-plugin-bundles.json` 的 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires`、`dependencies` 与 `modelSlots` 均为空。
- 环境变量 `TOPOS_MCP` 取 `0`、`false`、`off` 或空串时，运行准备与挂接两个阶段都跳过，本次运行不接入任何 MCP 服务器；未设置时视为开启。

## 配置

用户级 `config.json` 的 `extensions["topos.mcp"]`，版本号 `1`（`src/types.ts`、`src/config.ts`）：

```json
{
  "version": 1,
  "servers": [
    {
      "id": "local-tools",
      "name": "本机工具",
      "transport": "stdio",
      "enabled": false,
      "toolApproval": "ask",
      "toolLoading": "deferred",
      "command": "node",
      "args": ["server.mjs"],
      "env": { "API_TOKEN": { "source": "env", "name": "API_TOKEN" } }
    },
    {
      "id": "remote-tools",
      "name": "远程工具",
      "transport": "streamable-http",
      "enabled": false,
      "toolApproval": "ask",
      "url": "http://127.0.0.1:8080/mcp",
      "bearer": { "source": "env", "name": "MCP_TOKEN" }
    }
  ]
}
```

- 公共字段：`id`（1 至 32 位小写 slug，不得重复）、`name`、`enabled`、`toolApproval`（`ask` / `trusted`）、可选 `toolLoading`（`eager` / `deferred`，缺省 `deferred`）、可选 `connectTimeoutMs` / `callTimeoutMs`（正整数）。
- stdio：`command`、可选 `args`、`cwd`（须为绝对路径）、`env`。
- streamable-http：`url`（http 或 https）、可选 `bearer`、`headers`、`allowInsecureHttp`。非本机（`localhost`、`127.0.0.1`、`[::1]` 以外）的明文 HTTP 地址须显式设置 `allowInsecureHttp`；URL 不得内嵌凭据（`src/sdk-connection.ts`）。
- 秘密值写成 `{ "source": "env", "name": "<环境变量名>" }` 或 `{ "source": "literal", "value": "…" }`。
- `import` 读取含 `mcpServers` 对象的配置文件，可加 `--replace` 替换现有列表（`src/import.ts`）。
- 审批：`toolApproval: ask` 的服务器，其工具调用经 `host.tool` 审批；入口工具的 `describe` 不需要审批。用户在某工作区允许过的服务器按连接配置摘要记录，连接配置变化或服务器被移除时，当前用户各工作区里按旧配置给出的允许失效（`src/workspace-approval.ts`、`src/manage.ts`）。
- 启用规则：新增服务器、或连接配置发生变化的服务器一律存为停用；审批策略从 `ask` 改为 `trusted` 时也会被停用（`src/manage.ts`）。

## 限制与注意事项

- 只支持 `stdio` 与 `streamable-http` 两种传输，其它取值视为配置无效。已弃用的 HTTP+SSE 传输仅经导入（`type: "sse"`）接入：存为 `streamable-http` 并带 `legacySse: true`，连接时改用官方 SDK 的 SSE 客户端传输、按旧协议协商；编辑时沿用该标记，界面不提供切换。SSE 事件流与其它 HTTP 响应同受 8 MiB 累计上限约束，一次连接内事件流累计超过上限即断开。
- 配置版本号不是 `1`、服务器列表不是数组或 `id` 重复时，整份配置判为无效。

## 开发

- 构建：`pnpm -F @topos/plugin-mcp build`（含设置页界面的两次 vite 构建）；测试：`pnpm -F @topos/plugin-mcp test`。
- 相关设计裁决：
  - `openspec/changes/topos-mcp-client/`（客户端接入、配置所有权、审批与测试后启用）
  - `openspec/changes/topos-assistant-connectors/`（统一外部连接器入口）
  - `openspec/changes/topos-prompt-hygiene-and-web-access/`（按需加载入口工具，§二）
  - `openspec/changes/topos-mcp-tool-loading-ui/`（「工具加载」一格的界面）
  - `openspec/changes/topos-mcp-whitelist-in-plugin/`（白名单映射回收进插件）
  - `openspec/changes/topos-notion-tencent-connectors/`（托管连接器的通用注册与授权流程）
  - `openspec/changes/topos-plugin-readiness-status/`（就绪自报）
