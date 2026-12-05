# 任务

- [x] 根因调查：默认差异状态与 +8px 宽度反馈已复现。
- [x] UX 图片与 spec 独立提交，早于实现。
- [x] 两个预览路径修复；HTML 默认当前版本和源码差异接通。
- [x] 浏览器复测、相关测试、类型和 lint、Sumi delta 检查。
- [x] 完整桌面会话真机验收：正常宿主与插件运行，两次实际 HTML 发布及 1000 个模型流式片段，亮/暗/原生窄窗截图齐备。

设计提交：`40e616dba`，先于界面实现。

## 验证回执

- 已验证（浏览器）：800×500 普通默认边距文档修复前在 45 帧内从 808px 增至 1128px；修复后真实文件卡在 60 次外围更新中保持 iframe 798px、卡片 492px，只加载 1 次。
- 已验证（真实转录组件、模拟消息流）：60 帧新增消息中 iframe 恒为 918px、卡片恒为 493px，只加载 1 次。scrollTop 随正文换行单调增加，未反复来回跳动。
- 已验证：固定宽 1600px 后代测量为 1608px，缩放为 0.570896，不再持续增宽；HTML 默认改后、改前显示旧文档、差异状态 ready 且切换至文本高度布局。
- 已验证：`pnpm --filter @topos/host exec vitest run test/html-preview.test.ts`，2/2 通过；UI、App、Host typecheck 通过；四个源文件 ESLint 零警告；Impeccable detector 返回空数组；`git diff --check` 通过；Sumi delta 通过。
- 环境：独立工作区先离线安装依赖，Host typecheck 初次因依赖缺 dist 失败；执行 `pnpm --filter '@topos/host^...' build` 补齐后复验通过。
- 部分验证（原生组件）：使用本分支 `93971d1cc` 源码、Tauri macOS WKWebView 装载 `assets/preview-qa.html`，点击连续输出 60 帧后内容正常。HTML 源码差异显示修改 1 行。以下截图是原生窗口中的真实转录组件，数据由夹具提供，后台服务未成功启动，不能据此声称完整桌面会话端到端通过。
  - [亮色原生组件](assets/native-component-light-93971d1cc.png)
  - [暗色原生组件](assets/native-component-dark-93971d1cc.png)
  - [520px 窄内容区原生组件](assets/native-component-narrow-93971d1cc.png)
- 首轮未验证项（历史）：用户原始报告 HTML（仅收到截图）、完整原生宿主会话、Windows WebView2；当时未打包、未安装、未推送。完整原生宿主会话现已补验，见下节。

## 可复现人工步骤

启动本工作区 App Vite，打开 `assets/preview-qa.html`（通过 Vite 的 /@fs 路径）。展开 report.html，应默认改后且呈现网页。点击连续输出 60 帧，确认网页不缩小、不反复重载；切换差异应看到源码修改，切改前应看到旧内容；切换主题和窄内容区应保留当前版本。完整桌面会话仍需在宿主正常运行时复验同一路径。

## 完整原生桌面会话验收（2026-12-05）

构建源码提交 `ea768a94e`（当前变更的祖先）；前端、宿主、全部发行插件从本任务 worktree 构建。Cargo target 独立，临时 app 的 Node、sidecar 与插件资源均指向同分支完整产物。使用隔离数据根与临时工作区，不读取用户现有会话或模型密钥。

### 后台服务启动失败根因与恢复

首轮将 Cargo target 指到主检出，旧 sidecar/plugin-catalog 混用导致 `PLUGIN_CATALOG_INVALID`，报 manifest 未知字段 connection。后来只复制可执行文件到临时 app，又缺少 Resources 与 Node，触发 ENOENT。这两项均为手工验收环境的装配错误。本轮完整运行 prepare-bundle、使用独立 target，并给临时 app 配齐同分支资源后，后台服务正常装配插件并连接成功。没有修改产品启动代码或放宽 manifest 校验。

### 实际路径与结果

- 通过公开控制面配置本机确定性 OpenAI 兼容模型端点和隔离工作区；在正常 Tauri 窗口的任务输入框提交描述，不注入 GUI 转录，不使用组件夹具替代宿主。
- 实际运行经过模型 HTTP/SSE → agent 运行循环 → artifact_publish 两次 → 版本链持久化 → 文件卡片 → 宿主短期 HTML URL → 原生 WKWebView。
- 会话运行中展开文件卡片，默认选中改后，显示版本 2。预览自报加载次数 1、布局宽度 1108px；在后续持续输出中保持稳定。
- 模型端累计发送 1000 个流式片段，随后正常结束；原生界面显示已工作 1 分 42 秒及发送按钮恢复，未将健康接口通过冒充运行验收。
- 改前显示版本 1；源码差异显示修改 1 行；切到侧栏后内嵌预览收起，侧栏读取真实宿主 HTML URL，文档宽度仍为 1108px。
- 在设置中切换浅色，返回会话后预览可用；通过 macOS Window → Move & Resize → Left 调整真实原生窗口到约 756pt 宽，侧边栏自动收起，文件名、三个版本按钮和适宽控件均可用，没有外层横向溢出。
- 鼠标收起卡片后，在焦点仍位于文件按钮时按空格，预览重新展开并显示版本 2。

### 真机附件

以下均为完整应用原生窗口；模型回复由本机确定性模型端点产生，后台服务、协议、存储及插件均为真实组合根。与上一节原生组件夹具严格区分。

- [暗色、会话持续输出期间](assets/live-session-dark-ea768a94e.png)
- [浅色、会话持续输出期间](assets/live-session-light-ea768a94e.png)
- [原生窄窗口](assets/live-session-narrow-ea768a94e.png)
- [侧栏预览与内嵌互斥](assets/live-session-side-preview-ea768a94e.png)

### 本轮验证

- prepare-bundle：全部 runtime、发行插件、App 构建及资源铺设成功；Rust 原生 dev 构建成功，临时带 SDKROOT 使用可用 SDK，不写入产品配置。
- `pnpm verify:affected` 成功，包含宿主 HTML 预览、核心运行/会话相关测试、UI/App typecheck、会话恢复 BDD 及架构审计；回执由工具写入内容寻址缓存。
- 完整原生会话验收：已验证。外部供应商模型质量、Windows WebView2、用户截图中原始 HTML 文件不在本轮证据范围。
- 未发版、未替换用户已安装应用；推送和 PR 报告在门禁通过后执行。
