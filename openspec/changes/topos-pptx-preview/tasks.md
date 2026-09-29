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
