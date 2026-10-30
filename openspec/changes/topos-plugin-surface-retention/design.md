# 插件界面保留与会话续期

- 日期：2026-10-29
- 状态：裁决已由用户拍板（见「用户裁决」）；UX 初稿 v1 见「界面可见变化」一节，**用户已确认（2026-10-29）**。
- 基线：`fix/settings-plugin-pane-height`（`4a36d908a`）。行号以该基线为准，`app/` = `packages/topos-app/src/app/`，`host/` = `packages/topos-host/src/`。

## 背景与根因

插件界面（surface）每次挂载都经 `plugin.surface.open` 向宿主要一张会话：

- `host/plugin-surface.ts:13`：`SESSION_TTL_MS = 5 min`；`:106-174` 每次 open 签一枚新 token 与新 nonce，路径是 `/plugin-surface/<token>/<entry>`；`:204-211` 的 `liveSession` 过期即删，**访问不滑动**；`servePluginSurface` 遇到未知或过期 token 一律 404。`host/control.ts:105` 只有 `open` 一条 RPC。
- iframe 文档 URL 与嵌入模块的 `import(src)` URL 都带着这枚 token。桌面壳的 `topos-plugin://…/plugin-surface/<token>/…` 原样转给宿主（`packages/topos-desktop/src-tauri/src/lib.rs:383-…`），受同一约束。
- App 的 `app/routing/plugin-surface-token.ts:7-32` 在到期前 5 秒重新 open 一次、换一张新 token，**只喂给 control 调用**；iframe 的 `src` 与模块 URL 不变。
- 因此 App 只能在 token 过期前把隐藏的界面丢掉：`app/composition/use-route-surface-cache.ts` 每处最多 4 个、隐藏 4 分钟。主窗口 route 与设置弹窗的插件栏目各用一份，其余槽位卸载即丢。

结论：**取消时限的唯一出路是宿主对同一 token 滑动续期**。换一张新 token 不行——iframe 的文档 URL 换不掉，换了就等于重载。

## 用户裁决（2026-10-29）

1. 宿主对同一 token 滑动续期，取消缓存时限；补「卸载时吊销」。
2. 保留范围：A 页面型 + B 常驻型纳入；C 实例型不纳入（见下表）。
3. **不设上限**：不按数量淘汰、不按时间释放；只按失效条件作废。
4. 下列既有裁决被推翻或替代，被推翻的 change 里各加一行注记指向本 change，不改其原文论证。

## 推翻的既有裁决

| #   | 出处                                                                                                                            | 原裁决                                                                                          | 原理由                   | 现在                                                                                                                  | 为什么                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | `topos-plugin-route-cache/design.md`「交互裁决」第 3 条；同 change spec「缓存失效」                                             | 只保留少量最近访问的路由页；隐藏页必须在会话五分钟有效期前失效                                  | token 不能续期           | **推翻**：不按数量、不按时间淘汰                                                                                      | 前提（token 不能续期）由本 change 的 `plugin.surface.renew` 移除；用户裁决不设上限                           |
| 2   | `topos-plugin-route-cache/design.md`「实现边界」                                                                                | 路由层保留近期页面，不改变其他槽位的 `active=false` 卸载契约                                    | 控制范围                 | **推翻**：A 类槽位全部进入统一保留层，B 类改为隐藏                                                                    | 用户报告的正是其他槽位重开即重载；范围由用户裁决扩到 A + B                                                   |
| 3   | `topos-windows-material-plugin-return/design.md` S3「复用钩子，缓存算法与上限不改」及失效表；`specs/desktop-ui/spec.md` 场景 S3 | 设置与主窗口各 4 个、合计 8 个；隐藏 4 分钟；「想保留更久须先让宿主支持滑动续期，不在本次范围」 | 同上                     | **推翻**：两张表合并为一个统一保留层，无数量、无时间上限；连接代次不再进键                                            | 该裁决自己写明的前提（宿主滑动续期）由本 change 兑现；连接代次改由重连后的续期结果判定，宿主没重启时不必重载 |
| 4   | `topos-calendar-reminder-recovery/design.md`「根因与范围」                                                                      | 凭证到期时按需**重新签发**，不重挂载界面                                                        | 修 control 调用 403      | **替代**：改为同一 token 滑动续期                                                                                     | 重新签发只救得了 control 调用，救不了资源路径；新机制同时覆盖两者，行为更强，不是倒退                        |
| 5   | `topos-unified-plugin-boundary/design.md` §12.6；`specs/plugin-application-surface/spec.md:106、184`                            | 会话 URL「短期、不可猜」                                                                        | 防止地址泄露后被长期复用 | **改写语义**：「不可猜；挂载期间由 App 经 control 通道滑动续期，卸载或失效即吊销；App 停止续期后至多 5 分钟自然过期」 | 见下「安全面」                                                                                               |

裁决 6（检视分区按会话 key 强制重建，commit `62440498a`）不推翻其目的，只换手段：从「key 变化即重建」改为「按 `sessionId` 多实例保留」，插件仍不需要监听上下文变化。裁决 7（`openPanel` 每次换代）属于 C 类，**维持不变**。

## 宿主续期协议

### RPC

两条都只在 control 通道（长期凭证）上注册，与 `plugin.surface.open` 并列在 `host/control.ts` 的 `METHODS` 表里。iframe 与嵌入模块经界面端口能发的只有 `control.call` 等平台请求，**够不到这两条**。control 方法名是字符串，`@topos/app` 的宿主桥 `call(method, params)` 直接透传，不需要另登记类型表；也不涉及协议版本（control RPC 不在 `protocol/version.ts` 的帧与日志版本里）。

```
plugin.surface.renew  { sessionToken: string }  → { expiresAt: number }
plugin.surface.close  { sessionToken: string }  → { closed: boolean }
```

参数名用 `sessionToken`，与 `plugin.surface.open` 结果里的字段同名（App 手里拿的就是它），不另起一个 `token`。

### 续期

- 成功：同一 token 的 `expiresAt` 延到 `now + SESSION_TTL_MS`（仍是 5 分钟），返回新的 `expiresAt`。路径、nonce、token 都不变。
- 拒绝：抛 `PLUGIN_SURFACE_RENEWAL_REJECTED`，`error.data.reason` 是下面的闭集之一，**并且同时吊销该会话**（拒绝后资源立刻 404，不再活到原到期时间）：

| `reason`               | 判据                                                                                                                       | App 侧含义                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `unknown`              | 表里没有这枚 token（从未签发、已吊销、已被清扫、宿主已重启）                                                               | 作废条目；可见的立即重开       |
| `expired`              | token 还在表里但 `expiresAt <= now`（App 续晚了）                                                                          | 同上                           |
| `unavailable`          | 插件或该界面已不在目录里，或 runtime 界面所属插件不再 `active`/`degraded`（management 界面不受停用影响，与 open 同一判据） | 作废；不再重开（导航会撤下它） |
| `digest-changed`       | 目录里该插件的包摘要与签发时记录的不一致（升级、重装）                                                                     | 作废；重开会拿到新摘要的会话   |
| `contribution-changed` | 嵌入界面：当前活动 generation 的贡献不存在，或 generation / entry / export 与签发时不同                                    | 作废；重开                     |

原因只用于诊断与区分「要不要重开」；App 对前两者与后三者唯一的区别是「这个界面还在不在导航里」，而那由目录决定，不由 reason 决定。所以 **App 不得按 reason 写分支去「修复」续期**，拒绝即作废。

- 摘要比对的是**目录**（`pluginCatalogOf`）里的摘要，不重新哈希磁盘。磁盘上的包内容被改动而目录未刷新时，`safeResource` 每次取资源仍会重算摘要并 403——资源层的守卫不变，续期不重复它。
- 嵌入贡献的 generation 在 open 时记进会话（原先不记）；续期按同一 owner、同一 surface 重新取当前活动 generation 的贡献比对。

### 吊销

- `close` 立刻从表里删掉该 token，之后资源 404、control 调用 `PLUGIN_SURFACE_CONTROL_FORBIDDEN`。
- 幂等：未知 token 返回 `{ closed: false }`，不报错——App 在卸载、作废、页面关闭时都可以无条件调一次，不必先确认它还活着。
- 不校验调用方是否「拥有」该 token：control 通道本身已是长期凭证鉴权的单一客户端，token 不可猜；吊销一枚别人的 token 需要先知道它。

### 不变量

- 表的大小以「当前保留的界面数 + 最近 5 分钟内被丢弃但未吊销的数」为界。签发前的 `sweepExpired` 不变，续期过的会话因 `expiresAt` 已延长而不会被清。
- App 停止续期（崩溃、强杀、断网后不再重连）后，所有 token 至多 5 分钟自然过期——这是「不设上限」在宿主侧的兜底，**宿主不另设数量上限**。
- 宿主重启：表在进程内存里，随进程消失；重连后续期一律 `unknown`。

### 安全面

token 从「至多 5 分钟」变为「挂载期间滑动续期」。判断可接受，理由：

1. token 只出现在该界面自己的文档 URL、模块 URL 与 App 内存里；`Referrer-Policy: no-referrer` 不变，CSP 禁止 iframe 直连网络与子 frame。
2. 续期只走 control 通道；界面自己续不了自己的命。泄露的地址若脱离 App，没有人续期，5 分钟后失效——与现状相同。
3. 现状下 App 卸载后 token 还活满 5 分钟；加了 `close` 之后，卸载即吊销，**这一面比现状更紧**。
4. 资源层每次取资源仍校验摘要；停用或升级时续期被拒并吊销，旧地址不会因续期而跨代存活。

## App 侧保留机制（下一棒实现）

### 原则

- **只认声明，不点名插件**：保留策略只按 manifest 已有的 `slot`、`layout`、`execution`、`lifecycle`，以及平台自己的上下文（工作区、会话、连接）取值。不出现任何插件 id（`control/rules/plugin-boundary.md`）。
- **iframe 不能搬家**：iframe 节点离开文档再插回就会重载（WebKit 不支持 `moveBefore`）。所以统一机制是「**容器不卸载，只隐藏**」，不做全局停放层再按坐标盖回去（会和弹窗焦点陷阱、滚动裁剪、z 序冲突）。嵌入界面理论上可以挪 DOM，但不为它单开一条路径。

### 三类

| 类       | 槽位                                                                                                       | 处理                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A 页面型 | route；settings（pane / plugin / diagnostics）；conversation-overlay（工作栏弹窗）；conversation-inspector | 进入统一保留层，按键命中；离开时隐藏                                                                 |
| B 常驻型 | composer-addon（inline、popover）；app-feedback                                                            | 不进保留表；「不满足可见条件就 `return null`」改为 `hidden` + `inert` + `visible=false`；键补 digest |
| C 实例型 | transcript-card、input-request、`openPanel` 抽屉                                                           | **不纳入**，维持现状                                                                                 |

### 组件

1. `SurfaceRetentionProvider`（`app/routing/` 新建，挂在 `AppWorkspace` 根部，与 `PluginFeedbackLayer` 同层）：一张保留表，条目 `{ key, scope, session, expiresAt, state }`。**无数量上限、无时间淘汰。**
2. 统一键：`[scope, slot, pluginId, surfaceId, digest, workspaceId, contextKey]`。`contextKey` 对会话绑定的槽（工作栏弹窗、检视分区）是 `sessionId`，其余为空。**连接代次不进键**，改由重连后续期判定。
3. `useRetainedSurfaces(scope, activeKey, candidates)` 取代 `use-route-surface-cache.ts`（删除旧文件与 `MAX_RETAINED_ROUTES` / `RETENTION_MS`）。
4. `<RetainedSurfaceFrame>`：抽出 `WorkspaceRoutes.tsx:139-146` 与 `RetainedSettingsSurfaces.tsx:76-88` 两处逐字相同的 `hidden` / `inert` / `visible` 包装。

### 续期调度

- Provider 对**每个保留条目**（可见与隐藏都算）在 `expiresAt - 60 s` 调 `plugin.surface.renew`；成功更新 `expiresAt`，被拒即作废该条目。
- `plugin-surface-token.ts` 不再 open 换签：control 调用使用的 token 与资源路径同一枚，它的到期由 Provider 的续期维持。
- 条目作废、所在容器真正卸载（例如工作区被删除）、窗口 `pagehide` 时调 `plugin.surface.close`。

### 失效条件（穷举）

| 条件                          | 判据住在哪                                    | 结果                                             |
| ----------------------------- | --------------------------------------------- | ------------------------------------------------ |
| 插件停用 / 界面从运行清单消失 | 目录（导航不再给出该候选）                    | 立即卸载并 close                                 |
| 包摘要变化                    | 键含 digest                                   | 旧条目卸载并 close；新键重开                     |
| 工作区变化                    | 键含 workspaceId                              | 旧工作区条目**保留**（切回命中）；不跨工作区复用 |
| 会话变化（会话绑定槽）        | 键含 contextKey                               | 旧会话条目保留；切回命中                         |
| 续期被拒（任一 reason）       | 宿主                                          | 作废；可见的立即重开，隐藏的下次进入重开         |
| 宿主重启                      | 重连后续期 `unknown`，或 `previewOrigin` 变化 | 同上                                             |
| 界面处于失败态                | 承载器                                        | 失败的不保留；重试走重新 open                    |

「工作区 / 会话变化」不作废旧条目，只是不命中——这正是「不设上限」的代价所在，见下节。

### 断连与重连

- 断连（`bridge === undefined`）期间**冻结，不卸载**：iframe 留在文档里，整块 `inert`，顶部显示一行不靠颜色的状态说明（UX 初稿 S2）。现状是把 iframe 换成「后台服务连接中断」状态块（`PluginSurfaceHost.tsx:319-321`），iframe 离开文档，重连后必然重载。
- 拿到新 bridge 后对每个保留条目续期：成功则把 bridge 换绑（`performRequest` 与 topics 的 `source` 改读 ref，再 `topics.refresh`），**不重开**；失败才作废。`InspectorSections` 的 `useLastBridge` 是现成先例。
- `previewOrigin`（当轮端点端口）变化意味着宿主换了进程，iframe 的源已失效，直接作废，不必等续期结果。

### `PluginSurfaceHost.tsx` 先拆

它已 525 行，贴着 `max-lines`。要加「bridge 经 ref」「冻结态」「续期改道」三件事，必须先在测试保护下拆：建议把会话签发与续期（`:102-138` 一段与 `useSurfaceSessionToken`）抽成 `use-surface-session.ts`，把握手与端口（`:180-314` 的 `connect` effect）抽成 `use-surface-channel.ts`，把状态块（失败、加载、断连）抽成 `PluginSurfaceStates.tsx`。拆分单独一个提交，行为零变化。

## 内存与「不设上限」的风险

实测下界（诊断 §2.5；Playwright 1.62.1，`sandbox="allow-scripts"` iframe 载入仓内已构建的界面产物，完成握手但不应答任何平台请求，DOM 只有根节点；取浏览器整棵进程树 RSS）：

| 引擎                           | 界面   | N=0    | 1   | 4   | 8   | 边际 / 个（4→8）        |
| ------------------------------ | ------ | ------ | --- | --- | --- | ----------------------- |
| Chromium（≈ Windows WebView2） | 界面 A | 389 MB | 440 | 517 | 624 | ≈27 MB                  |
| Chromium                       | 界面 B | 390    | 448 | 541 | 651 | ≈28 MB                  |
| WebKit（≈ macOS WKWebView）    | 界面 A | 318    | 369 | 414 | 441 | ≈7 MB（第一个约 50 MB） |
| WebKit                         | 界面 B | 319    | 369 | 396 | 447 | ≈13 MB                  |

如实说明：

- 这是**下界**：没有渲染、没有数据；同一 bundle 重复 N 次可能共享字节码缓存。真实界面渲染并载入数据后的单个成本**证据不足**，需要真机（WKWebView / WebView2）用活动监视器或 `memory` 面板量。
- 嵌入界面没有独立文档，成本是模块 + DOM，**没测**。另有一个与保留无关的现存问题：每次重开都以新 URL 重新 `import` 整张模块图，旧模块实例留在文档的模块表里不回收（ESM 语义）——保留反而减轻它。
- **最坏情形不封顶**：保留条目数 = 进程生命期内访问过的不同（界面 × 工作区 × 会话绑定上下文）组合数。检视分区与工作栏弹窗按会话多实例保留，在多个会话之间来回切的用户会让它们**按会话数线性增长**。以 WebKit 边际 10 MB、Chromium 边际 28 MB 粗算，50 个隔离 iframe 就是 0.5–1.4 GB 的下界。
- 用户已裁决接受这个风险，**不设上限、不设空闲释放**。本 change 不偷偷加兜底。可观测性（在诊断里暴露保留条目数）不在本 change 交付，见 tasks.md；宿主侧已有 `pluginSurfaceSessionCount`。若真机出现内存问题，回到用户重新裁决上限，而不是在实现里自定一个数。

## 界面可见变化

UX 初稿与 spec 单独一个提交，早于任何界面实现（`control/rules/ux-design-workflow.md`）。纯宿主的续期与吊销不可见。

屏幕 S1–S4，版本 v1，2026-10-29，状态：**用户已确认（2026-10-29）**（图内页脚仍印着出图时的「初稿（待确认）」字样，以本行为准；图本身未改）。设计源：[ux-draft-v1.html](assets/ux-draft-v1.html)（引真实 `tokens.css`，`?scheme=dark` 切暗色，`?part=a|b` 分两张），出图脚本 [render-ux-v1.mjs](assets/render-ux-v1.mjs)（Playwright 1.62.1 无头 Chromium）。图中「示例插件」代表任何插件界面，不指具体插件。

S1（重开保留原状态）与 S2（检视分区跨会话、关右栏后保留）：

![S1、S2，v1，2026-10-29，用户已确认（2026-10-29），亮色](assets/ux-draft-v1-a-light.png)

![S1、S2，v1，2026-10-29，用户已确认（2026-10-29），暗色](assets/ux-draft-v1-a-dark.png)

S3（断连冻结）与 S4（加载占位 150 ms 延迟推广到全部槽位）：

![S3、S4，v1，2026-10-29，用户已确认（2026-10-29），亮色](assets/ux-draft-v1-b-light.png)

![S3、S4，v1，2026-10-29，用户已确认（2026-10-29），暗色](assets/ux-draft-v1-b-dark.png)

### 交互约定

| 屏  | 入口                           | 主流程                                                             | 取消 / 返回                                                                 | 状态                                                                             |
| --- | ------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| S1  | 导航、工作栏按钮、设置栏目     | 首次按 S4 加载 → 操作 → 离开（隐藏）→ 任意时长后重开直接显示原状态 | 关闭弹窗、切栏目、切路由，均为隐藏；焦点回到触发处                          | 失效后重开回到 S4；失败沿用既有错误与「重试」                                    |
| S2  | 切会话、开合右栏               | 每个会话的分区各保留一份；切回或重开直接显示                       | 同上                                                                        | 新会话首次显示按 S4（检视分区沿用自带骨架，但同样延迟）                          |
| S3  | 后台服务连接断开（无用户动作） | 内容留在原位、降对比度、整块 `inert`；顶部说明条 `role="status"`   | 无需用户操作；重连且续期成功说明条消失、内容恢复交互并刷新；续期被拒回到 S4 | 判据只有一处：连接状态。表达：断开链环图标（形状）+ 文字，琥珀细边只是第三重冗余 |
| S4  | 首次打开、失效后重开           | 0–150 ms 只有容器与标题；超过 150 ms 显示稳定占位；就绪原位替换    | —                                                                           | 命中保留时没有这一序列；减少动态效果时转圈换静态圆环                             |

S3 说明条措辞（三段式）：「与后台服务的连接已中断（发生了什么），以下为中断前的内容，可能不是最新（影响）。连接恢复后将自动更新，无需操作（下一步）。」长时间无法恢复时的指路沿用既有启动恢复那套（`topos-desktop-startup-recovery`），本 change 不另写一句。

运动：不新增过渡。弹窗、右栏开合沿用既有动画；保留界面的隐藏与显示、说明条的出现与消失都是即时的。减少动态效果时只有占位转圈一处需要换成静态，其余本来就是静态表达。

B 类（输入框扩展条件切换改为隐藏而非卸载）外观无变化，不单独出图。

### S3b 断连冻结按布局区分说明位置（v2 初稿，待确认）

屏幕 S3b，版本 v2，2026-10-29，状态：**初稿，待确认（未经用户确认）**。设计源：[ux-draft-v2.html](assets/ux-draft-v2.html)（引真实 `tokens.css`，`?scheme=dark` 切暗色），出图脚本 [render-ux-v2.mjs](assets/render-ux-v2.mjs)。只补 S3 的适用范围；S1、S2、S4 与 S3 的页面型画法不变，沿用 v1。

起因（评审 `r20261030051408104` 的 ux 项）：S3 只画了页面型容器，实现却让所有经承载器的槽位都插入同一条说明条（`plugin-surface-loading.tsx` 的 `FrozenNotice`）。在输入框框内顶部 / 底部那一行（高度固定、裁溢出）里说明条被截断、界面被挤到 0 高；输入框上方扩展的 64 px 最小高度溢出，说明条叠在输入框上；多块同时可见时同一条说明重复出现，违反「同一份内容同一时刻只出现一次」；检视分区还是另一套旧文案。

![S3b，v2，2026-10-29，初稿待确认，亮色](assets/ux-draft-v2-s3b-light.png)

![S3b，v2，2026-10-29，初稿待确认，暗色](assets/ux-draft-v2-s3b-dark.png)

方案要点：

- **页面型布局**（`page` / `workspace` / `panel`，以及检视分区）：保留 S3 说明条。检视分区仍是整组一条（不是每个分区一条），文案换成 S3 那一句，旧句「重新连接后将恢复此界面」退役。
- **非页面型布局**（`inline` / `popover`：输入框扩展上方 / 框内顶部 / 框内底部、工具条浮层、转录卡片、全局反馈）：**不再各自显示说明条**，只冻结——降对比度、整块 `inert`、尺寸不变。断连状态交给已有的全局连接提示统一表达。
- 判据仍只有一处（承载器连接状态）；页面型与否只按目录里的 `layout` 声明分，不按槽位、不按插件。

核实到的全局连接提示：主窗口工作栏的「未连接」标记（`app/shell/AppWorkbar.tsx`，`connected=false` 时常驻，WifiSlash 图标 + 文字「未连接」，悬停说明「未连接到后台服务」），所有主窗口路由都渲染工作栏；另有连接类错误（后台服务重启、崩溃）经 `lastError` 走已有错误条。设置弹窗打开时工作栏被遮罩盖住，但设置里的插件界面都是页面型，自带说明条。

未决（待用户确认时一并裁决）：

1. 「未连接」标记不是读屏实时区域（无 `role="status"`），断开时读屏不会主动播报；不补则非页面型断连对读屏用户无声。建议给它补 `role="status"`。
2. 对话页同时出现检视分区说明条与工作栏「未连接」：本稿判断两者内容不同（全局状态 vs 这块内容为何停住），不算重复；若要求整屏只留一处，检视分区也改为只冻结。

**本 change 当前实现仍是 v1 的「所有槽位都插说明条」，S3b 在用户确认前不实现。**

### 验收映射

| 屏  | 行为场景（spec）                                       | 主题与边界                                                                                         |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| S1  | 「重开直接显示原状态」「隐藏期间续期」「失效条件作废」 | 亮 / 暗；窄窗（390 px）下隐藏层不产生横向滚动；隐藏期间 Tab 不进入、读屏不可见；长标题沿用现有截断 |
| S2  | 「检视分区按会话保留」                                 | 亮 / 暗；切会话后焦点不落进隐藏分区                                                                |
| S3  | 「断连冻结」                                           | 亮 / 暗；说明条在窄窗下换行不溢出；冻结内容不可聚焦；读屏读到说明条                                |
| S3b | 「断连冻结」（S3b 场景，待确认）                       | 亮 / 暗；非页面型冻结不改变尺寸、不出说明条；同一屏断连表达不重复；窄窗 390 px                     |
| S4  | 「加载占位延迟」                                       | 亮 / 暗；减少动态效果；占位不改变容器尺寸                                                          |

## Wire 与验证计划

- 宿主：`test/plugin-surface-renewal.test.ts` 起真实监听端口，经 control WebSocket（与 App 的宿主桥同一通道）调 open / renew / close，用可控时钟推进：续期过的会话越过原 TTL 后懒加载子资源仍 200；不续期则 404；close 后 404；各拒绝原因可区分且拒绝即吊销。
- App（下一棒）：见 tasks.md。
- 变异检验：续期不延长、摘要校验失效、close 不删除，各记红几条，记进 tasks.md。
