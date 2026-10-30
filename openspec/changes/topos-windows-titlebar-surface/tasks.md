# 任务

## UX 初稿

- [x] WT-01 亮 / 暗初稿（真实 tokens + 无头 Chromium），写入 design 与 spec；单独提交，早于实现提交。
- [ ] 用户确认初稿（未确认前不得写成「已确认」）。

## 实现（Red → Green → Refactor → Wire）

- [x] Red：浏览器用例「Windows %s 标题栏与侧栏同为一层窗口底」比较计算背景（颜色 + 图像）相等；改前亮 / 暗 2 条全红。
  - 顺带修夹具：`test/shell-layout-preview.tsx` 原先只把 `scheme` 交给 `AppShell`，根元素没有 `data-scheme`，`:root[data-scheme='dark']` 的 token 在夹具里**从未生效**——此前所有「暗色」浏览器用例跑的其实是亮色 token。现在与真实应用的 `applyAppearance` 一样写到根元素；同文件 29 条全绿。
- [x] Green：`layout.module.css` Windows 分支给 `.shellTitlebar` 补 `hsl(var(--sidebar-surface))`。
- [x] 变异检验：① 删掉新加的 `background` → 亮 / 暗 2 条红；② 改读 `hsl(var(--background))` → 暗色 1 条红、亮色仍绿（亮色两 token 本就相等，符合预期）。修夹具前第②项暗色杀不死，正是它暴露了夹具缺陷。均已逐字节还原。
- [x] Wire：样式由 `AppShell` 的现有模块类直接生效，无新增接线点；用例跑在真实 `AppShell` 夹具上。

## 真机验收

- [ ] **待用户在 Windows 11 / Windows 10 真机验证**：亮、暗、窄窗各一张原生窗口截图，文件名带构建短 SHA。本次开发机为 macOS，没有任何 Windows 真机截图。
