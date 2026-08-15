# topos-desktop

Tauri 2 薄壳：系统 WebView + 捆绑的 Node sidecar（`@topos/host`）。与 `@topos/cli` **平齐、不共享 daemon**。

## 体积目标

安装包目标 **40–70 MB**（按平台×架构各打一份）。不捆绑 Chromium，不压缩 Node 二进制。

## 三端依赖

| 端   | 包              | 职责                   |
| ---- | --------------- | ---------------------- |
| 宿主 | `@topos/host`   | 组合根、控制面、多会话 |
| 界面 | `@topos/app`    | React 转录与管理工作台 |
| 壳   | `topos-desktop` | 窗口 / spawn / 更新器  |

## 切包

- `macos-arm64`
- `macos-x64`
- `windows-x64`
- `linux-x64`

Linux 依赖 **webkit2gtk**，安装说明见发行注记；不为它回退 Electron。

## 与 CLI 的关系

同一套 `@topos/core` 与 `AGENT_HOME`。GUI 不 `spawn('topos')`，不 import `@topos/cli`。同一 `sessionId` 由会话锁互斥。

## 导出对照 `topos report`

现场导出仍走 CLI：`topos report --run <runId>`。桌面只负责呈现与驱动 sidecar。

## 本机联调

1. `pnpm --filter @topos/host exec topos-host --home <dir>`
2. 在界面配模型档案
3. 新建工作区 → 两会话并行一句 → 审批卡片出现在对应会话的转录里
