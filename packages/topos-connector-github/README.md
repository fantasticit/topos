# @topos/connector-github — GitHub

把 GitHub 官方远程 MCP 服务接入为 Topos 的外部工具连接器，并提供一个 GitHub 页面：用户填写细粒度访问令牌后，agent 可在任务中调用 GitHub 官方 MCP 提供的仓库、议题与拉取请求工具；用户可在页面中按当前工作区的本地 Git 仓库浏览对应 github.com 仓库的 Issue 与 PR。服务器配置、工具发现与调用审批由依赖的 `@topos/plugin-mcp` 负责；本包贡献连接器定义、只读数据读取、两个控制方法与页面。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-mcp.connectors` — 激活时向该槽注册一个 MCP 连接器提供方（连接器标识 `github`，显示名「GitHub」）。
- **连接（connection）**：清单声明 `connection.kind: "apiKey"`，激活时注册通用连接实现：连接时把令牌写入服务器草稿，经 `peers` 调用依赖插件的 `mcp.upsert` 保存、`mcp.activate` 测试并启用；测试未通过返回 `error`。状态查询 `mcp.list`，断开调用 `mcp.remove`。
- **工具**：本包不在清单中声明工具；可用工具由 GitHub 官方 MCP 服务在连接后列出，最终权限由令牌的仓库范围和权限决定。
- **控制方法（control）**：
  - `github.repository` — 解析当前工作区（或用户选定目录）所在的本地 Git 仓库及其 github.com 远端，返回 `root`、`repos` 与已选仓库；传 `remember: true` 时把所选目录与仓库保存为该工作区的偏好。
  - `github.items` — 读取指定仓库的 Issue（`kind: "issues"`）或 PR（`kind: "pulls"`）列表（按页）或单条详情（按 `number`）。仓库必须与本地 Git 远端匹配；实际读取经 `peers` 调用 `@topos/plugin-mcp` 的 `mcp.connector-read`，由依赖插件用已保存的连接调用本包的 `read`。
  - 两个方法都要求参数中的 `workspaceId` 与当前上下文工作区一致。
- **界面（surface）**：`repository-items`，`slot: "route"`、`layout: "page"`、`lifecycle: "runtime"`，标题「GitHub」，入口 `dist/surface-app/index.html`。页面提供 Issues / PR 切换、分页、刷新、详情（Markdown 正文与「在 GitHub 查看」，以外部浏览器打开原文）、仓库选择与「选择本地仓库…」；读取失败时提供重试与跳转到连接设置。
- 不声明提示词节、事件、拦截器或后台服务。

实现要点：

- MCP 服务器（`src/index.ts`）：托管服务器 ID `managed-github`，命令占位 `topos-managed:github`，`toolApproval: "ask"`，连接超时 180000 ms、调用超时 120000 ms；令牌保存在环境变量 `GITHUB_TOKEN`。运行时解析为 `streamable-http` 传输，地址 `https://api.githubcopilot.com/mcp/`，以该令牌作为 Bearer 凭据。
- 本地仓库（`src/repository.ts`）：执行 `git rev-parse --show-toplevel` 与 `git remote -v`（超时 10 秒），只识别 `https://github.com/`、`ssh://git@github.com/`、`git@github.com:` 三种远端写法；子进程环境去掉 `GIT_*`、`TOPOS_*` 与 `GITHUB_TOKEN`。
- 数据读取（`src/reader.ts`）：请求 `https://api.github.com/repos/<owner>/<repo>/{issues|pulls}`，列表每页 20 条（`state=all`），超时 15 秒、拒绝重定向；Issue 列表排除 PR；标题截断到 500 字符、正文截断到 30000 字符；PR 返回源提交 `head`。401 / 403 / 404 报无权限读取，429 或额度归零报请求额度已用尽。
- 仓库偏好（`src/repository-preference.ts`）：按用户与工作区保存在用户数据文档 `connector-github/<workspaceId>.json` 中，内容为本地仓库根目录与仓库名。
- 页面列表缓存：60 秒内视为新鲜，最多缓存 24 页。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-mcp`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现返回 `unavailable`；`github.items` 在没有 `peers` 时报「外部工具不可用，请在插件设置中启用」。
- 无 `modelSlots`。

## 配置

令牌在「插件」页本插件的连接卡片中填写，字段来自清单 `connection.fields`：

| 键      | 标签           | 机密 | 必填 | 占位           |
| ------- | -------------- | ---- | ---- | -------------- |
| `token` | 细粒度访问令牌 | 是   | 是   | `github_pat_…` |

- 连接前必须选择工作区，否则返回「验证工具服务需要工作区」。
- 清单 `docsUrl` 指向 GitHub 关于个人访问令牌的官方文档。建议只授权当前工作所需的仓库和操作；令牌保存后不在界面回显。

## 限制与注意事项

- 页面只浏览 github.com 上的仓库，且仓库必须能从本地 Git 远端解析得到；对远端只读。
- 页面读取的 Issue / PR 数据使用连接器保存的同一令牌，令牌缺失时报「请先在外部工具的 GitHub 连接中配置访问令牌」。
- 清单 `connection.description` 提到「外部执行服务为可选能力，用于将 Issue 或 PR 交给本机其他助手修复」；本包源码不包含该执行能力。

## 开发

- 构建：`pnpm -F @topos/connector-github build`（先 `tsc`，再用 `vite.surface.config.ts` 构建页面到 `dist/surface-app`）
- 测试：`pnpm -F @topos/connector-github test`
- 相关设计裁决：`openspec/changes/topos-github-plugin-page/`、`openspec/changes/topos-github-conversation/`、`openspec/changes/topos-notion-tencent-connectors/`
