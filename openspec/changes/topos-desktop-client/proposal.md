## Why

Topos 已有协议与命令行宿主，但没有与 CLI 平齐的图形客户端。要分发 macOS / Windows / Linux、让人管理工作区与对话，必须另做一个 UI 宿主——而不是给 `topos` 套皮肤，也不是再嵌一份 Chromium。竞品信息架构（任务 / Spaces / 启动台 / 资料库 / 连接器 / 设置模态）已经够抄；他们的 Electron 主进程与聊天 SDK 不能抄。

## Intent

交付一个可安装的 Topos 桌面客户端：与 `@topos/cli` 平齐（共享 `@topos/core`、协议、`AGENT_HOME`，互不 import），包含多会话对话与管理工作台，安装包按平台切分且不捆绑 Chromium。

## Scope

- 长活 Node 宿主：组合根、控制面 RPC、多会话并行 run、会话锁、跨会话文件写锁、并发预算。
- 桌面 UI：WorkBuddy 式信息架构（侧栏导航 + 任务 + Spaces；启动台 / 对话 / 资料库 / 连接器 / 工作流；设置覆盖层；输入条绑定工作区与权限档）。
- Tauri 薄壳 + 系统 WebView + 捆绑 Node sidecar；React UI 用 shadcn/ui（New York）+ Tailwind + Lucide。
- 用户级模型档案（`models.json`），GUI 编辑，落 `DocStore`。

## Approach

UI 只消费 `@topos/core/protocol` 与控制面客户端；agent 循环、沙箱、插件子进程只活在 sidecar。转录按协议事件自绘，不走气泡消息数组、不引入 `@ant-design/x` / `x-sdk`。CLI 保持现状（同进程）；同一会话互斥，不在 v1 做共享 daemon。

## What Changes

- 新增 `packages/topos-host`：长活 Node 进程，唯一组合根；暴露 loopback 控制面与带信封的 agent 通道。
- 新增 `packages/topos-app`：React 界面（协议转录 + 管理路由），禁止依赖 `@topos/cli` 与 agent 编排框架。
- 新增 `packages/topos-desktop`：Tauri 2 壳（窗口、托盘占位、更新器接口、spawn sidecar）。
- 用户级模型档案写入 `AGENT_HOME`，桌面与日后 CLI 共用，取代「GUI 只能读环境变量」。
- 同一 `sessionId` 加锁；CLI 若日后碰到锁，失败并说人话——本 change 不改 CLI 行为，只保证 host 侧锁可被观测。

## Capabilities

### New Capabilities

- `topos-host`: 长活 Node 宿主：多会话并行、会话锁、agent 信封、并发预算、跨会话写锁。
- `topos-control`: 控制面 RPC：工作区、模型档案、技能/专家/workflow、资料库、插件启用；不走 agent 帧 seq。
- `topos-desktop`: 桌面 UI：信息架构、启动台、转录、按会话审批、输入条绑定工作区与权限档、亮/暗主题。

### Modified Capabilities

- （无）`openspec/specs/` 尚无已归档的 Topos 能力；本 change 不改 CLI / 协议线上结构。

## Impact

- 新增：`packages/topos-host/`、`packages/topos-app/`、`packages/topos-desktop/`。
- 工作区：`pnpm-workspace.yaml` 已含 `packages/*`。
- 依赖：host 只依赖 `@topos/core`；app 依赖 protocol + shadcn/Tailwind/Lucide；desktop 依赖 Tauri。禁止 Electron、`@ant-design/x`、`@ant-design/x-sdk`、LangChain 及同类编排框架。
- 非影响：`apps/` 前后端、`@topos/cli` 命令面（本阶段不改）、协议主版本。
- NSlide「优先 antd」不适用于本独立产品；颜色仍必须走集中 token / CSS 变量。

## Non-goals

- 不使用 Electron / CEF，不捆绑 Chromium。
- 不把 `@topos/cli` 当作 GUI 后端，不 `spawn('topos')`，不在 v1 做 CLI↔GUI 共享 daemon。
- 不用 `@ant-design/x` / `useXChat` 做转录或流；转录不把协议事件压成 `{role,content}[]`。
- 不做插件市场、云端网盘、语音输入、原生多窗口、会话级 git worktree。
- 不在 Tauri/Rust 里重写运行时，不让 WebView 写 `AGENT_HOME`。
- 不把 Craft / Plan / Ask 做成导航（那是运行时模式，见 `agent-runtime-modes`）。
- 不抄竞品的垂直分类药丸（日常办公 / 代码 / 设计）；启动台只展示本工作区已有专家与技能。
