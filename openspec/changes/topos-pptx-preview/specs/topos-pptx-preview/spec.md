# PPTX 预览规格

## 屏幕 v2 · 文档预览稳定性

- 版本：v2
- 日期：2026-09-30
- 状态：已实现（初稿先于实现，偏差记录见 `design.md`）
- 设计源：`../../assets/pptx-preview-v2.html`

![屏幕 v2 · 文档预览稳定性亮色设计](../../assets/pptx-preview-v2-light.png)

![屏幕 v2 · 文档预览稳定性暗色设计](../../assets/pptx-preview-v2-dark.png)

验收映射：亮暗主题均覆盖真实 PPTX 画布；资料库覆盖 300px 最小栏宽，对话区覆盖固定
420px 阅读视口；HTML/PPTX 展开期只允许收起与展开两个离散高度；全屏按钮可通过 Tab
聚焦并以 Enter/Space 激活，进入与退出时具有对应名称；退出后焦点和内容回到原预览位置。

## Requirement: PPTX 使用原生只读预览

### Scenario: 打开可用的 PPTX 产物

- **WHEN** 用户在资料库或会话中打开一份可取回的 PPTX
- **THEN** 宿主返回原始 PPTX 内容而不是 PDF 派生内容
- **AND** 界面按需加载 PPTX 阅读器并显示演示文稿
- **AND** 用户可以翻页与开始放映，但不能修改文件
- **AND** 预览内容从正文边界开始占满可用区域，不叠加宿主内边距
- **AND** 用户可以从放映层进入和退出全屏
- **AND** 全屏按钮使用真实图标、命中区不小于 32×32，并随状态分别标为“进入全屏”与
  “退出全屏”
- **AND** 键盘用户可以看见焦点并以 Enter 或 Space 完成进入和退出

### Scenario: 在任务对话区展开富预览

- **WHEN** 用户在任务对话区展开 HTML 或 PPTX 文件
- **THEN** 预览直接切换到固定高度的阅读视口
- **AND** 展开过程不以逐帧高度变化触发任务流反复测量或滚动校正
- **AND** HTML 与 PPTX 内容均不叠加卡片正文内边距

### Scenario: HTML 内容请求全屏

- **WHEN** 沙箱内 HTML 由用户手势请求全屏
- **THEN** 宿主仅向该 iframe 委派 Fullscreen 权限
- **AND** HTML 脚本仍不能访问父页面或获得同源权限
- **AND** 退出全屏后回到原预览位置

### Scenario: 打开曾被识别成 ZIP 的 PPTX 产物

- **GIVEN** 一份既有 PPTX 因 OOXML 容器魔数被登记为 `application/zip`
- **WHEN** 用户在资料库或会话中打开该文件
- **THEN** 界面仅在文件名后缀同时为 `.pptx` 时进入演示文稿预览
- **AND** 交给阅读器的 Blob 使用标准 PPTX MIME
- **AND** 普通 ZIP 文件仍保持既有降级行为

### Scenario: 收录新生成的 PPTX

- **WHEN** 产物文件名带有 `.pptx` 后缀
- **THEN** 收录侧将其登记为标准 PPTX MIME 并归类为文档
- **AND** 不以 ZIP 容器魔数覆盖文件名已经声明的格式

### Scenario: 打开其它 Office 产物

- **WHEN** 用户打开 DOC、DOCX、XLS、XLSX 或旧版 PPT
- **THEN** 已配置的 LibreOffice 提供方继续返回 PDF 预览

### Scenario: PPTX 导入失败

- **WHEN** 阅读器无法导入或渲染 PPTX
- **THEN** 预览正文说明文件未能显示、给出可理解的原因类别并指向下载原件
- **AND** 文件标题、元数据、下载与打开文件位置操作仍然可用
- **AND** 第三方异常原文不直接显示给用户

### Scenario: 关闭或替换预览

- **WHEN** 用户关闭 PPTX 预览或改为打开另一份文件
- **THEN** 旧阅读器实例被销毁、未完成导入被取消、Blob URL 被撤销
- **AND** 旧实例不得继续更新界面

### Scenario: 不支持 PPTX 提供方的宿主

- **WHEN** 当前宿主没有登记 PPTX 提供方
- **THEN** `preview.seam` 返回既有降级结果而不是抛出异常

## Requirement: SDK 制品可追溯

### Scenario: 从干净检出安装依赖

- **WHEN** Topos 从仓库执行锁文件安装
- **THEN** 两个 nslide 包均从仓内固定 tarball 安装
- **AND** 不需要访问开发机上的 nslide 源目录
- **AND** 设计记录的 SHA-256 与实际 tarball 一致
