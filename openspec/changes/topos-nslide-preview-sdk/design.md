# nslide 独立预览 SDK 集成

## Scope

从 nslide 最新 main 的 `@cloud/slide-preview-sdk` 构建固定 tarball，替换 Topos 之前分发的 `@nslide/sdk-react` 与 `@nslide/sdk` 制品。Topos 的 `PptxPreview` 继续只通过包公开入口按需加载，并保留原件 Blob URL 生命周期、加载与失败状态、嵌入放映手动全屏。

## 决策

新版预览包把框架核心与 React 阅读器打在单一可分发包内。Topos 不再需要根级 `@nslide/sdk` 依赖覆盖。上游现有嵌入模式仍只禁用自动全屏，未包含旧制品的手动全屏按钮，因此把原有补丁移植到最新提交，随制品归档。源码版本、构建命令、补丁和 SHA-256 见 `vendor/nslide/README.md`。

这次只替换 SDK 来源与动态导入目标，不改 Topos 的用户界面结构或交互设计。既有 PPTX 预览 UX 初稿及亮暗验收图在 `openspec/changes/topos-pptx-preview/design.md`。

## 验收

- SDK 公开 CSS 入口，Worker 以包内相对路径装载，制品无 sourcemap 和本机绝对路径。
- Topos 的真实预览入口可导入 PPTX、绘制画布并在 React 19 宿主下运行。
- 组件卸载与导入失败仍销毁实例、撤销 Blob URL；嵌入放映仍由用户手势进入和退出全屏。
- Topos 不再引用旧 SDK 包或旧 tarball。

变异检验：暂时移除 `PptxPreview` 的 Blob URL 撤销后，生命周期用例 2/3 失败；逐字节还原后原始 SHA-256 一致。
