# 任务

## 第一棒：裁决、初稿、宿主

- [x] 诊断（只读，2026-10-29）：只有 route 与设置插件栏目两处保留，各 4 个、4 分钟；时限源于宿主 5 分钟不可续期的 token。
- [x] 用户裁决（2026-10-29）：同一 token 滑动续期 + 卸载吊销；A + B 类纳入，C 类不纳入；不设上限。
- [x] 写本 change 的 proposal / design / spec / tasks，逐条列出推翻的既有裁决，并在被推翻的 change 里加注记。
- [x] UX 初稿 v1（S1–S4，亮暗各两张 PNG + `ux-draft-v1.html` + `render-ux-v1.mjs`）写进 design / spec，标「待确认」，单独提交。未用 `impeccable` 技能，照 `topos-windows-material-plugin-return` v3 的做法手写 HTML 引真实 tokens.css。出图踩到 tokens.css 把文档根钉成视口高并裁溢出，整页截图只画出上半截；设计源里把 `html, body` 改回按内容撑开后正常。
- [ ] 用户确认 UX 初稿（界面实现前）。
- [ ] 宿主 `plugin.surface.renew` / `plugin.surface.close`：Red → Green → Refactor → Wire，变异检验。

## 第二棒：界面侧（未开始）

- [ ] 先拆 `PluginSurfaceHost.tsx`（525 行）：会话签发与续期、握手与端口、状态块三块，行为零变化，单独提交。
- [ ] `SurfaceRetentionProvider` + `useRetainedSurfaces` + `<RetainedSurfaceFrame>`；删除 `use-route-surface-cache.ts`。
- [ ] `plugin-surface-token.ts` 改为续期同一 token；Provider 对可见与隐藏条目统一调度续期；作废与卸载时 close。
- [ ] 承载器 bridge 经 ref；断连冻结不卸载；重连后续期成功换绑、失败作废；`previewOrigin` 变化直接作废。
- [ ] 加载占位 150 ms 延迟推广到全部槽位（去掉 `slot === 'route'` 判据）。
- [ ] 挂载点接线：route（`WorkspaceRoutes.tsx`）、settings pane（`RetainedSettingsSurfaces.tsx`，删 `connectionOf`）、settings plugin（`PluginConfigPage.tsx` 改由保留层渲染）、settings diagnostics（并入设置保留层）、工作栏弹窗（`ConversationOverlays.tsx`，`destroyOnHidden={false}` + 上下文递入，提到 `route === 'transcript'` 分支之外）、检视分区（去掉 `ConversationMonitor.tsx:132` 的 key 重建，按 `sessionId` 多实例；提到右栏条件之外）、输入框扩展（`PluginComposerAddons.tsx:40`、`PluginComposerToolbar.tsx:127` 改隐藏，键补 digest）、app-feedback（核对断连冻结）。
- [ ] 用例：各挂载点「关闭→重开后 open 次数不增、iframe 同一身份、无加载态」；保留层「无数量与时间淘汰、续期被拒即作废、重连续期成功不重开、`previewOrigin` 变化即重开」；`plugin-surface-renewal.test.tsx` 改断言 renew。
- [ ] 真浏览器：`plugin-acceptance/test/host/surface-browser-isolation-wire.test.ts` 加一条，可控时钟越过 TTL 后懒加载分块仍 200。
- [ ] 诊断面暴露保留条目数（isolated / embedded 分开）。
- [ ] 变异检验：去掉续期调用、把保留改回只留当前、把隐藏改回卸载、去掉断连冻结，各有用例变红。
- [ ] 对照初稿验收；真机截图（macOS / Windows 原生窗口，亮、暗、窄窗，标构建 SHA）。

## 未决

- 真实渲染后单个界面的内存成本（真机）；Windows WebView2 下沙箱 iframe 是否独立进程。
- 「停留超过 5 分钟后懒加载 404」是代码推断；宿主用例证实的是宿主侧行为，真机复现未做。
