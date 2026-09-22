# 文件预览接入 Monaco Editor

![D1 代码文件预览亮色初稿](assets/monaco-file-preview-light.png)

![D1 代码文件预览暗色初稿](assets/monaco-file-preview-dark.png)

屏幕 D1，v1，2026-09-22，状态：初稿，未获用户确认。可编辑源：[monaco-file-preview.html](assets/monaco-file-preview.html)。沿用工作区文件栏左侧目录树、右侧预览的现有布局，文本正文替换为只读 Monaco Editor，支持行号、语法高亮、复制与原位自动刷新。图片、PDF、HTML 和 Markdown 排版预览保持原有方式。

## 实现裁决

- 共用文本预览入口接入编辑器，因此工作区文件栏、资料库侧栏和对话内嵌文件保持一致；代码资源只在实际打开文本文件时加载，避免增加对话首屏成本。
- 当前 `topos-external-agent` 中“代码预览不引入编辑器”的旧裁决由用户本次明确要求替代。编辑器设置为只读，不提供保存操作。
- 对未知扩展名，仅在媒体类型不能判断且内容经严格文本解码确认后走纯文本预览；不能将二进制误显示成文本。文件过大、空文件和解码失败使用现有反馈。
- 亮暗主题跟随应用主题；窄窗口沿用既有分栏适配；键盘能进入预览并复制文字，离开时不截留焦点。关闭预览返回原有目录焦点。文件变动沿用现有版本检查，不重建整个文件栏。

## 实现验收

以下为真实 Chromium 渲染截图，与事前 D1 设计图区分：

- [亮色宽窗口](assets/acceptance-light.png)
- [暗色宽窗口](assets/acceptance-dark.png)
- [700px 窄窗口](assets/acceptance-narrow.png)

验收图中代码预览在目录右侧，行号和语法高亮已显示；窄窗口保留双列。真实浏览器行为用例还覆盖 Tab 进入与 Shift+Tab 离开编辑器、Escape 退出文件栏、只读、复制、长行不撑开预览、运行中亮暗切换、选择 JSON 后正文切换、同一代码文件外部保存后原位刷新，以及切换到 Markdown 时继续使用原预览。
