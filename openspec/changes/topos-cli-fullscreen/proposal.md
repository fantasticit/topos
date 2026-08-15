## Why

交互式 `topos` 曾试过 ink `alternateScreen`（备用屏全屏）。备用屏通常没有主屏 scrollback，长会话要自管视口，重绘成本容易随历史上涨，与既有 `<Static>` +「滚动交给终端」纪律冲突。用户决定**回退备用屏**，继续用终端自己的滚动管理。

本 change 仍保留：**ink 7 + Node `>=22`**（engines 对齐），但**不启用** `alternateScreen`。

## What Changes

- **BREAKING**：`@topos/cli` 的 `engines.node` 从 `>=20` 升到 `>=22`（与 ink 7 一致）。
- 运行时依赖：`ink` 从 6.x 升到 7.x；文档与依赖审计契约同步。
- **回退**：交互 TUI **不开** `alternateScreen`；对话在主缓冲，回翻靠终端 scrollback。
- CI（跑 `@topos/cli` 的工作流）Node 版本升到 22。

## Capabilities

### New Capabilities

-（无）

### Modified Capabilities

- `topos-repl`：运行时下限与 ink 7 对齐；屏幕模型保持主缓冲 + 终端滚动（明确禁止备用屏作为默认交互路径）。

## Impact

- 包：`packages/topos-cli`（`package.json`、挂载选项、README、依赖审计）。
- CI：`.github/workflows/*` 的 `node-version: 22`。
- 用户：Node 20 无法再跑交互式 `topos`。
- 非目标：应用内视口滚动、Claude 式清屏独占。
