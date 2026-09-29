# PPTX 预览规格

## Requirement: PPTX 使用原生只读预览

### Scenario: 打开可用的 PPTX 产物

- **WHEN** 用户在资料库或会话中打开一份可取回的 PPTX
- **THEN** 宿主返回原始 PPTX 内容而不是 PDF 派生内容
- **AND** 界面按需加载 PPTX 阅读器并显示演示文稿
- **AND** 用户可以翻页与开始放映，但不能修改文件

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
