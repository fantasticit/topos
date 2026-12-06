# @topos/plugin-code-intelligence — 代码智能

为桌面端提供按工作区启用的 TypeScript 类型信息查询。插件只使用当前工作区 `node_modules/typescript/lib/tsserver.js` 中已安装的语言服务，通过平台授予的本机进程能力以系统 `node` 启动它，查询指定文件位置的类型说明。插件不下载工具链，也不向 agent 贡献工具。

## 能力

- **控制方法（control）**，均要求参数 `workspaceId`，数据作用域为当前用户：
  - `code-intelligence.probe` — 返回本工作区是否可用（工作区内存在 `tsserver.js` 且宿主提供进程任务能力）、`automaticDownload: false`，以及本工作区已保存的启用记录。
  - `code-intelligence.configure` — 保存本工作区是否启用（参数 `enabled` 必须为布尔值，`expectedRevision` 用于修订号校验）。
  - `code-intelligence.quick-info` — 对参数 `path`、`line`、`offset` 指定的位置向语言服务发送 `open` 与 `quickinfo` 请求并返回结果；本工作区未启用时返回 `CAPABILITY_DISABLED`。
- **界面（surface）**：`code-intelligence`，slot `settings`，`settingsPlacement: pane`，`settingsGroup: data-security`，`settingsOrder: 40`。包含两组设置：「TypeScript 语言服务」（启用开关，服务不可用时禁用）与「查询类型信息」（输入工作区内相对路径、行、列后查询类型）。
- **存储**：用户级数据目录 `code-intelligence`，每个工作区一份启用记录（以 `workspaceId` 为文档 id）。

## 启用与依赖

- 能力键 `code-intelligence-capability`，`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`（可移除）；未进入 `cli` profile。
- `nativeCapabilities: ["process"]`，请求 id `language-service`，可执行文件 `node`（`source: system`，`userSelected: true`）。授权策略要点：
  - 参数无固定前缀、允许追加，最多 1024 个、合计 65536 字节；
  - 环境变量只继承 `PATH`、`LANG`，无字面量与密钥槽；
  - 工作目录只允许 `workspace`；
  - `network: false`、`gui: false`，信号只允许 `terminate`；
  - `readyDeadlineMs: 5000`，`health: process`，不自动重启（`restart.maxAttempts: 0`）。
- 无 `requires`、无插件依赖、无 `modelSlots`。

## 配置

配置在桌面端设置中的「代码智能」面板完成，按工作区分别启用，启用状态默认关闭（未保存记录时 `quick-info` 拒绝执行）。没有用户级 `config.json` 配置项或环境变量。

## 限制与注意事项

- 只支持 TypeScript / JavaScript：语言服务必须位于工作区自身的 `node_modules/typescript/lib/tsserver.js`（解析真实路径后须仍在工作区内），被查询文件须在工作区内且扩展名匹配 `.[cm]?[jt]sx?`。
- 每次查询单独启动一次语言服务进程，查询结束后停止；启动参数带 `--disableAutomaticTypingAcquisition`。
- 单次查询 15 秒超时；语言服务输出超过 1 MiB 时中止。
- 当前只实现类型信息（`quickinfo`）查询，没有跳转定义等其它语言服务请求。

## 开发

- 构建：`pnpm -F @topos/plugin-code-intelligence build`（`tsc` 后用 `vite.surface.config.ts` 构建设置面板）
- 测试：`pnpm -F @topos/plugin-code-intelligence test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`（`specs/q2-workbench/spec.md`）
