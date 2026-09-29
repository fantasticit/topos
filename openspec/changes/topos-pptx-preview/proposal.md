# Topos PPTX 原生预览

## 背景

桌面端资料库目前把 Office 文件交给 LibreOffice 转成 PDF。PPTX 因而只能得到分页 PDF，
丢失了演示文稿的页面比例、切页语义与放映入口；未配置 LibreOffice 时则直接降级为下载。
`/Users/custw/Documents/code/nslide` 已提供可离线安装的 `@nslide/sdk` 与
`@nslide/sdk-react`，能在浏览器内直接导入 PPTX 并以只读模式渲染。

## 目标

- 从 nslide 当前源码构建并归档固定版本 SDK 制品，Topos 不依赖未发布的工作区路径。
- 保持 `@topos/core` 领域无关；PPTX 格式判断留在宿主格式适配器与界面预览适配器。
- 桌面端资料库与会话中的文件预览共用同一个只读 PPTX 组件。
- SDK 加载、导入或渲染失败时明确说明原因与下一步，并保留下载原件的路径。
- 其它 Office 格式继续使用既有 LibreOffice → PDF 预览。

## 非目标

- 不在 Topos 中提供 PPTX 编辑、另存或协同能力。
- 不修改 PPTX 内容，不把导入后的中间模型写回对象库。
- 不把 nslide 概念、包名或内部错误直接暴露给用户。
