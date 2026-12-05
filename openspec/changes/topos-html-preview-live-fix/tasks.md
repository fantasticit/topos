# 任务

- [x] 根因调查：默认差异状态与 +8px 宽度反馈已复现。
- [x] UX 图片与 spec 独立提交，早于实现。
- [x] 两个预览路径修复；HTML 默认当前版本和源码差异接通。
- [x] 浏览器复测、相关测试、类型和 lint、Sumi delta 检查。
- [ ] 完整桌面会话真机验收；已补充原生 WKWebView 中真实转录组件的亮/暗/520px 窄内容区资料，不能视为完整宿主会话验收。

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
- 未验证：用户原始报告 HTML（仅收到截图）、完整原生宿主会话、Windows WebView2；未打包、未安装到用户现有应用、未推送。

## 可复现人工步骤

启动本工作区 App Vite，打开 `assets/preview-qa.html`（通过 Vite 的 /@fs 路径）。展开 report.html，应默认改后且呈现网页。点击连续输出 60 帧，确认网页不缩小、不反复重载；切换差异应看到源码修改，切改前应看到旧内容；切换主题和窄内容区应保留当前版本。完整桌面会话仍需在宿主正常运行时复验同一路径。
