# Office 文档渲染成页图（LibreOffice 转换器接线 + `render_document`）

## 背景

`小搭问题分析与改进建议.md` §2.3 / §4.5：做演示文稿时，对照产品让主模型逐页看渲染图、
「看一页、改一页」；小搭这边没有渲染手段，交付前的版面核对实际被跳过。

本仓现状（2026-10-15，`main` @ `5d9b3e04f` 核实）：

- `@topos/host` 的 `office-preview.ts` 有 `createLibreOfficePreviewProvider`，它要求宿主选项
  `officePreview.convert`（字节 → PDF）。**产线上没有任何一处传入它**：`startFromArgv` →
  `startDaemon({ argv, env })` 不带 `officePreview`，`createDesktopHost` / `ToposHost` 原样透传
  `undefined`，`createHostProcessContext` 于是不注册 Office 提供方。唯二传入的是
  `test/office-preview-wire.test.ts` 与 `plugin-acceptance` 的一条用例，都是假转换器。
  后果：桌面端 doc/docx/xls/xlsx/ppt 预览永远走「请在系统应用中打开」；PPTX 另有 webview 内
  nslide 只读阅读器（`topos-pptx-preview`），不依赖 LibreOffice。
- 命令行组合根（`runtime-scopes.ts`）只接文本摘录提供方，没有 Office 预览。
- **主模型今天看不到任何工具产出的图片**：`ToolResult.output` 只有字符串，
  `attachments`「第一版不直接注入模型的多模态消息」，`model/openai/request.ts` 只发文本。
  图像只能经 `image_describe` 交给识图模型（报告里一张图 139 秒的那条链路）。
  让 `Read` 对图片返回图像块是 `topos-prompt-hygiene-and-web-access` 的任务 6.2，**不在本
  change 范围内，但本 change 的价值大半取决于它**。
- 本机：`which soffice` 无，`/Applications` 下无 LibreOffice.app。

## 目标

1. 桌面端：探测到 LibreOffice 时，Office 派生预览（→ PDF）在产线上真正可用。
2. 模型：新增一件工具 `render_document`，把工作区内的 Office/PDF 文件按页渲染成 PNG，
   返回图片路径，供 `Read`（6.2 落地后主模型直接看）或 `image_describe` 读。
3. 桌面预览与模型工具**共用同一个转换器实例与同一份缓存**。
4. 没有 LibreOffice 时是明确降级：工具不装、插件卡片与预览处说清楚缺什么、怎么补；不报错、
   不悄悄去找别的可执行文件。
5. 两个组合根都能装（命令行源码树守着「领域无关」禁词表，格式知识不得进它的 `src/`）。

## 非目标

- 不随安装包分发 LibreOffice，第一版也不做按需下载（裁决与理由见 design §三）。
- 不做 Office 编辑、导出交付物（PNG 落进工作区作为成品）——渲染图是核对用的派生物。
- 不承诺与 PowerPoint / Keynote 像素一致；动画、媒体播放不在内。
- 不改主模型的多模态通道（那是 6.2）。

## 影响面（2026-10-16 平台侧重做后，见 design §十三）

- 新共享库 `@topos/document-render`（与 `@topos/doctor` 同类：不具体化任何接缝），**只被插件依赖**。
- 新插件 `@topos/plugin-document-render`（进发行清单）：自建渲染器、`render_document`、就绪自报、配置二级页。
- 平台只多一个通用口子：插件自报就绪状态（`openspec/changes/topos-plugin-readiness-status`，
  `@topos/plugin-contract` 的 `declares.readiness` + `@topos/host` 的 `plugin.list` 合并）。
- `@topos/plugin-node-api` / `@topos/plugin-runtime` / `@topos/cli` / `@topos/app` / `@topos/core`：零改动。
  第一版在这几处加的平台资源与组合根具体化已撤回。
- Office 文件预览：不在本 change 内（待「插件贡献预览提供方」原语另立项）。
- `CLAUDE.md`：包表与插件表、领域无关跳闸表。
