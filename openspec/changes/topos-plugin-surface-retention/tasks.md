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

## 第二棒：界面侧

提交：`33a212bca`（拆分）、`6386478f1`（续期、冻结、换绑、吊销）、`2c9c633a2`（route / 设置保留层）、`e51cfb675`（B 类常驻）、`3a57e3e0c`（工作栏弹窗与检视分区）、`14ce40034`（真浏览器验收）、`fb02d7424`（检视分区占位延迟）、`dbd227dd6`（浏览器用例去抖）、`0a65a2412`（验收包续期用例）。

- [x] 先拆 `PluginSurfaceHost.tsx`（525 行）：拆成 `use-surface-session.ts`、`use-surface-channel.ts`、`PluginSurfaceStates.tsx`，行为零变化，单独提交（`33a212bca`）。
- [x] `SurfaceRetentionProvider` + `useRetainedSurfaces` + `<RetainedSurfaceFrame>`（`app/routing/surface-retention.tsx`，Provider 挂在 `App.tsx`）；`use-route-surface-cache.ts` 及其用例已删除。
- [x] `plugin-surface-token.ts` 改为续期同一 token；作废、卸载、`pagehide` 时 close。**偏离 design**：续期不是由 Provider 统一调度，而是每个承载器一份租约（`createSurfaceSessionLease`），可见与隐藏都续；Provider 只登记活会话（页面关闭时逐一吊销）。效果相同，少一层跨组件的定时器表。
- [x] 承载器 bridge 经 ref（转发桥 `useForwardingBridge`，身份稳定）；断连冻结不卸载；重连后续期成功换绑、失败作废；`previewOrigin` 变化直接作废。
- [x] 加载占位 150 ms 延迟推广到全部槽位（承载器三处 `delayFeedback` 恒真）。**第一次核对发现漏了一处**：检视分区自带骨架仍首帧出现（design S2 写明「沿用自带骨架，但同样延迟」），`fb02d7424` 补上，用例先红后绿。
- [x] 挂载点接线：route（`RetainedPluginRoutes.tsx` 的 `RetainedRouteSurfaces`）、settings pane 与 diagnostics（`RetainedSettingsSurfaces.tsx`，`connectionOf` 已删，诊断块并入，`PluginDiagnosticsSurfaces.tsx` 删除）、settings plugin（`RetainedConfigPages`）、工作栏弹窗（`RetainedConversationOverlays`，`destroyOnHidden={false}` + 上下文递入）、检视分区（`ConversationMonitor` 按 `[sessionId, workspaceId]` 多实例，检视列关闭时隐藏不卸载，只留「任务监控」页签）、输入框扩展（inline 与 popover 都改 `hidden`，键补 digest，首次连上后断连不再卸载）、app-feedback（键补 digest；断连冻结由承载器统一提供）。#352 的设置保留层高度链（`.retainedSettingsSurface` flex 列 + `[hidden]{display:none}`）保持不变。C 类（transcript-card、input-request、`openPanel` 抽屉）的挂载与键未动；但它们同样经承载器，所以也得到了 150 ms 延迟与断连冻结；用户已于 2026-10-29 裁决接受（断连与加载表现全槽位一致，缓存语义不变）。
- [x] 用例：各挂载点「关闭→重开 open 次数不增、iframe 同一身份」——route（`plugin-route.test.tsx`、整机浏览器 `plugin-loading-preview.browser.test.ts`）、设置栏目（`settings-plugin-pane`、`settings-reopen`）、配置二级页（`plugin-config-subpage`）、工作栏弹窗（`conversation-overlays`）、检视分区（`inspector-sections`）、输入框扩展两种（`plugin-composer-addons`、`plugin-composer-toolbar`）；保留层「无数量 / 时间淘汰、身份不可用即释放、上下文变化不作废」（`surface-retention.test.tsx`）；续期、拒绝即作废、重连换绑、`previewOrigin` 变化重开（`plugin-surface-renewal.test.tsx`、`plugin-surface-token.test.ts`）。app-feedback 没有单独的保留用例（它本来就常驻，只改了键）。
- [x] 真浏览器（App 侧）：`test/integration/surface-retention.browser.test.ts`，chromium + webkit 各 4 条，页面时钟越过 TTL。
- [x] 真浏览器（真实 Host）：`plugin-acceptance/test/host/surface-browser-isolation-wire.test.ts` 加一条：宿主进程时钟可控，有效期内续期，越过原有效期后在界面文档里 `import()` 一张首屏不引用的分块仍 200；同时签发未续期的会话同一分块 404。变异「宿主续期不延长」红 1 条。踩坑：写成 `frame.evaluate(() => import(url))` 时，测试运行器把回调里的 `import()` 改写成 `__vite_ssr_dynamic_import__`，浏览器里不存在；改为字符串表达式求值。
- [ ] 诊断面暴露保留条目数（isolated / embedded 分开）：**不在本 change 交付**。界面侧曾实现 `useRetainedSurfaceCounts` 但产线零调用者，属孤儿实现，已删除（连同用例）；用户本轮只要求缓存，诊断面加一行是新的界面改动，须另出初稿经用户确认。真机若出现内存问题，回到用户重新裁决上限。
- [x] 变异检验（见下）。
- [ ] 对照初稿验收；真机截图（macOS / Windows 原生窗口，亮、暗、窄窗，标构建 SHA）：未做，需要真机。

### 第二棒变异检验

脚本逐处改坏 → 跑 `test/app/routing`、`test/app/composition`、`test/integration`、`test/shared` 的单元用例与 `surface-retention.browser.test.ts`（chromium + webkit）→ 原字节写回 → sha256 核对一致。

| 变异                                                                       | 单元红 | 浏览器红 |
| -------------------------------------------------------------------------- | ------ | -------- |
| 去掉续期调用（租约定时器到点不续）                                         | 6      | 2        |
| 保留改回只留当前（`useRetainedSurfaces` 只返回当前条目）                   | 16     | 2        |
| 隐藏改回卸载（`RetainedSurfaceFrame` 不可见即 `return null`）              | 8      | 2        |
| 去掉断连冻结（断连即换成状态块）                                           | 1      | 3        |
| B 类输入框扩展改回 `return null`                                           | 1      | 0        |
| B 类浮层扩展改回 `return null`                                             | 1      | 0        |
| 卸载时不调 close                                                           | 2      | 2        |
| 工作栏弹窗关闭即销毁（`destroyOnHidden`）                                  | 1      | 0        |
| 检视分区只留当前会话                                                       | 1      | 0        |
| 关右栏即卸下检视分区（`ConversationInspector` 列隐藏时连「任务监控」也卸） | 0 → 1  | 0        |

最后一处第一次**没杀死**：既有用例在 `ConversationMonitor` 层只翻 `visible`，碰不到检视列自己的 `hidden` 分支。把断言挪到有区分力的那一层——整机接线用例 `inspector-section-wire.test.tsx` 加「关右栏时分区隐藏而不卸载；再打开仍是同一个 iframe，不再打开会话」，经真实的右栏开关；重做变异红 1 条。如实说明：这条用例是实现之后补的，没有先红。

全部杀死。注：「卸载时不调 close」正是前一个代理中止时遗留在工作区、未还原的那处改动（`plugin-surface-token.ts` 的 `close` 被改成 `void bridge;`），本棒接手时已还原。

## 第三棒：评审缺陷修复

- [x] UX 补充初稿 S3b（v2，亮暗 PNG + `ux-draft-v2.html` + `render-ux-v2.mjs`）写进 design / spec，标「初稿，待确认」，单独提交，早于任何实现这一块的提交。**本棒不实现 S3b**，等用户确认后下一棒做。
- [ ] 实现 S3b（待用户确认初稿与两条未决）。

## 未决

- 真实渲染后单个界面的内存成本（真机）；Windows WebView2 下沙箱 iframe 是否独立进程。
- 「停留超过 5 分钟后懒加载 404」是代码推断；宿主用例证实的是宿主侧行为，真机复现未做。
