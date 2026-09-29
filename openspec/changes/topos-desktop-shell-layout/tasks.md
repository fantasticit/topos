# 任务

## v2 结构纠正

- [x] 根因调查：确认绝对定位的第一层与从 `y=0` 开始的 `AppWorkbar` 重叠，且
  `collapsedWidth=64` 与用户确认的零宽关闭态冲突。
- [x] 归档 S3/S4 修正版初稿与 HTML 设计源，标明 v1 被替代的结构裁决。
- [ ] Red：任务标题不得位于第一层；关闭侧栏后不得保留窄轨；条件新建与更多入口可用。
- [ ] Green：实现两层顶部结构、零宽关闭态与完整顶部应用按钮。
- [ ] Refactor：让标题栏高度、第二层起点与预览列上沿共享同一几何来源。
- [ ] Wire：折栏、搜索、新建、更多和预览关闭均接回既有动作。
- [ ] 对照 S3/S4 完成 Windows、macOS、亮暗与窄窗口视觉验收。

## UX 初稿与 spec

- [x] 归档 S1 macOS 与 S2 Windows 的 v1 UX 初稿及可编辑 SVG 源。
- [x] 在 `design.md` 记录平台差异、主流程、关闭路径、紧凑窗口与键盘要求。
- [x] 在 `specs/desktop-shell/spec.md` 建立行为场景与验收映射。
- [ ] 用户确认：本任务未要求停在设计评审，当前状态保持“初稿／待实现验收”，不冒充已确认。

## 实现

- [x] Red：为统一标题栏中的折栏、搜索与跨平台窗口控制写行为用例，并确认 2 条失败。
- [x] Green：将折栏与搜索从侧栏品牌行迁移到整窗标题栏。
- [x] Refactor：让 `WindowChrome` 成为 macOS / Windows 标题栏几何的唯一判据。
- [x] Characterize：钉住既有最右预览列、关闭路径、可调整宽度与紧凑窗口降级，避免重复实现。
- [x] Green：让最右预览列从统一标题栏下沿开始，并在 Windows 保留右端窗口控制。
- [x] Wire：由 `AppWorkspace` 接入折栏与搜索；以实际 Shell 夹具验证文件预览的宽屏与紧凑布局。

## 验证

- [x] 手工变异检验：将标题栏工具移回标题栏外，2 条定向用例红 1 条；还原后 SHA-1
  `2b72fcedf6ded5cac4df3d74ced629c28e28fa1d` 与变异前一致。
- [x] 运行 35 条定向用例、4 条跨平台浏览器用例、`@topos/app` 类型检查与 lint。
- [ ] 生产构建：TypeScript 构建通过；Vite 在仓库现有 `@nslide/sdk` 可选依赖缺失处停止，
  与本 change 无关，未伪报通过。
- [x] 在 macOS / Windows 两档、亮 / 暗主题、1440px / 760px 窗口完成批量几何与视觉检查。
- [x] 将实现验收截图写入本 change，对照 S1 / S2 记录偏差与原因。
- [x] 运行 `impeccable detect` 检查所有改动的界面目标。

全量 `@topos/app` 用例本轮为 619 个文件通过、1 个文件失败；失败文件的 94 条均读取到
worktree 中未展开的 Git LFS 桌宠指针（文件头为 `version` 而非 WebP 的 `RIFF`），与本
change 不相交。受影响用例与浏览器验收已单独全绿。
