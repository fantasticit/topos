# 任务

- [x] 记录 nslide 源提交，构建、打包并校验两个 SDK tarball。
- [x] Red：补宿主 PPTX 直通提供方与组合顺序用例。
- [x] Green：实现 PPTX 直通提供方，保留其它 Office → PDF 行为。
- [x] Red：补界面 PPTX 模式与预览生命周期用例。
- [x] Green：接入按需加载的 nslide 只读预览组件。
- [x] Refactor：收紧状态、错误与清理边界，保持文件/函数门禁。
- [x] Wire：资料库右栏与会话文件预览共用 `LibraryPreviewBody` 的新模式。
- [x] 变异：改坏 PPTX 模式映射与提供方顺序，确认对应测试会红后逐字节还原。
- [x] 运行包级测试、typecheck、lint、build，并执行亮暗两档视觉验收。
- [x] 复现真实入库 PPTX 被 ZIP 魔数登记后无法进入阅读器的完整数据链。
- [x] 从收录源头登记 PPTX MIME，并兼容已经落库的 ZIP 容器记录。
- [x] 用 ZIP 媒体类型执行真实 SDK 的亮暗 Chromium 回归。
- [x] v2 UX 初稿：明确无内边距、富预览稳定视口与全屏交互。
- [ ] Red：覆盖 HTML 全屏权限、富预览展开稳定性与工作面边界。
- [ ] Green：移除 HTML/PPTX 宿主内边距并停止对话区富预览高度补间。
- [ ] Green：委派 HTML Fullscreen 权限并更新 nslide 嵌入放映的全屏能力。
- [ ] 变异：逐项撤回权限、稳定视口与 SDK 全屏实现，确认对应用例准确失败。
- [ ] 完成包级验证、亮暗视觉验收与桌面打包回归。

## 真实入库回归验证

- 2026-09-29：`@topos/plugin-artifact` 全量测试通过（31 个文件、317 条用例）；
  `@topos/app` 全量测试通过（620 个文件、4361 条用例）。
- 2026-09-29：真实 Chromium 以 `application/zip` 创建 PPTX Blob，亮暗两档均完成 SDK
  导入并画出页面（2/2）。
- 2026-09-29：删除 ZIP 兼容判定后预览模式准确失败 1 条；删除 `.pptx` MIME 映射后收录
  用例准确失败 2 条。逐字节还原后，两份实现文件 SHA-256 分别恢复为
  `7a9906791dc312610927c8f73f6e35633c3846cd45201a6a09c06b7d85341a0f` 与
  `27da7e336eadd58c173708a8df6fcad832a43c634b6936cb518c7351ba235c4e`。
- 2026-09-29：两个受影响包的 typecheck、lint、build 均通过；应用 Vite 生产构建通过，
  仅报告既有的大分块体积警告。
