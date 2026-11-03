# 任务

- [x] SW-01 v1 UX 初稿与规格归档，状态：初稿，日期：2026-11-02。
- [x] Red：新增轨道对比度用例先失败（1 条失败：原轨道等于 `brand`）；旧皮肤断言在实现后如预期失败，随后更新为独立配色契约。
- [x] Green／Refactor／Wire：`theme.ts` 集中定义常态 `hsl(178 70% 30%)`、悬停 `hsl(178 70% 34%)`；`surfaceOf` 与 `surfaceFromSkin` 均填充，antd Switch 的 `colorPrimary`、`colorPrimaryHover` 均接入。旧的 Switch→`brand` 路径已退役。仓库安装的是 antd 6.6.0：开启态读 `switchColor`（来自 `colorPrimary`），悬停读 `colorPrimaryHover`；焦点只由 `colorPrimaryBorder` 画外轮廓，不会覆盖轨道。
- [x] 两次变异检验：常态改回 `surface.brand` 时 2/5 条失败；删除 `colorPrimaryHover` 时 1/5 条失败。每次均在 `finally` 中逐字节还原并核对原文件。
- [x] 受影响包验证：构建缺失的 workspace 依赖后，`@topos/ui` 测试 102/102、typecheck、lint 通过；`@topos/app` 相关测试 25/25、typecheck、lint 通过；Sumi `run check` 通过。初稿与实现一致，无设计偏差。
- [ ] 真机证据：桌面原生窗口亮、暗及窄窗口截图，标注构建 SHA；当前环境不能提供，待办。
