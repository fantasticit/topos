# 任务

## 第一棒：裁决、初稿、宿主

- [x] 诊断（只读，2026-10-29）：只有 route 与设置插件栏目两处保留，各 4 个、4 分钟；时限源于宿主 5 分钟不可续期的 token。
- [x] 用户裁决（2026-10-29）：同一 token 滑动续期 + 卸载吊销；A + B 类纳入，C 类不纳入；不设上限。
- [x] 写本 change 的 proposal / design / spec / tasks，逐条列出推翻的既有裁决，并在被推翻的 change 里加注记。
- [x] UX 初稿 v1（S1–S4，亮暗各两张 PNG + `ux-draft-v1.html` + `render-ux-v1.mjs`）写进 design / spec，标「待确认」，单独提交。未用 `impeccable` 技能，照 `topos-windows-material-plugin-return` v3 的做法手写 HTML 引真实 tokens.css。出图踩到 tokens.css 把文档根钉成视口高并裁溢出，整页截图只画出上半截；设计源里把 `html, body` 改回按内容撑开后正常。
- [x] 用户确认 UX 初稿 v1（2026-10-29，界面实现前；design / spec 状态单独一个提交改为「用户已确认」）。
- [x] 宿主 `plugin.surface.renew` / `plugin.surface.close`（`packages/topos-host/src/plugin-surface.ts`、`control.ts`）：
  - Red：`test/plugin-surface-renewal.test.ts` 起真实监听端口、经 control WebSocket 调用，可控时钟（`vi.spyOn(Date, 'now')`）。第一条「续期后越过原有效期懒加载分块仍 200、不续期 404」在改动前红（renew 返回 method not found）；close 一条同样先红。该用例同时在宿主侧证实了诊断 §2.1 的推断：不续期的会话越过 5 分钟后，同一地址的懒加载子资源 404。
  - Green：续期拒绝原因闭集 `unknown | expired | unavailable | digest-changed | contribution-changed`，错误码 `PLUGIN_SURFACE_RENEWAL_REJECTED`，`error.data.reason`；拒绝即吊销。嵌入会话在 open 时记下贡献 generation。
  - 如实记录：拒绝原因的判据（停用、摘要、换代）是与续期主路径一起写的，三条原因用例是写完实现后补的，没有各自先红；它们的区分力由下面的变异检验证明。
  - Wire：control 方法表登记两条；用例走的是与 App 宿主桥 `rpc-client.ts` 同形的 JSON-RPC 帧和同一条 WebSocket，协议可达。**App 侧尚无产线调用者**（下一棒把 `plugin-surface-token.ts` 改为续期、Provider 调 close）。界面端口只能发固定的几条平台请求（`plugin.call`、`plugin.catalog.read` 等），够不到这两条。
- [x] 变异检验（`test/plugin-surface-renewal.test.ts` + `test/plugin-surface-rpc.test.ts`，共 15 条；每次改坏后 `cp` 回备份，`shasum` 确认与改前一致）：
  - 续期不延长（`{ ...session, expiresAt: now + TTL }` → `{ ...session }`）：红 1 条（越过原有效期仍 200）。
  - 摘要校验失效（`plugin.digest !== session.digest` → 恒假）：红 1 条（digest-changed）。
  - close 不删除（`delete` → `has`）：红 1 条（吊销后 404）。
  - 拒绝不吊销（去掉拒绝分支里的 `table.delete`）：红 2 条（unavailable、digest-changed 之后仍 200）。
  - 不校验贡献换代（删掉 generation 比较）：红 1 条（contribution-changed）。
- [x] 验证：`@topos/host` 全量 222 个文件 1241 条通过；`tsc --noEmit` 与改动文件 ESLint 通过。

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
