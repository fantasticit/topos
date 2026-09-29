# 任务

## v10 按钮无外轮廓

- [x] 根因调查：文件预览入口及其他按钮由模块级 `:focus-visible` 与组件库焦点样式分别绘制
      外扩轮廓，缺少统一的按钮焦点基线。
- [x] 归档 S10 局部 UX 初稿与可编辑 SVG，明确只移除按钮 outline，键盘行为保持不变。
- [x] 更新 spec：原生按钮与 Ant Design 按钮统一无外扩 outline，聚焦反馈收在控件内部。
- [x] Red：新增跨平台按钮焦点回归用例；旧实现红 2 条，计算值均为 `3px solid`。
- [x] Green：在共享按钮主题层统一清除 outline，并保留内部聚焦反馈。
- [x] 对照 S10 检查文件预览入口与标题栏按钮，归档 macOS 实现验收截图；同组浏览器场景
      覆盖 Windows 与暗色紧凑窗口。
- [x] 手工变异：把全局 `outline-width` 改回 `3px` 后跨平台场景红 2 条，随后还原。
- [x] 最终验证：12 条跨平台浏览器场景、改动测试文件 ESLint、5 个改动文本文件 Prettier、
      `impeccable detect` 与 `git diff --check` 全部通过。

## v9 macOS 独立页面起始区

- [x] 根因调查：统一标题栏改动删除了 pane 工作栏对 `--space-page-title-block` 的消费，导致
      所有独立页面与对话任务一起被压进 48px 窗口控制带。
- [x] 归档 S11 展开／收起初稿，明确 pane 标题与正文共同下移、对话页与 Windows 不变。
- [x] Red：增加 macOS pane 页面展开／收起几何场景；旧实现两条均红，标题实测 `y=10`，
      仍位于 48px 窗口控制带内。
- [x] Green：在共享 pane 工作栏恢复唯一页面起始 token，并让工作栏高度包含该偏移。
- [x] 收起态二次 Red / Green：组件截图暴露正文仍从 `x=56` 开始而标题在 `x=292`；新增
      同轴断言后红 1 条，再将宽屏 pane 整列让出控制安全区，紧凑窗口不保留空轨。
- [x] 对照 S11 完成展开／收起组件视觉验收；对话页、Windows、暗色紧凑窗口由同组场景回归。
- [x] 手工变异：把 macOS pane 偏移改回 0 后目标场景红 2 条，标题均回到 `y=0`；随后
      逐字节还原，工作栏样式 SHA-1 回到 `9223481060c1fa7d206536487e04bb063b59e3fb`。
- [ ] 最终质量门禁：5 条直接单元／结构守卫、10 条跨平台浏览器场景、改动文件 ESLint、
      Prettier、`impeccable detect --scope layout` 与 `git diff --check` 已通过。完整 typecheck、
      `shell-titlebar.test.tsx` 与真实 Tauri 启动被本机依赖环境阻断：启动器的供应链策略拒绝
      锁文件中的 `lib0@0.2.119` 后清除了依赖链接，离线恢复又因仓库内 nslide tarball 与锁文件
      integrity 不一致而停止；未修改锁文件、未绕过校验，故不伪报全量门禁或原生窗口通过。

## v8 macOS 侧栏品牌上移

- [x] 根因调查：48px 标题栏下沿之后又叠加 16px macOS 侧栏顶部呼吸，品牌容器实测位于
      `y=64`。
- [x] 归档 S10 前后对照初稿，明确品牌与导航整体上移 8px，Windows 与窗口控制不变。
- [x] Red：增加 macOS 品牌相对标题栏下沿的几何断言；旧实现返回 16px，新增场景红 1 条，
      Windows 的 16px 回归保持通过。
- [x] Green：将 macOS 展开侧栏的标题栏后呼吸从 16px 收至 8px。
- [x] 使用真实 `AppShell` 组件夹具完成亮色视觉验收，确认品牌与导航作为一组上移。
- [x] 手工变异：把 8px 恢复为 16px 后目标场景红 1 条；随后逐字节还原。
- [x] 最终质量门禁：8 条跨平台浏览器场景、35 条应用框架单元用例、TypeScript、ESLint、
      Prettier 与 `git diff --check` 通过；`impeccable detect --scope layout` 返回空数组。

## v7 文件预览入口右对齐

- [x] 根因调查：标题栏外层 20px 与内容层 16px 的右内边距叠加，文件预览入口实测距任务列
      右缘 36px。
- [x] 归档 S9 前后对照初稿，明确只保留 16px 内容内边距，按钮热区与平台结构不变。
- [x] Red：增加任务标题行右侧几何断言；旧实现 macOS、Windows 各红 1 条，均实测 36px。
- [x] Green：移除标题栏外层重复右内边距，使文件预览入口距任务列右缘 16px。
- [x] 使用真实 `AppShell` 组件夹具完成 macOS 视觉验收，确认按钮热区与最右预览列不变。
- [x] 手工变异：恢复外层 20px 右内边距后 8 条浏览器场景红 2 条，均由 16px 回归为
      36px；随后逐字节还原实现。
- [x] 最终验证：8 条跨平台浏览器场景、35 条应用框架单元用例、TypeScript、ESLint 与
      `git diff --check` 通过；`impeccable detect --scope layout` 返回空数组。

## v6 macOS 收起态控制区

- [x] 根因调查：收起态工作栏从 `x=0` 开始且层级为 4，顶部按钮层级为 3；四个按钮中心
      实际命中任务标题或工作栏容器，导致标题重叠且按钮失效。
- [x] 核对 Tauri 2.11 本地源码，确认 `trafficLightPosition` 可移动 AppKit 原生交通灯，
      无需自绘系统按钮。
- [x] 归档 S8 初稿，明确原生交通灯居中、236px 顶栏安全区与独立按钮命中层。
- [x] Red：旧实现的任务标题从 `x=52` 开始，按钮中心命中任务工作栏；桌面配置没有原生
      交通灯位置。6 条浏览器场景红 2 条，4 条桌面配置用例红 1 条。
- [x] Green：移动原生交通灯、恢复应用按钮居中、为收起态工作栏让位并修正堆叠顺序。
- [x] 真实 macOS 任务窗口确认长标题不重叠；辅助功能接口实际点击折栏与搜索，搜索面板
      成功打开。
- [x] 手工变异：把 macOS 工具层降回 3 后浏览器用例红 1 条；把交通灯 `y` 改回 17 后
      桌面配置用例红 1 条；均还原到实现值。
- [x] 最终验证：6 条跨平台浏览器场景、23 条应用框架单元用例、4 条桌面配置用例、
      TypeScript、ESLint、Rust `cargo check` 与 `git diff --check` 通过；设计扫描返回空数组。

## v5 macOS 原生控制中心线

- [x] 根因调查：AppKit 标准交通灯中心约为 `16px`，WebView 工具按 48px 标题栏居中于
      `24px`，两套坐标相差约 8px；下边框来自未被 macOS 覆盖规则清除的通用样式。
- [x] 归档 S7 初稿，明确应用图标服从系统中心线、macOS 不画标题栏下边框且 Windows 不变。
- [x] Red：补充 macOS 工具中心线几何场景；旧实现红 1 条，按钮中心实测 `23.5px`。
- [x] Green：只校准 macOS 标题栏工具组并清除其下边框，不改变按钮命中区与任务区几何。
- [x] 在真实 macOS 开发壳中截图确认图标与交通灯对齐，且横向下边框消失。
- [x] 手工变异：把工具组高度改回 100% 后，按钮中心回到 `24px`，5 条浏览器场景红 1 条；
      随后逐字节还原实现。
- [x] 最终验证：5 条跨平台浏览器场景、14 条桌面框架单元用例、TypeScript、ESLint 与
      `git diff --check` 通过；`impeccable detect --scope layout` 返回空数组。

## v4 macOS 单层标题栏

- [x] 对照用户提供的 macOS 参考图，确认当前过高来自把 Windows 的第二层任务标题栏照搬到
      macOS，而不是第一层 48px 本身。
- [x] 归档 S6 前后对照初稿与可编辑 SVG，明确 macOS 单层、Windows 双层的平台差异。
- [x] 更新 spec：macOS 任务标题／预览标题进入系统标题栏并垂直居中，正文顶到其下沿。
- [x] Red：补充 macOS 单层与 Windows 双层的浏览器几何场景；旧实现红 1 条，任务标题实测
      位于 `y=48` 而不是标题栏的 `y=0`。
- [x] Green：仅在 macOS 覆盖式标题栏下取消第二层垂直占位，保留原组件与交互接线。
- [x] 对照 S6 完成 macOS 亮／暗、侧栏展开／关闭及预览开／关验收，并确认 Windows 无回归。
- [x] 手工变异：把 macOS 工作区移回第二栅格行后，5 条浏览器场景红 1 条；任务标题偏移
      到 `y=543`，证明单层几何断言具有区分力，随后逐字节还原实现。
- [x] 最终验证：5 条跨平台浏览器场景、14 条桌面框架单元用例、TypeScript、ESLint 与
      `git diff --check` 通过；`impeccable detect --scope layout` 返回空数组。

## v3 标题栏密度

- [x] 对照用户提供的参考图与真实 macOS 开发窗口，确认过高来源是 macOS 第一层标题栏
      单独使用 56px，而非顶部按钮或第二层标题行的内部间距。
- [x] 归档 S5 前后对照初稿与可编辑 SVG，明确只把 macOS 第一层收至 48px。
- [x] 更新 spec：两平台共享 48px 紧凑操作带，同时保留各自原生窗口控制几何。
- [x] Red：将 macOS 框架几何期望改为 48px，旧实现红 1 条并实测返回 56px。
- [x] Green：统一 macOS / Windows 第一层标题栏高度，不改变按钮命中区与两层结构。
- [x] 对照参考图完成 macOS 亮色实现截图验收；5 条浏览器场景同时覆盖 Windows、暗色、
      侧栏关闭和窄窗口。
- [x] 手工变异：把 macOS 高度改回 56px 后浏览器用例红 1 条；还原后
      `window-chrome.ts` SHA-1 为 `392ac04433a3fa359c85fb27207a59f4a3c214ac`，与变异前一致。
- [x] 最终验证：12 条窗口几何单元用例、5 条跨平台浏览器用例、TypeScript、ESLint 通过；
      `impeccable detect --scope layout` 返回空数组。

## v2 结构纠正

- [x] 根因调查：确认绝对定位的第一层与从 `y=0` 开始的 `AppWorkbar` 重叠，且
      `collapsedWidth=64` 与用户确认的零宽关闭态冲突。
- [x] 归档 S3/S4 修正版初稿与 HTML 设计源，标明 v1 被替代的结构裁决。
- [x] Red：7 条定向单元用例红 3 条；浏览器量到任务标题 `y=0`、关闭侧栏仍为 64px。
- [x] Green：实现两层顶部结构、零宽关闭态与完整顶部应用按钮。
- [x] Refactor：第一层占据根栅格首行，第二层与预览列共享其下方工作区；`AppWorkbar`
      不再重复为 Windows 窗口控制制造平衡占位。
- [x] Wire：折栏、搜索、新建与更多菜单接回既有动作；预览沿用既有打开、关闭和调宽接线。
- [x] 关闭侧栏时卸载导航内容，避免零宽按钮残留在键盘顺序中。
- [x] 对照 S3/S4 完成 Windows、macOS、亮暗与窄窗口视觉验收。
- [x] 手工变异：将根栅格第一行改为 `0` 后浏览器用例红 1 条；还原后
      `layout.module.css` SHA-1 为 `aaf34b5b747e9cf647189d4a1a7460397a51b31b`，与变异前一致。
- [x] 最终验证：63 条桌面框架单元／集成用例、5 条隔离浏览器用例、TypeScript 与 lint
      通过；`impeccable detect --scope layout` 返回空数组。
- [ ] 仓库原有 `chrome-alignment.browser.test.ts` 仍因 `@nslide/sdk` 及其可选 peer 缺失
      无法启动；本 change 的隔离夹具不引入该 SDK，已独立全绿。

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
