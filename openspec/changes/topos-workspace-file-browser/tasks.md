# 工作项

## D3 左目录右预览修订

- [x] 按用户反馈形成 D3 分栏结构初稿和 spec；审查后补录使用真实主题 token 的 HTML 亮暗图，未冒充事前设计。
- [x] 保持目录树与预览同时可见，选择文件直接更新右列。
- [x] 验证预览关闭、切换文件、异步过期保护及键盘焦点。
- [x] 对照 D3 检查亮暗主题和窄窗口，并更新 PR 验收记录。

D3 实现验收截图（真实组件）：[亮色分栏](assets/acceptance-split-light.png)、[暗色分栏](assets/acceptance-split-dark.png)、[700px 窄窗分栏](assets/acceptance-split-narrow.png)。宽窗目录列在预览左侧；选文件后目录持续可见。真实浏览器几何用例覆盖 700px 与 1440px 两档，并检查关闭文件预览后两列仍在。

独立审查后修正：收起所选文件的父目录时，关闭预览将焦点退到仍可见的目录行；删除精确文案断言。D3 首版结构图虽先于实现，但绘图工具不符合 §6.2，真实 token 的 HTML 与亮暗图作为实现后补录，未宣称满足原实现的事前完整设计。变异检验将“选中文件后隐藏目录”临时改回旧行为，目录用例 4/4 转红，随后还原该行。

## D2 右侧文件栏修订

- [x] 按用户反馈形成 D2 右侧文件栏初稿和 spec，保留可编辑源；状态为初稿。
- [x] 把浏览器接入对话的右侧预览列，移除弹窗定位和对话外点击关闭行为。
- [x] 验证文件树、预览切换、会话切换、键盘焦点与亮暗及窄窗口。
- [x] 更新 PR 的 D2 设计图、spec 与实现验收记录。

D2 实现验收截图（真实组件，示例数据）：[亮色目录](assets/acceptance-side-light.png)、[暗色目录](assets/acceptance-side-dark.png)、[窄窗口目录](assets/acceptance-side-narrow.png)、[亮色文件预览](assets/acceptance-side-file-light.png)、[窄窗口文件预览](assets/acceptance-side-file-narrow.png)。可运行示例源位于 `packages/topos-app/gallery/workspace-file-browser-preview.tsx`。宽窗口目录列与对话并排；选文件后同列替换为复用预览；窄窗口按现有预览断点占据工作区。D1 的验收图保留作旧弹窗方案的历史记录，不能作为 D2 的验收证据。

- [x] UX 初稿与 spec 就绪；当前为初稿，未获用户确认。
- [x] 宿主提供工作区目录分页列举与受限文件读取，并验证路径边界。
- [x] 标题栏入口、目录树与复用预览组件的面板。
- [x] 行为测试、Wire 验证、变异检验、亮暗与窄窗口对照验收。

实现验收截图（真实组件，示例文件数据）：[亮色与预览](assets/acceptance-light.png)、[暗色空预览](assets/acceptance-dark.png)、[窄窗口与预览](assets/acceptance-narrow.png)、[窄窗口读取失败](assets/acceptance-narrow-error.png)。与 D1 初稿相比，入口收成标题旁一枚文件夹图标；文件树与预览保持双栏，窄窗口改为单栏。复用的预览组件带有自己的标题与关闭按钮，因此预览内保留一层边界。窄窗口选中文件后，面板左上角的返回按钮可随时回到文件树，包括读取失败时。

未决问题：无。只读浏览范围采用当前工作区，符号链接显示但不跟随；与用户“整个工作区”请求一致。
