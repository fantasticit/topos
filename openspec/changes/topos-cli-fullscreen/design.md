## Context

动机演变见 `proposal.md`：曾考虑备用屏全屏，已回退。ink 升到 7、Node `>=22` 仍保留。

## Goals / Non-Goals

**Goals:**

- `@topos/cli` 可装、可跑于 Node 22+（与 ink 7 engines 对齐）。
- 交互会话**留在主缓冲**，滚动与回翻交给终端 scrollback。
- 依赖审计、README、CI 与上述契约一致。

**Non-Goals:**

- `alternateScreen` / Claude 式清屏独占。
- 应用内视口滚动（`ink-scroll-view` 等）。
- 整仓其它包强制 Node 22（CI 升到 22 以便测 cli）。

## Decisions

### D1. 升 ink 7，但不开备用屏

ink 7 提供 `alternateScreen`，**默认不传**。主缓冲 + `<Static>` 追加与终端 scrollback 一致，长会话增量重绘成本可预期。

### D2. 修订纪律②（定稿）

**滚动交给终端。** 禁止把备用屏当作默认交互路径；若将来再开全屏，必须先交付窗口化历史（O(视口)），不得全量 children 进 ScrollView。

### D3. engines 与 CI

同前：`engines.node: ">=22"`，CI `node-version: 22`。

## Risks / Trade-offs

- [进场不清屏，与 shell 历史混在一起] → 接受；可用 `/clear` 只清屏。
- [Node 20 不可用] → **BREAKING**，README 明示。

## Migration Plan

已落地 ink7 + 关闭 alternateScreen。回滚备用屏无需额外步骤。
