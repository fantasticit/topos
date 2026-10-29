# 任务

## UX 初稿

- [x] WT-01 亮 / 暗初稿（真实 tokens + 无头 Chromium），写入 design 与 spec；单独提交，早于实现提交。
- [ ] 用户确认初稿（未确认前不得写成「已确认」）。

## 实现（Red → Green → Refactor → Wire）

- [ ] Red：浏览器用例比较 Windows 实色档标题栏与侧栏计算背景相等（亮 / 暗）。
- [ ] Green：`layout.module.css` Windows 分支给 `.shellTitlebar` 补 `hsl(var(--sidebar-surface))`。
- [ ] 变异检验并记录。
- [ ] Wire：样式由 `AppShell` 的现有模块类直接生效，无新增接线点；用例跑在真实 `AppShell` 夹具上。

## 真机验收

- [ ] **待用户在 Windows 11 / Windows 10 真机验证**：亮、暗、窄窗各一张原生窗口截图，文件名带构建短 SHA。本次开发机为 macOS，没有任何 Windows 真机截图。
