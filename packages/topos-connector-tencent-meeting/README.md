# @topos/connector-tencent-meeting — 腾讯会议

把腾讯会议命令行工具 `tmeet` 封装为 Topos 的外部工具连接器：用户在腾讯会议官方页面完成账号授权后，agent 可在任务中创建、查询、修改、取消会议，并查询和管理会议受邀成员。本包随附 `tmeet` 组件、负责授权流程与工具实现；服务器配置、工具发现、调用审批与授权撤销由依赖的 `@topos/plugin-mcp` 负责。

## 能力

- **扩展槽（consumed）**：`@topos/plugin-mcp.connectors` — 激活时向该槽注册一个 MCP 连接器提供方（连接器标识 `tencent-meeting`，显示名「腾讯会议」）。
- **连接（connection）**：清单声明 `connection.kind: "oauth"`，激活时注册通用连接实现。已有启用的 `managed-tencent-meeting` 服务器时状态为已连接；否则状态与连接操作都返回 `unavailable`，提示到依赖插件的连接器配置中完成授权。断开会经 `peers` 调用依赖插件的 `mcp.remove` 删除该服务器。
- **工具**：清单不声明工具；连接后由本包的客户端向 MCP 列出以下 8 个工具（`src/commands.ts`）：
  - `meeting_list` — 查询进行中及即将开始的会议（只读）
  - `meeting_get` — 查询会议详情（只读）
  - `meeting_create` — 创建会议，必填 `subject`、`start`、`end`
  - `meeting_update` — 修改会议，必填 `meeting-id`，只传需要修改的字段
  - `meeting_cancel` — 取消会议，周期性会议用 `meeting-type` 指定单次（0）或整个系列（1）
  - `meeting_invitees-list` — 查询会议受邀成员（只读）
  - `meeting_invitees-add` — 添加受邀成员，必填 `meeting-id`、`invitees`
  - `meeting_invitees-remove` — 移除受邀成员，必填 `meeting-id`、`invitees`
- 不声明提示词节、控制方法、界面、事件、拦截器或后台服务。

工具实现要点（`src/commands.ts`、`src/client.ts`）：

- 每个工具对应一条 `tmeet` 子命令，参数按登记的字段与类型校验（字符串、非负整数、布尔），不接受未登记的参数，输出格式固定为 JSON。认证、日志和任意 API 不作为业务工具开放。
- 打开客户端时校验本地登录状态与保存的账号 OpenId 一致，并用一次只读请求（`meeting list --page-size=1`）确认远端仍可访问；每次调用工具前再次核对账号未变化。
- 只读工具标注 `readOnlyHint`，其余标注 `destructiveHint`。

## 启用与依赖

- `defaultEnabled: true`。
- 发行：只出现在 `distribution/topos-plugin-bundles.json` 的 `desktop` profile，`removable: false`，`nativeCapabilities` 为空。
- 依赖：`@topos/plugin-mcp`（`^0.0.1`，`required: true`，同时列于 `requires`）。依赖缺席或不可用时，连接实现返回 `unavailable`，并提示检查依赖插件、工作区、凭据与网络。
- 运行时 npm 依赖：`tar`。
- 无 `modelSlots`。

## 配置

无需填写字段。在 MCP 连接器管理页面启动接入流程，依次经过三步（`src/setup.ts`）：

1. **安装组件**：从随包归档 `assets/tmeet-1.0.16-topos.1.tgz` 解出当前平台的可执行文件，校验归档与可执行文件的 SHA-256（`assets/build.json`）以及 `--version` 输出后，原子替换到依赖插件分配的连接器凭据根目录下的 `tmeet/<版本>/`。
2. **账号授权**：运行 `tmeet auth login --no-browser`（超时 360 秒），界面显示授权链接；链接必须是 `https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html` 且带 `code` 参数才会展示。
3. **检测连接**：验证账号与可用能力，成功后保存服务器 `managed-tencent-meeting`（`toolApproval: "ask"`），环境变量 `TOPOS_MEETING_PROFILE` 与 `TOPOS_MEETING_IDENTITY` 分别记录本次授权的账号目录 ID 与 OpenId。

每次授权使用独立目录 `tmeet-accounts/<UUID>`；授权失败、取消或删除连接器时删除该目录。

## 限制与注意事项

- 只支持 macOS arm64 / x64、Windows x64、Linux x64 / arm64，其他平台报「暂不支持当前系统架构」。
- 随包组件基于官方 v1.0.16，关闭了非 GET 请求的重试（构建步骤见 `tools/build-tencent-meeting.mjs`）。
- 清理只删除本实例目录，不调用全局 `auth logout`：Windows 上官方 CLI 的凭据保存在固定注册表项，可能与其他使用方共享，因此不承诺撤销平台授权或删除共享凭据。
- `openspec/changes/topos-notion-tencent-connectors/tasks.md`「已知口子」记载：真实账号授权与业务读写、Windows 客户端端到端验收尚未执行；安装组件版本探测曾出现一次 10 秒超时，根因未确认。

## 开发

- 构建：`pnpm -F @topos/connector-tencent-meeting build`
- 测试：`pnpm -F @topos/connector-tencent-meeting test`
- 相关设计裁决：`openspec/changes/topos-notion-tencent-connectors/`
