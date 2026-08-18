## Why

用户往 `uploads/` 传了一张截图，模型对它的内容一无所知。

**「知道文件存在」这一条已经成立**（本轮落地）：`29-workspace.md` 告诉模型上传在
`uploads/`；`Glob('uploads/*')` 列得出来（真 runner 实测，fixture 里那次"无匹配"是
假 runner 造成的假象）；`Read` 撞上二进制会明说「是二进制文件（N 字节），按文本读不了」
而不再吐几千个替换字符（`tools/fs-read.ts`）。所以模型知道：有这么一份东西、在哪、多大、
什么扩展名。

**缺的只是内容。** 而把内容送进模型这条路今天有三处断口：

1. `Read` 按 UTF-8 解码，图片进去是乱码（已修成响亮失败，但那只是止损，不是识别）。
2. 宿主提交不带附件：`topos-host/src/run-driver.ts` 的 `input` 只有 `{type:'user.message', text}`，
   而 `UserMessageEvent.attachments` 在协议里一直存在。
3. 传输层丢弃附件块：`model/openai/request.ts` 只认 text / tool_use / tool_result，
   注释自己写着「附件块要先取回内容才能发出去，那是宿主的事……剩下空壳的消息一律丢弃」。

**裁决（用户 2026-08-17）：不建这条多模态管线。** 只要模型知道文件存在；识别不了是模型的
问题，用插件辅助。本 change 因此**不碰**上面第 2、3 条，也不在 core 里内置任何识别能力——
识别的质量、成本与隐私边界是部署方与用户的选择，不是运行时的性质。

## 前置事实：插件面今天跑不起来

这一节决定了本方案的形状。三条都是查证过的，不是推断：

- **`createPluginHost` 全仓零生产调用者**：只出现在 `test/plugin/host.test.ts` 与两份
  scope 清单里。模块本身是完整的（428 行，起进程、按清单限权、不自动重启，有用例）。
- **宿主从不拉起插件**：`topos-host` 里没有任何 `PluginHost` 的踪迹；`plugin-state.ts`
  的 `shouldLaunch` 只是回答界面"这个插件该不该显示成启用"。
- **贡献的 `tools` 没有接线**：`PLUGIN_CONTRIBUTIONS` 里有 `'tools'`，但装配层
  （`composition/tools.ts` 那个八槽数组）没有任何一槽来自插件。也就是说**插件贡献的
  工具进不了模型的工具表**。
- **出网接缝没有后端**：`egress` 在插件宿主里是参数，实现不存在（CLAUDE.md 已知欠账）。

结论：**不补前三条，任何图像插件都是空谈**；第四条只挡住候选里的一个（云端视觉）。

## What Changes

### P0 · 把插件面接上线（前置，不做则后面全废）

- 组合根按启用清单拉起插件（激活事件 `onToolCall` 为主，不是 `onStartup`）。
- 插件贡献的工具并进装配出口那张表，**并且受专家白名单管辖**（与 `expertScoped` 同一条闸门，
  否则插件工具会成为白名单的第九个绕过点）。
- 插件进程死了要在界面上看得见（`PluginState` 已有 `failed` 档，缺的是发出去）。

### P1 · `image-meta`：零安装的"这是什么"

能力：`workspace-read` + `subprocess`。贡献一个工具，回一行事实：格式、像素尺寸、色深、
方向、大小、是否动图。

依赖在 macOS 上**零安装**（本机实测：`/usr/bin/sips`、`/usr/bin/file` 都在）；Windows 用
PowerShell 的 `System.Drawing`（随 .NET Framework 出厂）；Linux 用 `file`。

它不识别内容，但足以让模型决定下一步：一张 3840×2160 的 PNG 与一张 64×64 的图标，
该做的事完全不同。**投入产出比最高的一档**。

### P2 · `image-ocr`：截图这一最大宗

能力：`workspace-read` + `subprocess`。回图里的文字。

用户上传里占比最大的就是截图，而截图的信息**几乎全在文字里**——报错、界面、表格、代码。
OCR 覆盖它，且不需要任何模型。

后端按平台分档（与 `resolveAgentShell` 同构：显式配置 > 系统自带 > 装了的第三方）：

- **macOS**：Vision 框架。系统自带 `/usr/bin/shortcuts` 可跑内置的"从图像中提取文本"动作；
  更稳的是随插件带一个几十行的 Swift 小二进制（`VNRecognizeTextRequest`），但那要签名与分发。
- **Windows**：`Windows.Media.Ocr`（WinRT，Win10+ 自带），PowerShell 可直接调。
- **Linux**：`tesseract`（需用户自装，本机没有；缺了就如实说"这台机器上没有 OCR 后端"）。

### P3 · `image-vlm`：任意图片的语义描述

能力：`workspace-read` + `network`。把图交给一个视觉端点，回一段描述。

覆盖面最大，但**它是唯一依赖出网接缝的一档**，而那个后端不存在。排在最后不是因为它不好，
是因为它的前置最贵。端点可以复用用户已配的模型档案（`config.json` 里那些），
但**凭据不能经清单交给插件**——见 design D5。

## Capabilities

### Added Capabilities

- **插件贡献工具真的能被模型调用**（P0）。
- **图片的可判断事实**（P1）：不识别内容，但回答"这是什么、多大"。
- **图片里的文字**（P2）：不依赖任何模型。
- **图片的语义描述**（P3）：依赖出网。

### 不做什么

- **不在 core 里内置识别**：`@topos/core` 领域无关，不该长出 OCR 或视觉端点。
- **不建多模态历史管线**：附件块进模型历史那条路（前述断口 2、3）本 change 明确不碰。
- **不把识别结果写进会话历史之外的地方**：它就是一次工具调用的返回值，走既有的溢出策略。
