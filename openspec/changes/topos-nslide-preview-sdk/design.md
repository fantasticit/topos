# nslide 独立预览 SDK 集成

## Scope

从 nslide 最新 main 的 `@cloud/slide-preview-sdk` 构建固定 tarball，替换 Topos 之前分发的 `@nslide/sdk-react` 与 `@nslide/sdk` 制品。Topos 的 `PptxPreview` 继续只通过包公开入口按需加载，并保留原件 Blob URL 生命周期、加载与失败状态、嵌入放映手动全屏。

## 决策

新版预览包把框架核心与 React 阅读器打在单一可分发包内。Topos 不再需要根级 `@nslide/sdk` 依赖覆盖。上游现有嵌入模式仍只禁用自动全屏，未包含旧制品的手动全屏按钮，因此把原有补丁移植到最新提交，随制品归档。源码版本、构建命令、补丁和 SHA-256 见 `vendor/nslide/README.md`。

### 复用的 UX 设计与本次对照

沿用 `topos-pptx-preview` change 的 **v2·无内边距、稳定展开与全屏**（2026-09-30），其设计源是 `assets/pptx-preview-v2.html`。复用范围是资料库右栏和对话区的 16:9 阅读工作面、无双层内边距、固定展开视口、亮暗主题、放映层手动全屏及退出后回到同一预览。此次没有新增用户动作或 Topos 文案；SDK 的 CSS 和画布渲染实现来自新版上游，不能把代码未改样式等同于像素完全一致。

既有 v2 初稿在本次 SDK 集成之前已归档，本 change 是对其**明确复用**，不是把新版实现截图倒填为事前初稿：

![v2 亮色设计初稿](../topos-pptx-preview/assets/pptx-preview-v2-light.png)

![v2 暗色设计初稿](../topos-pptx-preview/assets/pptx-preview-v2-dark.png)

新版 SDK 的真实 Chromium 画面如下，标为**实现验收**。用例先确认主画布有实际颜色且两张缩略图已生成，再截图；最初只等主画布就截图时缩略图仍为空白，经条件等待后证明是异步绘制时序，不是持续缺失。

![新版 SDK 亮色实现验收](assets/pptx-preview-sdk-qa-light.png)

![新版 SDK 暗色实现验收](assets/pptx-preview-sdk-qa-dark.png)

对照结果：两档均为 960×720；文件栏、缩略图栏、16:9 主画布、底部工具栏与 v2 位置一致。新版与旧版同夹具实现验收图在 RGB 像素上有差异：亮色 4927 个像素（约 0.71%），暗色 4944 个像素（约 0.72%）；布局与操作未变。窄窗与对话区稳定展开由真实 Chromium 行为用例覆盖；键盘与按钮接线用例模拟全屏 API，另有一条不替换全屏 API 的 Chromium 用例直接检查 `document.fullscreenElement` 进入与退出。退出后预览挂载节点、放映层节点及全部画布仍是原节点，节点数量不变，放映画布仍绘制非空彩色内容；浏览器用例 6/6 通过。加载失败与卸载回收继续由组件行为用例覆盖。旧有全屏 API 不可用或请求被拒时无提示的限制在原补丁中已存在，本次未改变该路径；如要改动须另行设计。

## 验收

- SDK 公开 CSS 入口，Worker 以包内相对路径装载，制品无 sourcemap 和本机绝对路径。
- Topos 的真实预览入口可导入 PPTX、绘制画布并在 React 19 宿主下运行。
- 组件卸载与导入失败仍销毁实例、撤销 Blob URL；嵌入放映仍由用户手势进入和退出全屏。
- Topos 不再引用旧 SDK 包或旧 tarball。

变异检验：暂时移除 `PptxPreview` 的 Blob URL 撤销后，生命周期用例 2/3 失败；逐字节还原后原始 SHA-256 一致。

SDK 错误回调的独立验收先稳定复现了“回调报错后 Promise 返回实例，失败状态被就绪覆盖”；统一失败清理后 4/4 生命周期用例通过。再暂时移除回调失败保护，新增用例 1/4 失败；还原后源码 SHA-256 为 `47345f1be41f87b4d311bb75a48cee1f2fd1a648fdc71c2aed5b58eb30d90e21`。

后续独立审查发现已就绪实例的 `destroy()` 若抛错，会中断失败清理与卸载回收。新增用例先复现该异常，再使销毁失败不阻断宿主的 Blob URL 回收和失败状态更新；生命周期用例 5/5 通过。暂时移除销毁异常保护后新增用例 1/5 失败；还原后源码 SHA-256 为 `8fa2ceed9ac52137ff4865257808db2bcd351d6aa97f0c4a2fc9c28052021160`。

文件替换用例让旧导入 Promise 晚于新文件就绪返回，核查旧请求取消、迟到实例销毁、两份 Blob URL 各自回收及新预览保持就绪；生命周期用例 6/6 通过。暂时移除 effect 清理中的 `controller.abort()` 后该用例 1/6 失败，源码已还原。

遗漏审查又指出更早的替换时序：SDK 动态加载尚未完成时，旧 effect 可能在清理后才取得 SDK。现在调用 `createSlidePreview` 前检查该 effect 是否已终止；独立用例用受控的样式加载 Promise 固定交错，只允许新文件调用 SDK。暂时移除这道检查后该用例 1/1 失败（旧、新文件均调用 SDK），还原后通过。
