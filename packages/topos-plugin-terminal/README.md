# @topos/plugin-terminal — 工作区命令终端

在桌面端会话中提供绑定到当前工作区与任务的交互式终端：以伪终端（PTY）启动用户本机的 Shell，工作目录固定为工作区目录，支持输入、调整尺寸、中断与关闭。另在设置中提供「开发偏好」面板，用于选择终端使用的 Shell。

## 能力

- **控制方法（control）**，共 10 个（`src/control.ts`、`src/preferences.ts`，按用户作用域存储）：
  - `terminal.shells` — 列出本机可用的 Shell（非 Windows 平台依次查找 `zsh`、`bash`、`fish`、`sh`；Windows 查找 `pwsh`、`powershell`、`cmd`），在 `PATH` 中查找，非 Windows 平台另查 `/bin`、`/usr/bin`
  - `terminal.preferences.read` — 读取 Shell 偏好与可用 Shell 列表
  - `terminal.preferences.save` — 保存 Shell 偏好（`shellId` 取 `auto` 或上述 Shell 名，带 `expectedRevision`）
  - `terminal.open` — 为指定 `workspaceId`、`sessionId` 打开终端，需给出 `requestId` 与 `columns`、`rows`；同一 `requestId` 重复调用返回同一个终端
  - `terminal.list` — 列出当前用户未关闭的终端
  - `terminal.read` — 按 `afterSequence` 增量读取输出，返回的 `gap` 表示缓冲区已丢弃了部分更早的输出
  - `terminal.write` — 向终端写入非空文本
  - `terminal.resize` — 调整终端尺寸
  - `terminal.interrupt` — 向终端进程发送中断信号
  - `terminal.close` — 关闭终端
- **界面（surface）**：
  - `terminal-workspace`「工作区命令终端」，slot `conversation-tab`，`layout: page`，`order: 400`。界面以 250 ms 间隔轮询 `terminal.read` 获取输出。
  - `developer-settings`「开发偏好」，slot `settings`，`layout: panel`，`settingsPlacement: pane`，归入 `data-security` 分组（`settingsOrder: 41`），用于选择 Shell（含「自动选择」）。
- **存储**：用户级，数据目录 `terminal-sessions`（终端描述记录）与 `terminal-preferences`（Shell 偏好）。

## 启用与依赖

- 能力键 `terminal-capability`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`。不在 `cli` profile 中。
- 本机原生能力：`process`，`requestId: "interactive"`，可执行项为 `shell-sh`、`shell-bash`、`shell-zsh`、`shell-fish`、`shell-pwsh`、`shell-powershell`、`shell-cmd`（均为 `source: system`、`userSelected: true`）。授权策略要点：工作目录只允许 `workspace`；环境变量只继承 `PATH`、`LANG`；`network: false`、`gui: false`；允许信号 `terminate`、`interrupt`；`pty: true`；参数前缀为空、允许追加参数（最多 1024 个、65536 字节）；就绪时限 5000 ms；不自动重启。
- 不声明 `requires`、`dependencies` 与 `modelSlots`。

## 配置

- Shell 偏好存于用户级 `terminal-preferences` 数据目录的 `settings` 文档，字段 `shellId`（`auto` 或具体 Shell 名），通过「开发偏好」面板修改。
- 选择逻辑：偏好为 `auto` 或所选 Shell 不可用时，使用可用列表中的第一个；后一种情况在终端描述中标记 `fallback: true`。

## 限制与注意事项

- 打开终端要求宿主提供进程任务能力且目标会话存在，否则返回 `TERMINAL_UNAVAILABLE`。
- 每个用户在同一运行时内最多 16 个处于启动或运行状态的终端，登记总数上限 1024。
- 终端尺寸的行列数须为 1–1000 的整数。
- 输出缓冲最多保留 256 段、256 KiB，超出时丢弃最早的输出。
- 输出缓冲与运行中的进程只存在于当前进程内存；宿主重启后，`terminal.list` 把仍记为启动中或运行中的终端报告为 `interrupted`。
- 每次调用都会校验终端所属的工作区、会话与 `generation`；会话已不存在时终端被关闭并返回 `ACCESS_DENIED`。
- 启动失败会归类为 `authorization`、`component-not-executable`、`component-missing`、`workspace`、`shell`、`process` 或 `unknown`，并写入终端描述的 `failureKind` / `failureReason`。

## 开发

- 构建：`pnpm -F @topos/plugin-terminal build`（依次构建 `terminal-workspace` 与 `developer-settings` 两个界面入口）
- 测试：`pnpm -F @topos/plugin-terminal test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`
